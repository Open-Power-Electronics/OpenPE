import type { Circuit } from '../lib/circuit';
import {
  machineModelCadSolid,
  type MachiningShape,
  type MachiningCut,
  type MachiningPart,
} from '../lib/model-cad-machining';
import { modelCadBoardBounds, type ModelCAD } from '../lib/model-cad';
import type { PCB } from '../lib/pcb';
import { padDrillPosition } from '../lib/pcb-layout';

/** Fail generation if the example no longer matches the reference installation. */
export function emcFlybackModelCad(
  board: PCB,
  schematic: Circuit,
  identity: (key: string) => string,
): ModelCAD {
  const { minX, minY, maxX, maxY } = modelCadBoardBounds(board);
  if (maxX - minX !== 100 || maxY - minY !== 76 || board.thickness !== 1.6)
    throw new Error('Check EMC Flyback enclosure dimensions against the PCB.');
  const center = { x: minX + 50, y: minY + 38 };
  const references = new Map(schematic.parts.map((part) => [part.id, part.ref]));
  const footprints = new Map(
    board.footprints.map((fp) => [fp.symbolId ? references.get(fp.symbolId) : fp.reference, fp]),
  );
  function assertPosition(ref: string, x: number, y: number, drill?: number) {
    const fp = footprints.get(ref);
    const pad = fp?.pads.find((p) => p.drill === drill);
    const at = drill ? fp && pad && padDrillPosition(fp, pad) : fp;
    if (!at || Math.hypot(at.x - minX - x, at.y - minY - y) > 1e-6)
      throw new Error(`Check the EMC enclosure alignment at ${ref}.`);
  }
  for (const [ref, y] of Object.entries(flybackSocketLayouts.openpe))
    assertPosition(ref, ref === 'J3' || ref === 'J4' ? 89 : 11, y - 9);
  assertPosition('MH1', 3.8, 3.8, 3.2);
  assertPosition('MH2', 96.2, 3.8, 3.2);
  assertPosition('MH3', 3.8, 72.2, 3.2);
  assertPosition('MH4', 96.2, 72.2, 3.2);
  assertPosition('MH5', 24.5, 53.3, 3.2);
  assertPosition('Q1', 19.74, 40.68, 7);
  return {
    version: 1,
    objects: flybackMachiningSteps(
      center,
      board.thickness,
      'openpe',
      (name) => identity('model-cad:' + (name === 'Transparent cover' ? 'cover' : name)),
      (ref) => footprints.get(ref)!.id,
    ).map(machineModelCadSolid),
  };
}

// AI-PCB-layout e1b9a64, Rev E drawing and the two MECH footprint STEP models.
// Drawing X starts at the left wall's inside face, Y at the upper floor edge,
// Z on top of the floor. The two moved Home jacks need their own slot centres.
export const flybackSocketLayouts = {
  'rev-e': { J1: 21.7, J2: 40.75, J3: 21.6, J4: 38.6, J5: 64.8 },
  openpe: { J1: 22.55, J2: 40.75, J3: 22.55, J4: 38.6, J5: 64.8 },
};
const mounts = [
  [6.8, 12.8],
  [99.2, 12.8],
  [6.8, 81.2],
  [99.2, 81.2],
  [27.5, 62.3],
];
const pillars = [
  [8, 4.5],
  [98, 4.5],
  [8, 89.5],
  [98, 89.5],
];
const vec = (x = 0, y = 0, z = 0) => ({ x, y, z });

const place = (shape: MachiningShape, x: number, y: number, z: number): MachiningCut => ({
  shape,
  center: vec(x, y, z),
  rotation: vec(),
});
const box = (x: number, y: number, z: number, bend?: number): MachiningShape => ({
  kind: 'box',
  size: vec(x, y, z),
  ...(bend
    ? {
        edgeTreatment: {
          kind: 'fillet',
          distanceMm: bend,
          edges: ['profile:bottom:1', 'profile:bottom:3'],
        },
      }
    : {}),
});
const round = (diameterMm: number, heightMm: number, topDiameterMm?: number): MachiningShape => ({
  kind: 'cylinder',
  diameterMm,
  heightMm,
  ...(topDiameterMm === undefined ? {} : { topDiameterMm }),
});

