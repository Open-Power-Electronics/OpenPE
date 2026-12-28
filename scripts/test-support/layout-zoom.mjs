import assert from 'node:assert/strict';

// Only the isolated benchmark page attaches a debugger. Retain the timing
// events used by the join, never an unrestricted browser trace.
export async function layoutZoomPresentation(page) {
  return layoutFramePresentation(page, presentedWheelFrames);
}

/**
 * @template Result
 * @param {import('playwright').Page | {context: Function}} page
 * @param {(events: object[], run: any) => Result} join
 */
export async function layoutFramePresentation(page, join) {
  const client = await page.context().newCDPSession(page);
  const events = [];
  const keep = new Set(['AnimationFrame', 'AnimationFrame::Presentation', 'EventLatency']);
  const limit = 8192;
  client.on('Tracing.dataCollected', ({ value }) => {
    for (const event of value) {
      if (events.length > limit) break;
      if (
        keep.has(event.name) ||
        event.name.startsWith('openpe-pose-') ||
        event.name.startsWith('openpe-event-')
      )
        events.push(event);
    }
  });
  return {
    async start() {
      events.length = 0;
      await client.send('Tracing.start', {
        categories: 'blink.user_timing,devtools.timeline,input',
        transferMode: 'ReportEvents',
      });
    },
    async finish(run) {
      const complete = Promise.withResolvers();
      const done = (info) => complete.resolve(info);
      client.once('Tracing.tracingComplete', done);
      const timeout = setTimeout(
        () => complete.reject(new Error('Missing compositor trace.')),
        10000,
      );
      try {
        const [{ dataLossOccurred }] = await Promise.all([
          complete.promise,
          client.send('Tracing.end'),
        ]);
        assert.ok(
          !dataLossOccurred && events.length <= limit,
          'Incomplete or excessive compositor trace.',
        );
        return join(events, run);
      } finally {
        clearTimeout(timeout);
        client.off('Tracing.tracingComplete', done);
      }
    },
    close: () => client.detach(),
  };
}

// Match the frame containing each observed camera change to Chromium's
// presentation feedback. A following requestAnimationFrame callback may run
// while an earlier frame is still waiting for the compositor.
function presentedWheelFrames(events, run) {
  const named = (name) => events.filter((event) => event.name === name);
  const marker = (name) =>
    events.filter((event) => event.name.startsWith(name)).sort((a, b) => a.ts - b.ts);
  const poses = marker('openpe-pose-');
  const receipts = marker('openpe-event-');
  const wheels = named('EventLatency')
    .filter(
      (e) =>
        e.ph === 'b' &&
        e.args.event_latency?.event_type === 'MOUSE_WHEEL' &&
        e.args.event_latency.vsync_interval_ms > 0,
    )
    .sort((a, b) => a.ts - b.ts);
  assert.equal(poses.length, run.changes.length);
  assert.equal(receipts.length, run.events.length);
  assert.equal(wheels.length, run.events.length);
  const frameEvents = named('AnimationFrame').sort((a, b) => a.ts - b.ts);
  const presentations = named('AnimationFrame::Presentation');
  const rows = [];
  for (const [index, pose] of poses.entries()) {
    const change = run.changes[index];
    assert.equal(pose.name, 'openpe-pose-' + change.inputs);
    const sameThread = (e) => e.pid === pose.pid && e.tid === pose.tid;
    const begin = frameEvents.findLast((e) => sameThread(e) && e.ph === 'b' && e.ts <= pose.ts);
    assert.ok(
      typeof begin?.args.id === 'string' && begin.args.id && begin.id2?.local,
      'Missing animation frame for camera update.',
    );
    const end = frameEvents.find(
      (e) => sameThread(e) && e.ph === 'e' && e.id2?.local === begin.id2?.local && e.ts >= begin.ts,
    );
    assert.ok(end && pose.ts <= end.ts, 'Camera update occurred outside the measured frame.');
    const matches = presentations.filter((e) => sameThread(e) && e.args.id === begin.args.id);
    assert.equal(matches.length, 1, 'Missing or ambiguous presentation feedback.');
    const [feedback] = matches;
    const frame = feedback.args.begin_frame_id;
    assert.ok(
      frame?.sequence_number > 0 && feedback.ts >= end.ts,
      'No presented frame sequence for ' +
        run.sampleId +
        ' at input ' +
        change.inputs +
        ' (sequence ' +
        frame?.sequence_number +
        ', feedback minus frame end ' +
        (feedback.ts - end.ts) +
        ' µs).',
    );
    assert.ok(change.inputs > rows.length && change.inputs <= run.events.length);
    while (rows.length < change.inputs) {
      const i = rows.length;
      const event = run.events[i];
      const receipt = receipts[i];
      const wheel = wheels[i];
      assert.equal(receipt.name, 'openpe-event-' + i);
      assert.ok(sameThread(receipt) && wheel.pid === receipt.pid);
      assert.equal(change.now, event.camera);
      assert.ok(wheel.ts <= receipt.ts && receipt.ts <= pose.ts);
      // Causal linkage uses integer timestamps and string animation IDs.
      // EventLatency's 64-bit trace IDs cannot be compared as JS numbers.
      const clockDifference =
        (receipt.ts - wheel.ts) / 1000 - (receipt.args.data.startTime - event.at);
      assert.ok(
        Math.abs(clockDifference) < 0.25,
        'Wheel timestamp and renderer time origin differ.',
      );
      rows.push({
        input: i + 1,
        source: frame.source_id,
        sequence: frame.sequence_number,
        frameId: begin.args.id,
        wheelUs: wheel.ts,
        receiptUs: receipt.ts,
        poseUs: pose.ts,
        startUs: begin.ts,
        endUs: end.ts,
        presentedUs: feedback.ts,
        elapsed: (feedback.ts - wheel.ts) / 1000,
        queue: (receipt.ts - wheel.ts) / 1000,
        camera: (pose.ts - wheel.ts) / 1000,
        afterCamera: (feedback.ts - pose.ts) / 1000,
      });
    }
  }
  assert.equal(rows.length, run.events.length);
  return rows;
}
