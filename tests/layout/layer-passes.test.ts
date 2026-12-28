import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  layoutFootprintInk,
  layoutFootprintLayerPasses,
  layoutMotionTracks,
  layoutPickupInk,
  stationaryExclusions,
  stationaryFootprintPasses,
} from '../../components/layout/layout-layer-passes';
import { createLayoutSelection } from '../../components/layout/layout-selection';
import type { BoardLayer, BoardLine, Footprint, PCB } from '../../lib/pcb/board';
import { defaultPCBDisplay, pcbLayerPaintOrder } from '../../lib/pcb/display';
import { createEmptyPCB } from '../../lib/pcb/layout';
import { ownProjectData } from '../../lib/project/immutable';
import { defaultPCBSelectionFilters, selectPCBPadPoint } from '../../lib/pcb/selection';

const id = '00000000-0000-4000-8000-000000000001';
const footprint = (): Footprint => ({
  id,
  symbolId: null,
  libraryId: 'Fixture:Stack',
  reference: 'J1',
  x: 4,
  y: 6,
  rotation: 0,
  side: 'front',
  pads: [],
  graphics: [],
});
const board = (part: Footprint, fourLayer = false): Pick<PCB, 'layers' | 'footprints'> => ({
  layers: fourLayer ? ['F.Cu', 'In1.Cu', 'In2.Cu', 'B.Cu'] : ['F.Cu', 'B.Cu'],
  footprints: [part],
});
const line = (layer: BoardLayer): BoardLine => ({
  id: `line-${layer}`,
  layer,
  start: { x: 0, y: 0 },
  end: { x: 2, y: 1 },
  width: 0.1,
});
const text = (layer: BoardLayer, property?: string, hidden = false): BoardLine => ({
  ...line(layer),
  id: `text-${layer}-${property ?? 'caption'}`,
  kind: 'text',
  text: {
    value: property ?? 'Caption',
    rotation: 0,
    size: { x: 1, y: 1 },
    thickness: 0.15,
    property,
    hidden,
  },
});
const through = (): Footprint['pads'][number] => ({
  id: '00000000-0000-4000-8000-000000000002',
  x: 0,
  y: 0,
  number: '1',
  rotation: 0,
  type: 'thru_hole',
  shape: 'circle',
  size: { x: 2, y: 2 },
  drill: 0.8,
  netId: null,
});

test('footprint passes contain only actual layers and retain native object references', () => {
  const part = footprint();
  part.graphics = [line('B.Cu'), line('F.SilkS'), text('F.Fab', 'Value')];
  const display = defaultPCBDisplay();
  const result = layoutFootprintLayerPasses(
    board(part),
    display,
    pcbLayerPaintOrder(['F.Fab', 'F.Cu', 'B.Cu', 'F.SilkS', 'B.SilkS', 'Edge.Cuts']),
  );
  assert.deepEqual(
    result.graphics.map((pass) => pass.layer),
    ['B.Cu', 'F.SilkS'],
  );
  assert.deepEqual(
    result.captions.map((pass) => pass.layer),
    ['F.SilkS', 'F.Fab'],
  );
  for (const pass of [...result.graphics, ...result.captions]) {
    assert.equal(pass.id, `${part.id}:${pass.layer}`);
    assert.equal(pass.footprint, part);
  }
});

test('two- and four-layer through pads have a single topmost visible owner', () => {
  for (const fourLayer of [false, true]) {
    const part = footprint();
    part.pads = [through()];
    const pcb = board(part, fourLayer);
    const physical = pcbLayerPaintOrder(pcb.layers);
    const passes = (display = defaultPCBDisplay(), order = physical) =>
      layoutFootprintLayerPasses(pcb, display, order).graphics;
    assert.deepEqual(
      passes().map((pass) => pass.layer),
      ['F.Cu'],
    );
    assert.deepEqual(
      passes({ ...defaultPCBDisplay(), 'F.Cu': false }).map((pass) => pass.layer),
      [fourLayer ? 'In1.Cu' : 'B.Cu'],
    );
    assert.deepEqual(
      passes(defaultPCBDisplay(), [...physical.filter((layer) => layer !== 'B.Cu'), 'B.Cu']).map(
        (pass) => pass.layer,
      ),
      ['B.Cu'],
    );
  }
});