function channel(slots: typeof flybackSocketLayouts.openpe, thickness: number) {
  const tools = [place(box(106, 96, 32, 3), 53, 47, 16)];
  for (const [x, y] of [...mounts, ...pillars]) {
    // At the underside (z = -3) the 90° countersink is Ø6.5. Overrun both
    // faces without changing the cone's intersection with the Ø3.4 bore.
    tools.push(place(round(3.4, 5), x, y, -1.5), place(round(8.5, 2.75, 3), x, y, -2.625));
  }
  const axis = 8 + thickness + 5.5;
  for (const [x, offsets] of [
    [-1.5, [slots.J1, slots.J2, slots.J5]],
    [107.5, [slots.J3, slots.J4]],
  ] as const) {
    for (const [index, y] of offsets.entries()) {
      if (!(y > 6 && y < 88) || offsets.slice(0, index).some((other) => Math.abs(other - y) <= 12))
        throw new Error('Socket slots must be separate and clear of the wall ends.');
      const root = place(round(12, 5), x, y, axis);
      root.rotation.y = 90;
      tools.push(root, place(box(5, 12, 32 - axis), x, y, (32 + axis) / 2));
    }
  }
  tools.push(place(round(2.5, 5), 22.74, 49.68, -1.5));
  return tools;
}

function cover() {
  const tools = pillars.map(([x, y]) => place(round(3.4, 5), x, y, 31.5));
  for (const [left, right, y] of [
    [19.5, 36.5, 11.5],
    [19.5, 36.5, 16.5],
    [64.5, 83.5, 25],
    [64.5, 83.5, 30],
    [64.5, 83.5, 35],
  ]) {
    tools.push(
      place(box(right - left, 3, 5), (left + right) / 2, y, 31.5),
      place(round(3, 5), left, y, 31.5),
      place(round(3, 5), right, y, 31.5),
    );
  }
  return tools;
}

// Drawing dimensions for offline generation and checks only. Each entry is
// one ordinary machining operation with explicit stock and individual cuts.
export function flybackMachiningSteps(
  center: { x: number; y: number },
  thickness: number,
  layout: keyof typeof flybackSocketLayouts,
  identity: (name: string) => string,
  mountFootprint?: (ref: string) => string,
): MachiningPart[] {
  const parts: MachiningPart[] = [];
  function add(
    name: string,
    blank: MachiningCut,
    material: MachiningPart['material'] = 'aluminium',
    color?: string,
    cuts: MachiningCut[] = [],
    footprintId?: string,
  ) {
    parts.push({
      id: identity(name),
      ...(footprintId && { footprintId }),
      name,
      material,
      opacity: material === 'pmma' ? 0.3 : 1,
      ...(color ? { color } : {}),
      origin: vec(center.x - 53, center.y - 47, -8 - thickness / 2),
      rotation: blank.rotation,
      stock: { shape: blank.shape, center: blank.center },
      cuts,
    });
  }
  add(
    'Aluminium U-channel',
    place(box(112, 94, 33, 6), 53, 47, 13.5),
    'aluminium',
    undefined,
    channel(flybackSocketLayouts[layout], thickness),
  );
  add('Transparent cover', place(box(112, 94, 3), 53, 47, 31.5), 'pmma', undefined, cover());
  // Match the source assembly's simplified heads. Q1's screw, insulating
  // washer and pad already belong to the separate Q1 package model.
  for (const [i, [x, y]] of [...mounts, ...pillars].entries()) {
    const pillar = i >= mounts.length;
    const label = pillar ? 'Cover ' + (i - mounts.length + 1) : 'MH' + (i + 1);
    const height = pillar ? 30 : 8;
    const nylon = i < 4;
    const footprintId = pillar ? undefined : mountFootprint?.(label);
    add(
      label + (pillar ? ' pillar' : ' stand-off'),
      place({ kind: 'hexagon', acrossFlatsMm: 5.5, heightMm: height }, x, y, height / 2),
      nylon ? 'plastic' : 'aluminium',
      nylon ? '#D9D4BF' : '#575963',
      [place(round(2.5, height + 2), x, y, height / 2)],
      footprintId,
    );
    add(
      label + ' countersunk head',
      place(round(6.2, 1.5, 3), x, y, -2.25),
      'aluminium',
      '#575963',
      [],
      footprintId,
    );
    add(
      label + ' pan head',
      place(
        {
          ...round(5.5, 1.8),
          edgeTreatment: { kind: 'fillet', distanceMm: 0.6, edges: ['profile:top:0'] },
        },
        x,
        y,
        (pillar ? 33 : 8 + thickness) + 0.9,
      ),
      nylon || pillar ? 'plastic' : 'aluminium',
      nylon || pillar ? '#D9D4BF' : '#575963',
      [],
      footprintId,
    );
  }
  for (const [i, [x, y]] of [
    [16, 25],
    [16, 69],
    [90, 25],
    [90, 69],
  ].entries())
    add('Rubber foot ' + (i + 1), place(round(10, 3), x, y, -4.5), 'plastic', '#202124');
  return parts;
}
