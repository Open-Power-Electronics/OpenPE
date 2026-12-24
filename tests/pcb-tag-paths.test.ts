import { projectSchematicSymbols } from '../lib/kicad-project';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { Matrix4 } from 'three';
import { tubeProjector, padTube, viaTube } from '../components/model-barrels';
import type { PCB } from '../lib/pcb';
import { createEmptyPCB } from '../lib/pcb-layout';
import { copperFillContour } from '../lib/pcb-polygons';
import { pcbTagPaths, type PCBTag } from '../lib/pcb-tag-paths';
import { projectComponentTags } from '../lib/kicad-project';
import { parseProject } from '../lib/project';
import { reversedTagReferences } from '../components/tag-route-direction';
import { tagRoutes } from '../components/TagRoutes';
import { defaultPCBDisplay } from '../lib/pcb-display';

const tag: PCBTag = { id: 'loop', symbolIds: ['a', 'b', 'c'], color: '#41a9ef' };
function fixture() {
  const board = createEmptyPCB();
  board.nets = [{ id: 'g', name: 'GND' }];
  const pad = (id: string, x: number, y: number, layer: 'F.Cu' | 'B.Cu' = 'F.Cu') => {
    board.footprints.push({
      id: 'f' + id,
      symbolId: id,
      libraryId: 'Test:Pad',
      x,
      y,
      rotation: 0,
      side: 'front',
      graphics: [],
      pads: [
        {
          id,
          number: '1',
          x: 0,
          y: 0,
          rotation: 0,
          type: 'smd',
          shape: 'rect',
          size: { x: 0.6, y: 0.6 },
          netId: 'g',
          layers: [layer],
        },
      ],
    });
  };
  function track(x: number, y: number, x2: number, y2: number, layer: 'F.Cu' | 'B.Cu' = 'F.Cu') {
    board.tracks.push({
      id: 't' + board.tracks.length,
      layer,
      netId: 'g',
      width: 0.4,
      start: { x, y },
      end: { x: x2, y: y2 },
    });
  }
  const read = () => pcbTagPaths(board, tag).nets[0];
  return { board, pad, track, read };
}
const rect = (x: number, y: number, x2: number, y2: number) => [
  { x, y },
  { x: x2, y },
  { x: x2, y: y2 },
  { x, y: y2 },
];

test('Net focus includes unlinked and same-package pads, excluding other nets and unused branches', () => {
  const { board, pad, track, read } = fixture();
  pad('a', 1, 1);
  pad('b', 9, 1);
  pad('c', 14, 1);
  pad('other', 14, 4);
  board.nets.push({ id: 'v', name: 'VBUS' });
  board.footprints[3].pads[0].netId = 'v';
  board.footprints[2].symbolId = null;
  const [b] = board.footprints.splice(1, 1);
  board.footprints[0].pads.push({ ...b.pads[0], x: 8, number: '2' });
  track(0, 1, 10, 1);
  track(5, 1, 5, 4);
  const before = structuredClone(board);
  assert.equal(read(), undefined);
  const result = pcbTagPaths(board, { netId: 'g' });
  assert.deepEqual(
    result.nets.map((n) => n.name),
    ['GND'],
  );
  const [net] = result.nets;
  assert.equal(net.color, undefined);
  assert.equal(net.error, undefined);
  assert.equal(net.copper.length, 1);
  assert.equal(net.copper[0].length, 8);
  assert.deepEqual(
    net.airwires.map((w) => [w.startPadId, w.endPadId].sort()),
    [['b', 'c']],
  );
  assert.deepEqual(board, before);
});

test('Tagged copper follows a shortest path and drops side stubs, loops and untagged endpoints', () => {
  const { board, pad, track, read } = fixture();
  pad('a', 1, 1);
  pad('b', 9, 1);
  pad('other', 5, 4);
  track(0, 1, 10, 1);
  track(5, 1, 5, 4);
  track(1, 1, 1, 4);
  track(1, 4, 9, 4);
  track(9, 4, 9, 1);
  const before = structuredClone(board);
  const result = read();
  assert.equal(result.error, undefined);
  assert.equal(result.copper.length, 1);
  assert.equal(result.copper[0].length, 8);
  assert.deepEqual(result.copper[0].steps, [
    {
      layer: 'F.Cu',
      start: { x: 1, y: 1 },
      end: { x: 9, y: 1 },
      trackId: 't0',
      width: 0.4,
    },
  ]);
  assert.deepEqual(result.airwires, []);
  assert.deepEqual(board, before);
  assert.deepEqual(pcbTagPaths(board, { ...tag, symbolIds: ['a'] }).nets, []);
});

