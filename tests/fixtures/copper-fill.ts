import { uid, type Point } from '../../lib/circuit';
import { createEmptyPCB } from '../../lib/pcb/layout';
import type { Polygon } from '../../lib/pcb/polygons';

export const rectangle = (x: number, y: number, width: number, height: number): Point[] => [
  { x, y },
  { x: x + width, y },
  { x: x + width, y: y + height },
  { x, y: y + height },
];

// Check interior sample points independently of the production clipping code.
function ringContains(ring: Point[], x: number, y: number) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i],
      b = ring[j];
    if (a.y > y !== b.y > y && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

export const contains = (polygons: Polygon[], x: number, y: number) =>
  polygons.some((p) => ringContains(p.outer, x, y) && !p.holes.some((h) => ringContains(h, x, y)));

// A signal track crosses a ground pour. Each test owns a fresh board and
// chooses its own saved copper, clearance changes or refill strategy.
export function copperBoard({ edgeCuts = true } = {}) {
  const board = createEmptyPCB();
  board.nets = [
    { id: uid(), name: 'GND' },
    { id: uid(), name: 'Signal' },
  ];
  const corners = rectangle(0, 0, 30, 20);
  if (edgeCuts)
    board.graphics = corners.map((start, index) => ({
      id: uid(),
      layer: 'Edge.Cuts',
      width: 0.1,
      start,
      end: corners[(index + 1) % corners.length],
    }));
  board.zones = [
    {
      id: uid(),
      netId: board.nets[0].id,
      layer: 'F.Cu',
      outline: corners,
      clearance: 0.3,
      minThickness: 0.1,
      thermalGap: 0.3,
      thermalBridge: 0.3,
    },
  ];
  board.tracks = [
    {
      id: uid(),
      netId: board.nets[1].id,
      layer: 'F.Cu',
      width: 0.4,
      start: { x: 5, y: 10 },
      end: { x: 25, y: 10 },
    },
  ];
  return board;
}