test('native pad silkscreen passes follow both sides independently of the copper owner', () => {
  const part = footprint();
  part.pads = [{ ...through(), layers: ['*.Cu', '*.SilkS', '*.Mask'] }];
  const pcb = board(part);
  const layers = pcbLayerPaintOrder(['F.SilkS', 'B.SilkS', ...pcb.layers]);
  const display = defaultPCBDisplay();
  const passes = (visible = display) =>
    layoutFootprintLayerPasses(pcb, visible, layers).graphics.map((pass) => pass.layer);
  assert.deepEqual(passes(), ['B.SilkS', 'F.Cu', 'F.SilkS']);
  assert.deepEqual(passes({ ...display, 'F.Cu': false, 'B.Cu': false, 'B.SilkS': false }), [
    'F.SilkS',
  ]);
  assert.deepEqual(passes({ ...display, 'F.SilkS': false, 'B.SilkS': false }), ['F.Cu']);
});

test('surface pads and non-plated holes retain their independent physical ownership', () => {
  const part = footprint();
  part.side = 'back';
  part.pads = [
    { ...through(), type: 'smd', drill: undefined },
    { ...through(), id: '00000000-0000-4000-8000-000000000003', type: 'np_thru_hole' },
  ];
  const order = pcbLayerPaintOrder(['F.Cu', 'B.Cu', 'Edge.Cuts']);
  const display = defaultPCBDisplay();
  assert.deepEqual(
    layoutFootprintLayerPasses(board(part), display, order).graphics.map((pass) => pass.layer),
    ['B.Cu', 'Edge.Cuts'],
  );
  assert.deepEqual(
    layoutFootprintLayerPasses(board(part), { ...display, 'Edge.Cuts': false }, order).graphics.map(
      (pass) => pass.layer,
    ),
    ['B.Cu'],
  );
});

test('paste-only apertures paint and select only on their visible paste layer', () => {
  const part = footprint();
  const aperture = {
    ...through(),
    number: '',
    type: 'smd' as const,
    drill: undefined,
    layers: ['F.Paste' as const],
  };
  part.pads = [aperture];
  const pcb = { ...createEmptyPCB(), footprints: [part] };
  const display = defaultPCBDisplay();
  const enabled = { ...display, 'F.Paste': true };
  const order = pcbLayerPaintOrder(['F.Cu', 'F.Paste', 'B.Paste']);
  const filters = defaultPCBSelectionFilters();
  assert.deepEqual(layoutFootprintLayerPasses(pcb, display, order).graphics, []);
  assert.deepEqual(
    layoutFootprintLayerPasses(pcb, enabled, order).graphics.map((pass) => pass.layer),
    ['F.Paste'],
  );
  assert.deepEqual(selectPCBPadPoint(pcb, display, filters, part, 0), []);
  assert.deepEqual(selectPCBPadPoint(pcb, enabled, filters, part, 0), [aperture.id]);
});

test('native Reference fields suppress fabricated fallback captions even when hidden', () => {
  const part = footprint();
  const order = pcbLayerPaintOrder(['F.Cu', 'F.SilkS', 'F.Fab']);
  const display = defaultPCBDisplay();
  assert.deepEqual(
    layoutFootprintLayerPasses(board(part), display, order).captions.map((pass) => pass.layer),
    ['F.SilkS'],
  );
  part.graphics = [text('F.Fab', 'Reference', true)];
  assert.deepEqual(layoutFootprintLayerPasses(board(part), display, order).captions, []);
  part.graphics = [text('F.Fab', 'Reference')];
  assert.deepEqual(
    layoutFootprintLayerPasses(board(part), display, order).captions.map((pass) => pass.layer),
    ['F.Fab'],
  );
  assert.deepEqual(
    layoutFootprintLayerPasses(board(part), { ...display, 'F.Fab': false }, order).captions,
    [],
  );
});