test('Tag paint keeps routed elbows and widths inside a pour and excludes unused branches', () => {
  const { board, pad, track, read } = fixture();
  pad('a', 1, 1);
  pad('b', 8, 5);
  track(1.2, 1, 1.2, 3);
  track(1.2, 3, 8.2, 3);
  track(8.2, 3, 8.2, 5);
  track(5, 3, 5, 4);
  board.tracks[0].width = 0.25;
  board.tracks[1].width = 0.75;
  const outer = rect(0, 0, 10, 7);
  const zone: PCB['zones'][number] = {
    id: 'z',
    netId: 'g',
    layer: 'F.Cu',
    outline: outer,
    clearance: 0.25,
    minThickness: 0.2,
    thermalGap: 0.25,
    thermalBridge: 0.25,
    filledPolygons: [{ points: outer }],
  };
  const traces = read().copper[0].steps;
  assert.deepEqual(
    traces,
    board.tracks.slice(0, 3).map(({ layer, start, end, id, width }) => ({
      layer,
      start,
      end,
      trackId: id,
      width,
    })),
  );
  board.zones.push(zone);
  const result = read();
  assert.equal(result.error, undefined);
  const { steps, length } = result.copper[0];
  assert.equal(length, undefined);
  assert.deepEqual(steps, [{ layer: 'F.Cu', plane: steps[0].plane }, ...traces]);
  assert.deepEqual(new Set(steps[0].plane!.outer), new Set(outer));
  const layers = { ...defaultPCBDisplay(), copper: false };
  const routes = () => tagRoutes(board, pcbTagPaths(board, tag), { layers }).byLayer;
  assert.deepEqual(routes().get('F.Cu')![0].steps, traces);
  layers['F.Cu'] = false;
  assert.deepEqual(routes().get('F.Cu'), []);
});

test('A grazing land contact only terminates a highlight when no routed elbow enters the land', () => {
  const { board, pad, track, read } = fixture();
  pad('a', 1, 1);
  pad('b', 1.5, 5);
  track(1, 1, 1, 5);
  track(1, 5, 4, 5);
  assert.deepEqual(
    read().copper[0].steps.map((s) => [s.trackId, s.end]),
    [
      ['t0', { x: 1, y: 5 }],
      ['t1', { x: 1.5, y: 5 }],
    ],
  );
  board.tracks.pop();
  const result = read();
  assert.deepEqual(result.airwires, []);
  assert.deepEqual(
    result.copper[0].steps.map((s) => s.trackId),
    ['t0'],
  );
});

test('Overlapping end caps do not bypass the routed chamfer, and overlaps never create a painted chord', () => {
  const { board, pad, track, read } = fixture();
  pad('a', 1, 1);
  pad('b', 5, 4);
  track(1, 1, 4.8, 1);
  track(4.8, 1, 5, 1.2);
  track(5, 1.2, 5, 4);
  assert.deepEqual(
    read().copper[0].steps.map((s) => s.trackId),
    ['t0', 't1', 't2'],
  );
  board.tracks.splice(1, 1);
  const overlap = read();
  assert.equal(overlap.airwires.length, 0);
  assert.deepEqual(
    overlap.copper[0].steps.map((s) => [s.trackId, s.start, s.end]),
    board.tracks.map((t) => [t.id, t.start, t.end]),
  );
});

test('A pour bridges two native trace ends without extending either beyond its actual endpoint', () => {
  const { board, pad, track, read } = fixture();
  pad('a', 0, 1);
  pad('b', 10, 3);
  track(0, 1, 2, 1);
  track(2, 1, 5, 1);
  track(10, 3, 6, 3);
  const outer = rect(4, 0, 7, 4);
  board.zones.push({
    id: 'z',
    netId: 'g',
    layer: 'F.Cu',
    outline: outer,
    clearance: 0.25,
    minThickness: 0.2,
    thermalGap: 0.25,
    thermalBridge: 0.25,
    filledPolygons: [{ points: outer }],
  });
  const result = read();
  assert.equal(result.error, undefined);
  assert.deepEqual(
    result.copper[0].steps.filter((s) => s.trackId).map((s) => [s.trackId, s.start, s.end]),
    [
      ['t0', { x: 0, y: 1 }, { x: 2, y: 1 }],
      ['t1', { x: 2, y: 1 }, { x: 5, y: 1 }],
      ['t2', { x: 6, y: 3 }, { x: 10, y: 3 }],
    ],
  );
  const sheets = result.copper[0].steps.filter((s) => s.plane);
  assert.equal(sheets.length, 1);
  assert.deepEqual(new Set(sheets[0].plane!.outer), new Set(outer));
});

