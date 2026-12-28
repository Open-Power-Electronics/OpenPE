const { boardRecords } = require('./pcb-records.cjs');
const { boardSource } = require('./board.cjs');
const { schematicFiles } = require('./schematic.cjs');
const { readPackageModels } = require('./models.cjs');
const { readRules, settingsFor } = require('./rules.cjs');

async function convert(stem, documents) {
  const stats = { sheets: 0, symbols: 0, pins: 0, wires: 0 };
  const notes = new Map();
  const warning = (message) => notes.set(message, (notes.get(message) || 0) + 1);
  const sheets = documents.filter((d) => d.kind === 'schdoc');
  const boards = documents.filter((d) => d.kind === 'pcbdoc');
  if (!sheets.length && !boards.length) throw new Error('No AD design documents found.');
  if (boards.length > 1)
    throw new Error(
      'Choose one PcbDoc and its SchDoc files together. A project can contain only one board.',
    );
  if (sheets.length > 31) throw new Error('Choose at most 31 sheets plus one board.');
  stats.sheets = sheets.length;
  const native = await import('../../server/generated/project-format.mjs');
  const ctx = {
    stem,
    stats,
    warning,
    symbols: new Map(),
    packages: new Map(),
    markers: [],
    profiles: [],
    planeEdges: [],
    missing: [],
    models: new Map(),
    pending: [],
    contour: native.copperFillContour,
    onWire: native.onWire,
  };
  const board = boards[0] && boardRecords(boards[0].bytes);
  const entry = stem + '.kicad_pro',
    settings = { meta: { filename: entry, version: 1 } };
  if (board) {
    ctx.rules = settingsFor(readRules(board.stream, board.rows), ctx, settings);
    ctx.byOwner = readPackageModels(board.stream, ctx);
    for (const profile of ctx.profiles) board.items.push(profile);
    for (const c of board.components) {
      const ref = c.SOURCEDESIGNATOR || c.DESIGNATOR;
      if (ref && c.PATTERN) ctx.packages.set(ref, c.PATTERN);
    }
  }
  const files = [
    { name: entry, source: JSON.stringify(settings, null, 2) + '\n' },
    ...schematicFiles(sheets, ctx),
  ];
  stats.noConnects = ctx.markers.filter((m) => m.mode === 'no_connect').length;
  if (board) files.push({ name: stem + '.kicad_pcb', source: boardSource(board, ctx) });
  const rules = ctx.rules?.report() ?? [];
  let bundle = { entry, files };
  if (new Set(files.map((f) => f.name.toLowerCase())).size !== files.length)
    throw new Error('Generated sheet name conflict.');
  if (board && sheets.length && stats.linked < stats.footprints)
    warning('Unmatched footprints remain board-only');
  if (ctx.pending.length) {
    const project = native.projectFromNativeFiles(bundle);
    const minimum = settings.board?.design_settings.rules.min_clearance ?? 0;
    const wanted = new Set(ctx.pending);
    try {
      const work = {
        ...project.pcb,
        zones: project.pcb.zones.map((zone) =>
          wanted.has(zone.id) ? { ...zone, fillEnabled: true } : zone,
        ),
      };
      const solved = native.fillCopperZones(work, minimum, { projectSource: files[0].source });
      // Do not replace cached AD copper with a recomputation. Only planes
      // without stored vertices need generated contours.
      const zones = solved.zones.map((zone, i) =>
        wanted.has(zone.id) ? zone : project.pcb.zones[i],
      );
      const count = zones.filter((z) => wanted.has(z.id) && z.filledPolygons?.length).length;
      if (count !== wanted.size)
        throw new Error('No filled contour returned for one or more copper zones.');
      const next = native.projectNativeFiles({ ...project, pcb: { ...project.pcb, zones } }, entry);
      const reread = native.projectFromNativeFiles(next);
      if (
        reread.pcb.zones.filter((z) => wanted.has(z.id) && z.filledPolygons?.length).length !==
        count
      )
        throw new Error('Copper did not survive native validation.');
      bundle = next;
      stats.refilled = count;
    } catch (error) {
      // The original AD boundaries remain intact, without a false fill flag.
      warning('Unfilled zones require review. ' + String(error.message).slice(0, 240));
    }
  }

  // Count what the editor actually admitted, including all child sheets.
  const accepted = native.projectFromNativeFiles(bundle);
  const pages = native.projectSchematicPages(accepted);
  const checks = [];
  function reconcile(label, input, output) {
    checks.push({ label, input, output });
    if (input !== output)
      throw new Error(`${label}: ${input} expected, ${output} read back. No project was written.`);
  }
  const sum = (list, f) => list.reduce((a, b) => a + f(b), 0);
  reconcile(
    'Symbol instances',
    stats.symbols,
    sum(pages, (p) => p.circuit.parts.length),
  );
  reconcile(
    'Wire segments',
    stats.wires,
    sum(pages, (p) => p.circuit.wires.length),
  );
  reconcile(
    'No-connect markers',
    stats.noConnects,
    sum(pages, (p) => p.circuit.noConnects?.length || 0),
  );
  if (board) {
    const pcb = accepted.pcb,
      fp = pcb.footprints;
    const count = (kind) => board.items.filter((t) => t.kind === kind).length;
    reconcile('Nets', board.nets.length, pcb.nets.length);
    reconcile(
      'Footprints including free pad carriers',
      board.components.length +
        board.items.filter((t) => t.kind === 'pad' && t.owner == null).length,
      fp.length,
    );
    reconcile(
      'Pads',
      count('pad'),
      sum(fp, (f) => f.pads.length),
    );
    reconcile('Vias', count('via'), pcb.vias.length);
    reconcile('Routed segments and arcs', stats.tracks, pcb.tracks.length);
    reconcile(
      'STEP assignments',
      stats.assigned,
      sum(fp, (f) => f.models?.length || 0),
    );
    for (const f of fp)
      for (const m of f.models ?? []) {
        const hash = m.path
          .split('/')
          .at(-1)
          .replace(/\.step$/i, '');
        if (!ctx.models.has(hash)) throw new Error('Missing Altium model attachment.');
      }
    stats.linked = fp.filter((f) => f.symbolId).length;
    stats.filledZones = pcb.zones.filter((z) => z.filledPolygons?.length).length;
    if (stats.filledZones < stats.zones)
      warning('Some copper zones have no saved fill; verify the original and refill');
  }
  const warnings = Array.from(notes, ([msg, count]) =>
    count > 1 ? msg + ' (' + count + ')' : msg,
  );
  const report = {
    version: 1,
    entry,
    stats,
    checks,
    warnings,
    noERC: ctx.markers,
    rules,
    classes: board?.classes ?? [],
    layerStack: ctx.stack,
    planeBoundaryStrokes: ctx.planeEdges,
    unresolvedModels: ctx.missing.map((m) => ({
      ...m,
      reference: board?.components[m.owner]?.SOURCEDESIGNATOR,
    })),
  };
  return { bundle, stats, warnings, report, models: ctx.models };
}
module.exports = { convert };
