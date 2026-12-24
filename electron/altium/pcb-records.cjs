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
  const result = { board, components, nets, polygons, items };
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
        shape,
        plated: yes(r.PLATED),
        sx: mm(r.XSIZE),
        sy: mm(r.YSIZE),
        text: r.TEXT,
        mirror: yes(r.MIRROR),
        height: mm(r.HEIGHT),
        comment: yes(r.COMMENT),
        designator: yes(r.DESIGNATOR),
      };
      if (kind === 'region') {
        item.points = vertices(r);
        item.holes = +r.HOLECOUNT;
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
            if (ext.readInt32LE(275) || ext.readInt32LE(403)) warning('Offset drills need review');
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
          entry.holes = u(13);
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
module.exports = { boardRecords, mm, vertices, layer };