test('Nets and tags collapse only touching fills and retain the continuous native trace', () => {
  const { board, pad, track, read } = fixture();
  board.nets[0].name = 'VBUS';
  pad('a', 1, 1);
  pad('b', 9, 1);
  track(1, 1, 9, 1);
  const zone = {
    id: 'left',
    netId: 'g',
    layer: 'F.Cu' as const,
    outline: rect(0, 0, 10, 4),
    clearance: 0.25,
    minThickness: 0.2,
    thermalGap: 0.25,
    thermalBridge: 0.25,
    filledPolygons: [{ points: rect(0, 0, 4, 4) }, { points: rect(6, 0, 10, 4) }],
  };
  board.zones.push(zone);
  const net = () => pcbTagPaths(board, { netId: 'g' }).nets[0];
  const { steps } = read().copper[0];
  assert.deepEqual(net().copper, read().copper);
  assert.equal(steps.length, 3);
  const sheets = steps.filter((s) => s.plane);
  assert.equal(sheets.length, 2);
  assert.notEqual(sheets[0].plane, sheets[1].plane);
  const trace = steps.find((s) => s.trackId);
  assert.deepEqual(trace, {
    trackId: 't0',
    layer: 'F.Cu',
    width: 0.4,
    start: { x: 1, y: 1 },
    end: { x: 9, y: 1 },
  });
  // The new copper connects the islands away from the straight trace.
  board.zones.push({ ...zone, id: 'bridge', filledPolygons: [{ points: rect(3, 3, 7, 4) }] });
  const merged = read().copper[0].steps;
  assert.equal(merged.filter((s) => s.plane).length, 1);
  assert.deepEqual(
    merged.filter((s) => s.trackId),
    [trace],
  );
  assert.deepEqual(net().copper, read().copper);
});

test('Nets and tags only connect sheets on different layers through actual plated copper', () => {
  const { board, pad, read } = fixture();
  pad('a', 1, 1);
  pad('b', 9, 1, 'B.Cu');
  const outer = rect(0, 0, 10, 3);
  for (const layer of ['F.Cu', 'B.Cu'] as const) {
    board.zones.push({
      id: layer,
      netId: 'g',
      layer,
      outline: outer,
      clearance: 0.25,
      minThickness: 0.2,
      thermalGap: 0.25,
      thermalBridge: 0.25,
      filledPolygons: [{ points: outer }],
    });
  }
  assert.equal(read().airwires.length, 1);
  assert.equal(pcbTagPaths(board, { netId: 'g' }).nets[0].airwires.length, 1);
  board.vias.push({ id: 'via', netId: 'g', x: 5, y: 1, diameter: 0.8, drill: 0.4 });
  const result = read();
  assert.deepEqual(result.airwires, []);
  assert.deepEqual(pcbTagPaths(board, { netId: 'g' }).nets[0].copper, result.copper);
  const { steps, vias } = result.copper[0];
  assert.deepEqual(
    steps.map((s) => s.layer),
    ['F.Cu', 'B.Cu'],
  );
  assert.ok(steps.every((s) => s.plane && !s.start && !s.end));
  assert.deepEqual(vias, [{ id: 'via', point: { x: 5, y: 1 } }]);
});

test('Copper and tag airwires coexist without following untagged pads, and use only plated layer transitions', () => {
  const { board, pad, track, read } = fixture();
  pad('a', 1, 1);
  pad('b', 5, 4, 'B.Cu');
  pad('c', 9, 4, 'B.Cu');
  pad('other', 8, 4, 'B.Cu');
  track(1, 1, 5, 1);
  track(5, 1, 5, 4, 'B.Cu');
  assert.equal(read().airwires.length, 2);
  board.vias.push({ id: 'via', netId: 'g', x: 5, y: 1, diameter: 0.8, drill: 0.4 });
  const result = read();
  assert.equal(result.error, undefined);
  assert.equal(result.copper[0].length, 7);
  assert.deepEqual(
    result.copper[0].steps.map((s) => s.layer),
    ['F.Cu', 'B.Cu'],
  );
  assert.deepEqual(result.copper[0].vias, [{ id: 'via', point: { x: 5, y: 1 } }]);
  assert.deepEqual(
    result.airwires.map((w) => [w.startPadId, w.endPadId]),
    [['b', 'c']],
  );
  track(5, 4, 9, 4, 'B.Cu');
  assert.equal(read().airwires.length, 0);
  assert.equal(read().copper.length, 2);
});

