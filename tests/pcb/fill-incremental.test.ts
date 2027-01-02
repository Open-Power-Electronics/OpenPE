import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';
import { emptyCircuit, uid, type Circuit, type Point } from '../../lib/circuit';
import { ownProjectData } from '../../lib/project/immutable';
import { projectFromNativeFiles } from '../../lib/kicad/project';
import { createPCBInteractiveDrag } from '../../lib/pcb/routing/interactive-drag';
import {
  serializePCB,
  type BoardZone,
  type Footprint,
  type Pad,
  type PCB,
} from '../../lib/pcb/board';
import { createEmptyPCB } from '../../lib/pcb/layout';
import { fillCopperZones, refreshPCBFill } from '../../lib/pcb/fill/solve';
import { sameCopperZoneClip, type CopperZoneClip } from '../../lib/pcb/polygons';
import { rectangle } from '../fixtures/copper-fill';
import { seededRandom } from '../fixtures/seeded-random';

const { readNativeProject } = createRequire(import.meta.url)('../../electron/native-project.cjs');

function zonesOf(board: PCB): BoardZone[] {
  return [...board.zones, ...board.footprints.flatMap((footprint) => footprint.zones ?? [])];
}

function pcbBytes(board: PCB, schematic: Circuit): string {
  return serializePCB(board, schematic);
}

function assertSameBytes(left: PCB, right: PCB, schematic: Circuit, label: string) {
  const full = pcbBytes(left, schematic);
  const incremental = pcbBytes(right, schematic);
  if (full === incremental) return;
  let index = 0;
  const limit = Math.min(full.length, incremental.length);
  while (index < limit && full[index] === incremental[index]) index += 1;
  throw new Error(
    `${label} .kicad_pcb bytes differ at ${index} (${full.length} vs ${incremental.length}): ${JSON.stringify(full.slice(Math.max(0, index - 30), index + 70))} <> ${JSON.stringify(incremental.slice(Math.max(0, index - 30), index + 70))}`,
  );
}

function fillBytes(board: PCB): string {
  return JSON.stringify(zonesOf(board).map((zone) => [zone.id, zone.filledPolygons]));
}

function edited(board: PCB, change: (board: PCB) => void): PCB {
  const copy = structuredClone(board);
  change(copy);
  return ownProjectData(copy, board);
}

function compareRefresh(previous: PCB, next: PCB, schematic: Circuit, label: string) {
  const incremental = refreshPCBFill(previous, next, true);
  const full = refreshPCBFill(previous, next, false);
  assertSameBytes(full, incremental, schematic, label);
  const again = refreshPCBFill(previous, next, true);
  assertSameBytes(full, again, schematic, `${label} repeated`);
  for (const zone of zonesOf(incremental)) {
    if (!zone.filledPolygons) continue;
    const reused = zonesOf(again).find((item) => item.id === zone.id);
    assert.equal(reused?.filledPolygons, zone.filledPolygons, `${label} contour identity`);
  }
  return { incremental, full };
}

const schematic = emptyCircuit();

function line(start: Point, end: Point) {
  return { id: uid(), layer: 'Edge.Cuts' as const, width: 0.05, start, end };
}

function pad(partial: Omit<Pad, 'id' | 'number' | 'rotation'> & { rotation?: number }): Pad {
  return { id: uid(), number: '1', rotation: 0, ...partial };
}

function footprint(
  partial: Omit<Footprint, 'id' | 'symbolId' | 'libraryId' | 'graphics'> & {
    graphics?: Footprint['graphics'];
  },
): Footprint {
  return {
    id: uid(),
    symbolId: null,
    libraryId: 'Test:Pad',
    graphics: [],
    ...partial,
  };
}

function pour(
  partial: Omit<BoardZone, 'id' | 'clearance' | 'minThickness' | 'thermalGap' | 'thermalBridge'> &
    Partial<BoardZone>,
): BoardZone {
  return {
    id: uid(),
    clearance: 0.3,
    minThickness: 0.2,
    thermalGap: 0.3,
    thermalBridge: 0.3,
    ...partial,
  };
}