test('back-side fallback captions and embedded zone outlines follow their display toggles', () => {
  const part = footprint();
  part.side = 'back';
  part.zones = [
    {
      id: '00000000-0000-4000-8000-000000000004',
      layer: 'B.Cu',
      netId: null,
      outline: [
        { x: 0, y: 0 },
        { x: 2, y: 0 },
        { x: 1, y: 2 },
      ],
      clearance: 0.2,
      minThickness: 0.1,
      thermalGap: 0.2,
      thermalBridge: 0.2,
    },
  ];
  const display = defaultPCBDisplay();
  const order = pcbLayerPaintOrder(['B.Cu', 'F.Cu', 'B.SilkS', 'F.SilkS']);
  const result = layoutFootprintLayerPasses(board(part), display, order);
  assert.deepEqual(
    result.graphics.map((pass) => pass.layer),
    ['B.Cu'],
  );
  assert.deepEqual(
    result.captions.map((pass) => pass.layer),
    ['B.SilkS'],
  );
  assert.deepEqual(
    layoutFootprintLayerPasses(
      board(part),
      { ...display, zoneOutlines: false, 'B.SilkS': false },
      order,
    ),
    { graphics: [], captions: [], pads: [] },
  );
  assert.deepEqual(
    layoutFootprintLayerPasses(board(part), { ...display, footprints: false }, order),
    { graphics: [], captions: [], pads: [] },
  );
});

test('pass grouping is independent of artwork source order and omits unmounted layers', () => {
  const part = footprint();
  part.graphics = [line('F.SilkS'), text('F.Fab', 'Value'), line('B.Cu'), line('F.Cu')];
  const display = defaultPCBDisplay();
  const order = pcbLayerPaintOrder(['F.Cu', 'B.Cu', 'F.SilkS']);
  const expected = layoutFootprintLayerPasses(board(part), display, order);
  const reversed = { ...part, graphics: part.graphics.toReversed() };
  const actual = layoutFootprintLayerPasses(board(reversed), display, order);
  assert.deepEqual(
    actual.graphics.map((pass) => pass.id),
    expected.graphics.map((pass) => pass.id),
  );
  assert.deepEqual(
    actual.captions.map((pass) => pass.id),
    expected.captions.map((pass) => pass.id),
  );
  assert.ok(actual.captions.every((pass) => pass.layer !== 'F.Fab'));
});

test('pass preparation never mutates native data or presentation inputs', () => {
  const part = footprint();
  part.graphics = [line('F.Cu')];
  part.pads = [through()];
  const pcb = board(part, true);
  const display = Object.freeze(defaultPCBDisplay());
  const order = Object.freeze(pcbLayerPaintOrder(['F.Cu', 'B.Cu', 'F.SilkS', 'F.Cu']));
  const before = JSON.stringify([pcb, display, order]);
  const first = layoutFootprintLayerPasses(pcb, display, order);
  const second = layoutFootprintLayerPasses(pcb, display, order);
  assert.equal(JSON.stringify([pcb, display, order]), before);
  assert.notEqual(first.graphics, second.graphics);
  assert.notEqual(first.captions, second.captions);
  assert.notEqual(first.graphics[0], second.graphics[0]);
  assert.equal(first.graphics[0].footprint, part);
  assert.equal(new Set(first.graphics.map((pass) => pass.id)).size, first.graphics.length);
});