test('Assembly projects hollow via walls on both sides, with an open axial view', () => {
  const tube = viaTube({ id: 'v', netId: 'g', x: 0, y: 0, drill: 0.4, diameter: 0.8 });
  assert.ok(tube.bore.every((p) => Math.abs(Math.hypot(p.x, p.y) - 0.2) < 1e-8));
  assert.ok(tube.shell.every((p) => Math.abs(Math.hypot(p.x, p.y) - 0.225) < 1e-8));
  const axial = new Matrix4().makeScale(50, -50, -0.1);
  const flat = tubeProjector(axial)(tube, 1, -1)!.shape;
  assert.equal(flat.wall, '');
  assert.equal(flat.inside, '');
  assert.equal(flat.rim.match(/Z/g)?.length, 2);
  for (const sign of [-1, 1]) {
    const view = new Matrix4()
      .makeScale(50, -50, -0.1)
      .multiply(new Matrix4().makeRotationX(sign === 1 ? Math.PI / 4 : (3 * Math.PI) / 4));
    const result = tubeProjector(view)(tube, 2, -2)!;
    for (const path of [result.shape.wall, result.shape.inside]) {
      assert.match(path, /^M.+L.+Z$/);
      assert.doesNotMatch(path, /NaN|Infinity/);
    }
    assert.equal(result.shape.rim.match(/Z/g)?.length, 2);
  }
  assert.equal(tubeProjector(axial)(tube, 20, -20), undefined);
});

test('Only equal orthographic round barrels share contours on the same pair of planes', () => {
  const via = { id: 'a', netId: 'n', x: 0, y: 0, drill: 0.4, diameter: 0.8 };
  const a = viaTube(via);
  const b = viaTube({ ...via, id: 'b', x: 2, y: 3 });
  const view = new Matrix4()
    .makeScale(50, -50, -0.1)
    .multiply(new Matrix4().makeRotationX(Math.PI / 4));
  const project = tubeProjector(view);
  const first = project(a, 1, -1)!;
  const second = project(b, 1, -1)!;
  assert.equal(second.shape, first.shape);
  assert.equal(second.dx - first.dx, 100);
  assert.ok(Math.abs(second.dy - first.dy - 150 * Math.SQRT1_2) < 1e-8);
  const stretched = project(b, 2, -1)!.shape;
  assert.notEqual(stretched.wall, first.shape.wall);
  assert.equal(stretched.rim, first.shape.rim);
  assert.equal(stretched.gradient, first.shape.gradient);
  assert.notEqual(project(viaTube({ ...via, x: 1, drill: 0.6 }), 1, -1)!.shape, first.shape);
  assert.equal(project(viaTube({ ...via, y: 50 }), 1, -1), undefined);
  const perspective = view.clone();
  perspective.elements[3] = 0.1;
  const individual = tubeProjector(perspective);
  assert.notEqual(individual(a, 1, -1)!.shape.wall, individual(b, 1, -1)!.shape.wall);
});

test('Assembly plated slots keep the rotated drill offset and the two native arc centers', () => {
  const { board, pad } = fixture();
  pad('slotted', 4, 7);
  const f = board.footprints[0];
  f.rotation = 90;
  const p = {
    ...f.pads[0],
    type: 'thru_hole' as const,
    drill: 0.8,
    drillSlot: { axis: 'x' as const, length: 2.4 },
    drillOffset: { x: 0.3, y: 0 },
  };
  const tube = padTube(f, p);
  const span = (points: { x: number; y: number }[], axis: 'x' | 'y') => {
    const values = points.map((pt) => pt[axis]);
    return Math.max(...values) - Math.min(...values);
  };
  assert.ok(Math.abs(tube.at.y - 6.7) < 1e-8);
  assert.ok(Math.abs(span(tube.bore, 'x') - 0.8) < 1e-8);
  assert.ok(Math.abs(span(tube.bore, 'y') - 2.4) < 1e-8);
  assert.ok(Math.abs(span(tube.shell, 'x') - 0.85) < 1e-8);
  assert.ok(Math.abs(span(tube.shell, 'y') - 2.45) < 1e-8);
  assert.equal(p.drillSlot.length, 2.4);
});

