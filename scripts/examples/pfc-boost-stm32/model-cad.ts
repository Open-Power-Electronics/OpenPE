import assert from 'node:assert/strict';
import { modelCadBoardBounds, type ModelCAD } from '../../../lib/assembly/cad/geometry';
import {
  machineModelCadSolid,
  type MachiningCut,
  type MachiningPart,
} from '../../../lib/assembly/cad/machining';
import type { Project } from '../../../lib/project/model';
import { projectSchematicSymbols } from '../../../lib/kicad/project';
import { roundSlotCuts } from '../../../lib/assembly/cad/cut-layout';
import { featuredFinish } from '../shared/finishes';
import {
  bevelStock,
  box,
  caseFinish,
  edgeBay,
  line,
  place,
  ring,
  round,
  roundedStock,
  vec,
  wallWindow,
} from '../shared/machining';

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
  anchor('L1', 25.6, 16.975, 180);
  const parts: MachiningPart[] = [];
  const add = (
    name: string,
    stock: MachiningCut,
    cuts: MachiningCut[],
    color: string,
    material: MachiningPart['material'] = 'plastic',
    key = name,
  ) => {
    parts.push({
      id: identity('case:' + key),
      name,
      stock: { shape: stock.shape, center: stock.center },
      rotation: stock.rotation,
      origin: vec(minX, minY, 0),
      material,
      opacity: material === 'pmma' ? caseFinish.coverOpacity : 1,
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
  const { silver, trim } = caseFinish;
  const finish = featuredFinish('boost-pfc');
  // The clipped upper housing, inlet skirt and mounting flange meet at
  // Z = -2 and -18.8. The open centre clears the projecting D16 leads.
  // Expose the wire faces and screws on the two opposite flanks.
  // The much shorter vertical JSTs share an open ledge along the front.
  const bays = [
    edgeBay(-15, 35, 15, 53, 3),
    edgeBay(86, 68, 115, 85, 3),
    edgeBay(41, 90, 94, 110, 4),
  ];
  const tray = [place(bevelStock(116, 106, 34, 6), 50, 50, 13.6), ...bays.map((bay) => bay(0, 31))];
  for (const [i, height] of [11, 16, 21, 24, 21, 16, 11].entries())
    tray.push(place(wallWindow('YZ', 3.6, height, 7, 1.6), 109.5, 14 + 7 * i, 13.6));
  add('Insulating tray', place(bevelStock(122, 112, 31.2, 8), 50, 50, 13.6), tray, finish.body);
  const lid = [...bores(30.7), ...bays.map((bay) => bay(28, 34))];
  // One rounded rectangle per spoke leaves capacity for the hatch.
  for (const { x, y, turn } of ring(25.6, 16.975, 10.5, 8)) {
    const slot = place(roundedStock(11, 3, 6, 1.4), x, y, 30.7);
    slot.rotation.z = turn;
    lid.push(slot);
  }
  // Removable plate over the controller, between the JST shelf and L1.
  const hatch = line(64.5, 40, 8, 0, 5).map(({ x, y }) =>
    place(roundedStock(20, 2.5, 5, 1.2), x, y, 33.2),
  );
  const screws = [50.5, 78.5].flatMap((x) => [31, 84].map((y) => ({ x, y })));
  lid.push(place(bevelStock(23, 46, 6, 2), 64.5, 57.5, 30.7));
  for (const { x, y } of screws) {
    lid.push(place(round(2.6, 6), x, y, 30.7));
    hatch.push(place(round(2.9, 5), x, y, 33.2));
  }
  add(
    'Radial vent cover',
    place(bevelStock(122, 112, 3, 8), 50, 50, 30.7),
    lid,
    finish.cover,
    'plastic',
    'Clear service cover',
  );
  const skirt = [place(bevelStock(116, 106, 20, 6), 50, 50, -10.4)];
  for (const y of [-4.5, 104.5])
    for (const { x } of line(16, y, 3, 34, 0))
      for (const z of [-13.5, -7.5]) skirt.push(place(wallWindow('XZ', 25, 2.8, 7, 1.25), x, y, z));
  add('Air inlet skirt', place(bevelStock(122, 112, 16.8, 8), 50, 50, -10.4), skirt, finish.accent);
  const flange = bores(-20.3);
  // Retain full-width mounting ears just at the bolt slots.
  for (const x of [-21, 121]) flange.push(place(roundedStock(16, 54, 6, 6), x, 50, -20.3));
  for (const x of [-17, 117])
    for (const y of [12, 88]) flange.push(...roundSlotCuts(vec(x, y, -20.3), 14, 5, 6, 90));
  add('Slotted mounting flange', place(roundedStock(146, 112, 3, 5), 50, 50, -20.3), flange, trim);
  add(
    'Controller hatch',
    place(bevelStock(35, 60, 2, 3), 64.5, 57.5, 33.2),
    hatch,
    caseFinish.window,
    'pmma',
  );
  for (const [i, { x, y }] of screws.entries()) {
    const name = 'Hatch ' + (i + 1);
    add(name + ' shank', place(round(2.5, 5), x, y, 31.7), [], trim, 'aluminium');
    add(
      name + ' socket head',
      place(round(4.5, 1.5), x, y, 34.95),
      [place({ kind: 'hexagon', acrossFlatsMm: 2, heightMm: 2 }, x, y, 35.9)],
      trim,
      'aluminium',
    );
  }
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
    add(name + 'through bolt', place(round(2.95, 54), x, y, 5.2), [], silver, 'aluminium');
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
      caseFinish.rubber,
    );
  }
  return { version: 1, objects: parts.map(machineModelCadSolid) };
}
