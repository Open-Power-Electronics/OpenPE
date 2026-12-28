import assert from 'node:assert/strict';
import test from 'node:test';
import { createCapabilityHost } from '../../api/capabilities';
import { ProjectCore } from '../../core/project-core';
import { uid } from '../../lib/circuit';
import type { BoardZone, CopperLayer, Footprint, PCB } from '../../lib/pcb/board';
import { createEmptyPCB } from '../../lib/pcb/layout';
import { createProject } from '../../lib/project/model';
import { loadWorkbenchPlugins, changeWorkbenchPlugin } from '../../lib/workbench-plugins';
import { POWER_INTEGRITY_PLUGIN_ID, SPICE_PLUGIN_ID } from '../../plugins/catalog.mjs';
import {
  solvePowerIntegrityDc,
  type PowerIntegrityInput,
} from '../../plugins/power-integrity/domain/dc';
import {
  registerPowerIntegrityCapability,
  type PowerIntegrityResponse,
} from '../../plugins/power-integrity/renderer/capabilities';
import type {
  PowerIntegrityWorkerRequest,
  PowerIntegrityWorkerResponse,
} from '../../plugins/power-integrity/renderer/power-integrity.worker';

const supply = 'supply';
const returnNet = 'return';
const copperResistivityOhmMm = 1.724e-5;
const copperThicknessMm = 0.035;
const viaPlatingMm = 0.025;
const trackWidthMm = 0.5;

function footprint(id: string, x: number): Footprint {
  return {
    id,
    x,
    y: 0,
    symbolId: null,
    libraryId: 'Test:SupplyAndReturn',
    side: 'front',
    rotation: 0,
    graphics: [],
    pads: [supply, returnNet].map((netId, index) => ({
      id: `${id}-${netId}`,
      netId,
      x: 0,
      y: index * 4,
      number: String(index + 1),
      rotation: 0,
      layers: ['F.Cu'],
      size: { x: 0.8, y: 0.8 },
      type: 'smd',
      shape: 'circle',
    })),
  };
}

function track(
  id: string,
  netId: string,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  layer: CopperLayer = 'F.Cu',
): PCB['tracks'][number] {
  return {
    id,
    netId,
    layer,
    width: trackWidthMm,
    start: { x: x1, y: y1 },
    end: { x: x2, y: y2 },
  };
}

function fixture(): { board: PCB; input: PowerIntegrityInput } {
  return {
    board: {
      ...createEmptyPCB(),
      nets: [
        { id: supply, name: 'VCC' },
        { id: returnNet, name: 'GND' },
      ],
      footprints: [footprint('source', 0), footprint('load', 10)],
      tracks: [track('power', supply, 0, 0, 10, 0), track('ground', returnNet, 0, 4, 10, 4)],
    },
    input: {
      sourceSupplyPadId: 'source-supply',
      sourceReturnPadId: 'source-return',
      sourceVoltageV: 3.3,
      loads: [{ supplyPadId: 'load-supply', returnPadId: 'load-return', currentA: 2 }],
    },
  };
}

function resistance(lengthMm: number) {
  return (copperResistivityOhmMm * lengthMm) / (trackWidthMm * copperThicknessMm);
}

