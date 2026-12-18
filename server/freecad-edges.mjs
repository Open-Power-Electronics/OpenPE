import { invalid, numeric } from './freecad-archive.mjs';

// A Part fillet stores edge numbers in the *input* shape. They are meaningful
// only in that BRep. Resolve them here, before OCC can reorder the topology.
// https://dev.opencascade.org/doc/overview/html/specification__brep_format.html
const malformed = () =>
  invalid('Cannot resolve these FreeCAD edges. Recompute the part before saving.');
const identity = [
  [1, 0, 0, 0],
  [0, 1, 0, 0],
  [0, 0, 1, 0],
];
const times = (a, b) =>
  a.map((row) =>
    row.map(
      (_, j) => row[0] * b[0][j] + row[1] * b[1][j] + row[2] * b[2][j] + (j === 3 ? row[3] : 0),
    ),
  );
const transform = (matrix, [x, y, z], point = true) => {
  const [a, b, c] = matrix.map(
    (row) => row[0] * x + row[1] * y + row[2] * z + (point ? row[3] : 0),
  );
  return { x: a, y: b, z: c };
};
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = ([x, y, z], [u, v, w]) => [y * w - z * v, z * u - x * w, x * v - y * u];
function inverse(m) {
  const offset = m.map((row) => row[3]);
  return m.map((_, i) => {
    const column = m.map((row) => row[i]);
    return [...column, -dot(column, offset)];
  });
}
function numbers(line) {
  if (!line || line.length > 2048) malformed();
  return line.trim().split(/\s+/).map(numeric);
}

// OCC distinguishes occurrences by their datum chain, not by orientation,
// rounded coordinates or the different compound location numbers on faces.
function concatenate(left, right) {
  const result = left.slice();
  for (const datum of right) {
    if (result.at(-1) === -datum) result.pop();
    else result.push(datum);
  }
  if (result.length > 128) malformed();
  return result;
}

function locations(lines) {
  const count = numeric(lines[1]?.match(/^Locations (\d+)$/)?.[1]);
  if (count > 24000) malformed();
  const result = [identity];
  const paths = [[]];
  let cursor = 2;
  for (let i = 1; i <= count; i++) {
    const [kind, ...items] = numbers(lines[cursor++]);
    if (kind === 1 && !items.length) {
      const m = [numbers(lines[cursor++]), numbers(lines[cursor++]), numbers(lines[cursor++])];
      if (
        m.some((row) => row.length !== 4 || Math.abs(dot(row, row) - 1) > 1e-8) ||
        Math.abs(dot(cross(m[0], m[1]), m[2]) - 1) > 1e-8
      )
        malformed();
      result.push(m);
      paths.push([i]);
    } else if (kind === 2 && items.pop() === 0 && items.length % 2 === 0 && items.length <= 64) {
      let m = identity;
      let path = [];
      for (let j = 0; j < items.length; j += 2) {
        const part = result[items[j]],
          power = items[j + 1];
        if (!part || Math.abs(power) !== 1) malformed();
        m = times(power < 0 ? inverse(part) : part, m);
        const terms = paths[items[j]];
        path = concatenate(
          power < 0
            ? terms
                .slice()
                .reverse()
                .map((n) => -n)
            : terms,
          path,
        );
      }
      result.push(m);
      paths.push(path);
    } else malformed();
  }
  return { location: (index) => result[index] ?? malformed(), paths };
}

function curves(lines) {
  let cursor = lines.findIndex((line) => line.startsWith('Curves '));
  const count = numeric(lines[cursor]?.match(/^Curves (\d+)$/)?.[1]);
  if (count > 24000) malformed();
  const result = [null];
  for (let i = 0; i < count; i++) {
    let record = numbers(lines[++cursor]);
    // A trimmed curve retains its basis. The edge contains the active range.
    if (record[0] === 8 && record.length === 3) record = numbers(lines[++cursor]);
    if ((record[0] === 1 && record.length === 7) || (record[0] === 2 && record.length === 14))
      result.push(record);
    else invalid('Only straight and circular FreeCAD edges are supported here.');
  }
  if (!lines[cursor + 1]?.startsWith('Polygon3D ')) malformed();
  return result;
}