function makeBoard(corners = 4): PCB {
  const gnd = uid();
  const signal = uid();
  const board = createEmptyPCB();
  board.nets = [
    { id: gnd, name: 'GND' },
    { id: signal, name: 'SIGNAL' },
  ];
  const outline = rectangle(0, 0, 40, 24);
  board.graphics = outline.map((start, index) => line(start, outline[(index + 1) % 4]));
  const polygon =
    corners === 4
      ? rectangle(-1, -1, 42, 26)
      : Array.from({ length: corners }, (_, index) => {
          const angle = (index / corners) * Math.PI * 2;
          return { x: 20 + 16 * Math.cos(angle), y: 12 + 10 * Math.sin(angle) };
        });
  board.zones = [
    pour({
      netId: signal,
      layer: 'F.Cu',
      outline: rectangle(28, 2, 8, 6),
      priority: 2,
    }),
    pour({
      netId: gnd,
      layer: 'F.Cu',
      outline: polygon,
      holes: [rectangle(16, 9, 4, 3)],
      priority: 1,
      padConnection: 'yes',
    }),
    pour({
      netId: null,
      layer: 'F.Cu',
      outline: rectangle(22, 14, 3, 3),
      clearance: 0.2,
      keepout: { tracks: false, vias: false, pads: false, copperpour: true, footprints: false },
    }),
  ];
  board.tracks = [
    {
      id: uid(),
      netId: signal,
      layer: 'F.Cu',
      width: 0.4,
      start: { x: 6, y: 6 },
      end: { x: 18, y: 16 },
    },
  ];
  board.vias = [
    { id: uid(), netId: signal, x: 8, y: 18, diameter: 1.2, drill: 0.6 },
    { id: uid(), netId: signal, x: 180, y: 180, diameter: 1, drill: 0.5 },
  ];
  board.footprints = [
    footprint({
      x: 10,
      y: 12,
      rotation: 0,
      side: 'front',
      pads: [
        pad({
          x: 0,
          y: 0,
          type: 'smd',
          shape: 'rect',
          size: { x: 1.4, y: 1.4 },
          netId: gnd,
          zoneConnect: 1,
          thermalBridgeAngle: 20,
        }),
      ],
    }),
    footprint({
      x: -3,
      y: 8,
      rotation: 0,
      side: 'front',
      pads: [
        pad({
          x: 0,
          y: 0,
          type: 'smd',
          shape: 'rect',
          size: { x: 2, y: 2 },
          netId: signal,
          layers: ['F.Cu'],
        }),
      ],
    }),
    footprint({
      x: 24,
      y: 8,
      rotation: 10,
      side: 'front',
      pads: [
        pad({
          x: 0,
          y: 0,
          type: 'smd',
          shape: 'roundrect',
          size: { x: 2, y: 1.2 },
          netId: signal,
          roundrectRatio: 0.25,
        }),
      ],
    }),
    footprint({
      x: 12,
      y: 4,
      rotation: 0,
      side: 'front',
      pads: [
        pad({
          x: 0,
          y: 0,
          type: 'thru_hole',
          shape: 'circle',
          size: { x: 1.6, y: 1.6 },
          drill: 0.8,
          drillOffset: { x: 0.15, y: 0 },
          netId: signal,
        }),
      ],
    }),
  ];
  return board;
}

