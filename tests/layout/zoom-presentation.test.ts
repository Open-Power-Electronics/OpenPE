import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { layoutZoomPresentation } from '../../scripts/test-support/layout-zoom.mjs';

const thread = { pid: 41, tid: 5 };
const begin = {
  ...thread,
  name: 'AnimationFrame',
  ph: 'b',
  ts: 106000,
  id2: { local: '0x12' },
  args: { id: '10ad' },
};
const end = { ...begin, ph: 'e', ts: 116000, args: {} };
const presented = {
  ...thread,
  name: 'AnimationFrame::Presentation',
  ts: 147000,
  args: { id: '10ad', begin_frame_id: { source_id: 1, sequence_number: 21 } },
};
const wheel = (ts: number) => ({
  pid: 41,
  tid: 7,
  name: 'EventLatency',
  ph: 'b',
  ts,
  args: { event_latency: { event_type: 'MOUSE_WHEEL', vsync_interval_ms: 16.667 } },
});
const sample = {
  changes: [{ inputs: 2, now: 12 }],
  events: [
    { at: 1, camera: 12 },
    { at: 4, camera: 12 },
  ],
};
async function trace(extra: unknown[], lost = false) {
  const client = Object.assign(new EventEmitter(), {
    async send(command: string) {
      if (command !== 'Tracing.end') return;
      client.emit('Tracing.dataCollected', {
        value: [
          wheel(101000),
          wheel(104000),
          { ...thread, name: 'openpe-event-0', ts: 105000, args: { data: { startTime: 5 } } },
          { ...thread, name: 'openpe-event-1', ts: 108000, args: { data: { startTime: 8 } } },
          { ...thread, name: 'openpe-pose-2', ts: 112000 },
          begin,
          end,
          { ...presented, tid: 9 },
          ...extra,
        ],
      });
      client.emit('Tracing.tracingComplete', { dataLossOccurred: lost });
    },
  });
  const session = await layoutZoomPresentation({
    context: () => ({ newCDPSession: async () => client }),
  });
  await session.start();
  return session.finish(sample);
}

test('camera feedback pairs a coalesced pose with both original wheel timestamps', async () => {
  const rows = await trace([presented]);
  assert.deepEqual(
    rows.map((row) => [row.input, row.elapsed, row.sequence, row.afterCamera]),
    [
      [1, 46, 21, 35],
      [2, 43, 21, 35],
    ],
  );
});

test('missing, ambiguous and unpresented frames cannot establish wheel latency', async () => {
  await assert.rejects(trace([]), /Missing or ambiguous/);
  await assert.rejects(trace([presented, presented]), /Missing or ambiguous/);
  await assert.rejects(
    trace([{ ...presented, args: { ...presented.args, begin_frame_id: { sequence_number: 0 } } }]),
    /No presented frame/,
  );
  await assert.rejects(trace([{ ...presented, ts: end.ts - 1 }]), /No presented frame/);
  await assert.rejects(trace([presented], true), /Incomplete or excessive/);
});
