import assert from 'node:assert/strict';
import test from 'node:test';
import { uid } from '../../lib/circuit';
import { ownProjectData } from '../../lib/project/immutable';
import { requireSupportedPCBCopper, type Footprint, type PCB } from '../../lib/pcb/board';
import { createEmptyPCB, movePCBSelection, routePoints } from '../../lib/pcb/layout';
import {
  createDynamicPCBRouter,
  createPCBRouter,
  createPCBRouterSession,
  preparePCBRouterPad,
  type RoutingOptions,
} from '../../lib/pcb/routing/router';

function board(): PCB {
  const pcb = createEmptyPCB();
  const out = uid();
  const gnd = uid();
  pcb.nets = [
    { id: out, name: 'OUT' },
    { id: gnd, name: 'GND' },
  ];
  const edge = (start: { x: number; y: number }, end: { x: number; y: number }) => ({
    id: uid(),
    start,
    end,
    width: 0.05,
    layer: 'Edge.Cuts' as const,
  });
  pcb.graphics = [
    edge({ x: 0, y: 0 }, { x: 40, y: 0 }),
    edge({ x: 40, y: 0 }, { x: 40, y: 30 }),
    edge({ x: 40, y: 30 }, { x: 0, y: 30 }),
    edge({ x: 0, y: 30 }, { x: 0, y: 0 }),
  ];
  pcb.footprints = [
    packageAt('U1', 8, 8, out),
    ...Array.from({ length: 12 }, (_, index) =>
      packageAt(`R${index}`, 4 + (index % 4) * 8, 18 + Math.floor(index / 4) * 4, gnd),
    ),
  ];
  pcb.tracks = [
    {
      id: uid(),
      start: { x: 20, y: 6 },
      end: { x: 20, y: 14 },
      width: 0.8,
      layer: 'F.Cu',
      netId: gnd,
    },
    {
      id: uid(),
      start: { x: 6, y: 12 },
      end: { x: 14, y: 12 },
      width: 0.6,
      layer: 'B.Cu',
      netId: gnd,
    },
  ];
  pcb.vias = [{ id: uid(), x: 28, y: 8, diameter: 1.2, drill: 0.5, netId: gnd }];
  pcb.zones = [
    {
      id: uid(),
      netId: null,
      layer: 'F.Cu',
      outline: [
        { x: 24, y: 16 },
        { x: 32, y: 16 },
        { x: 32, y: 24 },
        { x: 24, y: 24 },
      ],
      holes: [],
      clearance: 0.2,
      minThickness: 0.2,
      thermalGap: 0.2,
      thermalBridge: 0.2,
      keepout: { tracks: true, vias: true, pads: true, copperpour: true, footprints: false },
    },
  ];
  return ownProjectData(pcb);
}

function packageAt(reference: string, x: number, y: number, netId: string): Footprint {
  return {
    id: uid(),
    x,
    y,
    rotation: 0,
    side: 'front',
    symbolId: null,
    libraryId: 'Test:R',
    reference,
    graphics: [],
    pads: [
      {
        id: uid(),
        number: '1',
        x: -0.8,
        y: 0,
        rotation: 0,
        type: 'smd',
        shape: 'rect',
        size: { x: 1, y: 0.7 },
        netId,
      },
      {
        id: uid(),
        number: '2',
        x: 0.8,
        y: 0,
        rotation: 0,
        type: 'thru_hole',
        shape: 'circle',
        size: { x: 1.2, y: 1.2 },
        drill: 0.4,
        netId,
      },
    ],
  };
}

const probes = [
  [
    { x: 2, y: 8 },
    { x: 36, y: 8 },
  ],
  [
    { x: 2, y: 12 },
    { x: 18, y: 12 },
  ],
  [
    { x: 22, y: 20 },
    { x: 34, y: 20 },
  ],
] as const;

