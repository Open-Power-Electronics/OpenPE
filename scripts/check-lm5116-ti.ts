// SPDX-License-Identifier: Apache-2.0
// Developer-only comparison. Never distribute the TI model in a Home project.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdir, mkdtemp, readFile, writeFile, rm, lstat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { atomicWrite } from '../server/atomic-write.mjs';
import { decodeTiModel, downloadTiModelArchive } from '../server/ti-models.mjs';
import { readProjectModelFile } from '../server/project/model-files.mjs';
import { projectFromNativeFiles, projectSchematicPages } from '../lib/kicad/project';
import {
  buildSpiceDeck,
  defaultTransient,
  spiceCircuitForPages,
} from '../plugins/spice-simulation/domain/spice';
import { spiceRuntime } from '../plugins/spice-simulation/host/spice-runtime.mjs';
import lock from '../resources/power-models-lock.json';

const source = {
  archive: 'snvm958',
  sha256: 'b9184471a456711f92491ee19d67c4dd9eac9797e90a7b79b904370fa9cc67b7',
  file: 'LM5116_PSPICE_TRANS/LM5116_TRANS.LIB',
  modelSha256: '0ea5bbfb5414f17ae9bda56c55eb5eb7fa72c352471736c4f2cc84042439a229',
};
const directory = path.resolve('test-results/power-simulations/synchronous-buck/ti');
const cache = path.join(directory, source.archive + '.zip');
const args = process.argv.slice(2);
assert.ok(
  !args.length || (args.length === 1 && args[0] === '--prepare'),
  'Use --prepare to acquire TI SNVM958A or omit it to run offline.',
);
if (args.length) {
  const archive = await downloadTiModelArchive(source.archive, AbortSignal.timeout(30000), fetch);
  decodeTiModel(archive, source);
  await mkdir(directory, { recursive: true });
  await atomicWrite(cache, archive);
  console.log('Verified TI LM5116_TRANS for the offline comparison.');
} else {
  const info = await lstat(cache);
  assert.ok(info.isFile() && info.size <= 128 * 1024);
  const vendor = decodeTiModel(await readFile(cache), source);
  const { readNativeProject } = createRequire(import.meta.url)('../electron/native-project.cjs');
  const entry = path.resolve('examples/synchronous-buck/synchronous-buck.kicad_pro');
  const project = projectFromNativeFiles(await readNativeProject(entry));
  const model = lock.projects['synchronous-buck'];
  const local = await readProjectModelFile(entry, model);
  assert.ok(local);
  const circuit = spiceCircuitForPages(projectSchematicPages(project));
  // The unmodified vendor macro fails to converge near 458 us under
  // the default full study. Compare only the first 400 us at native times.
  const deck = buildSpiceDeck(circuit, { ...defaultTransient(circuit), stop: 0.0004 });
  assert.deepEqual(deck.modelIds, [model.id]);
  assert.match(deck.netlist, /^XU1(?: \w+){21} PE_LM5116$/m);
  const trace = deck.traces.find((t) => t.label === 'V(Output)')!;
  assert.match(trace.vector, /^v\(n\d+\)$/);
  // SNVM958A has the same 21 positional terminals in package order.
  // Only the controller instance is rebound. Keep every other device,
  // including the revised 680 nF soft-start capacitor and load pulse.
  const netlist = deck.netlist
    .replace(' PE_LM5116\n', ' LM5116_TRANS\n')
    .replace(
      '.include example-model-0.lib',
      '.include example-model-0.lib\n.include controller.lib',
    )
    .replace(/^\.save .+$/m, '.save ' + trace.vector)
    .replace(/^linearize$/m, '')
    .replace(/^wrdata waveforms.txt .+$/m, 'wrdata waveforms.txt ' + trace.vector);
  const runtime = spiceRuntime();
  const work = await mkdtemp(path.join(tmpdir(), 'openpe-lm5116-'));
  try {
    await writeFile(path.join(work, 'example-model-0.lib'), local);
    await writeFile(path.join(work, 'controller.lib'), vendor);
    await writeFile(path.join(work, 'study.cir'), netlist);
    const { stdout, stderr } = await promisify(execFile)(
      runtime.executable,
      ['-n', '-D', 'ngbehavior=ps', '-b', 'study.cir'],
      { env: runtime.env, cwd: work, windowsHide: true, maxBuffer: 16000000 },
    );
    assert.doesNotMatch(
      stdout + '\n' + stderr,
      /simulation.*aborted|timestep too small|fatal error/i,
    );
    const [header, ...lines] = (await readFile(path.join(work, 'waveforms.txt'), 'utf8'))
      .trim()
      .split(/\r?\n/);
    assert.deepEqual(header.trim().split(/\s+/), ['time', trace.vector]);
    const samples = lines.map((row) => row.trim().split(/\s+/).map(Number));
    let last = -1;
    for (const row of samples) {
      assert.ok(row.length === 2 && row.every(Number.isFinite) && row[0] > last);
      last = row[0];
    }
    assert.ok(Math.abs(last - deck.stop) < 1e-10);
    const finalV = samples.at(-1)![1];
    const report = {
      controller: 'LM5116_TRANS',
      source,
      stopS: last,
      finalV,
      scope: 'Cold start only. Other devices use the OpenPE library.',
      samples,
    };
    await atomicWrite(
      path.join(directory, 'startup.json'),
      Buffer.from(JSON.stringify(report) + '\n'),
    );
    console.log('TI LM5116_TRANS at', last * 1000, 'ms:', finalV, 'V. Startup only.');
  } finally {
    assert.equal(path.dirname(work), path.resolve(tmpdir()));
    assert.equal((await lstat(work)).isSymbolicLink(), false);
    await rm(work, { recursive: true, force: true });
  }
}
