import assert from 'node:assert/strict';
import { modelCadBoardBounds, type ModelCAD } from '../../../lib/assembly/cad/geometry';
import { roundSlotCuts } from '../../../lib/assembly/cad/cut-layout';
import {
  machineModelCadSolid,
  type MachiningCut,
  type MachiningPart,
} from '../../../lib/assembly/cad/machining';
import type { Project } from '../../../lib/project/model';
import {
  box,
  bevelStock,
  caseFinish,
  round,
  roundedStock,
  place,
  vec,
  wallWindow,
} from '../shared/machining';
import { featuredFinish } from '../shared/finishes';

// All locations are relative to the upper left board extent in millimetres.
// Boards without fixing holes sit in edge saddles. No drilled PCB changes.
export function converterCase(
  project: Project,
  stem: string,
  code: string,
  stable: (key: string) => string,
): ModelCAD {
  const pcb = project.pcb!,
    bounds = modelCadBoardBounds(pcb);
  const width = +(bounds.maxX - bounds.minX).toFixed(6),
    depth = +(bounds.maxY - bounds.minY).toFixed(6);
  const cx = width / 2,
    cy = depth / 2,
    half = pcb.thickness / 2;
  const finish = featuredFinish(stem),
    floor = -7;
  const sizes: Record<string, number[]> = {
    BUCK: [40.9, 70.9, 16],
    ACF: [55.88, 44.196, 13],
    SEPIC: [100, 50, 17],
  };
  const [w, d, top] = sizes[code];
  assert.deepEqual([width, depth], [w, d], stem);
  const z = top + 1.5;
  const parts: MachiningPart[] = [];
  const stock = code === 'ACF' ? roundedStock : bevelStock;
  const corner = code === 'ACF' ? 5 : 4.5;
  function part(
    name: string,
    raw: MachiningCut,
    cuts: MachiningCut[],
    color: string,
    material: MachiningPart['material'] = 'plastic',
    footprintId?: string,
  ) {
    parts.push({
      id: stable('case:' + name),
      name,
      material,
      color,
      opacity: material === 'pmma' ? caseFinish.coverOpacity : 1,
      origin: vec(bounds.minX, bounds.minY, 0),
      rotation: raw.rotation,
      stock: { shape: raw.shape, center: raw.center },
      cuts,
      ...(footprintId ? { footprintId } : {}),
    });
  }
  function anchor(name: string) {
    const sym = project.schematic.parts.find((p) => p.ref === name)!;
    const fp = pcb.footprints.find((f) => f.symbolId === sym.id)!;
    assert.ok(fp, name);
    return {
      x: +(fp.x - bounds.minX).toFixed(6),
      y: +(fp.y - bounds.minY).toFixed(6),
      id: fp.id,
      angle: fp.rotation,
    };
  }
  const forward = code === 'ACF';
  const shoulder = forward ? 8.128 : 0;
  const inner = (width: number, depth: number, x: number, y: number) =>
    place(
      forward ? box(width, depth, top - floor + 2) : bevelStock(width, depth, top - floor + 2, 1.4),
      x,
      y,
      (top + floor) / 2 + 1,
    );
  const pan = [inner(w + 12, d + 12 - shoulder, cx, cy - shoulder / 2)];
  const lid: MachiningCut[] = [];
  const vent = (x: number, y: number, length: number, angle: number) =>
    lid.push(...roundSlotCuts(vec(x, y, z), length, 2.4, 6, angle));
  const window = (x: number, y: number, a: number, b: number) =>
    lid.push(place(roundedStock(a, b, 6, 1.3), x, y, z));
  const front = (x: number, length: number) =>
    pan.push(place(wallWindow('XZ', length, 12, 8, 1.5), x, d + 7.5, 6.1));
  const j1 = anchor('J1'),
    j2 = anchor('J2');
  if (code === 'BUCK') {
    for (const j of [j1, j2]) {
      assert.equal(j.angle, 0);
      front(j.x + 2.5, 13);
      window(j.x + 2.5, j.y, 12, 9);
    }
    // Narrow upright shell. Centre the stepped exhaust over the choke.
    for (const [i, length] of [16, 23, 30, 30, 23, 16].entries())
      vent(cx + 4, 11 + 6.5 * i, length, 0);
    for (const x of [-7.5, w + 7.5])
      for (const mid of [-2, 3, 8]) pan.push(place(wallWindow('YZ', 38, 2.4, 6, 1), x, cy, mid));
  } else if (code === 'ACF') {
    assert.deepEqual([j1.x, j1.y, j2.x, j2.y], [8.255, 40.5129, 51.435, 3.6829]);
    // The J1 tongue projects 8.128 mm past the front edge. Extend the
    // cavity under J1 only. Cut the same shoulder into pan and cover.
    const neck = 18;
    pan.push(inner(neck + 3, shoulder + 2, (neck - 9) / 2, d + 5 - shoulder / 2));
    const relief = (height: number, mid: number) =>
      place(
        roundedStock(w + 12 - neck, shoulder + 3, height, 2.5),
        (w + 12 + neck) / 2,
        d + 10.5 - shoulder / 2,
        mid,
      );
    pan.push(relief(top - floor + 6, (top + floor - 3) / 2));
    lid.push(relief(6, z));
    for (const j of [j1, j2]) window(j.x, j.y, 8.5, 7);
    for (const [i, length] of [14, 18, 22, 22, 18, 14].entries())
      vent(12 + i * 6.4, 17, length, 64);
    for (const x of [-7.5, w + 7.5])
      for (let i = 0; i < 5; i++)
        pan.push(place(wallWindow('YZ', 2.8, 11, 6, 1.3), x, 7.5 + 5 * i, 3.5));
  } else if (code === 'SEPIC') {
    for (const j of [j1, j2]) {
      assert.equal(Math.abs(j.angle), 180);
      front(j.x - 2.5, 13);
      window(j.x - 2.5, j.y, 12, 9);
    }
    for (const key of ['RV1', 'RV2', 'RV3']) {
      const p = anchor(key);
      lid.push(place(round(4.6, 6), p.x, p.y, z));
    }
    // Sink the rear wall behind three independent banks of inlet windows.
    for (const x of [18, 50, 82])
      for (const mid of [0, 6, 12])
        pan.push(place(wallWindow('XZ', 25, 2.8, 6, 1.3), x, -7.5, mid));
    for (const [i, length] of [14, 18, 22, 26, 26, 22, 18].entries())
      vent(35 + i * 9, 17, length, 90);
  }
  const corners = [-3.1, w + 3.1].flatMap((x) =>
    [-3.1, d + 3.1 - (x > 0 ? shoulder : 0)].map((y) => ({ x, y })),
  );
  for (const { x, y } of corners) {
    lid.push(place(round(3.4, 6), x, y, z));
    pan.push(place(round(2.6, 4), x, y, floor - 0.5));
  }
  if (code === 'SEPIC')
    for (let i = 1; i <= 4; i++) {
      const p = anchor('H' + i);
      pan.push(place(round(3.4, 6), p.x, p.y, floor - 1.5));
    }
  part(
    'Recessed tray',
    place(stock(w + 18, d + 18, top - floor + 3, corner), cx, cy, (top + floor - 3) / 2),
    pan,
    finish.body,
  );
  part(
    'Clear service cover',
    place(stock(w + 18, d + 18, 3, corner), cx, cy, z),
    lid,
    finish.cover,
    'pmma',
  );
  for (const [i, { x, y }] of corners.entries()) {
    const tag = 'Corner ' + (i + 1) + ' ';
    part(
      tag + 'pillar',
      place(round(5.6, top - floor), x, y, (top + floor) / 2),
      [place(round(2.6, top - floor + 2), x, y, (top + floor) / 2)],
      finish.accent,
    );
    part(
      tag + 'shank',
      place(round(2.5, top - floor + 5), x, y, (top + floor + 1) / 2),
      [],
      caseFinish.silver,
      'aluminium',
    );
    part(
      tag + 'fastener',
      place(round(5.6, 1.65), x, y, top + 3.825),
      [place({ kind: 'hexagon', acrossFlatsMm: 2.5, heightMm: 2 }, x, y, top + 4.7)],
      caseFinish.silver,
      'aluminium',
    );
    part(tag + 'foot', place(round(7, 2.8), x, y, floor - 4.4), [], caseFinish.rubber);
  }
  if (code === 'SEPIC') {
    for (let i = 1; i <= 4; i++) {
      const { x, y, id } = anchor('H' + i);
      part(
        'H' + i + ' spacer',
        place(round(6, -floor - half), x, y, (floor - half) / 2),
        [place(round(3.4, 10), x, y, -3)],
        finish.accent,
        'plastic',
        id,
      );
      part(
        'H' + i + ' stud',
        place(round(3, half - floor + 3), x, y, (half + floor - 3) / 2),
        [],
        caseFinish.silver,
        'aluminium',
        id,
      );
      part(
        'H' + i + ' retainer',
        place(round(5.5, 1.5), x, y, half + 0.75),
        [],
        caseFinish.silver,
        'aluminium',
        id,
      );
    }
  } else {
    for (const x of [0, w])
      for (const y of [d * 0.28, d * 0.62]) {
        const id = (x ? 'East ' : 'West ') + (y < cy ? 'rear' : 'front');
        part(
          id + ' saddle',
          place(box(7.5, 6, -half - floor), x + (x ? 2.25 : -2.25), y, (floor - half) / 2),
          [],
          finish.accent,
        );
        part(
          id + ' stop',
          place(box(3, 6, 3), x + (x ? 1.7 : -1.7), y, 1.5 - half),
          [],
          finish.accent,
        );
      }
  }
  return { version: 1, objects: parts.map(machineModelCadSolid) };
}