function agree(pcb: PCB, options: RoutingOptions) {
  const session = createPCBRouterSession();
  const cold = createPCBRouter(pcb, options, session);
  const warm = createPCBRouter(pcb, options, session);
  const fresh = createPCBRouter(pcb, options);
  for (const [start, end] of probes) {
    const routed = cold.route(start, end);
    assert.deepEqual(warm.route(start, end), routed);
    assert.deepEqual(fresh.route(start, end), routed);
    assert.equal(warm.validate([start, end]), fresh.validate([start, end]));
    const region = [start, end, { x: end.x, y: start.y }];
    assert.equal(warm.validateRegion(region), fresh.validateRegion(region));
  }
}

test('copper checks follow each changed collection across track previews and inspection', () => {
  const source = board();
  const check = (patch: Partial<PCB> = {}, inspection?: 'inspection') =>
    requireSupportedPCBCopper(
      { ...source, tracks: [...source.tracks], ...patch },
      'Drag',
      inspection,
    );
  check();
  const curved = { ...source.graphics[0], kind: 'curve' as const };
  const fp = source.footprints[0];
  const graphics = ownProjectData([curved]);
  const footprints = ownProjectData([{ ...fp, graphics }]);
  assert.throws(() => check({ graphics }), /curved polygons/);
  assert.throws(() => check({ footprints }), /curved polygons/);
  check({ footprints }, 'inspection');
  assert.throws(
    () => check({ tracks: [{ ...source.tracks[0], netId: '' }] }),
    /unassigned native tracks/,
  );
  assert.throws(() => check({ vias: [{ ...source.vias[0], netId: '' }] }), /unassigned vias/);
  const zones = ownProjectData([{ ...source.zones[0], nativeCircularOutline: true as const }]);
  assert.throws(() => check({ zones }), /curved rule areas/);
  assert.throws(() => check({ footprints: [{ ...fp, zones }] }), /curved rule areas/);
  check();
});

test('caller-frozen collections never certify nested copper graphics, zones or pads', () => {
  const pcb = structuredClone(board());
  const fp = pcb.footprints[0];
  const graphic = pcb.graphics[0];
  fp.graphics.push({
    ...graphic,
    id: uid(),
    kind: 'text',
    layer: 'F.Cu',
    text: {
      value: 'R',
      rotation: 0,
      size: { x: 1, y: 1 },
      thickness: 0.1,
      hidden: true,
      knockout: true,
    },
  });
  fp.zones = [{ ...pcb.zones[0] }];
  for (const list of [pcb.graphics, pcb.footprints, fp.graphics, fp.pads, fp.zones])
    Object.freeze(list);
  const check = () => requireSupportedPCBCopper(pcb, 'Drag');
  check();
  graphic.kind = 'curve';
  fp.graphics[0].text!.hidden = false;
  assert.throws(check, /native copper text boxes/);
  fp.graphics[0].text!.hidden = true;
  assert.throws(check, /curved polygons/);
  delete graphic.kind;
  fp.zones[0].nativeUnassignedFill = true;
  assert.throws(check, /unassigned native copper fills/);
  delete fp.zones[0].nativeUnassignedFill;
  fp.pads[0].fabricationProperty = 'pad_prop_pressfit';
  assert.throws(check, /machining or press-fit/);
  delete fp.pads[0].fabricationProperty;
  check();
});