test('clip reuse requires the complete ordered sweep, holes, priority offsets and thickness', () => {
  const polygon = (x: number) => ({
    outer: rectangle(x, 0, 20, 20),
    holes: [rectangle(x + 2, 1, 2, 2), rectangle(x + 7, 5, 5, 5)],
  });
  const job: CopperZoneClip = {
    region: [polygon(0)],
    obstacles: [polygon(-1000), polygon(1000)],
    priority: [[polygon(10)], { gap: 0.3, polygons: [polygon(15)] }],
    thickness: 0.25,
  };
  assert.ok(sameCopperZoneClip(job, structuredClone(job)));
  const mutations: ((next: CopperZoneClip) => void)[] = [
    (next) => next.region[0].outer.reverse(),
    (next) => next.region[0].holes.reverse(),
    (next) => next.region[0].holes[1].pop(),
    (next) => next.obstacles.reverse(),
    (next) => next.obstacles.pop(),
    (next) => (next.obstacles[1].holes[1][2].y += 1e-10),
    (next) => next.priority.reverse(),
    (next) => next.priority.shift(),
    (next) => (next.priority[0] = { gap: 0, polygons: [polygon(10)] }),
    (next) => (next.priority[1] = { gap: 0.31, polygons: [polygon(15)] }),
    (next) => (next.priority[1] = { gap: 0.3, polygons: [polygon(15.001)] }),
    (next) => (next.thickness += 0.01),
  ];
  for (const change of mutations) {
    const next = structuredClone(job);
    change(next);
    assert.equal(sameCopperZoneClip(job, next), false);
    assert.equal(sameCopperZoneClip(next, job), false);
  }
});

test('lower pours can alternate clearances against the same higher priority copper', () => {
  const { nets, graphics } = makeBoard();
  const top = pour({
    netId: nets[0].id,
    layer: 'F.Cu',
    outline: rectangle(16, 1, 8, 22),
    priority: 2,
  });
  const strips = [0.3, 1.2, 0.3].map((clearance, index) =>
    pour({
      netId: nets[1].id,
      layer: 'F.Cu',
      outline: rectangle(4, 3 + index * 6, 32, 4),
      priority: 1,
      clearance,
    }),
  );
  const fill = (lower: BoardZone[]) =>
    fillCopperZones({ ...createEmptyPCB(), nets, graphics, zones: [top, ...lower] });
  const together = fill(strips);
  for (const [i, strip] of strips.entries()) {
    const isolated = fill([strip]).zones[1].filledPolygons;
    assert.equal(isolated?.length, 2);
    assert.deepEqual(together.zones[i + 1].filledPolygons, isolated);
  }
  assert.notDeepEqual(
    together.zones[2].filledPolygons,
    fill([{ ...strips[1], clearance: 0.3 }]).zones[1].filledPolygons,
  );
});

test('a later target cannot borrow contours from an untargeted pour', () => {
  const all = ownProjectData(fillCopperZones(makeBoard(4)));
  const partial = edited(all, (board) => {
    delete board.zones[1].filledPolygons;
  });
  const moved = edited(partial, (board) => {
    board.footprints[0].x += 0.6;
  });
  const first = compareRefresh(partial, moved, schematic, 'one saved pour');
  assert.equal(first.incremental.zones[1].filledPolygons, undefined);
  const both = compareRefresh(all, moved, schematic, 'both saved pours');
  assert.ok(both.incremental.zones[1].filledPolygons);
  const again = compareRefresh(partial, moved, schematic, 'back to one saved pour');
  assert.equal(again.incremental.zones[1].filledPolygons, undefined);
  assert.equal(fillBytes(first.incremental), fillBytes(again.incremental));
});