function analyticEdge(edge, matrix, curves, location) {
  const [kind, id, where, start, end] = edge;
  const curve = curves[id];
  if (kind !== 1 || !curve || edge.length !== 5 || !(end > start)) malformed();
  const m = times(matrix, location(where));
  const p = curve.slice(1, 4);
  if (curve[0] === 1) {
    const point = (t) =>
      transform(
        m,
        p.map((value, i) => value + t * curve[4 + i]),
      );
    return { kind: 'line', start: point(start), end: point(end) };
  }
  const u = curve.slice(7, 10),
    v = curve.slice(10, 13);
  const radiusMm = curve[13],
    sweep = end - start;
  if (!(radiusMm > 0) || sweep > Math.PI * 2 + 1e-8) malformed();
  const first = p.map(
    (value, i) => value + radiusMm * (u[i] * Math.cos(start) + v[i] * Math.sin(start)),
  );
  return {
    kind: 'arc',
    center: transform(m, p),
    axis: transform(m, cross(u, v), false),
    start: transform(m, first),
    radiusMm,
    sweep,
  };
}

export function freeCadEdgesOf(bytes, selection) {
  if (
    !bytes ||
    bytes.length > 6_000_000 ||
    !selection.length ||
    selection.some((n) => n < 1 || n > 24000)
  )
    malformed();
  const text = bytes
    .toString('latin1')
    .replace(/^DBRep_DrawableShape\n/, '')
    .trim();
  const rows = text.split('\n', 175002);
  if (rows.length > 175001) malformed();
  const lines = rows.map((line) => line.trim());
  const { location, paths } = locations(lines),
    geometry = curves(lines);
  const header = lines.findIndex((line) => line.startsWith('TShapes '));
  const count = numeric(lines[header]?.match(/^TShapes (\d+)$/)?.[1]);
  if (count < 1 || count > 48000) malformed();
  // Shape records refer backwards to their subshapes, with the root numbered
  // one. TopExp visits children in reference order, including inner wires.
  const shapes = [];
  let cursor = header + 1;
  for (let i = count; i > 0; i--) {
    const kind = lines[cursor++];
    if (!['Ve', 'Ed', 'Wi', 'Fa', 'Sh', 'So', 'CS', 'Co'].includes(kind)) malformed();
    const curve = kind === 'Ed' ? numbers(lines[cursor + 1]) : null;
    while (cursor < lines.length && !/^[01]{7}$/.test(lines[cursor])) cursor++;
    cursor++;
    const children = [];
    for (;;) {
      const row = lines[cursor++];
      if (!row || row.length > 2048) malformed();
      const tokens = row.split(/\s+/);
      const last = tokens.at(-1) === '*';
      if (last) tokens.pop();
      if (tokens.length % 2) malformed();
      for (let pos = 0; pos < tokens.length; pos += 2) {
        const child = numeric(tokens[pos].match(/^[-+ie](\d+)$/)?.[1]);
        const where = numeric(tokens[pos + 1]);
        if (child <= i || child > count || !Number.isInteger(where)) malformed();
        children.push({ child, where });
      }
      if (last) break;
    }
    shapes[i] = { kind, curve, children };
  }
  while (lines[cursor] === '') cursor++;
  const top = numeric(lines[cursor]?.match(/^\+1 (\d+)$/)?.[1]);
  const seen = new Set(),
    requested = new Set(selection),
    selected = new Map();
  let visits = 0;
  function walk(id, matrix, path, depth) {
    if (++visits > 125000 || depth > 32) malformed();
    const { kind, curve, children } = shapes[id];
    if (kind === 'Ed') {
      const key = id + ':' + path;
      if (seen.has(key)) return;
      seen.add(key);
      if (requested.has(seen.size))
        selected.set(seen.size, analyticEdge(curve, matrix, geometry, location));
      return;
    }
    for (const { child, where } of children) {
      walk(
        child,
        where ? times(matrix, location(where)) : matrix,
        where ? concatenate(path, paths[where]) : path,
        depth + 1,
      );
    }
  }
  walk(1, location(top), paths[top], 0);
  return selection.map((id) => selected.get(id) ?? malformed());
}