test('An offset plated pad connects layers and unsupported vias are rejected', () => {
  const { board, pad, track, read } = fixture();
  board.layers = ['F.Cu', 'In1.Cu', 'In2.Cu', 'B.Cu'];
  pad('a', 1, 1);
  pad('b', 5, 4, 'B.Cu');
  track(1, 1, 5, 1);
  track(5, 1, 5, 4, 'B.Cu');
  pad('other', 5, 1);
  const land = board.footprints[2].pads[0];
  land.type = 'thru_hole';
  land.layers = ['*.Cu'];
  land.drill = 0.2;
  land.drillOffset = { x: 0.1, y: 0 };
  const result = read();
  assert.equal(result.error, undefined);
  assert.equal(result.copper[0].length, 7);
  assert.deepEqual(result.copper[0].throughPads, [land.id]);
  board.vias.push({
    id: 'via',
    netId: 'g',
    x: 5,
    y: 1,
    diameter: 0.8,
    drill: 0.4,
    span: { kind: 'blind', start: 'F.Cu', end: 'In1.Cu' },
  });
  assert.throws(read, /non-through/);
});

test('Nets and tags show a connected sheet with its holes and no internal path', () => {
  const { board, pad, read } = fixture();
  pad('a', 1, 3);
  pad('b', 9, 3);
  const outer = rect(0, 0, 10, 7);
  const zone: PCB['zones'][number] = {
    id: 'z',
    netId: 'g',
    layer: 'F.Cu',
    outline: outer,
    clearance: 0.25,
    minThickness: 0.2,
    thermalGap: 0.25,
    thermalBridge: 0.25,
  };
  board.zones.push(zone);
  assert.equal(read().airwires.length, 1);
  assert.equal(pcbTagPaths(board, tag).warnings.length, 1);
  zone.filledPolygons = [
    { points: copperFillContour({ outer, holes: [rect(4, 2, 6, 5)] }) },
    { points: rect(4.5, 2.5, 5.5, 3.5) },
  ];
  const result = read();
  assert.equal(result.error, undefined);
  assert.equal(result.airwires.length, 0);
  const sheet = result.copper[0];
  const plane = sheet.steps[0].plane!;
  assert.deepEqual(sheet.steps, [{ layer: 'F.Cu', plane }]);
  assert.equal(sheet.length, undefined);
  assert.equal(plane.holes.length, 1);
  assert.deepEqual(new Set(plane.outer), new Set(outer));
  assert.deepEqual(new Set(plane.holes[0]), new Set(rect(4, 2, 6, 5)));
  const net = () => pcbTagPaths(board, { netId: 'g' }).nets[0];
  assert.deepEqual(net().copper, [sheet]);
  zone.filledPolygons = [{ points: rect(0, 0, 4, 7) }, { points: rect(6, 0, 10, 7) }];
  assert.equal(read().airwires.length, 1);
  assert.equal(net().airwires.length, 1);
  zone.filledPolygons = [{ points: outer }];
  assert.equal(read().copper[0].length, undefined);
  zone.fillEnabled = false;
  assert.equal(read().airwires.length, 1);
  assert.equal(net().airwires.length, 1);
});

test('LM2596 net inspection shares the two saved sheets across all eight return pads', () => {
  const { pcb } = parseProject(
    readFileSync('tests/fixtures/reference/lm2596-to220-5-buck.json', 'utf8'),
  );
  const netId = pcb!.nets.find((n) => n.name === 'GND')!.id;
  const {
    nets: [net],
    warnings,
  } = pcbTagPaths(pcb!, { netId });
  assert.deepEqual(warnings, []);
  assert.equal(net.error, undefined);
  assert.deepEqual(net.airwires, []);
  assert.equal(net.copper.length, 7);
  const steps = net.copper.flatMap((path) => path.steps);
  assert.ok(steps.every((s) => s.plane && !s.start && !s.end));
  assert.equal(new Set(steps.map((s) => s.plane)).size, 2);
  assert.deepEqual(new Set(steps.map((s) => s.layer)), new Set(['F.Cu', 'B.Cu']));
});

