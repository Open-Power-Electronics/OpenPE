const { layer, mm, vertices } = require('./pcb-records.cjs');
const { number: n, xy, quote: q, uuid, yes } = require('./records.cjs');
const rad = Math.PI / 180;
const sides = ['F.SilkS', 'B.SilkS', 'F.Paste', 'B.Paste', 'F.Mask', 'B.Mask'];
const aux = [
  'F.Mask',
  'B.Mask',
  'F.SilkS',
  'B.SilkS',
  'F.Adhes',
  'B.Adhes',
  'F.Paste',
  'B.Paste',
  'Dwgs.User',
  'Cmts.User',
  'Eco1.User',
  'Eco2.User',
  'Edge.Cuts',
  'Margin',
  'B.CrtYd',
  'F.CrtYd',
  'B.Fab',
  'F.Fab',
];
function stack(board) {
  const ids = [1];
  while (ids.at(-1) !== 32) {
    const next = Number(board['LAYER' + ids.at(-1) + 'NEXT'] ?? 32);
    if (
      ids.includes(next) ||
      ids.length >= 32 ||
      !((next >= 2 && next <= 32) || (next >= 39 && next <= 54))
    )
      throw new Error('Invalid Altium copper stack.');
    ids.push(next);
  }
  if (ids.length % 2) throw new Error('OpenPE requires an even copper stack.');
  const layers = new Map(
    ids.map((id, i) => [id, i === 0 ? 'F.Cu' : id === 32 ? 'B.Cu' : 'In' + i + '.Cu']),
  );
  const table = ids.map(
    (id, i) =>
      `(${id === 1 ? 0 : id === 32 ? 2 : 2 * i + 2} ${q(layers.get(id))} ${id >= 39 ? 'power' : 'signal'})`,
  );
  aux.forEach((name, i) => table.push(`(${i * 2 + 1} ${q(name)} user)`));
  for (let i = 1; i <= 16; i++) table.push(`(${37 + i * 2} "User.${i}" user)`);
  function name(id) {
    if (layers.has(id)) return layers.get(id);
    if (id >= 33 && id <= 38) return sides[id - 33];
    if (id >= 57 && id <= 72) return 'User.' + (id - 56);
    if (id === 56) return 'Margin';
    if ((id > 0 && id <= 32) || (id >= 39 && id <= 54))
      throw new Error('Copper layer missing from Altium stack.');
    return 'Dwgs.User';
  }
  return { layers, table, name };
}
function rotate(x, y, angle) {
  const a = angle * rad;
  return [x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a)];
}
const pts = (points, transform) =>
  '(pts ' + points.map((p) => '(xy ' + transform(...p) + ')').join(' ') + ')';
const stroke = (width) => `(stroke (width ${n(width)}) (type solid))`;
const lock = (item) => (item.locked ? '(locked yes)' : '');
function arcPoints(x, y, r, a, b) {
  const sweep = (b - a + 360) % 360 || 360;
  return [a, a + sweep / 2, a + sweep].map((t) => [
    x + r * Math.cos(t * rad),
    y + r * Math.sin(t * rad),
  ]);
}

