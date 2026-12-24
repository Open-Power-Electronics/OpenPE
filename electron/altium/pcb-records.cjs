const { ascii, blocks, compound, decode, properties, yes } = require('./records.cjs');

// AD board coordinates use 10000 integer units per mil. Normalise both
// encodings to mm here. Preserve AD indices until the complete stack is known.
const unit = 0.00000254;
function mm(text) {
  const value = String(text ?? '0').trim();
  if (!/^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?(?:mil|mm)?$/i.test(value))
    throw new Error('Invalid AD board dimension.');
  return parseFloat(value) * (/mm$/i.test(value) ? 1 : 0.0254);
}
const index = (value) => (value === undefined || +value === 65535 || +value === -1 ? null : +value);
const names = {
  TOP: 1,
  BOTTOM: 32,
  TOPOVERLAY: 33,
  BOTTOMOVERLAY: 34,
  TOPPASTE: 35,
  BOTTOMPASTE: 36,
  TOPSOLDER: 37,
  BOTTOMSOLDER: 38,
  KEEPOUT: 56,
  MULTILAYER: 74,
};
function layer(value) {
  const k = String(value).toUpperCase().replace(/[ _]/g, '');
  const m = /^(MID(?:LAYER)?|PLANE|MECHANICAL)(\d+)$/.exec(k);
  return m
    ? (m[1] === 'MECHANICAL' ? 56 : m[1] === 'PLANE' ? 38 : 1) + Number(m[2])
    : (names[k] ?? Number(k));
}
function vertices(r) {
  const points = [];
  for (let i = 0; r['VX' + i] != null; i++) {
    if (i >= 65536) throw new Error('Too many vertices in an Altium polygon.');
    points.push([mm(r['VX' + i]), mm(r['VY' + i])]);
  }
  if (points.length > 2 && points[0].every((n, k) => n === points.at(-1)[k])) points.pop();
  return points;
}
// ASCII polygon-pour contours use internal units (MVXn/HmVXn) while
// editable regions use mil or mm vertices. Keep their void rings separate.
function asciiRing(record, prefix, count) {
  if (!Number.isInteger(count) || count < 3 || count > 65536)
    throw new Error('Invalid ASCII AD pour contour.');
  const result = Array.from({ length: count }, (_, i) => [
    Number(record[prefix + 'VX' + i]) * unit,
    Number(record[prefix + 'VY' + i]) * unit,
  ]);
  if (result.length > 3 && result[0].every((n, k) => n === result.at(-1)[k])) result.pop();
  return result;
}
function curvedVertices(r) {
  const poly = vertices(r);
  const output = [];
  for (let i = 0; i < poly.length; i++) {
    const start = poly[i];
    output.push(start);
    if (r['KIND' + i] !== '1') continue;
    const cx = mm(r['CX' + i]),
      cy = mm(r['CY' + i]),
      radius = mm(r['R' + i]);
    if (!(radius > 0)) throw new Error('Invalid AD contour radius.');
    const a = (Number(r['SA' + i]) * Math.PI) / 180,
      b = (Number(r['EA' + i]) * Math.PI) / 180;
    const full = 2 * Math.PI,
      span = (((b - a) % full) + full) % full || full;
    const dist = (angle) =>
      Math.hypot(
        start[0] - cx - radius * Math.cos(angle),
        start[1] - cy - radius * Math.sin(angle),
      );
    const forward = dist(a) <= dist(b);
    const steps = Math.max(
      2,
      Math.ceil(span / Math.min(Math.PI / 12, 2 * Math.acos(1 - Math.min(1, 0.001 / radius)))),
    );
    if (steps + output.length > 65536)
      throw new Error('Complex AD contour exceeds the conversion budget.');
    for (let j = 1; j < steps; j++) {
      const t = forward ? a + (j * span) / steps : b - (j * span) / steps;
      output.push([cx + Math.cos(t) * radius, cy + Math.sin(t) * radius]);
    }
  }
  return output;
}
function boardRecords(bytes, warning) {
  const stream = compound(bytes);
  const rows = stream ? [] : ascii(bytes);
  const read = (name, kind) =>
    stream
      ? blocks(stream(name + '6/Data') || Buffer.alloc(0))
      : rows.filter((r) => r.RECORD?.toLowerCase() === kind);
  const board = Object.assign(Object.create(null), ...read('Board', 'board'));
  if (!board.VX0 || !board.VY0) throw new Error('This PcbDoc has no supported board outline.');
  const components = read('Components', 'component'),
    nets = read('Nets', 'net'),
    polygons = read('Polygons', 'polygon');
  const items = [];
  const result = {
    board,
    components,
    nets,
    polygons,
    items,
    stream,
    rows,
    classes: read('Classes', 'class'),
    differentialPairs: read('DifferentialPairs', 'differentialpair'),
  };
  if (!stream) {
    for (const r of rows) {
      const kind = r.RECORD?.toLowerCase();
      if (!['via', 'track', 'pad', 'arc', 'region', 'text', 'fill'].includes(kind)) continue;
      const shape =
        { ROUND: 1, RECTANGLE: 2, RECTANGULAR: 2, OCTAGONAL: 3, RECT: 2, ROUNDEDRECTANGLE: 9 }[
          r.SHAPE
        ] || +r.SHAPE;
      const item = {
        kind,
        layer: layer(r.LAYER),
        net: index(r.NET),
        owner: index(r.COMPONENT),
        fabTop: yes(r.TESTPOINTTOP ?? r.TESTFABTOP),
        fabBottom: yes(r.TESTPOINTBOTTOM ?? r.TESTFABBOTTOM),
        assyTop: yes(r.TESTPOINTASSYTOP ?? r.TESTASSYTOP),
        assyBottom: yes(r.TESTPOINTASSYBOTTOM ?? r.TESTASSYBOTTOM),
        polygon: index(r.POLYGON),
        locked: yes(r.LOCKED),
        x: mm(r.X ?? r['LOCATION.X']),
        y: mm(r.Y ?? r['LOCATION.Y']),
        rotation: +(r.ROTATION || 0),
        start: [mm(r.X1), mm(r.Y1)],
        end: [mm(r.X2), mm(r.Y2)],
        width: mm(r.WIDTH),
        radius: mm(r.RADIUS),
        a: +r.STARTANGLE,
        b: +r.ENDANGLE,
        diameter: mm(r.DIAMETER),
        drill: mm(r.HOLESIZE),
        from: layer(r.STARTLAYER),
        to: layer(r.ENDLAYER),
        name: r.NAME ?? '',
        offsetX: mm(r.PADXOFFSET0),
        offsetY: -mm(r.PADYOFFSET0),
        shape,
        plated: yes(r.PLATED),
        tentTop: yes(r.TENTINGTOP),
        tentBottom: yes(r.TENTINGBOTTOM),
        paste: /^manual$/i.test(r.PASTEMASKEXPANSIONMODE)
          ? mm(r.PASTEMASKEXPANSION_MANUAL)
          : undefined,
        mask: /^manual$/i.test(r.SOLDERMASKEXPANSIONMODE)
          ? mm(r.SOLDERMASKEXPANSION_MANUAL)
          : undefined,
        sx: mm(r.XSIZE),
        sy: mm(r.YSIZE),
        text: r.TEXT,
        mirror: yes(r.MIRROR),
        height: mm(r.HEIGHT),
        comment: yes(r.COMMENT),
        designator: yes(r.DESIGNATOR),
      };
      if (kind === 'region') {
        item.points =
          r.MVX0 != null ? asciiRing(r, 'M', Number(r.MAINCONTOURVERTEXCOUNT)) : curvedVertices(r);
        item.holes = Number(r.HOLECOUNT || 0);
        item.rings = [];
        if (!Number.isInteger(item.holes) || item.holes < 0 || item.holes > 4096)
          throw new Error('Invalid ASCII AD hole count.');
        for (let i = 0; i < item.holes; i++)
          item.rings.push(asciiRing(r, 'H' + i, Number(r['HOLE' + i + 'VERTEXCOUNT'])));
        item.keepout = yes(r.KEEPOUT);
        item.regionKind = +r.KIND;
      }
      items.push(item);
    }
    return result;
  }
  const wide = stream('WideStrings6/Data') ?? Buffer.alloc(0),
    strings = new Map();
  for (let i = 0; i < wide.length;) {
    const key = wide.readUInt32LE(i),
      length = wide.readUInt32LE(i + 4);
    i += 8;
    if (length <= 2) {
      strings.set(key, '');
      continue;
    }
    if (i + length > wide.length || length % 2) throw new Error('Invalid AD text table.');
    strings.set(key, wide.toString('utf16le', i, i + length).replace(/\0+$/, ''));
    i += length;
  }
  const kinds = [
    ['Arcs', 1, 1],
    ['Pads', 2, 6],
    ['Vias', 3, 1],
    ['Tracks', 4, 1],
    ['Texts', 5, 2],
    ['Fills', 6, 1],
    ['Regions', 11, 1],
  ];
  for (const [name, type, count] of kinds) {
    const data = stream(name + '6/Data');
    if (!data?.length) continue;
    const list = blocks(data, type, count);
    const header = stream(name + '6/Header');
    if (header?.length >= 4 && header.readUInt32LE() !== list.length)
      throw new Error('Incomplete AD ' + name + ' stream.');
    for (const parts of list) {
      const r = parts[type === 2 ? 4 : 0];
      const u = (i) => r.readUInt16LE(i),
        d = (i) => r.readInt32LE(i) * unit,
        f = (i) => r.readDoubleLE(i);
      const entry = {
        kind: name.slice(0, -1).toLowerCase(),
        layer: r[0],
        net: index(u(3)),
        owner: type === 3 ? null : index(u(7)),
        locked: !(r[1] & 4),
        fabTop: !!(r[1] & 128),
        fabBottom: !!(r[2] & 1),
        polygon: [1, 4, 11].includes(type) ? index(u(5)) : null,
      };
      const pascal = (b) => decode(b.subarray(1, 1 + b[0])).replace(/\0+$/, '');
      if (type !== 11) Object.assign(entry, { x: d(13), y: d(17) });
      switch (type) {
        case 1:
          Object.assign(entry, { radius: d(21), a: f(25), b: f(33), width: d(41) });
          break;
        case 2: {
          const ext = parts[5],
            side = r[0] === 32 ? 2 : 0;
          Object.assign(entry, {
            name: pascal(parts[0]),
            sx: d(21 + side * 8),
            sy: d(25 + side * 8),
            drill: d(45),
            shape: r[49 + side],
            rotation: f(52),
            plated: !!r[60],
            tentTop: !!(r[1] & 32),
            tentBottom: !!(r[1] & 64),
            paste: r[101] === 2 ? d(86) : undefined,
            mask: r[102] === 2 ? d(90) : undefined,
          });
          if (r[62]) warning('Non-uniform pad stacks use the outer land');
          if (ext.length >= 596) {
            const n = side ? 31 : 0;
            if (ext[532 + n] === 9) {
              entry.shape = 9;
              entry.ratio = ext[564 + n] / 200;
            }
            if (ext[262] === 2) {
              entry.slot = ext.readInt32LE(263) * unit;
              entry.slotAngle = ext.readDoubleLE(267);
            }
            entry.offsetX = ext.readInt32LE(275 + n * 4) * unit;
            entry.offsetY = -ext.readInt32LE(403 + n * 4) * unit;
          }
          break;
        }
        case 3:
          Object.assign(entry, { diameter: d(21), drill: d(25), from: r[29], to: r[30] });
          break;
        case 4:
          Object.assign(entry, { start: [d(13), d(17)], end: [d(21), d(25)], width: d(29) });
          break;
        case 5:
          Object.assign(entry, {
            height: d(21),
            rotation: f(27),
            mirror: !!r[35],
            width: d(36),
            comment: !!r[40],
            designator: !!r[41],
            text: (r.length >= 123 ? strings.get(r.readUInt32LE(115)) : null) ?? pascal(parts[1]),
          });
          break;
        case 6:
          Object.assign(entry, { start: [d(13), d(17)], end: [d(21), d(25)], rotation: f(29) });
          break;
        case 11: {
          const pos = 22 + r.readUInt32LE(18),
            meta = properties(r.subarray(22, pos));
          const size = r.readUInt32LE(pos);
          if (size > 65536 || pos + 4 + size * 16 > r.length) throw new Error('Invalid AD region.');
          entry.points = Array.from({ length: size }, (_, i) => [
            f(pos + 4 + i * 16) * unit,
            f(pos + 12 + i * 16) * unit,
          ]);
          // One reserved byte precedes the uint16 void count. Each void
          // has its own vertex count and pairs of double precision coordinates.
          entry.holes = u(14);
          entry.rings = [];
          let cursor = pos + 4 + 16 * size;
          for (let i = 0; i < entry.holes; i++) {
            const length = r.readUInt32LE(cursor);
            cursor += 4;
            if (length < 3 || length > 65536 || cursor + 16 * length > r.length)
              throw new Error('Invalid AD region void.');
            entry.rings.push(
              Array.from({ length }, (_, j) => [
                f(cursor + 16 * j) * unit,
                f(cursor + 16 * j + 8) * unit,
              ]),
            );
            cursor += length * 16;
          }
          entry.keepout = r[2] === 2;
          entry.regionKind = +(meta.KIND ?? 0);
          entry.cutout = yes(meta.ISBOARDCUTOUT);
          break;
        }
      }
      items.push(entry);
    }
  }
  return result;
}
module.exports = { boardRecords, mm, vertices, curvedVertices, layer };