test('Flyback turn-off tags follow the two rectifiers and the short clamp path on front copper', () => {
  const project = parseProject(readFileSync('lib/emc-flyback-example.json', 'utf8'));
  const tags = projectComponentTags(project.nativeFiles);
  for (const [id, expected] of [
    ['flyback-secondary-loop', { '/SEC': 2, VOUT: 3, SGND: 2 }],
    ['flyback-rcd-clamp', { SW: 1, '/CLAMP': 1, VBUS: 1 }],
  ] as const) {
    const tag = tags.find((t) => t.id === id)!;
    const { nets, warnings } = pcbTagPaths(project.pcb!, { ...tag, symbolIds: tag.componentIds });
    assert.deepEqual(warnings, []);
    assert.deepEqual(Object.fromEntries(nets.map((n) => [n.name, n.copper.length])), expected);
    for (const net of nets) {
      assert.equal(net.error, undefined);
      assert.deepEqual(net.airwires, []);
      const steps = net.copper.flatMap((c) => c.steps);
      assert.ok(steps.every((step) => step.layer === 'F.Cu'));
      assert.ok(net.copper.every((c) => !c.vias.length));
      const fills = new Set(steps.map((s) => s.plane).filter(Boolean));
      assert.equal(fills.size, ['VOUT', 'SGND'].includes(net.name) ? 1 : 0);
    }
  }
});

test('Flyback gate charge uses one shared PGND sheet without a detour through the back layer', () => {
  const project = parseProject(readFileSync('lib/emc-flyback-example.json', 'utf8'));
  const tag = projectComponentTags(project.nativeFiles).find(
    (t) => t.id === 'flyback-gate-charge',
  )!;
  const { nets, warnings } = pcbTagPaths(project.pcb!, { ...tag, symbolIds: tag.componentIds });
  assert.deepEqual(warnings, []);
  assert.deepEqual(nets.map((n) => n.name).sort(), ['/RG1', 'CSRAW', 'DRV', 'GATE', 'PGND', 'VCC']);
  assert.equal(nets.flatMap((n) => n.copper).length, 9);
  for (const net of nets) {
    assert.equal(net.error, undefined);
    assert.deepEqual(net.airwires, []);
    assert.ok(net.copper.length > 0);
    const steps = net.copper.flatMap((p) => p.steps).filter((s) => s.plane);
    if (net.name === 'PGND') {
      assert.equal(steps.length, 3);
      assert.ok(net.copper.every((p) => p.vias.length === 0 && p.length === undefined));
      assert.ok(net.copper.flatMap((p) => p.steps).every((s) => s.layer === 'F.Cu'));
      assert.ok(net.copper.some((p) => p.steps.some((s) => s.trackId)));
      assert.ok(steps.every((s) => s.layer === 'F.Cu' && !s.start && !s.end));
      assert.equal(new Set(steps.map((s) => s.plane)).size, 1);
    } else assert.equal(steps.length, 0);
  }
  const gate = nets.find((n) => n.name === 'GATE')!.copper[0];
  assert.deepEqual(
    gate.steps.map((s) => [s.start, s.end]),
    [
      [
        { x: 86.4, y: 93.22 },
        { x: 86.4, y: 95.99 },
      ],
      [
        { x: 86.4, y: 95.99 },
        { x: 85.4, y: 95.99 },
      ],
    ],
  );
});

test('Flyback traces enter R9 through the fill and stop at R10 before the untagged R20 branch', () => {
  const project = parseProject(readFileSync('lib/emc-flyback-example.json', 'utf8'));
  const board = project.pcb!;
  const before = JSON.stringify(board);
  const symbolIds = projectSchematicSymbols(project)
    .parts.filter((p) => ['R9', 'R10', 'T1'].includes(p.ref))
    .map((p) => p.id);
  const { nets, warnings } = pcbTagPaths(board, { ...tag, symbolIds });
  assert.deepEqual(warnings, []);
  assert.equal(nets.length, 2);
  for (const net of nets) {
    assert.equal(net.error, undefined);
    assert.deepEqual(net.airwires, []);
    const steps = net.copper.flatMap((p) => p.steps);
    const sheets = steps.filter((s) => s.plane);
    assert.equal(new Set(sheets.map((s) => s.plane)).size, 1);
    const tracks = steps.filter((s) => s.trackId !== undefined);
    const y = net.name === 'VBUS' ? 66.89 : 72.7;
    assert.ok(
      tracks.some((s) => s.start.x === 120 && s.start.y === y && s.end.x === 113 && s.end.y === y),
    );
    assert.ok(tracks.every((s) => s.layer === 'F.Cu' && Math.max(s.start.x, s.end.x) <= 120));
    if (net.name === 'VBUS') {
      assert.ok(
        tracks.some(
          (s) => s.start.x === 111.6 && s.start.y === 67.3 && s.end.x === 107.67 && s.width === 1,
        ),
      );
    }
  }
  assert.equal(JSON.stringify(board), before);
});