test('gesture clearance rechecks exact coordinates, current obstacles and station identity', () => {
  const pcb = board();
  const options: RoutingOptions = {
    layer: 'F.Cu',
    netId: pcb.nets[0].id,
    width: 0.2,
    clearance: 0.25,
  };
  const session = createPCBRouterSession();
  const empty = { ...pcb, tracks: [], vias: [], graphics: [], footprints: [], zones: [] };
  const reference = createPCBRouter(pcb, options, session);
  const dynamic = createDynamicPCBRouter(empty, options, session);
  // Both positions fall in the same whole-nanometre slot, on opposite sides
  // of the exact 0.752 mm exclusion around the x=20 mm track.
  const clear = [{ x: 20.7520001, y: 10 }];
  const blocked = [{ x: 20.7519999, y: 10 }];
  assert.equal(reference.validate(clear), '');
  assert.match(reference.validate(blocked), /blocked/);
  for (const probe of [clear, blocked, clear, blocked, blocked, clear])
    assert.equal(dynamic.validate(probe), reference.validate(probe));
  assert.throws(
    () => createDynamicPCBRouter({ ...empty, tracks: [pcb.tracks[0]] }, options, session),
    /stationary record/,
  );
  const moved = ownProjectData({ ...pcb.tracks[0], start: { x: 21, y: 8 }, end: { x: 21, y: 12 } });
  for (let retry = 0; retry < 2; retry++) {
    const overlay = createDynamicPCBRouter({ ...empty, tracks: [moved] }, options, session);
    assert.match(overlay.validate(clear), /blocked/);
  }
  assert.equal(dynamic.validate(clear), '');
  createPCBRouter({ ...pcb, tracks: [moved] }, options, session);
  assert.match(createDynamicPCBRouter(empty, options, session).validate(clear), /blocked/);
  assert.equal(dynamic.validate(clear), '');
});

test('a caller-frozen board edge cannot mask a broken outline in a later preparation', () => {
  const pcb = structuredClone(board());
  const options = { layer: 'F.Cu' as const, netId: pcb.nets[0].id, width: 0.2, clearance: 0.25 };
  const session = createPCBRouterSession();
  for (const edge of pcb.graphics) Object.freeze(edge);
  createPCBRouter(pcb, options, session);
  pcb.graphics[0].end.x -= 2;
  assert.throws(() => createPCBRouter(pcb, options, session), /outline|closed/i);
  pcb.graphics[0].end.x += 2;
  assert.equal(createPCBRouter(pcb, options, session).validate([{ x: 2, y: 2 }]), '');
});

test('a reversed gesture segment charges its own ordered endpoint and obstacle checks', () => {
  const pcb = board();
  const options: RoutingOptions = {
    layer: 'F.Cu',
    netId: pcb.nets[0].id,
    width: 0.2,
    clearance: 0.25,
  };
  const session = createPCBRouterSession();
  const reference = createPCBRouter(pcb, options, session);
  const dynamic = createDynamicPCBRouter(
    { ...pcb, footprints: [], tracks: [], vias: [], graphics: [], zones: [] },
    options,
    session,
  );
  const check = (router: typeof reference, path: { x: number; y: number }[]) => {
    let work = 0;
    const result = router.validate(path, (units = 1) => {
      work += units;
    });
    return { result, work };
  };
  const inside = { x: 2, y: 6 };
  // The outside endpoint stops the scan immediately when it comes first.
  for (const end of [
    { x: -1, y: 6 },
    { x: 4, y: 18 },
    { x: 5, y: 6 },
  ]) {
    for (const points of [
      [end, inside],
      [inside, end],
      [inside, end],
      [end, inside],
    ])
      assert.deepEqual(check(dynamic, points), check(reference, points));
  }
});

test('routing preserves six decimal places at ties, signed zero and the coordinate bounds', () => {
  const round = (n: number) => Number(n.toFixed(6)) + 0;
  for (const whole of [0, 1, 21, 1000, 99999]) {
    for (const fraction of [0, 0.0000005, 0.1234565, 0.9999995, 1]) {
      for (const offset of [-1e-10, -1e-12, 0, 1e-12, 1e-10]) {
        const n = Math.min(100000, whole + fraction + offset);
        const p = { x: n, y: -n };
        assert.deepEqual(routePoints(p, p), [{ x: round(n), y: round(-n) }]);
      }
    }
  }
  assert.throws(() => routePoints({ x: 100000.0000001, y: 0 }, { x: 0, y: 0 }), /coordinates/i);
});

