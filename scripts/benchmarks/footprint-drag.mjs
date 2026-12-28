// Opt-in offline geometry timing. The desktop script measures painted frames.
// node --import tsx scripts/benchmarks/footprint-drag.mjs [--geometry-ts|--geometry-rust]
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { performance } from 'node:perf_hooks';
import nativeProject from '../../electron/native-project.cjs';
import { ownProjectData } from '../../lib/project/immutable.ts';
import { projectFromNativeFiles } from '../../lib/kicad/project.ts';
import { installOpenPEKernel } from '../../lib/kernel/runtime.ts';
import { createPCBInteractiveDrag } from '../../lib/pcb/routing/interactive-drag.ts';
import { previewConstrainedPCBTrackDrag } from '../../lib/pcb/routing/track-drag.ts';
import { buildOpenPEKernel } from '../build-openpe-kernel.mjs';

const target = process.env.OPENPE_EXPERIENCE_TARGET_MS;
assert.ok(
  target === undefined || (Number(target) > 0 && Number.isFinite(Number(target))),
  'OPENPE_EXPERIENCE_TARGET_MS must be a positive finite number when set.',
);
const mode = process.argv[2] ?? '--geometry-ts';
assert.ok(
  process.argv.length <= 3 && ['--geometry-ts', '--geometry-rust'].includes(mode),
  'Choose --geometry-ts or --geometry-rust.',
);
if (mode === '--geometry-rust') {
  await buildOpenPEKernel();
  installOpenPEKernel(await WebAssembly.compile(await readFile('public/openpe-kernel.wasm')));
}

// Match the desktop fixtures. Choosing the slowest sample changed the target
// between runs and sometimes selected a footprint that could never move.
const boards = [
  ['emc-flyback', 'examples/emc-flyback/emc-flyback.kicad_pro', 'R2'],
  ['lmr12010', 'examples/references/lmr12010-sot236-buck/lmr12010-sot236-buck.kicad_pro', 'J3'],
];
const gestures = 9;
function median(samples) {
  return +samples.sort((a, b) => a - b)[Math.floor(samples.length / 2)].toFixed(3);
}

async function measure(label, file, reference) {
  const project = projectFromNativeFiles(await nativeProject.readNativeProject(file));
  assert.ok(project.pcb, `${label} has a PCB.`);
  const board = ownProjectData(project.pcb);
  const part = project.schematic.parts.find((part) => part.ref === reference);
  assert.ok(part, `Missing ${label} ${reference}.`);
  const footprint = board.footprints.find((item) => item.symbolId === part.id);
  assert.ok(footprint, `Missing linked footprint for ${label} ${reference}.`);

  const cold = [],
    warm = [],
    boundary = [];
  let reason;
  for (let round = -2; round < gestures; round++) {
    const engine = createPCBInteractiveDrag(board, [{ kind: 'footprint', id: footprint.id }], {
      clearance: 0.25,
    });
    function sample(times, preview) {
      const start = performance.now();
      const result = preview();
      if (round >= 0) times.push(performance.now() - start);
      assert.equal(result.error, '');
      assert.notEqual(result.board, board);
      return result;
    }
    const first = { x: 0.5, y: 0 };
    sample(cold, () => engine.preview(first));
    for (let step = 1; step <= 20; step++)
      sample(warm, () => engine.preview({ x: 0.35 + step * 0.03, y: 0.02 }));
    const blocked = sample(boundary, () =>
      previewConstrainedPCBTrackDrag(engine, board, { x: 8, y: 8 }, false, first),
    );
    assert.ok(blocked.constraint?.reason, 'Expected a constrained drag with a reason.');
    assert.notDeepEqual(blocked.constraint.appliedDelta, blocked.constraint.requestedDelta);
    reason = blocked.constraint.reason;
  }
  const report = {
    label,
    reference,
    counts: {
      footprints: board.footprints.length,
      pads: board.footprints.reduce((count, footprint) => count + footprint.pads.length, 0),
      tracks: board.tracks.length,
    },
    coldPreviewMs: median(cold),
    warmPreviewP50Ms: median(warm),
    warmPreviewMaxMs: +Math.max(...warm).toFixed(3),
    blockedBoundaryMs: median(boundary),
    blocked: reason,
  };
  if (target !== undefined) {
    for (const key of ['warmPreviewP50Ms', 'blockedBoundaryMs'])
      assert.ok(report[key] < Number(target), `${label} ${key} is ${report[key]} ms.`);
  }
  return report;
}

const reports = [];
for (const board of boards) reports.push(await measure(...board));
console.log(JSON.stringify({ mode, gestures, targetMs: target ?? null, reports }, null, 2));
