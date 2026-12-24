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
  const native = await import('../../server/project-format.mjs');
  const ctx = {
    stem,
    stats,
    warning,
    symbols: new Map(),
    packages: new Map(),
    markers: [],
    heights: new Map(),
    parameters: new Map(),
    ad: { components: {}, testpoints: {}, polygons: {}, classes: {}, layerNames: {}, pairs: [] },
    profiles: [],
    planeEdges: [],
    missing: [],
    models: new Map(),
    pending: [],
    contour: native.copperFillContour,
  };
  const board = boards[0] && boardRecords(boards[0].bytes, warning);
  const entry = stem + '.kicad_pro',
    settings = { meta: { filename: entry, version: 1 } };
  if (board) {
    ctx.ad.units =
      board.board.DISPLAYUNIT === '1' || /^mm$/i.test(board.board.UNITS) ? 'mm' : 'mil';
    ctx.ad.parameters = {};
    ctx.ad.differentialPairs = {};
    ctx.ad.layerLabels = {};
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
  if (board && rules.length) {
    const config = settings.net_settings?.classes?.[0] ?? {};
    ctx.ad.via = {
      diameter: config.via_diameter ?? 0.8,
      drill: config.via_drill ?? 0.4,
      width: config.track_width ?? 0.4,
      gap: config.clearance ?? 0.25,
    };
    for (const group of board.classes) {
      const domain = { 0: 'net', 1: 'component', 2: 'pad', 4: 'layer', 6: 'pair' }[group.KIND];
      if (!domain || !group.NAME) continue;
      ctx.ad.classes[domain + ':' + group.NAME.toLowerCase()] = Object.entries(group)
        .filter(([k]) => /^M\d+$/.test(k))
        .map(([, name]) => name.toLowerCase());
    }
    for (const pair of board.differentialPairs) {
      if (!pair.NAME) continue;
      for (const k of ['POSITIVENETNAME', 'NEGATIVENETNAME', 'POSITIVENET', 'NEGATIVENET']) {
        const id = pair[k];
        if (id == null) continue;
        const net = /^\d+$/.test(id) ? board.nets[+id]?.NAME : id;
        if (net) ctx.ad.differentialPairs[net.toLowerCase()] = pair.NAME;
      }
    }
    // Only rule-referenced parameters are needed by layout workers.
    const parameterKeys = new Set(
      rules.flatMap(({ rule }) =>
        [rule.SCOPE1EXPRESSION, rule.SCOPE2EXPRESSION].flatMap((text) =>
          Array.from(
            (text || '').matchAll(
              /(?:HasParameter|GetParameter|Parameter)\s*\(\s*['"]([^'"]+)['"]/gi,
            ),
            (match) => match[1].toLowerCase(),
          ),
        ),
      ),
    );
    for (const [id, values] of Object.entries(ctx.ad.parameters)) {
      for (const name of Object.keys(values)) if (!parameterKeys.has(name)) delete values[name];
      if (!Object.keys(values).length) delete ctx.ad.parameters[id];
    }
    const compiled = native.compileAltiumRules(
      rules.map(({ rule }) => rule),
      ctx.ad,
    );
    if (compiled.encoded) {
      settings.text_variables = { ...settings.text_variables, [native.AD_KEY]: compiled.encoded };
      files[0].source = JSON.stringify(settings, null, 2) + '\n';
    }
    for (const { index, handler } of compiled.matches)
      rules[index].mapped.push({ field: 'RULEKIND', to: handler });
    for (const msg of compiled.warnings) warning(msg);
    stats.mappedRules = rules.filter((x) => x.mapped.length).length;
    stats.runtimeRules = compiled.matches.length;
  }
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