function close(actual: number, expected: number, tolerance = 1e-10) {
  assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} ≠ ${expected}`);
}

test('the scoped DC worker shares GUI and Agent inputs and cancels changed or unavailable projects', async () => {
  const previousWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const previousWorker = Object.getOwnPropertyDescriptor(globalThis, 'Worker');
  const previousFetch = globalThis.fetch;
  const workers: FixtureWorker[] = [];
  class FixtureWorker {
    onmessage?: (message: { data: PowerIntegrityWorkerResponse }) => void;
    request!: PowerIntegrityWorkerRequest;
    terminated = false;
    constructor() {
      workers.push(this);
    }
    postMessage(request: PowerIntegrityWorkerRequest) {
      this.request = structuredClone(request);
    }
    finish() {
      this.onmessage?.({
        data: {
          result: solvePowerIntegrityDc(this.request.board, this.request.input, {
            includeField: this.request.includeField,
          }),
        },
      });
    }
    terminate() {
      this.terminated = true;
    }
  }
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: { openpe: { connection: async () => ({ base: 'http://localhost', token: 'fixture' }) } },
  });
  Object.defineProperty(globalThis, 'Worker', { configurable: true, value: FixtureWorker });
  let enabled = true;
  let spiceEnabled = true;
  const spiceCatalog = {
    resultId: 'b'.repeat(64),
    startS: 0.0016,
    endS: 0.002,
    voltages: [{ vector: 'v(n2)', label: 'V(VOUT)' }],
    currents: [{ vector: '@r18[i]', label: 'I(R3)' }],
  };
  const spiceValues = { sourceVoltageV: 19, loads: [{ index: 0, currentA: 0.019 }] };
  const spiceRequests: unknown[] = [];
  let onPendingSpice: (() => void) | undefined;
  globalThis.fetch = async (url, options) => {
    if (String(url).endsWith('/power-integrity/spice-inputs')) {
      const request = JSON.parse(String(options?.body));
      spiceRequests.push(request);
      if (onPendingSpice) {
        return new Promise((_resolve, reject) => {
          options?.signal?.addEventListener('abort', () => reject(options.signal?.reason), {
            once: true,
          });
          onPendingSpice?.();
        });
      }
      return Response.json(request.selection ? spiceValues : spiceCatalog);
    }
    if (options?.method === 'POST') {
      const { action, id } = JSON.parse(String(options.body));
      if (id === SPICE_PLUGIN_ID) spiceEnabled = action === 'enable';
      else enabled = action === 'enable';
      return Response.json({ ok: true });
    }
    return Response.json({
      controlsVersion: 1,
      plugins: [
        { id: POWER_INTEGRITY_PLUGIN_ID, name: 'Power Integrity', installed: true, enabled },
        { id: SPICE_PLUGIN_ID, name: 'SPICE', installed: true, enabled: spiceEnabled },
      ],
      updatedAt: Date.now(),
    });
  };
  const { board, input } = fixture();
  const nativeIds = new Map<string, string>();
  function nativeId(id: string) {
    const assigned = nativeIds.get(id) ?? uid();
    nativeIds.set(id, assigned);
    return assigned;
  }
  for (const net of board.nets) net.id = nativeId(net.id);
  for (const [index, footprint] of board.footprints.entries()) {
    footprint.id = nativeId(footprint.id);
    footprint.reference = `J${index + 1}`;
    footprint.value = 'DC terminal';
    for (const pad of footprint.pads) {
      pad.id = nativeId(pad.id);
      if (pad.netId !== null) pad.netId = nativeId(pad.netId);
    }
  }
  for (const track of board.tracks) {
    track.id = nativeId(track.id);
    if (track.netId !== null) track.netId = nativeId(track.netId);
  }
  input.sourceSupplyPadId = nativeId(input.sourceSupplyPadId);
  input.sourceReturnPadId = nativeId(input.sourceReturnPadId);
  for (const load of input.loads) {
    load.supplyPadId = nativeId(load.supplyPadId);
    load.returnPadId = nativeId(load.returnPadId);
  }
  const core = new ProjectCore({ ...createProject(), pcb: board });
  const host = createCapabilityHost();
  let active = true;
  let fileId: string | undefined;
  const capability = registerPowerIntegrityCapability(
    host,
    core,
    () => active,
    () => fileId,
  );
  const request = { ...input, boardId: board.id };
  const solve = (actor: 'human' | 'agent' = 'human') =>
    host.query('powerIntegrity.solveDc', request, { actor });
  try {
    await loadWorkbenchPlugins(true);
    assert.equal(host.catalog()[0].mutation, false);
    const before = core.getSnapshot();
    const nativeFiles = structuredClone(core.getNativeFiles());
    const readSpice = () => host.query('powerIntegrity.spiceInputs', {});
    await assert.rejects(readSpice(), /Save this project/);
    fileId = 'saved-project-grant';
    assert.deepEqual(await readSpice(), spiceCatalog);
    const selection = {
      resultId: spiceCatalog.resultId,
      startS: spiceCatalog.startS,
      endS: spiceCatalog.endS,
      positive: 'v(n2)',
      negative: null,
      loads: [{ index: 0, vector: '@r18[i]', reverse: false }],
    };
    assert.deepEqual(
      await host.query('powerIntegrity.spiceInputs', { selection }, { actor: 'agent' }),
      spiceValues,
    );
    assert.deepEqual(spiceRequests, [
      { source: before.source, fileId },
      { source: before.source, fileId, selection },
    ]);
    await assert.rejects(
      host.query('powerIntegrity.spiceInputs', { selection: { ...selection, path: 'fixture' } }),
      /Invalid input/,
    );
    const pendingSpice = new Promise<void>((resolve) => {
      onPendingSpice = resolve;
    });
    const cancelledSpice = assert.rejects(readSpice(), /abort|cancel/i);
    await pendingSpice;
    await changeWorkbenchPlugin('disable', SPICE_PLUGIN_ID);
    await cancelledSpice;
    onPendingSpice = undefined;
    await assert.rejects(readSpice(), /Marketplace/);
    await changeWorkbenchPlugin('enable', SPICE_PLUGIN_ID);

    const human = solve();
    await assert.rejects(solve('agent'), /already running/);
    workers[0].finish();
    const result = (await human) as PowerIntegrityResponse;
    assert.equal(result.result.field, undefined);
    assert.ok(workers[0].terminated);
    const agent = solve('agent');
    workers[1].finish();
    assert.deepEqual(await agent, result);
    assert.equal(core.getSnapshot(), before);
    assert.deepEqual(core.getNativeFiles(), nativeFiles);
    await assert.rejects(
      host.query('powerIntegrity.solveDc', request, { expectedRevision: 'stale' }),
      /changed/,
    );
    await assert.rejects(
      host.query('powerIntegrity.solveDc', { ...request, path: 'ignored' }),
      /Invalid input/,
    );
    const cancelled = assert.rejects(solve(), /abort|cancel/i);
    core.updateSource('pending native edits');
    assert.ok(workers[2].terminated);
    workers[2].finish();
    await cancelled;
    await assert.rejects(solve('agent'), /Source edits/);
    core.discardSource();
    const disabled = assert.rejects(solve('agent'), /abort|cancel/i);
    await changeWorkbenchPlugin('disable', POWER_INTEGRITY_PLUGIN_ID);
    assert.ok(workers[3].terminated);
    await disabled;
    await assert.rejects(solve(), /Marketplace/);
    await changeWorkbenchPlugin('enable', POWER_INTEGRITY_PLUGIN_ID);
    await assert.rejects(
      host.query('powerIntegrity.solveDc', { ...request, includeField: 'yes' }),
      /Invalid input/,
    );
    await assert.rejects(
      host.query('powerIntegrity.solveDc', { ...request, meshPitchMm: 0.05 }),
      /Invalid input/,
    );
    const field = host.query(
      'powerIntegrity.solveDc',
      { ...request, includeField: true, meshPitchMm: 0.5 },
      { actor: 'agent' },
    );
    const fieldWorker = workers.at(-1)!;
    assert.equal(fieldWorker.request.includeField, true);
    assert.equal(fieldWorker.request.input.meshPitchMm, 0.5);
    fieldWorker.finish();
    assert.ok(((await field) as PowerIntegrityResponse).result.field?.tracks.length);
    active = false;
    await assert.rejects(solve('agent'), /Activate this project/);
  } finally {
    capability.dispose();
    host.dispose();
    globalThis.fetch = previousFetch;
    if (previousWindow) Object.defineProperty(globalThis, 'window', previousWindow);
    else Reflect.deleteProperty(globalThis, 'window');
    if (previousWorker) Object.defineProperty(globalThis, 'Worker', previousWorker);
    else Reflect.deleteProperty(globalThis, 'Worker');
  }
});

test('DC analysis solves shared supply and return paths for distinct load currents', () => {
  const { board, input } = fixture();
  board.footprints.push(footprint('far', 20));
  board.tracks.push(track('power-far', supply, 10, 0, 20, 0));
  board.tracks.push(track('ground-far', returnNet, 10, 4, 20, 4));
  input.loads[0].minimumVoltageV = 3.25;
  input.loads.push({
    supplyPadId: 'far-supply',
    returnPadId: 'far-return',
    currentA: 1,
    minimumVoltageV: 3.23,
  });
  const originalBoard = structuredClone(board);

  const result = solvePowerIntegrityDc(board, input);
  const r = resistance(10);
  assert.deepEqual(board, originalBoard);
  assert.equal(result.totalCurrentA, 3);
  assert.equal(result.meshPitchMm, null);
  assert.equal(result.unmappedTrackCount, 0);
  close(result.loads[0].dropV, 6 * r);
  close(result.loads[0].supplyVoltageV, 3.3 - 3 * r);
  close(result.loads[0].returnVoltageV, 3 * r);
  assert.equal(result.loads[0].meetsMinimum, false);
  close(result.loads[1].dropV, 8 * r);
  close(result.loads[1].voltageV, 3.3 - 8 * r);
  assert.equal(result.loads[1].meetsMinimum, false);
  close(result.copperLossW, 20 * r);
  close(result.conductors.find(({ id }) => id === 'power')!.currentA, 3);
  close(result.conductors.find(({ id }) => id === 'ground-far')!.currentA, 1);
  assert.deepEqual(
    result.lossBreakdown.map(({ kind, id, share }) => ({ kind, id, share })),
    [{ kind: 'layer', id: 'F.Cu', share: 1 }],
  );
});

test('DC analysis divides current by branch conductance and ranks via and layer losses', () => {
  const { board, input } = fixture();
  board.tracks.push(
    track('bypass-enter', supply, 0, 0, 0, -4),
    track('bypass-middle', supply, 0, -4, 10, -4),
    track('bypass-exit', supply, 10, -4, 10, 0),
  );
  const r = resistance(10);
  const bypass = resistance(18);
  const parallel = 1 / (1 / r + 1 / bypass);
  const result = solvePowerIntegrityDc(board, input);
  close(result.loads[0].dropV, 2 * (parallel + r));
  close(result.conductors.find(({ id }) => id === 'power')!.currentA, (2 * parallel) / r);
  close(
    result.conductors.find(({ id }) => id === 'bypass-middle')!.currentA,
    (2 * parallel) / bypass,
  );

  board.layers = ['F.Cu', 'B.Cu'];
  board.footprints[1].pads[0].layers = ['B.Cu'];
  board.tracks = [
    track('power-front', supply, 0, 0, 5, 0),
    track('power-back', supply, 5, 0, 10, 0, 'B.Cu'),
    track('ground', returnNet, 0, 4, 10, 4),
  ];
  board.vias.push({ id: 'power-via', x: 5, y: 0, diameter: 0.6, drill: 0.3, netId: supply });
  const multilayer = solvePowerIntegrityDc(board, input);
  const viaResistance =
    (copperResistivityOhmMm * board.thickness) / (Math.PI * viaPlatingMm * (0.3 + viaPlatingMm));
  close(multilayer.loads[0].dropV, 2 * (2 * r + viaResistance));
  close(multilayer.conductors.find(({ id }) => id === 'power-via')!.currentA, 2);
  assert.deepEqual(
    multilayer.lossBreakdown.map(({ kind, id }) => [kind, id]),
    [
      ['layer', 'F.Cu'],
      ['layer', 'B.Cu'],
      ['via', 'power-via'],
    ],
  );
  close(multilayer.lossBreakdown[2].lossW, 4 * viaResistance);
  close(
    multilayer.lossBreakdown.reduce((sum, { share }) => sum + share, 0),
    1,
  );
  close(
    multilayer.lossBreakdown.reduce((sum, { lossW }) => sum + lossW, 0),
    multilayer.copperLossW,
  );
});

test('saved copper fills contribute modeled sheet losses without invented per-track values', () => {
  const { board, input } = fixture();
  const outline = [
    { x: -1, y: -1 },
    { x: 11, y: -1 },
    { x: 11, y: 1 },
    { x: -1, y: 1 },
  ];
  const zone: BoardZone = {
    id: 'plane',
    netId: supply,
    layer: 'F.Cu',
    outline,
    clearance: 0.2,
    minThickness: 0.2,
    thermalGap: 0.2,
    thermalBridge: 0.3,
  };
  board.zones.push(zone);
  assert.throws(() => solvePowerIntegrityDc(board, input), /fill .* zones on VCC/i);
  zone.filledPolygons = [{ points: outline }];

  const result = solvePowerIntegrityDc(board, input);
  assert.ok(result.meshPitchMm && result.meshPitchMm > 0);
  assert.equal(result.unmappedTrackCount, 1);
  assert.ok(result.loads[0].dropV > 0);
  assert.deepEqual(
    result.conductors.map(({ id }) => id),
    ['ground'],
  );
  assert.ok(result.copperLossW > result.conductors[0].lossW);
  close(result.lossBreakdown[0].lossW, result.copperLossW);
});

test('DC analysis rejects disconnected return pads, unsupported copper and invalid inputs', () => {
  const { board, input } = fixture();
  assert.throws(
    () => solvePowerIntegrityDc({ ...board, tracks: [board.tracks[0]] }, input),
    /Load 1 is disconnected from the source on GND/,
  );
  assert.throws(
    () =>
      solvePowerIntegrityDc(
        { ...board, arcTracks: [{ ...board.tracks[0], mid: { x: 4, y: 3 } }] },
        input,
      ),
    /unavailable.*imported arc tracks/,
  );
  assert.throws(
    () => solvePowerIntegrityDc(board, { ...input, sourceReturnPadId: 'source-supply' }),
    /distinct assigned supply and return nets/,
  );
  assert.throws(
    () =>
      solvePowerIntegrityDc(board, {
        ...input,
        loads: [{ ...input.loads[0], returnPadId: 'load-supply' }],
      }),
    /needs a pad on GND/,
  );
  assert.throws(
    () =>
      solvePowerIntegrityDc(board, {
        ...input,
        loads: [{ ...input.loads[0], currentA: Infinity }],
      }),
    /Load 1 current must be between/,
  );
});

test('a load attached to both ideal source terminals reports zero loss and no percentages', () => {
  const { board, input } = fixture();
  input.loads = [
    {
      supplyPadId: 'source-supply',
      returnPadId: 'source-return',
      currentA: 1,
      minimumVoltageV: 3.3,
    },
  ];
  const result = solvePowerIntegrityDc(board, input);
  assert.equal(result.loads[0].voltageV, 3.3);
  assert.equal(result.loads[0].meetsMinimum, true);
  assert.equal(result.copperLossW, 0);
  assert.deepEqual(result.lossBreakdown, []);
});

test('a small load on a second branch is resolved alongside a much larger load', () => {
  const { board, input } = fixture();
  board.footprints.push(footprint('small', -10));
  for (const [net, y] of [
    [supply, 0],
    [returnNet, 4],
  ] as const) {
    board.tracks.push(track(`${net}-small-head`, net, 0, y, -5, y));
    board.tracks.push(track(`${net}-small-tail`, net, -5, y, -10, y));
  }
  input.loads[0].currentA = 10_000;
  input.loads.push({ supplyPadId: 'small-supply', returnPadId: 'small-return', currentA: 1e-6 });

  const result = solvePowerIntegrityDc(board, input);
  close(result.loads[1].dropV, 2e-6 * resistance(10), 1e-14);
  close(result.conductors.find(({ id }) => id === 'supply-small-head')!.currentA, 1e-6, 1e-12);
});

test('loss breakdown keeps twelve ranks using the full modeled loss as the denominator', () => {
  const { board, input } = fixture();
  board.footprints[1].x = 14;
  board.footprints[1].pads[0].layers = ['B.Cu'];
  board.tracks = [track('ground', returnNet, 0, 4, 14, 4)];
  for (let x = 0; x < 14; x++) {
    board.tracks.push(track(`power-${x}`, supply, x, 0, x + 1, 0, x % 2 ? 'B.Cu' : 'F.Cu'));
    if (x > 0)
      board.vias.push({ id: `via-${x}`, x, y: 0, diameter: 0.6, drill: 0.3, netId: supply });
  }

  const result = solvePowerIntegrityDc(board, input);
  assert.equal(result.lossBreakdown.length, 12);
  assert.ok(result.lossBreakdown.reduce((sum, { share }) => sum + share, 0) < 1);
  for (const [index, entry] of result.lossBreakdown.entries()) {
    if (index > 0) assert.ok(entry.lossW <= result.lossBreakdown[index - 1].lossW);
    close(entry.share, entry.lossW / result.copperLossW);
  }
});