test('incremental refill matches a full refill on holes, thermals, keepouts and large outlines', () => {
  for (const corners of [4, 24]) {
    const filled = ownProjectData(fillCopperZones(makeBoard(corners)));
    const moved = edited(filled, (board) => {
      board.footprints[0].x += 0.6;
      board.footprints[1].x = 2;
    });
    const first = compareRefresh(filled, moved, schematic, `${corners} corners`);
    assert.notEqual(fillBytes(first.full), fillBytes(filled));
    const boundary: [string, (board: PCB) => void][] =
      corners === 4
        ? [
            [
              'clearance boundary',
              (board) => {
                board.footprints[1].x = -1.2;
              },
            ],
            [
              'clearance overlap',
              (board) => {
                board.footprints[1].x = -0.9;
              },
            ],
            [
              'clearance gap',
              (board) => {
                board.footprints[1].x = -1.8;
              },
            ],
            [
              'exact edge',
              (board) => {
                board.footprints[1].x = -1.25;
              },
            ],
            [
              'pad shape',
              (board) => {
                board.footprints[1].pads[0].shape = 'circle';
              },
            ],
            [
              'pad layer',
              (board) => {
                board.footprints[1].pads[0].layers = ['B.Cu'];
              },
            ],
          ]
        : [];
    const cases: [string, (board: PCB) => void][] = [
      ...boundary,
      [
        'thermal angle',
        (board) => {
          board.footprints[0].pads[0].thermalBridgeAngle = 70;
        },
      ],
      [
        'via net',
        (board) => {
          board.vias[0].netId = board.nets[0].id;
        },
      ],
      [
        'track net',
        (board) => {
          board.tracks[0].netId = board.nets[0].id;
        },
      ],
      [
        'roundrect ratio',
        (board) => {
          board.footprints[2].pads[0].roundrectRatio = 0.5;
        },
      ],
      [
        'drill offset',
        (board) => {
          board.footprints[3].pads[0].drillOffset = { x: 1.6, y: 0.4 };
        },
      ],
      [
        'zone hole',
        (board) => {
          board.zones[1].holes = [rectangle(16, 9, 5, 4)];
        },
      ],
      [
        'inward outline',
        (board) => {
          const edge = board.graphics[0];
          edge.kind = 'arc';
          edge.mid = { x: 20, y: 3 };
        },
      ],
    ];
    for (const [label, change] of cases) {
      const next = edited(moved, change);
      // A track-only edit bypasses reuse. Keep a footprint difference so the
      // track net is part of the cached input record.
      const previous = label === 'track net' ? filled : moved;
      const result = compareRefresh(previous, next, schematic, `${corners} ${label}`);
      assert.notEqual(fillBytes(result.full), fillBytes(first.full), `${corners} ${label} copper`);
    }
  }
});

test('randomized footprint drags match a full refill byte for byte', async () => {
  const projects = [
    'examples/emc-flyback/emc-flyback.kicad_pro',
    'examples/references/lmr12010-sot236-buck/lmr12010-sot236-buck.kicad_pro',
  ];
  for (const [index, path] of projects.entries()) {
    const project = await projectFromNativeFiles(await readNativeProject(path));
    let board = ownProjectData(project.pcb!);
    if (!zonesOf(board).some((zone) => zone.filledPolygons?.length))
      board = ownProjectData(fillCopperZones(board));
    const sample = seededRandom(20261112 + index);
    const footprints = board.footprints.filter(
      (footprint) =>
        !footprint.locked &&
        !footprint.graphics.some(
          (graphic) => graphic.layer.endsWith('.Cu') || graphic.layer === 'Edge.Cuts',
        ) &&
        !footprint.zones?.some((zone) => zone.keepout),
    );
    const picked = footprints
      .map((footprint) => ({ footprint, order: sample() }))
      .sort((left, right) => left.order - right.order)
      .slice(0, 8);
    assert.ok(picked.length >= 4, path);
    let compared = 0;
    for (const { footprint } of picked) {
      const engine = createPCBInteractiveDrag(board, [{ kind: 'footprint', id: footprint.id }], {
        clearance: 0.25,
      });
      for (const distance of [0.35, 1.4, 2.8]) {
        const angle = sample() * Math.PI * 2;
        const preview = engine.preview({
          x: Math.cos(angle) * distance,
          y: Math.sin(angle) * distance,
        });
        if (preview.error || preview.board === board) continue;
        const next = ownProjectData(preview.board, board);
        compareRefresh(
          board,
          next,
          project.schematic,
          `${path} ${footprint.reference ?? footprint.id} ${distance}`,
        );
        compared += 1;
      }
    }
    assert.ok(compared >= 4, `${path} compared ${compared}`);
  }
});
