import assert from 'node:assert/strict';
import { modelCadBoardBounds, type ModelCAD } from '../lib/model-cad';
import {
  machineModelCadSolid,
  type MachiningCut,
  type MachiningPart,
  type MachiningShape,
} from '../lib/model-cad-machining';
import type { Project } from '../lib/project';
import { projectSchematicSymbols } from '../lib/kicad-project';
import { box, place, round, vec } from './example-machining';

function roundedStock(x: number, y: number, z: number, r: number): MachiningShape {
  return {
    ...box(x, y, z),
    edgeTreatment: {
      kind: 'fillet',
      distanceMm: r,
      edges: ['side:0', 'side:1', 'side:2', 'side:3'],
    },
  };
}

// Local drawing origin is the upper left of Edge.Cuts at the PCB mid-plane.
// The carrier has no mounting drills. Split edge saddles retain it without machining copper.
export function pfcEnclosure(project: Project, identity: (name: string) => string): ModelCAD {
  const board = project.pcb!;
  const refs = new Map(projectSchematicSymbols(project).parts.map((p) => [p.id, p.ref]));
  const bounds = modelCadBoardBounds(board);
  const [minX, minY, maxX, maxY] = [bounds.minX, bounds.minY, bounds.maxX, bounds.maxY].map(
    (n) => +n.toFixed(6),
  );
  assert.deepEqual([minX, minY, maxX, maxY, board.thickness], [105, 45, 205, 145, 1.6]);
  function anchor(ref: string, x: number, y: number, rotation: number) {
    const part = board.footprints.find((f) => f.symbolId && refs.get(f.symbolId) === ref);
    assert.ok(
      part &&
        Math.hypot(part.x - minX - x, part.y - minY - y) < 0.00001 &&
        part.rotation === rotation,
      'Review PFC case alignment at ' + ref,
    );
  }
  anchor('J1', 6.4275, 41.755, -90);
  anchor('J10', 94.30973, 78.993676, 90);
  anchor('J14', 47.175, 96.675, 0);
  anchor('J2', 63.3, 96.1, 0);
  anchor('J11', 84.25, 95.975, 0);
  anchor('J5', 57.21, 58.375, 0);
  anchor('J7', 72.45, 58.375, 0);
  const parts: MachiningPart[] = [];
  const add = (
    name: string,
    stock: MachiningCut,
    cuts: MachiningCut[],
    color: string,
    material: MachiningPart['material'] = 'plastic',
  ) => {
    parts.push({
      id: identity('case:' + name),
      name,
      stock: { shape: stock.shape, center: stock.center },
      rotation: stock.rotation,
      origin: vec(minX, minY, 0),
      material,
      opacity: material === 'pmma' ? 0.28 : 1,
      color,
      cuts,
    });
  };
  const posts = [
    [-4, 28],
    [104, 28],
    [-4, 94],
    [104, 90],
  ];
  const bores = (z: number) => posts.map(([x, y]) => place(round(3.4, 6), x, y, z));
  const dark = '#24364D',
    trim = '#4F7286',
    silver = '#B5C3CF';
  const tray = [
    place(roundedStock(116, 106, 50, 2), 50, 50, 6.2),
    ...bores(-20.3),
    // Horizontal entry at the two terminal blocks.
    place(box(6, 16, 15), -9.5, 44.295, 8),
    place(box(6, 16, 15), 109.5, 76.453676, 8),
  ];
  // Two banks of inlet slots on the rear wall, below the board.
  for (const x of [15, 50, 85])
    for (const z of [-12, -6]) tray.push(place(box(24, 6, 2.5), x, -4.5, z));
  add('Insulating tray', place(roundedStock(122, 112, 51, 5), 50, 50, 3.7), tray, dark);
  const lid = bores(30.7);
  // Six round-ended slots above the magnetic and output sections.
  for (const x of [26, 83])
    for (const y of [10, 16, 22]) {
      lid.push(
        place(box(20, 3, 6), x, y, 30.7),
        place(round(3, 6), x - 10, y, 30.7),
        place(round(3, 6), x + 10, y, 30.7),
      );
    }
  // JST connectors face up, with separate access for each loom.
  for (const [x, width] of [
    [50.175, 13],
    [68.3, 19],
    [85.5, 11],
  ])
    lid.push(place(box(width, 11, 6), x, 96.5, 30.7));
  add(
    'Clear service cover',
    place(roundedStock(122, 112, 3, 5), 50, 50, 30.7),
    lid,
    '#BEE5EC',
    'pmma',
  );
  for (const [i, [x, y]] of posts.entries()) {
    const name = 'Station ' + (i + 1) + ' ';
    const inside = x < 0 ? 1 : -1;
    const bore = (z: number, h: number) => [place(round(3.4, h + 2), x, y, z)];
    add(
      name + 'lower saddle',
      place(box(9, 6, 18), x + inside * 1.25, y, -9.8),
      bore(-9.8, 18),
      trim,
    );
    add(name + 'edge spacer', place(box(6.5, 6, 1.6), x + inside * 0.5, y, 0), bore(0, 1.6), trim);
    add(name + 'keeper', place(box(9, 6, 3), x + inside * 1.25, y, 2.3), bore(2.3, 3), trim);
    add(
      name + 'cover post',
      place({ kind: 'hexagon', acrossFlatsMm: 5.5, heightMm: 25.4 }, x, y, 16.5),
      bore(16.5, 25.4),
      silver,
    );
    add(
      name + 'cap',
      place(round(6, 1.8), x, y, 33.1),
      [place({ kind: 'hexagon', acrossFlatsMm: 2.5, heightMm: 2 }, x, y, 34)],
      silver,
      'aluminium',
    );
    add(
      name + 'foot',
      place(round(9, 3), x, y, -23.3),
      [place(round(5.8, 2.4), x, y, -24)],
      '#202733',
    );
  }
  return { version: 1, objects: parts.map(machineModelCadSolid) };
}