test('pickup reuses the visible drawing in board order across sparse footprint layers', () => {
  const footprints = ['one', 'two', 'three'].map((id, i) => ({
    ...footprint(),
    id,
    graphics: i === 1 ? [line('F.Cu')] : [line('B.Cu'), line('F.Cu'), line('B.Fab')],
  }));
  const passes = layoutFootprintLayerPasses(
    { layers: ['F.Cu', 'B.Cu'], footprints },
    { ...defaultPCBDisplay(), 'B.Fab': false },
    ['F.Cu', 'B.Cu', 'B.Fab'],
  );
  let renders = 0;
  const ink = layoutFootprintInk(passes.graphics, (pass) => ({ id: pass.id, index: renders++ }));
  const selected = new Set(['three', 'one']);
  const overlay = ink.moving(selected);
  assert.deepEqual([...overlay.keys()], ['F.Cu', 'B.Cu']);
  for (const layer of ['F.Cu', 'B.Cu'] as const) {
    const run = overlay.get(layer)!;
    assert.deepEqual(
      run.map(({ footprint }) => footprint.id),
      ['one', 'three'],
    );
    assert.equal(run[0].element, ink.layers.get(layer)![0]);
    assert.equal(run[1].element, ink.layers.get(layer)!.at(-1));
    assert.equal(run[1].element, ink.moving(selected).get(layer)![1].element);
  }
  assert.equal(ink.moving(new Set()).size, 0);
  assert.equal(renders, passes.graphics.length);
});

test('only identical ordered stationary package ink survives placement and undo', () => {
  const first = ownProjectData({ ...footprint(), pads: [through()], graphics: [line('F.SilkS')] });
  const second = ownProjectData({ ...first, id: 'second', x: 8 });
  const third = ownProjectData({ ...first, id: 'third', x: 12 });
  const moving = new Set([first.id]);
  const visible = defaultPCBDisplay();
  const passes = (footprints: Footprint[]) =>
    layoutFootprintLayerPasses({ ...board(first), footprints }, visible, [
      'F.SilkS',
      'F.Cu',
      'B.Cu',
    ]);
  const before = passes([first, second, third]);
  const after = passes([ownProjectData({ ...first, x: 18 }), second, third]);
  const pads = stationaryFootprintPasses(before.pads, moving);
  const bodies = stationaryFootprintPasses(before.graphics, moving);
  assert.deepEqual(
    pads.map(({ footprint }) => footprint.id),
    [second.id, third.id],
  );
  assert.ok(bodies.length > 0);
  assert.equal(stationaryFootprintPasses(after.pads, moving, pads), pads);
  assert.equal(stationaryFootprintPasses(after.graphics, moving, bodies), bodies);
  assert.equal(stationaryFootprintPasses(before.pads, moving, pads), pads);
  assert.notEqual(stationaryFootprintPasses(after.pads, new Set([second.id]), pads), pads);
  assert.notEqual(stationaryFootprintPasses([...after.pads].reverse(), moving, pads), pads);
  const changed = passes([first, ownProjectData({ ...second, y: 1 }), third]);
  assert.notEqual(stationaryFootprintPasses(changed.graphics, moving, bodies), bodies);
  const mutable = passes([first, Object.freeze({ ...second }), third]);
  const previous = stationaryFootprintPasses(mutable.pads, moving);
  assert.notEqual(stationaryFootprintPasses(mutable.pads, moving, previous), previous);
  visible['B.Cu'] = false;
  assert.notEqual(
    stationaryFootprintPasses(passes([first, second, third]).pads, moving, pads),
    pads,
  );
});

