import type { Point } from '../../../lib/circuit';

export type EndpointLabel = { name: string; detail?: string; position: Point };
type Box = Point & { width: number };
export const diagramWidth = 264;
const inset = 10;
const halfHeight = 10;
const maxHeight = 228;
const gap = 8;

type Branch = { from: string; to: string };
type Label = EndpointLabel & { id: string; width: number };
const wireLength = 24;

// Use the board for direction only. Diagonals follow the proportions of the
// endpoint boxes. Measure the visible line between their borders, not centers.
function branchOffset(a: Label, b: Label) {
  const dx = b.position.x - a.position.x;
  const dy = b.position.y - a.position.y;
  const x = Math.abs(dx) < Math.abs(dy) / 4 ? 0 : Math.sign(dx) * 2;
  const y = Math.abs(dy) < Math.abs(dx) / 4 ? 0 : Math.sign(dy);
  if (!x && !y) return { x: 0, y: 0 };
  const border = (width: number) => Math.min(width / (2 * Math.abs(x)), halfHeight / Math.abs(y));
  const step = border(a.width) + border(b.width) + wireLength / Math.hypot(x, y);
  return { x: x * step, y: y * step };
}

function branchPositions(entries: Label[], edges: readonly Branch[]) {
  const nodes = new Map(entries.map((label) => [label.id, { label, x: 0, y: 0 }]));
  const links = edges.map(({ from, to }) => {
    const a = nodes.get(from)!;
    const b = nodes.get(to)!;
    return { a, b, offset: branchOffset(a.label, b.label) };
  });
  // Seed the connected tree in traversal order. On loops, distribute the
  // closing error between branches instead of stretching just the last edge.
  const visited = new Set([links[0]?.a]);
  for (const { a, b, offset } of links) {
    if (visited.has(b)) continue;
    b.x = a.x + offset.x;
    b.y = a.y + offset.y;
    visited.add(b);
  }
  for (let pass = 0; pass < 2 * entries.length; pass++) {
    let residual = 0;
    for (const { a, b, offset } of links) {
      const dx = (b.x - a.x - offset.x) / 2;
      const dy = (b.y - a.y - offset.y) / 2;
      residual = Math.max(residual, Math.abs(dx), Math.abs(dy));
      a.x += dx;
      a.y += dy;
      b.x -= dx;
      b.y -= dy;
    }
    if (residual < 1e-6) break;
  }
  return nodes;
}

