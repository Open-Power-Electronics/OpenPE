const { layer, mm, vertices, curvedVertices } = require('./pcb-records.cjs');
const { number: n, xy, quote: q, uuid, yes } = require('./records.cjs');
const { modelAssignment } = require('./models.cjs');
const { randomUUID } = require('node:crypto');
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
  const stackup = [];
  for (const [index, id] of ids.entries()) {
    const read = (key) => board['LAYER' + id + key];
    if (!read('COPTHICK') || (id !== 32 && !read('DIELHEIGHT'))) {
      stackup.length = 0;
      break;
    }
    stackup.push(`(layer ${q(name(id))} (type "copper") (thickness ${n(mm(read('COPTHICK')))}))`);
    if (id === 32) continue;
    const material = read('DIELMATERIAL');
    const kind = read('DIELTYPE') === '2' ? 'prepreg' : 'core';
    const attr = [`(type ${q(kind)})`, `(thickness ${n(mm(read('DIELHEIGHT')))})`];
    if (material) attr.push(`(material ${q(material)})`);
    if (+read('DIELCONST') > 0) attr.push(`(epsilon_r ${n(read('DIELCONST'))})`);
    const loss = board['V9_STACK_LAYER' + (index * 2 + 4) + '_DIELLOSSTANGENT'];
    if (
      loss !== undefined &&
      board['V9_STACK_LAYER' + (index * 2 + 4) + '_DIELHEIGHT'] === read('DIELHEIGHT')
    )
      attr.push(`(loss_tangent ${n(loss)})`);
    stackup.push(`(layer "dielectric ${index + 1}" ${attr.join(' ')})`);
  }
  return {
    layers,
    table,
    name,
    stackup: stackup.length ? '(stackup ' + stackup.join(' ') + ')' : '',
  };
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
  const { layers, table, name, stackup } = stack(board);
  ctx.stack = Array.from(layers, ([id, layer]) => ({
    id,
    layer,
    name: board['LAYER' + id + 'NAME'],
    copper: board['LAYER' + id + 'COPTHICK'],
    dielectric: id === 32 ? undefined : board['LAYER' + id + 'DIELHEIGHT'],
  }));
  for (const [id, value] of layers)
    ctx.ad.layerLabels[value] = board['LAYER' + id + 'NAME'] || ctx.ad.layerNames[value];
  const bounds = [0, 1].map((j) => {
    const z = outline.map((p) => p[j]);
    return [Math.min(...z), Math.max(...z)];
  });
  const at = (x, y) => xy(x - bounds[0][0] + 20, bounds[1][1] - y + 20);
  const [ox, oy] = at(mm(board.ORIGINX), mm(board.ORIGINY)).split(' ').map(Number);
  ctx.ad.origin = { x: ox, y: oy };
  for (const [id, layerName] of layers)
    ctx.ad.layerNames[layerName] =
      id === 1 ? 'TOP' : id === 32 ? 'BOTTOM' : id >= 39 ? 'PLANE' + (id - 38) : 'MID' + (id - 1);
  for (const key of Object.keys(board)) {
    if (!/^LAYERPAIR\d+LOW$/.test(key)) continue;
    const a = layers.get(layer(board[key])),
      b = layers.get(layer(board[key.replace(/LOW$/, 'HIGH')]));
    if (a && b) ctx.ad.pairs.push([a, b]);
    else warning('Unresolved drill layer pair');
  }
  const widths = [...layers.keys()].map((id) => board['LAYER' + id + 'COPTHICK']);
  const gaps = [...layers.keys()].slice(0, -1).map((id) => board['LAYER' + id + 'DIELHEIGHT']);
  const thickness = [...widths, ...gaps].every(Boolean)
    ? [...widths, ...gaps].reduce((s, v) => s + mm(v), 0)
    : null;
  if (!thickness) warning('Stack thickness unavailable; KiCad default applies');
  const lines = [
    '(kicad_pcb (version 20260206) (generator "openpe")',
    thickness ? `(general (thickness ${n(thickness)}))` : '',
    `(layers ${table.join(' ')}) (setup ${stackup} ${Object.entries(ctx.rules.setup)
      .map(([k, v]) => `(${k} ${n(v)})`)
      .join(' ')})`,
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
      // AD may encode an almost straight section as an extremely short
      // arc. If the sagitta vanishes on the native grid, retain the chord.
      const q0 = at(...start)
          .split(' ')
          .map(Number),
        q1 = at(...end)
          .split(' ')
          .map(Number);
      const [mx, my] = at(...p)
          .split(' ')
          .map(Number),
        dx = q1[0] - q0[0],
        dy = q1[1] - q0[1];
      const sagitta = Math.abs((mx - q0[0]) * dy - (my - q0[1]) * dx) / Math.hypot(dx, dy);
      if (sagitta > 0.000001) mid = '(mid ' + at(...p) + ')';
      else warning('Sub-micron board arcs represented by their chords');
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
    regions: 0,
    mechanicalCutouts: 0,
    savedFills: 0,
  });
  const owners = new Map(components.map((c, i) => [+(c.ID ?? i), { c, parts: [] }]));
  if (owners.size !== components.length) throw new Error('Duplicate AD component ID.');
  const cached = new Map();
  for (const t of items) {
    if (
      t.kind !== 'region' ||
      t.polygon == null ||
      t.regionKind ||
      t.keepout ||
      t.points.length < 3
    )
      continue;
    if (!cached.has(t.polygon)) cached.set(t.polygon, []);
    cached.get(t.polygon).push(t);
  }
  function contour(t, transform) {
    if (!t.rings?.length) return pts(t.points, transform);
    const ring = (points) => points.map(([x, y]) => ({ x, y }));
    const joined = ctx.contour({ outer: ring(t.points), holes: t.rings.map(ring) });
    return pts(
      joined.map((p) => [p.x, p.y]),
      transform,
    );
  }
  function zone(points, id, k, priority = 0, poly, fills = [], holes = []) {
    if (!layers.has(id) || points.length < 3) throw new Error('Unsupported AD copper polygon.');
    const connection = net(k);
    const rule = ctx.rules.zoneParameters(poly, id >= 39);
    const saved = fills.map((f) => {
      if (f.layer !== id) throw new Error('AD pour contour is on a different layer.');
      stats.savedFills++;
      return `(filled_polygon (layer ${q(name(id))}) ${contour(f, at)})`;
    });
    const zoneId = randomUUID();
    const label = poly?.NAME || '';
    ctx.ad.polygons[zoneId] = {
      kind: !poly ? 'solid' : id >= 39 ? 'plane' : 'polygon',
      name:
        /^\d+(?:,\d+)+$/.test(label) && label.length <= 4096
          ? String.fromCharCode(...label.split(',').map(Number))
          : label,
    };
    if (!saved.length && connection) ctx.pending.push(zoneId);
    lines.push(`(zone ${connection} (layer ${q(name(id))}) ${uuid(zoneId)} (hatch edge 0.5) (priority ${n(priority)})
   (connect_pads ${rule.connection} (clearance ${n(rule.clearance)})) (min_thickness ${n(Math.min(0.2, rule.bridge))})
   (fill ${saved.length ? 'yes' : ''} (thermal_gap ${n(rule.gap)}) (thermal_bridge_width ${n(rule.bridge)}))
   ${[points, ...holes].map((p) => `(polygon ${pts(p, at)})`).join(' ')} ${saved.join('\n')})`);
    stats.zones++;
  }
  for (const [i, r] of polygons.entries()) {
    if (yes(r.SHELVED)) {
      warning('Shelved polygons omitted');
      continue;
    }
    if (Object.keys(r).some((k) => /^KIND\d+$/.test(k) && +r[k] === 1))
      warning('Curved pour edges approximated to 0.001 mm');
    zone(
      curvedVertices(r),
      layer(r.LAYER),
      r.NET == null ? null : +r.NET,
      +(r.POURINDEX || 0),
      r,
      cached.get(+(r.ID ?? i)),
    );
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
    if (t.outline)
      return `(${prefix}_poly ${pts(t.points, local)} ${stroke(0.05)} (fill no) ${meta})`;
    if (t.kind === 'region' || t.kind === 'fill') {
      if (t.kind === 'region') stats.regions++;
      if (t.kind === 'region' && t.points.length >= 3) {
        if (t.cutout) {
          return `(${prefix}_poly ${pts(t.points, local)} ${stroke(0.05)} (fill no) (layer "Edge.Cuts") ${uuid()})`;
        }
        if (t.keepout || t.regionKind === 1) {
          if (layers.has(t.layer) || t.layer === 56) {
            const span = t.layer === 56 ? '(layers "*.Cu")' : '(layer ' + q(l) + ')';
            const other = t.keepout ? 'not_allowed' : 'allowed';
            return `(zone ${span} ${uuid()} (hatch edge 0.5) (connect_pads (clearance 0)) (min_thickness 0.2)
             (keepout (tracks ${other}) (vias ${other}) (pads ${other}) (copperpour not_allowed) (footprints allowed))
             (fill (thermal_gap 0.3) (thermal_bridge_width 0.3)) (polygon ${pts(t.points, local)}))`;
          }
          // Layer-local negative artwork is not a through-board milling cut.
          stats.mechanicalCutouts++;
          return `(${prefix}_poly ${contour(t, local)} ${stroke(0.05)} (fill no) ${meta})`;
        }
        if (t.regionKind) warning('Special AD region represented by its outline');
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
        // An AD solid copper region is already copper, unlike a plane
        // described only by a boundary. Keep the actual contour and holes.
        zone(poly, t.layer, t.net, 0, undefined, [{ ...t, points: poly }], t.rings);
        return '';
      }
      return `(${prefix}_poly ${contour({ ...t, points: poly }, local)} ${stroke(t.regionKind ? 0.05 : 0)} (fill ${t.regionKind ? 'no' : 'yes'}) ${meta})`;
    }
    if (t.kind === 'text' && t.text && t.height > 0) {
      const size = n(t.height);
      return `(${prefix}_text ${fp ? 'user ' : ''}${q(t.text)} (at ${local(t.x, t.y)} ${n(t.rotation)}) ${meta} (effects (font (size ${size} ${size}) (thickness ${n(t.width || t.height / 8)})) (justify left bottom${t.mirror ? ' mirror' : ''})))`;
    }
    return '';
  }
  function probeID(item) {
    const id = randomUUID();
    const targets = {};
    for (const [method, a, b] of [
      ['fabrication', item.fabTop, item.fabBottom],
      ['assembly', item.assyTop, item.assyBottom],
    ]) {
      if (a || b) targets[method] = [...(a ? ['front'] : []), ...(b ? ['back'] : [])];
    }
    if (Object.keys(targets).length) ctx.ad.testpoints[id] = targets;
    return uuid(id);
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
    // Negative manual mask expansions can remove an aperture altogether.
    const aperture = (margin) => margin === undefined || Math.min(sx, sy) + 2 * margin > 0;
    const mask = aperture(p.mask);
    const paste = !hole && aperture(p.paste);
    const land = [hole ? '*.Cu' : side + '.Cu'];
    if (paste) land.push(side + '.Paste');
    if (mask) {
      if (hole && !p.tentTop && !p.tentBottom) land.push('*.Mask');
      else {
        if ((hole || side === 'F') && !p.tentTop) land.push('F.Mask');
        if ((hole || side === 'B') && !p.tentBottom) land.push('B.Mask');
      }
    }
    const span = land.map(q).join(' ');
    const overrides = [];
    if (mask && p.mask !== undefined) overrides.push(`(solder_mask_margin ${n(p.mask)})`);
    if (paste && p.paste !== undefined) overrides.push(`(solder_paste_margin ${n(p.paste)})`);
    if (p.paste !== undefined || p.mask !== undefined)
      stats.manualMasks = (stats.manualMasks || 0) + 1;
    const offset = p.offsetX || p.offsetY ? '(offset ' + xy(p.offsetX, p.offsetY) + ')' : '';
    const drill = p.slot
      ? `oval ${Math.abs(p.slotAngle % 180) === 90 ? xy(p.drill, p.slot) : xy(p.slot, p.drill)}`
      : n(p.drill);
    stats.pads++;
    return `(pad ${q(p.name)} ${type} ${shape} (at ${local(p.x, p.y)} ${n(p.rotation)}) (size ${xy(sx, sy)})
    ${hole || offset ? '(drill ' + (hole ? drill : '') + offset + ')' : ''} (layers ${span}) ${overrides.join(' ')} ${shape === 'roundrect' ? '(roundrect_rratio ' + n(p.ratio ?? 0.25) + ')' : ''} ${net(p.net)} ${probeID(p)})`;
  }
  const polygonIDs = new Set(polygons.map((r, i) => +(r.ID ?? i)));
  for (const t of items) {
    if (t.polygon != null) {
      if (t.kind === 'region') stats.regions++;
      // 0xfffe designates split-plane boundary strokes, not routed
      // tracks or a polygon index. The corresponding plane owns its outline.
      if (
        t.polygon === 65534 &&
        t.layer >= 39 &&
        t.layer <= 54 &&
        ['track', 'arc'].includes(t.kind)
      ) {
        ctx.planeEdges.push(t);
      } else if (!polygonIDs.has(t.polygon))
        warning('Unmatched cached polygon primitives remain in the PcbDoc');
      continue;
    }
    if (t.owner !== null) {
      const owner = owners.get(t.owner);
      if (!owner) throw new Error('Unknown PcbDoc component index ' + t.owner + '.');
      owner.parts.push(t);
    } else if (t.kind === 'via') {
      if (!layers.has(t.from) || !layers.has(t.to)) throw new Error('Invalid AD via span.');
      const blind = t.from !== 1 || t.to !== 32;
      lines.push(
        `(via ${blind ? 'blind' : ''} (at ${at(t.x, t.y)}) (size ${n(t.diameter)}) (drill ${n(t.drill)}) (layers ${q(name(t.from))} ${q(name(t.to))}) ${net(t.net)} ${lock(t)} ${probeID(t)})`,
      );
      stats.vias++;
    } else if (t.kind === 'pad') {
      lines.push(
        `(footprint "AD:FreePad" (layer ${q(t.layer === 32 ? 'B.Cu' : 'F.Cu')}) (at ${at(t.x, t.y)}) ${uuid()} (attr board_only exclude_from_pos_files exclude_from_bom) ${pad(t, () => '0 0')})`,
      );
    } else lines.push(graphic(t, at, false));
  }
  for (const [owner, { c, parts }] of owners) {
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
    const componentId = randomUUID();
    const height = ctx.heights.get(owner) ?? (c.HEIGHT ? mm(c.HEIGHT) : undefined);
    const params = ctx.parameters.get(ref);
    if (params) ctx.ad.parameters[componentId] = params;
    ctx.ad.components[componentId] = {
      ref,
      height,
      pinCount: parts.filter((p) => p.kind === 'pad' && p.name).length,
    };
    const prop = (key, value, t, visible) => {
      const size = n(t?.height || 1);
      return `(property ${q(key)} ${q(value)} (at ${t ? local(t.x, t.y) : '0 0'} ${n(t?.rotation ?? r)}) (layer "${side}.SilkS") ${visible ? '' : '(hide yes)'} (effects (font (size ${size} ${size}) (thickness ${n(t?.width || 0.15)})) (justify left bottom${back ? ' mirror' : ''})) ${uuid()})`;
    };
    lines.push(`(footprint ${q('AD:' + (c.PATTERN || 'Unspecified'))} (layer "${side}.Cu") ${uuid(componentId)} (at ${at(cx, cy)} ${n(r)}) ${yes(c.LOCKED) ? '(locked yes)' : ''}
    ${symbol ? '(path ' + q(symbol) + ')' : ''} ${prop('Reference', ref, designator, yes(c.NAMEON))} ${prop('Value', comment?.text || c.COMMENT || '', comment, yes(c.COMMENTON))}`);
    for (const model of ctx.byOwner.get(owner) ?? []) {
      lines.push(modelAssignment(model, c, thickness));
      stats.assigned++;
    }
    for (const t of parts) {
      if (t.designator || t.comment) continue;
      lines.push(t.kind === 'pad' ? pad(t, local) : graphic(t, local, true));
    }
    lines.push(')');
  }
  if (stats.assigned + (stats.bodyProfiles || 0) < stats.bodies && !ctx.missing.length)
    warning('Some 3D bodies could not be assigned to a footprint');
  if (!stats.pads && !stats.tracks && !stats.vias && !components.length && !polygons.length)
    warning('No components or routing found');
  return lines.join('\n') + ')\n';
}
module.exports = { boardSource };
