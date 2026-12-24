import type { Circuit } from '../lib/circuit';
import assert from 'node:assert/strict';
import { child, type SExpr } from '../lib/sexpr';
import { coord, mm, moveElement, point, vertices } from './power-drawings';
import layouts from './example-wire-layouts.json';

// Each panel has column and row edits in 50 mil grid steps. [at, n] removes n
// steps before the original track at "at". Keep pin spans rigid, move symbol
// fields with their owner, and move individual bends with their wire tracks.
function tracks(name: string, dx: number, dy: number) {
  const plans: Record<string, number[][][]> = layouts;
  const axes = plans[name];
  assert.ok(axes, name);
  return (value: number, axis: number) => {
    let shift = axis === 0 ? dx : dy;
    for (const [at, steps] of axes[axis]) {
      if (value < 1.27 * at - 0.00001) break;
      shift -= steps;
    }
    return +mm(value + 1.27 * shift);
  };
}

export function routePanel(name: string, items: SExpr[], dx = 0, dy = 0) {
  const track = tracks(name, dx, dy);
  const row = (x: number, y: number) => {
    // Bring Q1 and its gate selector up toward T1. Keep the snubber tap
    // fixed, shortening the drain lead while keeping resistor fields apart.
    if (name === 'emc-3' && x <= 241.3 && y >= 167.64) y -= 7.62;
    // Fold each LM358 feedback path back immediately below its capacitor.
    if (name === 'dc-electronic-load' && x >= 63.5 && x <= 99.06) {
      if ([62.23, 69.85, 110.49, 118.11].includes(y)) y -= 1.27;
    }
    return track(y, 1);
  };
  for (const item of items) {
    if (item[0] === 'wire' || item[0] === 'polyline' || item[0] === 'rectangle') {
      const corners =
        item[0] === 'rectangle' ? [child(item, 'start')!, child(item, 'end')!] : vertices(item);
      for (const v of corners) {
        const [x, y] = coord(v);
        v.splice(1, 2, mm(track(x, 0)), mm(row(x, y)));
      }
    } else {
      const [x, y] = point(item);
      moveElement(item, track(x, 0) - x, row(x, y) - y);
    }
  }
}

// The terminal assemblies are positioned as a row by reference-simulation.
// Only the converter below the row uses the source wiring grid.
export function routeReference(name: string, circuit: Circuit) {
  const lift: Record<string, number> = {
    'lm2596-to220-5-buck': 2,
    'lm5001-soic8-boost': 5,
    'lm27761-wson8-pump': 2,
    'lmr12010-sot236-buck': 2,
    'lmr70503-bga8-buckboost': 6,
  };
  const track = tracks(name, 0, -(lift[name] ?? 0));
  const items = new Set([
    ...circuit.parts,
    ...circuit.labels,
    ...circuit.junctions,
    ...(circuit.noConnects ?? []),
    ...circuit.wires.flatMap((wire) => [wire.a, wire.b]),
  ]);
  for (const p of items) {
    if (p.y < 40) continue;
    if (name === 'lm2596-to220-5-buck' && p.y === 77.47) {
      // Return C1 and ON/OFF directly to ground and bring FB up under D1.
      if (p.x === 33.02) p.y = 69.85;
      if (p.x === 46.99) p.y = 64.77;
      if (p.x === 76.2 || p.x === 97.79) p.y = 71.12;
    }
    p.x = track(p.x, 0);
    p.y = track(p.y, 1);
  }
}