export function arrangeConnectionNodes(
  labels: ReadonlyMap<string, EndpointLabel>,
  edges: readonly Branch[],
) {
  const entries = Array.from(labels, ([id, label]) => ({
    id,
    ...label,
    width: Array.from(label.name).reduce(
      (sum, char) => sum + (/^[\u0020-\u00FF]$/.test(char) ? 8 : 13),
      16,
    ),
  }));
  if (
    !entries.length ||
    entries.some(({ position }) => !Number.isFinite(position?.x) || !Number.isFinite(position?.y))
  )
    return;
  const targets = branchPositions(entries, edges);
  const xs = entries.map(({ id }) => targets.get(id)!.x);
  const ys = entries.map(({ id }) => targets.get(id)!.y);
  const left = Math.min(...xs);
  const top = Math.min(...ys);
  const dx = Math.max(...xs) - left;
  const dy = Math.max(...ys) - top;
  const span = diagramWidth - 2 * inset - Math.max(...entries.map((entry) => entry.width));
  if (span < 0) return;
  const scale = Math.min(
    1,
    dx ? span / dx : Infinity,
    dy ? (maxHeight - 2 * (inset + halfHeight)) / dy : Infinity,
  );
  const points = new Map<string, Box & EndpointLabel>();
  const placed: (Box & EndpointLabel)[] = [];
  // Give wider labels first choice. Stable tie breaking keeps placements independent of
  // branch traversal and of the order in which the two terminals were selected.
  entries.sort(
    (a, b) =>
      b.width - a.width ||
      a.position.y - b.position.y ||
      a.position.x - b.position.x ||
      a.name.localeCompare(b.name) ||
      a.id.localeCompare(b.id),
  );
  for (const { id, ...label } of entries) {
    const { width, position } = label;
    const target = targets.get(id)!;
    const x0 = diagramWidth / 2 + (target.x - left - dx / 2) * scale;
    const y0 = maxHeight / 2 + (target.y - top - dy / 2) * scale;
    const margin = inset + width / 2;
    const xChoices = new Set([x0, margin, diagramWidth - margin]);
    const yChoices = new Set([y0, inset + halfHeight, maxHeight - inset - halfHeight]);
    for (const other of placed) {
      const clearance = (width + other.width) / 2 + gap;
      xChoices.add(other.x - clearance).add(other.x + clearance);
      yChoices.add(other.y - 2 * halfHeight - gap).add(other.y + 2 * halfHeight + gap);
    }
    let best: Point | undefined;
    let cost = Infinity;
    for (const x of xChoices) {
      if (x < margin || x > diagramWidth - margin) continue;
      for (const y of yChoices) {
        if (y < inset + halfHeight || y > maxHeight - inset - halfHeight) continue;
        let score = (x - x0) ** 2 + (y - y0) ** 2;
        if (score >= cost) continue;
        for (const other of placed) {
          if (
            Math.abs(x - other.x) < (width + other.width) / 2 + gap - 1e-6 &&
            Math.abs(y - other.y) < 2 * halfHeight + gap - 1e-6
          ) {
            score = Infinity;
            break;
          }
          // Prefer retaining the board's left/right and top/bottom order in dense groups.
          if ((x - other.x) * (position.x - other.position.x) < 0) score += width ** 2;
          if ((y - other.y) * (position.y - other.position.y) < 0) score += (2 * halfHeight) ** 2;
        }
        if (score < cost) {
          cost = score;
          best = { x, y };
        }
      }
    }
    if (!best) return;
    const point = { ...label, ...best };
    points.set(id, point);
    placed.push(point);
  }
  const minY = Math.min(...placed.map(({ y }) => y)) - inset - halfHeight;
  const height = Math.max(...placed.map(({ y }) => y)) + inset + halfHeight - minY;
  for (const point of placed) point.y -= minY;
  return { height, points };
}

// A direct electrical connection must not appear to terminate at an intervening label.
function crosses(a: Point, b: Point, box: Box) {
  let start = 0;
  let end = 1;
  for (const axis of ['x', 'y'] as const) {
    const delta = b[axis] - a[axis];
    const center = box[axis] - a[axis];
    const radius = (axis === 'x' ? box.width / 2 : halfHeight) + 2;
    if (delta === 0) {
      if (Math.abs(center) > radius) return false;
    } else {
      start = Math.max(start, center / delta - radius / Math.abs(delta));
      end = Math.min(end, center / delta + radius / Math.abs(delta));
    }
  }
  return start <= end;
}

export function connectionPath(points: ReadonlyMap<string, Box>, from: string, to: string) {
  const a = points.get(from)!;
  const b = points.get(to)!;
  const others = [...points.values()].filter((p) => p !== a && p !== b);
  const hits = (p: Point, q: Point) => others.some((box) => crosses(p, q, box));
  const path = (via: Point[]) => 'M ' + [a, ...via, b].map((p) => p.x + ' ' + p.y).join(' L ');
  if (!hits(a, b)) return path([]);
  const candidates: Point[][] = [[{ x: a.x, y: b.y }], [{ x: b.x, y: a.y }]];
  for (const box of others) {
    for (const side of [-1, 1]) {
      const y = box.y + side * (halfHeight + gap / 2);
      const x = box.x + (side * (box.width + gap)) / 2;
      candidates.push(
        [
          { x: a.x, y },
          { x: b.x, y },
        ],
        [
          { x, y: a.y },
          { x, y: b.y },
        ],
      );
    }
  }
  let best: Point[] = [];
  let shortest = Infinity;
  for (const via of candidates) {
    let length = 0;
    let last: Point = a;
    for (const point of [...via, b]) {
      if (hits(last, point)) {
        length = Infinity;
        break;
      }
      length += Math.hypot(point.x - last.x, point.y - last.y);
      last = point;
    }
    if (length < shortest) {
      shortest = length;
      best = via;
    }
  }
  return path(best);
}