test('Flyback Primary loop includes only the nearest transformer winding terminals and two saved-plane links', () => {
  const project = parseProject(readFileSync('lib/emc-flyback-example.json', 'utf8'));
  const tags = projectComponentTags(project.nativeFiles).map((t) => ({
    ...t,
    symbolIds: t.componentIds,
  }));
  assert.equal(tags[0].name, 'Primary loop');
  assert.equal(tags[0].symbolIds.length, 5);
  const board = project.pcb!;
  const before = JSON.stringify(board);
  const { nets, warnings } = pcbTagPaths(board, tags[0]);
  assert.deepEqual(warnings, []);
  assert.deepEqual(nets.map((n) => [n.name, n.copper.length, n.airwires.length]).sort(), [
    ['CSRAW', 1, 0],
    ['PGND', 2, 0],
    ['SW', 1, 0],
    ['VBUS', 2, 0],
  ]);
  assert.ok(nets.every((n) => !n.error));
  assert.equal(nets.flatMap((n) => n.copper).filter((p) => p.steps.some((s) => s.plane)).length, 2);
  const sw = nets.find((n) => n.name === 'SW')!.copper[0];
  const reversed = reversedTagReferences(board, { nets, warnings });
  assert.ok(reversed.has(sw));
  assert.deepEqual(
    nets.map((n) => [n.name, n.copper.map((c) => reversed.has(c))]),
    [
      ['VBUS', [false, true]],
      ['PGND', [false, true]],
      ['SW', [true]],
      ['CSRAW', [false]],
    ],
  );
  assert.ok(sw.length !== undefined && Math.abs(sw.length - 7.41) < 1e-6);
  assert.ok('width' in sw.steps[0]);
  assert.equal(sw.steps[0].width, 1.6);
  const cs = nets.find((n) => n.name === 'CSRAW')!.copper[0].steps;
  assert.equal(cs.length, 1);
  assert.deepEqual(cs[0].start, { x: 86.4, y: 88.14 });
  assert.deepEqual(cs[0].end, { x: 86.4, y: 85.625 });
  const bus = nets.find((n) => n.name === 'VBUS')!.copper.flatMap((c) => c.steps);
  assert.ok(
    bus.some((s) => 'width' in s && s.start.x === 92.25 && s.end.x === 92.25 && s.width === 1.6),
  );
  for (const path of nets.flatMap((n) => n.copper))
    for (const step of path.steps) {
      if (step.plane) {
        assert.equal(step.start, undefined);
        assert.equal(step.trackId, undefined);
        continue;
      }
      assert.ok('width' in step);
      const trace = board.tracks.find((track) => track.id === step.trackId);
      assert.ok(trace);
      assert.equal(step.layer, trace.layer);
      assert.equal(step.width, trace.width);
    }
  assert.equal(JSON.stringify(board), before);
});

test('The measurement reference follows two connected legs without crossing a gap or guessing at a fork', () => {
  const { board, pad, track, read } = fixture();
  pad('a', 5, 1);
  pad('b', 1, 1);
  pad('c', 9, 1);
  pad('d', 5, 4);
  track(1, 1, 5, 1);
  const reversed = (net: ReturnType<typeof read>) =>
    reversedTagReferences(board, { nets: [net], warnings: [] });
  const gap = read();
  assert.equal(gap.airwires.length, 1);
  assert.equal(reversed(gap).size, 0);
  track(5, 1, 9, 1);
  const chain = read();
  assert.deepEqual([...reversed(chain)], [chain.copper[1]]);
  track(5, 1, 5, 4);
  const branched = pcbTagPaths(board, { ...tag, symbolIds: ['a', 'b', 'c', 'd'] }).nets[0];
  assert.equal(branched.copper.length, 3);
  assert.equal(reversed(branched).size, 0);
});