test('equal overall margins preserve the local clearance of a pad at each track width', () => {
  const input = structuredClone(board());
  input.footprints[1].pads[0].copperClearance = 0.7;
  const pcb = ownProjectData(input);
  const options: RoutingOptions = {
    layer: 'F.Cu',
    netId: pcb.nets[0].id,
    width: 0.25,
    clearance: 0.5,
  };
  const wide = { ...options, width: 0.75, clearance: 0.25 };
  const path = [
    { x: 2, y: 19.25 },
    { x: 3.2, y: 19.25 },
  ];
  const session = createPCBRouterSession();
  assert.equal(createPCBRouter(pcb, options, session).validate(path), '');
  assert.throws(() => createDynamicPCBRouter(pcb, wide, session), /not prepared/);
  const blocked = createPCBRouter(input, wide).validate(path);
  assert.match(blocked, /blocked/);
  assert.equal(createPCBRouter(pcb, wide, session).validate(path), blocked);
  assert.equal(createPCBRouter(pcb, options, session).validate(path), '');
});

test('preparing solid pad edges leaves exact routing and work unchanged for rotated packages', () => {
  const input = structuredClone(board());
  const pad = input.footprints[1].pads[0];
  pad.rotation = 32;
  pad.shape = 'roundrect';
  pad.roundrectRatio = 0.25;
  const pcb = ownProjectData(input);
  for (const footprint of pcb.footprints)
    for (const pad of footprint.pads) preparePCBRouterPad(footprint, pad);
  for (const width of [0.125, 0.45, 1]) {
    const options: RoutingOptions = { layer: 'F.Cu', netId: pcb.nets[0].id, width, clearance: 0.2 };
    const compare = (source: PCB) => {
      const router = createPCBRouter(source, options);
      let work = 0;
      const spend = (units = 1) => {
        work += units;
      };
      const paths = [16, 16.9, 17.45, 18, 19.1].map((y) => {
        const path = [
          { x: 2, y },
          { x: 6, y },
        ];
        return [
          router.validate(path, spend),
          router.validateRegion([...path, { x: 3.2, y: y + 0.4 }], spend),
          router.walk(path, false, spend),
        ];
      });
      return { paths, work };
    };
    assert.deepEqual(compare(pcb), compare(input));
  }
  // Even an outer freeze is no evidence about the caller's pad geometry.
  const footprint = input.footprints[1];
  Object.freeze(footprint);
  const saved = preparePCBRouterPad(footprint, pad);
  pad.x += 1;
  assert.notDeepEqual(preparePCBRouterPad(footprint, pad), saved);
});

test('a router session matches a fresh router before and after a footprint moves', () => {
  const pcb = board();
  const options: RoutingOptions = {
    layer: 'F.Cu',
    netId: pcb.nets[0].id,
    width: 0.25,
    clearance: 0.2,
  };
  agree(pcb, options);
  agree(pcb, { ...options, layer: 'B.Cu', obstacleType: 'pad', width: 0 });
  const session = createPCBRouterSession();
  createPCBRouter(pcb, options, session).validate([
    { x: 2, y: 8 },
    { x: 36, y: 8 },
  ]);
  const moved = movePCBSelection(pcb, [{ kind: 'footprint', id: pcb.footprints[0].id }], {
    x: 3,
    y: 1.5,
  });
  const warm = createPCBRouter(moved, options, session);
  const fresh = createPCBRouter(moved, options);
  for (const [start, end] of probes) {
    assert.deepEqual(warm.route(start, end), fresh.route(start, end));
    assert.equal(warm.validate([start, end]), fresh.validate([start, end]));
    assert.equal(
      warm.validateRegion([
        { x: moved.footprints[0].x - 2, y: moved.footprints[0].y - 2 },
        { x: moved.footprints[0].x + 2, y: moved.footprints[0].y - 2 },
        { x: moved.footprints[0].x + 2, y: moved.footprints[0].y + 2 },
        { x: moved.footprints[0].x - 2, y: moved.footprints[0].y + 2 },
      ]),
      fresh.validateRegion([
        { x: moved.footprints[0].x - 2, y: moved.footprints[0].y - 2 },
        { x: moved.footprints[0].x + 2, y: moved.footprints[0].y - 2 },
        { x: moved.footprints[0].x + 2, y: moved.footprints[0].y + 2 },
        { x: moved.footprints[0].x - 2, y: moved.footprints[0].y + 2 },
      ]),
    );
  }
});