test('pickup and replacement leads respect independent copper and mask visibility', () => {
  const original: PCB['tracks'][number] = {
    id: 'lead',
    layer: 'F.Cu',
    maskLayer: 'F.Mask',
    netId: 'n',
    start: { x: 0, y: 1 },
    end: { x: 2, y: 1 },
    width: 0.25,
  };
  const stationary: PCB['tracks'][number] = { ...original, id: 'fixed', locked: true };
  const joint = { x: 1, y: 1 };
  const replacement = { ...original, start: { x: 0, y: 0 }, end: joint };
  const elbow = { ...original, id: 'new', start: joint };
  const layers = { ...defaultPCBDisplay(), 'F.Mask': true };
  const pickup = layoutMotionTracks([original, stationary], new Set(['lead']), layers);
  assert.deepEqual(pickup.get('F.Cu'), [original]);
  assert.deepEqual(pickup.get('F.Mask'), [original]);
  const ids = new Set(['package', 'lead', 'new']);
  const tracks = [replacement, stationary, elbow];
  const moved = layoutMotionTracks(tracks, ids, { ...layers, 'F.Cu': false });
  assert.equal(moved.has('F.Cu'), false);
  assert.deepEqual(moved.get('F.Mask'), [replacement, elbow]);
  const other = layoutMotionTracks(tracks, ids, { ...layers, 'F.Mask': false });
  assert.equal(other.has('F.Mask'), false);
  assert.deepEqual(other.get('F.Cu'), [replacement, elbow]);
  assert.equal(layoutMotionTracks(tracks, new Set(), layers).size, 0);
});

test('one selected package keeps its vector paint independent from exact connected leads', () => {
  const part = footprint();
  part.rotation = 90;
  part.pads = [{ ...through(), netId: 'n' }];
  const near: PCB['tracks'][number] = {
    id: 'near',
    layer: 'F.Cu',
    netId: 'n',
    start: { x: 4, y: 3 },
    end: { x: 8, y: 1 },
    width: 0.25,
  };
  const bounds = { minX: -4, minY: -1, maxX: 4, maxY: 1 };
  const pickup = layoutPickupInk(part, bounds, [
    near,
    { ...near, id: 'fixed', locked: true },
    { ...near, id: 'foreign', netId: 'other' },
    { ...near, id: 'far', start: { x: 7, y: 6 } },
  ]);
  assert.deepEqual([...pickup.leads], ['near']);
  const dense = Array.from({ length: 257 }, (_, i) => ({ ...near, id: String(i) }));
  assert.equal(layoutPickupInk(part, bounds, dense.slice(1)).leads.size, 256);
  assert.deepEqual([...layoutPickupInk(part, bounds, dense).vectors], [part.id]);
  const move = { footprints: pickup.footprints, leads: new Set<string>() };
  assert.equal(stationaryExclusions(pickup, move), pickup);
  assert.equal(stationaryExclusions(pickup, { ...move, leads: new Set(['near']) }), pickup);
  const actual = { ...move, leads: new Set(['outside']) };
  const merged = stationaryExclusions(pickup, actual)!;
  assert.equal(merged.footprints, pickup.footprints);
  assert.deepEqual([...merged.leads], ['near', 'outside']);
  assert.deepEqual([...actual.leads], ['outside']);
  assert.equal(stationaryExclusions(null, actual), actual);
  assert.equal(stationaryExclusions(pickup, null), pickup);
  assert.deepEqual([...pickup.vectors], [part.id, 'near']);

  const selection = createLayoutSelection();
  const changed: string[] = [];
  for (const id of [part.id, 'near', 'outside', 'fixed'])
    selection.subscribe(id, () => changed.push(id));
  selection.update(pickup.footprints, pickup.vectors);
  assert.deepEqual(changed.splice(0), [part.id, 'near']);
  assert.deepEqual(selection.ink(part.id), { selected: true, vector: true });
  assert.deepEqual(selection.ink('near'), { selected: false, vector: true });
  const retained = selection.ink('near');
  selection.update(new Set([...pickup.footprints, ...actual.leads]), pickup.vectors);
  assert.deepEqual(changed.splice(0), ['outside']);
  assert.equal(selection.ink('near'), retained);
  assert.deepEqual(selection.ink('outside'), { selected: true, vector: false });
  selection.update(pickup.footprints);
  assert.deepEqual(selection.ink(part.id), { selected: true, vector: false });
  assert.deepEqual(selection.ink('near'), { selected: false, vector: false });
  assert.deepEqual(changed, ['outside', part.id, 'near']);
});