function boardSource(data, ctx) {
  const { warning, stats, symbols } = ctx;
  const { board, components, nets, items, polygons } = data;
  const outline = vertices(board);
  if (outline.length < 3) throw new Error('PcbDoc requires a closed board outline.');
  const { layers, table, name } = stack(board);
  const bounds = [0, 1].map((j) => {
    const z = outline.map((p) => p[j]);
    return [Math.min(...z), Math.max(...z)];
  });
  const at = (x, y) => xy(x - bounds[0][0] + 20, bounds[1][1] - y + 20);
  const widths = [...layers.keys()].map((id) => board['LAYER' + id + 'COPTHICK']);
  const gaps = [...layers.keys()].slice(0, -1).map((id) => board['LAYER' + id + 'DIELHEIGHT']);
  const thickness = [...widths, ...gaps].every(Boolean)
    ? [...widths, ...gaps].reduce((s, v) => s + mm(v), 0)
    : null;
  if (!thickness) warning('Stack thickness unavailable; KiCad default applies');
  const lines = [
    '(kicad_pcb (version 20260206) (generator "openpe")',
    thickness ? `(general (thickness ${n(thickness)}))` : '',
    `(layers ${table.join(' ')}) (setup (pad_to_mask_clearance 0))`,
  ];
  const netNames = new Map();
  nets.forEach((r, i) => {
    if (!r.NAME || netNames.has(+(r.ID ?? i))) throw new Error('Invalid Altium net record.');
    netNames.set(+(r.ID ?? i), r.NAME);
    lines.push(`(net ${i + 1} ${q(r.NAME)})`);
  });
  if (new Set(netNames.values()).size !== netNames.size)
    throw new Error('Duplicate AD net names would merge distinct nets.');
  function net(k) {
    if (k == null || k === 65535 || k === -1) return '';
    if (!netNames.has(k)) throw new Error('Invalid net reference ' + k + '.');
    return `(net ${q(netNames.get(k))})`;
  }
  for (let i = 0; i < outline.length; i++) {
    const start = outline[i],
      end = outline[(i + 1) % outline.length];
    let mid = '';
    if (+board['KIND' + i] === 1) {
      const p = arcPoints(
        mm(board['CX' + i]),
        mm(board['CY' + i]),
        mm(board['R' + i]),
        +board['SA' + i],
        +board['EA' + i],
      )[1];
      mid = '(mid ' + at(...p) + ')';
    }
    lines.push(
      `(gr_${mid ? 'arc' : 'line'} (start ${at(...start)}) ${mid} (end ${at(...end)}) ${stroke(0.05)} (layer "Edge.Cuts") ${uuid()})`,
    );
  }
  Object.assign(stats, {
    layers: layers.size,
    nets: nets.length,
    footprints: components.length,
    pads: 0,
    tracks: 0,
    vias: 0,
    zones: 0,
    linked: 0,
  });
  const owners = new Map(components.map((c, i) => [+(c.ID ?? i), { c, parts: [] }]));
  if (owners.size !== components.length) throw new Error('Duplicate AD component ID.');
  function zone(points, id, k, priority = 0) {
    if (!layers.has(id) || points.length < 3) throw new Error('Unsupported AD copper polygon.');
    const connection = net(k);
    lines.push(`(zone ${connection} (layer ${q(name(id))}) ${uuid()} (hatch edge 0.5) (priority ${n(priority)})
   (connect_pads (clearance 0.2)) (min_thickness 0.2) (fill (thermal_gap 0.3) (thermal_bridge_width 0.3))
   (polygon ${pts(points, at)}))`);
    stats.zones++;
  }
  for (const r of polygons) {
    if (yes(r.SHELVED)) {
      warning('Shelved polygons omitted');
      continue;
    }
    if (Object.keys(r).some((k) => /^KIND\d+$/.test(k) && +r[k] === 1))
      warning('Curved pour edges use chords');
    zone(vertices(r), layer(r.LAYER), r.NET == null ? null : +r.NET, +(r.POURINDEX || 0));
  }
  function graphic(t, local, fp) {
    const prefix = fp ? 'fp' : 'gr',
      l = name(t.layer);
    const routing = !fp && layers.has(t.layer);
    const meta = `(layer ${q(l)}) ${lock(t)} ${uuid()}`;
    if (t.kind === 'track' || t.kind === 'arc') {
      if (t.kind === 'arc' && (t.b - t.a) % 360 === 0) {
        const m = t.a + 180;
        return [
          graphic({ ...t, b: m }, local, fp),
          graphic({ ...t, a: m, b: t.a + 360 }, local, fp),
        ].join('\n');
      }
      const arc = t.kind === 'arc',
        [start, mid, end] = arc ? arcPoints(t.x, t.y, t.radius, t.a, t.b) : [t.start, null, t.end];
      const a = local(...start),
        b = local(...end);
      if (a === b) {
        warning('Zero-length strokes omitted');
        return '';
      }
      const path = `(start ${a}) ${mid ? '(mid ' + local(...mid) + ')' : ''} (end ${b})`;
      if (routing) {
        stats.tracks++;
        return `(${arc ? 'arc' : 'segment'} ${path} (width ${n(t.width)}) ${meta} ${net(t.net)})`;
      }
      return `(${prefix}_${arc ? 'arc' : 'line'} ${path} ${stroke(t.width)} ${meta})`;
    }
    if (t.kind === 'region' || t.kind === 'fill') {
      if (t.holes || t.keepout || t.regionKind || t.cutout) {
        warning('Complex regions and cutouts omitted');
        return '';
      }
      let poly = t.points;
      if (t.kind === 'fill') {
        const [x, y] = t.start,
          [u, v] = t.end,
          cx = (x + u) / 2,
          cy = (y + v) / 2;
        poly = [
          [x, y],
          [x, v],
          [u, v],
          [u, y],
        ].map(([a, b]) => {
          const [dx, dy] = rotate(a - cx, b - cy, t.rotation);
          return [dx + cx, dy + cy];
        });
      }
      if (poly.length < 3) {
        warning('Degenerate regions omitted');
        return '';
      }
      if (routing && t.net !== null) {
        zone(poly, t.layer, t.net);
        return '';
      }
      return `(${prefix}_poly ${pts(poly, local)} ${stroke(0)} (fill yes) ${meta})`;
    }
    if (t.kind === 'text' && t.text && t.height > 0) {
      const size = n(t.height * 0.75);
      return `(${prefix}_text ${fp ? 'user ' : ''}${q(t.text)} (at ${local(t.x, t.y)} ${n(t.rotation)}) ${meta} (effects (font (size ${size} ${size}) (thickness ${n(t.width || t.height / 8)})) (justify left bottom${t.mirror ? ' mirror' : ''})))`;
    }
    return '';
  }
  function pad(p, local) {
    const side = p.layer === 32 ? 'B' : 'F';
    const hole = p.drill > 0;
    if (hole && !p.sx && !p.sy && p.net != null)
      throw new Error('Cannot import connected zero-size pads.');
    const type = hole ? (p.plated && p.sx && p.sy ? 'thru_hole' : 'np_thru_hole') : 'smd';
    const sx = p.sx || p.drill,
      sy = p.sy || p.drill;
    const shape =
      p.shape === 1 ? (sx === sy ? 'circle' : 'oval') : p.shape === 9 ? 'roundrect' : 'rect';
    if (![1, 2, 9].includes(p.shape)) warning('Nonstandard pad shapes simplified');
    if (!p.sx || !p.sy) warning('Zero-size lands imported as non-plated holes');
    if (!hole && ![1, 32].includes(p.layer)) throw new Error('Unsupported internal AD land.');
    const span = hole ? '"*.Cu" "*.Mask"' : `"${side}.Cu" "${side}.Paste" "${side}.Mask"`;
    const drill = p.slot
      ? `oval ${Math.abs(p.slotAngle % 180) === 90 ? xy(p.drill, p.slot) : xy(p.slot, p.drill)}`
      : n(p.drill);
    stats.pads++;
    return `(pad ${q(p.name)} ${type} ${shape} (at ${local(p.x, p.y)} ${n(p.rotation)}) (size ${xy(sx, sy)})
    ${hole ? '(drill ' + drill + ')' : ''} (layers ${span}) ${shape === 'roundrect' ? '(roundrect_rratio ' + n(p.ratio ?? 0.25) + ')' : ''} ${net(p.net)} ${uuid()})`;
  }
  for (const t of items) {
    if (t.polygon != null) continue; // cached AD pour fragments, never duplicate as routes
    if (t.owner !== null) {
      const owner = owners.get(t.owner);
      if (!owner) throw new Error('Unknown PcbDoc component index ' + t.owner + '.');
      owner.parts.push(t);
    } else if (t.kind === 'via') {
      if (!layers.has(t.from) || !layers.has(t.to)) throw new Error('Invalid AD via span.');
      const blind = t.from !== 1 || t.to !== 32;
      lines.push(
        `(via ${blind ? 'blind' : ''} (at ${at(t.x, t.y)}) (size ${n(t.diameter)}) (drill ${n(t.drill)}) (layers ${q(name(t.from))} ${q(name(t.to))}) ${net(t.net)} ${lock(t)} ${uuid()})`,
      );
      stats.vias++;
    } else if (t.kind === 'pad') {
      lines.push(
        `(footprint "AD:FreePad" (layer ${q(t.layer === 32 ? 'B.Cu' : 'F.Cu')}) (at ${at(t.x, t.y)}) ${uuid()} (attr board_only exclude_from_pos_files exclude_from_bom) ${pad(t, () => '0 0')})`,
      );
    } else lines.push(graphic(t, at, false));
  }
  for (const { c, parts } of owners.values()) {
    const back = layer(c.LAYER) === 32,
      side = back ? 'B' : 'F',
      cx = mm(c.X),
      cy = mm(c.Y),
      r = +(c.ROTATION || 0);
    const local = (x, y) => xy(...rotate(x - cx, cy - y, r));
    const designator = parts.find((t) => t.designator),
      comment = parts.find((t) => t.comment);
    const ref = c.SOURCEDESIGNATOR || c.DESIGNATOR || designator?.text || '';
    const symbol = symbols.get(ref);
    if (symbol) stats.linked++;
    const prop = (key, value, t, visible) => {
      const size = n(t?.height ? t.height * 0.75 : 1);
      return `(property ${q(key)} ${q(value)} (at ${t ? local(t.x, t.y) : '0 0'} ${n(t?.rotation ?? r)}) (layer "${side}.SilkS") ${visible ? '' : '(hide yes)'} (effects (font (size ${size} ${size}) (thickness ${n(t?.width || 0.15)})) (justify left bottom${back ? ' mirror' : ''})) ${uuid()})`;
    };
    lines.push(`(footprint ${q('AD:' + (c.PATTERN || 'Unspecified'))} (layer "${side}.Cu") ${uuid()} (at ${at(cx, cy)} ${n(r)}) ${yes(c.LOCKED) ? '(locked yes)' : ''}
    ${symbol ? '(path ' + q(symbol) + ')' : ''} ${prop('Reference', ref, designator, yes(c.NAMEON))} ${prop('Value', comment?.text || c.COMMENT || '', comment, yes(c.COMMENTON))}`);
    for (const t of parts) {
      if (t.designator || t.comment) continue;
      lines.push(t.kind === 'pad' ? pad(t, local) : graphic(t, local, true));
    }
    lines.push(')');
  }
  if (stats.zones)
    warning('Copper zones are unfilled outlines with default clearances. Review and refill');
  if (!stats.pads && !stats.tracks && !stats.vias && !components.length && !polygons.length)
    warning('No components or routing found');
  return lines.join('\n') + ')\n';
}
module.exports = { boardSource };
