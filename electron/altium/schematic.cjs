const { createHash, randomUUID } = require('node:crypto');
const { schematicRecords, number: n, quote: q, uuid, yes } = require('./records.cjs');
const xy = (x, y) => n(+x.toFixed(4)) + ' ' + n(+y.toFixed(4));
const effects = '(effects (font (size 1.27 1.27)) (justify left bottom))';
const prop = (key, value, at, hidden) =>
  `(property ${q(key)} ${q(value)} (at ${at} 0) ${hidden ? '(hide yes)' : effects})`;
const measure = (r, k) => (+(r[k] || 0) * 100000 + Number(r[k + '_FRAC'] || 0)) * 0.00000254;
const position = (r) => [measure(r, 'LOCATION.X'), measure(r, 'LOCATION.Y')];
const direction = [
  [1, 0],
  [0, 1],
  [-1, 0],
  [0, -1],
];
const electrical = [
  'input',
  'bidirectional',
  'output',
  'open_collector',
  'passive',
  'tri_state',
  'open_emitter',
  'power_in',
];
const turn = (x, y, steps) => {
  const [cos, sin] = direction[steps & 3];
  return [x * cos - y * sin, x * sin + y * cos];
};
function points(r) {
  const size = +r.LOCATIONCOUNT;
  if (!Number.isInteger(size) || size < 2 || size > 4096)
    throw new Error('Invalid AD line point count.');
  return Array.from({ length: size }, (_, i) => [
    measure(r, 'X' + (i + 1)),
    measure(r, 'Y' + (i + 1)),
  ]);
}
function line(r, map, sheet) {
  let p;
  if (r.RECORD === '6' || r.RECORD === '7') p = points(r);
  else if (['10', '13', '14'].includes(r.RECORD)) {
    const [x, y] = position(r),
      a = measure(r, 'CORNER.X'),
      b = measure(r, 'CORNER.Y');
    p =
      r.RECORD === '13'
        ? [
            [x, y],
            [a, b],
          ]
        : [
            [x, y],
            [a, y],
            [a, b],
            [x, b],
            [x, y],
          ];
  } else if (['8', '11', '12'].includes(r.RECORD)) {
    const [x, y] = position(r),
      rx = measure(r, 'RADIUS'),
      ry = measure(r, 'SECONDARYRADIUS') || rx;
    const a = +(r.STARTANGLE || 0),
      sweep = (+(r.ENDANGLE || 360) - a + 360) % 360 || 360;
    const segments = Math.ceil(sweep / 10);
    p = Array.from({ length: segments + 1 }, (_, i) => {
      const t = ((a + (sweep * i) / segments) * Math.PI) / 180;
      return [x + rx * Math.cos(t), y + ry * Math.sin(t)];
    });
  } else return '';
  const width = [0.15, 0.254, 0.508, 0.762][+r.LINEWIDTH] ?? 0.15;
  const fill = !sheet && yes(r.ISSOLID) ? 'outline' : 'none';
  return `(polyline (pts ${p.map(([x, y]) => '(xy ' + map(x, y) + ')').join(' ')}) (stroke (width ${width}) (type default)) (fill (type ${fill})) ${sheet ? uuid() : ''})`;
}
function symbolUnit(r, children, unit) {
  // Altium stores each placed pin's body end in absolute sheet coordinates.
  // Its connection is one pin length further out, in the absolute pin direction.
  const [cx, cy] = position(r),
    angle = +(r.ORIENTATION || 0) & 3;
  const local = (x, y) => xy(...turn(x - cx, y - cy, -angle));
  const graphics = [],
    pins = [];
  for (const part of children) {
    if (
      (+part.OWNERPARTID > 0 && +part.OWNERPARTID !== unit) ||
      +(part.OWNERPARTDISPLAYMODE || 0) !== +(r.DISPLAYMODE || 0)
    )
      continue;
    if (part.RECORD === '2') {
      const bits = +part.PINCONGLOMERATE || 0,
        orient = bits & 3,
        [dx, dy] = direction[orient];
      const [x, y] = position(part),
        length = measure(part, 'PINLENGTH'),
        num = part.DESIGNATOR || '';
      const endpoint = local(x + length * dx, y + length * dy);
      const type = electrical[+(part.ELECTRICAL || 0)] ?? 'unspecified';
      graphics.push(`(pin ${type} line (at ${endpoint} ${((orient + 2 - angle) & 3) * 90}) (length ${n(length)}) ${bits & 4 ? '(hide yes)' : ''}
       (name ${q(part.NAME || '~')} (effects (font (size 1 1)))) (number ${q(num)} (effects (font (size 1 1)))))`);
      pins.push({ num, bits });
    } else if (part.RECORD === '4' && part.TEXT && !yes(part.ISHIDDEN)) {
      graphics.push(`(text ${q(part.TEXT)} (at ${local(...position(part))} 0) ${effects})`);
    } else graphics.push(line(part, local, false));
  }
  return {
    angle,
    pins,
    source: graphics.filter(Boolean).join('\n'),
  };
}
function sheetSource(sheet, ctx) {
  const { stats, symbols, warning } = ctx;
  const records = schematicRecords(sheet.bytes);
  const owned = new Map();
  const pinEnds = new Map(),
    wired = new Set();
  const marks = [];
  let top = 0;
  for (const [index, r] of records.entries()) {
    r._index = index;
    if (r.OWNERINDEX != null) {
      const k = +r.OWNERINDEX;
      if (!owned.has(k)) owned.set(k, []);
      owned.get(k).push(r);
    }
    top = Math.max(top, measure(r, 'LOCATION.Y'));
  }
  // Only the page origin changes. Page geometry stays at AD scale.
  const at = (x, y) => xy(x, top + 10 - y);
  const parts = new Map(),
    objects = [],
    libs = [];
  for (const [i, r] of records.entries()) {
    const loc = at(...position(r));
    if (r.RECORD === '1') {
      const items = owned.get(i) || [];
      const designator = items.find((c) => c.RECORD === '34');
      let ref = designator?.TEXT;
      if (!ref || ref.includes('?')) {
        warning('Unannotated components assigned temporary AD references');
        ref = 'AD_UNASSIGNED_' + (stats.symbols + 1);
      }
      const unit = +(r.CURRENTPARTID || 1);
      if (!Number.isInteger(unit) || unit < 1 || unit > 100)
        throw new Error('Invalid symbol unit: ' + ref);
      const value = items.find((c) => c.RECORD === '41' && c.NAME?.toLowerCase() === 'comment');
      const text = value?.TEXT || r.LIBREFERENCE || ref;
      if (!parts.has(ref)) parts.set(ref, { name: r.LIBREFERENCE, units: new Map(), text });
      const group = parts.get(ref);
      if (group.name !== r.LIBREFERENCE || group.text !== text || group.units.has(unit))
        throw new Error('Conflicting or repeated Altium reference: ' + ref);
      const id = randomUUID(),
        body = symbolUnit(r, items, unit);
      group.units.set(unit, body);

      const implementations = items
        .filter((x) => x.RECORD === '44')
        .flatMap((x) => owned.get(x._index) || []);
      const model = implementations.find((x) => x.MODELTYPE === 'PCBLIB' && yes(x.ISCURRENT));
      const footprint = ctx.packages.get(ref) || model?.MODELNAME;
      const fields = [
        prop(
          'Reference',
          ref,
          designator ? at(...position(designator)) : loc,
          yes(designator?.ISHIDDEN),
        ),
        prop('Value', text, value ? at(...position(value)) : loc, yes(value?.ISHIDDEN)),
      ];
      if (footprint) fields.push(prop('Footprint', 'AD:' + footprint, loc, true));
      if (model) fields.push(prop('AD Library', r.LIBREFERENCE || '', loc, true));
      const fieldNames = new Set([
        'reference',
        'value',
        'footprint',
        'ad library',
        'comment',
        'designator',
      ]);
      for (const field of items) {
        const key = field.NAME?.toLowerCase();
        if (field.RECORD !== '41' || !key || fieldNames.has(key) || !field.TEXT) continue;
        fieldNames.add(key);
        fields.push(prop(field.NAME, field.TEXT, at(...position(field)), yes(field.ISHIDDEN)));
      }
      ctx.parameters.set(
        ref,
        Object.fromEntries(
          items
            .filter(
              (p) =>
                p.RECORD === '41' &&
                p.NAME &&
                p.TEXT != null &&
                p.NAME.length < 120 &&
                p.TEXT.length <= 512,
            )
            .map((p) => [p.NAME.toLowerCase(), p.TEXT]),
        ),
      );
      body.instance = (
        localName,
      ) => `(symbol (lib_id ${q('AD:' + localName)}) (at ${loc} ${body.angle * 90}) (unit ${unit}) (in_bom yes) (on_board yes) (dnp no) ${uuid(id)}
       ${fields.join('\n')} ${body.pins.map(({ num }) => `(pin ${q(num)} ${uuid()})`).join(' ')}
       (instances (project ${q(ctx.stem)} (path ${q(sheet.path)} (reference ${q(ref)}) (unit ${unit})))))`;
      if (!group.registered && symbols.has(ref))
        throw new Error('Duplicate Altium reference across sheets: ' + ref);
      group.registered = true;
      if (!symbols.has(ref) || unit === 1) symbols.set(ref, sheet.path + '/' + id);
      stats.symbols++;
      stats.pins += body.pins.length;
    } else if (r.RECORD === '2') {
      const owner = records[+r.OWNERINDEX];
      if (
        owner?.RECORD !== '1' ||
        (+r.OWNERPARTID > 0 && +r.OWNERPARTID !== +(owner.CURRENTPARTID || 1))
      )
        continue;
      const [x, y] = position(r),
        [dx, dy] = direction[(+r.PINCONGLOMERATE || 0) & 3],
        length = measure(r, 'PINLENGTH');
      const end = at(x + dx * length, y + dy * length);
      pinEnds.set(end, (pinEnds.get(end) || 0) + 1);
    } else if (r.RECORD === '27') {
      const path = points(r).map((p) => at(...p));
      for (const point of path) wired.add(point);
      for (let j = 1; j < path.length; j++)
        if (path[j - 1] !== path[j]) {
          objects.push(
            `(wire (pts (xy ${path[j - 1]}) (xy ${path[j]})) (stroke (width 0) (type default)) ${uuid()})`,
          );
          stats.wires++;
        }
    } else if (r.RECORD === '29') {
      objects.push(`(junction (at ${loc}) (diameter 0) (color 0 0 0 0) ${uuid()})`);
    } else if (['17', '18', '25'].includes(r.RECORD)) {
      const label = r.RECORD === '18' ? r.NAME : r.TEXT;
      if (!label) throw new Error('Missing AD net label or port name.');
      wired.add(loc);
      const global = r.RECORD !== '25';
      objects.push(
        `(${global ? 'global_label' : 'label'} ${q(label)} ${global ? '(shape bidirectional)' : ''} (at ${loc} ${(+r.ORIENTATION & 3) * 90}) ${effects} ${uuid()})`,
      );
      if (r.RECORD === '18') warning('Ports mapped to global labels; verify port endpoints');
    } else if (['15', '16', '26', '37'].includes(r.RECORD)) {
      throw new Error('Hierarchy blocks and buses require manual conversion in this version.');
    } else if (r.RECORD === '22') {
      marks.push({ loc, r });
    } else if (
      r.OWNERINDEX == null ||
      +r.OWNERINDEX < 0 ||
      records[+r.OWNERINDEX]?.RECORD === '39'
    ) {
      if (['4', '28'].includes(r.RECORD) && r.TEXT && !yes(r.ISHIDDEN)) {
        objects.push(`(text ${q(r.TEXT)} (at ${loc} 0) ${effects} ${uuid()})`);
      } else objects.push(line(r, at, true));
    }
  }
  for (const { loc, r } of marks) {
    const active = r.ISACTIVE === undefined || yes(r.ISACTIVE);
    // A no-connect and a rule waiver only agree on an otherwise unused pin.
    const isolated = active && yes(r.SUPPRESSALL) && pinEnds.get(loc) === 1 && !wired.has(loc);
    if (isolated) objects.push(`(no_connect (at ${loc}) ${uuid()})`);
    else if (active) {
      objects.push(`(text "AD No ERC" (at ${loc} 0) ${effects} ${uuid()})`);
      warning('Non-isolated No ERC markers are annotations, not electrical exemptions');
    }
    ctx.markers.push({
      sheet: sheet.name,
      at: loc,
      mode: isolated ? 'no_connect' : active ? 'annotation' : 'inactive',
      record: r,
    });
  }
  if (!objects.some(Boolean)) throw new Error('No supported schematic content found.');
  const definitions = new Set();
  for (const [ref, group] of parts) {
    const units = [...group.units.entries()].sort(([a], [b]) => a - b);
    const key = JSON.stringify([group.name, units.map(([unit, b]) => [unit, b.source, b.pins])]);
    const localName =
      (group.name || 'Symbol').replace(/[:\s/"\\]/g, '_') +
      '_' +
      createHash('sha256').update(key).digest('hex').slice(0, 16);
    for (const [, body] of units) objects.push(body.instance(localName));
    if (definitions.has(localName)) continue;
    definitions.add(localName);
    const bodies = Array.from(group.units.values()),
      pins = bodies.flatMap((u) => u.pins);
    libs.push(`(symbol ${q('AD:' + localName)} (pin_names (offset 0.7) ${pins.some((p) => p.bits & 8) ? '' : '(hide yes)'}) ${pins.some((p) => p.bits & 16) ? '' : '(pin_numbers (hide yes))'}
    (in_bom yes) (on_board yes) ${prop('Reference', ref.replace(/\d+$/, '') || 'U', '0 0', false)}
    ${prop('Value', group.name || group.text, '0 0', false)} ${units.map(([unit, u]) => `(symbol ${q(localName + '_' + unit + '_1')} ${u.source})`).join('\n')})`);
  }
  return `(kicad_sch (version 20260306) (generator "openpe") ${uuid(sheet.id)} (title_block (title ${q(sheet.name)}))
   (lib_symbols ${libs.join('\n')}) ${objects.filter(Boolean).join('\n')} (sheet_instances (path "/" (page "${sheet.page}"))))\n`;
}
function schematicFiles(sources, ctx) {
  if (!sources.length) return [];
  const root = randomUUID();
  if (sources.length === 1)
    return [
      {
        name: ctx.stem + '.kicad_sch',
        source: sheetSource({ ...sources[0], id: root, path: '/' + root, page: 1 }, ctx),
      },
    ];
  const sheets = [],
    files = [];
  for (const [i, source] of sources.entries()) {
    const block = randomUUID(),
      file = ctx.stem + '-Sheet' + (i + 1) + '.kicad_sch',
      x = 20 + (i % 3) * 85,
      y = 20 + Math.floor(i / 3) * 45;
    const path = '/' + root + '/' + block;
    const text = sheetSource({ ...source, id: randomUUID(), path, page: i + 2 }, ctx);
    files.push({ name: file, source: text });
    sheets.push(`(sheet (at ${xy(x, y)}) (size 70 30) (stroke (width 0) (type solid)) (fill (color 0 0 0 0)) ${uuid(block)}
   ${prop('Sheetname', source.name, xy(x, y - 2), false)} ${prop('Sheetfile', file, xy(x, y + 32), false)}
   (instances (project ${q(ctx.stem)} (path ${q('/' + root)} (page "${i + 2}")))))`);
  }
  files.unshift({
    name: ctx.stem + '.kicad_sch',
    source: `(kicad_sch (version 20260306) (generator "openpe") ${uuid(root)} (lib_symbols) ${sheets.join('\n')} (sheet_instances (path "/" (page "1"))))\n`,
  });
  return files;
}
module.exports = { schematicFiles };
