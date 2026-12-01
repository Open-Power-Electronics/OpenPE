import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { projectFromNativeFiles } from '../lib/project';
import { runHeadlessTransient } from '../scripts/headless-transient.mjs';

const { readNativeProject } = createRequire(import.meta.url)('../electron/native-project.cjs');

test('headless compilation binds the native source and load across solver node order', async () => {
  const filename = fileURLToPath(
    new URL('../examples/lm2596-to220-5-buck/lm2596-to220-5-buck.kicad_pro', import.meta.url),
  );
  const project = projectFromNativeFiles(await readNativeProject(filename));
  const original = JSON.stringify(project.schematic);
  const bench = {
    sourceRef: 'V1',
    loadRef: 'R3',
    voltage: 19,
    loadOhms: 27,
    stop: 0.02,
    step: 2e-7,
  };
  const resourceRoot = await mkdtemp(path.join(os.tmpdir(), 'openpe-missing-spice-'));
  try {
    // Both bench voltages must compile and bind their probes before detection of the absent solver.
    for (const voltage of [12, 19])
      await assert.rejects(runHeadlessTransient(project, { ...bench, voltage }, { resourceRoot }), {
        code: 'HEADLESS_TRANSIENT_INFRASTRUCTURE',
      });
    await assert.rejects(
      runHeadlessTransient(project, { ...bench, loadRef: 'R1' }, { resourceRoot }),
      { code: 'HEADLESS_TRANSIENT_DESIGN', message: /must share ground/ },
    );
    assert.equal(JSON.stringify(project.schematic), original);
  } finally {
    await rm(resourceRoot, { recursive: true, force: true });
  }
});
