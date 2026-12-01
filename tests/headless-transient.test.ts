import assert from 'node:assert/strict';
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { projectFromNativeFiles } from '../lib/project';
import { materializeHeadlessModels, runHeadlessTransient } from '../scripts/headless-transient.mjs';
import { emcFlybackModelLock } from '../server/example-models-lock.mjs';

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
    await assert.rejects(
      runHeadlessTransient(project, bench, {
        resourceRoot,
        projectFile: path.join(resourceRoot, 'frozen.kicad_pro'),
        requireProjectModels: true,
      }),
      { code: 'HEADLESS_TRANSIENT_MODEL_UNAVAILABLE', message: /Missing project simulation model/ },
    );
    assert.equal(JSON.stringify(project.schematic), original);
  } finally {
    await rm(resourceRoot, { recursive: true, force: true });
  }
});

test('project-only model resolution rejects missing or damaged sidecars despite a valid shared copy', async () => {
  const reference = emcFlybackModelLock.models.find(({ id }) => id === 'emc-flyback-control');
  assert.ok(reference);
  const original = fileURLToPath(
    new URL(`../examples/project/emc-flyback/${reference.file}`, import.meta.url),
  );
  const root = await mkdtemp(path.join(os.tmpdir(), 'openpe-frozen-models-'));
  try {
    const submission = path.join(root, 'submission');
    const cache = path.join(root, 'shared');
    const projectFile = path.join(submission, 'design.kicad_pro');
    const destination = path.join(root, 'copy.kicad_pro');
    await mkdir(submission);
    await mkdir(cache);
    const cachedModel = path.join(cache, `${reference.id}-${reference.sha256}.lib`);
    await copyFile(original, cachedModel);
    const shared = { projectFile, modelSearchDirectories: [cache] };
    await materializeHeadlessModels(destination, [reference], shared);
    assert.deepEqual(await readFile(path.join(root, reference.file)), await readFile(original));

    const strict = { ...shared, requireProjectModels: true, allowModelDownload: true };
    await assert.rejects(materializeHeadlessModels(destination, [reference], strict), {
      code: 'HEADLESS_TRANSIENT_MODEL_UNAVAILABLE',
      message: new RegExp(reference.sha256),
    });

    const sidecar = path.join(submission, reference.file);
    await mkdir(path.dirname(sidecar));
    await writeFile(sidecar, 'damaged model');
    await assert.rejects(materializeHeadlessModels(destination, [reference], strict), {
      code: 'HEADLESS_TRANSIENT_MODEL_UNAVAILABLE',
      message: /integrity check/,
    });
    assert.equal(await readFile(sidecar, 'utf8'), 'damaged model');
    await copyFile(original, sidecar);
    await materializeHeadlessModels(destination, [reference], strict);

    await assert.rejects(
      materializeHeadlessModels(destination, [reference], {
        modelSearchDirectories: [cachedModel],
      }),
      { code: 'HEADLESS_TRANSIENT_INFRASTRUCTURE', message: /ENOTDIR/ },
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
