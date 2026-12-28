import { createCheckOutput } from '../test-support/output.mjs';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { nativeFilterFiles } from '../test-support/native-files.mjs';

// Measure service startup separately from listing and opening one native
// example. The fixture and its private history are isolated siblings.
// Never launch Electron, providers, a solver, or read the user's application data.
const script = fileURLToPath(import.meta.url);
const worker = process.argv[2] === '--worker';
if (worker) {
  const start = performance.now();
  const { FileGrants } = createRequire(import.meta.url)('../../electron/file-grants.cjs');
  const { startServer } = await import('../../server/index.mjs');
  const { ProjectHistory } = await import('../../server/project-history.mjs');
  const { ExampleProjects } = await import('../../server/example-projects.mjs');
  const imported = performance.now();
  const root = process.argv[3];
  const dataDir = path.join(root, 'profile');
  const grants = new FileGrants();
  const history = new ProjectHistory(dataDir, grants);
  let gitCommands = 0;
  const run = history.run.bind(history);
  history.run = (...args) => {
    gitCommands++;
    return run(...args);
  };
  let service;
  try {
    const examples = new ExampleProjects(path.join(root, 'examples'), grants, history);
    service = await startServer({ dataDir });
    const ready = performance.now();
    const { entries, warnings } = await examples.list();
    assert.deepEqual(warnings, []);
    assert.equal(entries.length, 1);
    assert.equal(gitCommands, 0);
    const listed = performance.now();
    const opened = await examples.openDefault('example:' + entries[0].id);
    const selected = performance.now();
    assert.equal(opened.warning, undefined);
    assert.ok(gitCommands > 0);
    const ms = (duration) => Math.round(duration * 10) / 10;
    console.log(
      JSON.stringify({
        importsMs: ms(imported - start),
        serviceMs: ms(ready - imported),
        totalMs: ms(ready - start),
        listMs: ms(listed - ready),
        exampleOpenMs: ms(selected - listed),
        gitCommands,
      }),
    );
  } finally {
    grants.clear();
    history.close();
    service?.close();
  }
} else {
  const count = process.argv[2] === undefined ? 3 : Number(process.argv[2]);
  assert.ok(
    Number.isInteger(count) && count >= 1 && count <= 5,
    'Usage: node scripts/benchmarks/startup.mjs [samples: 1-5]',
  );
  const benchmarkOutput = await createCheckOutput(import.meta.url);
  const root = await mkdtemp(path.resolve(benchmarkOutput, 'run-'));
  const files = await nativeFilterFiles('Filter.kicad_pro');
  const measure = (directory) =>
    new Promise((resolve, reject) => {
      const child = spawn(process.execPath, [script, '--worker', directory], {
        windowsHide: true,
        shell: false,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      let stdout = '',
        stderr = '',
        size = 0;
      let failure;
      const stop = (message) => {
        failure = new Error(message);
        child.kill();
      };
      const timer = setTimeout(() => stop('Startup benchmark timed out.'), 180_000);
      child.stdout.on('data', (chunk) => {
        size += chunk.length;
        if (size > 100_000) stop('Startup benchmark output exceeded its limit.');
        else stdout += chunk;
      });
      child.stderr.on('data', (chunk) => {
        size += chunk.length;
        if (size > 100_000) stop('Startup benchmark output exceeded its limit.');
        else stderr += chunk;
      });
      child.on('error', (error) => {
        failure = error;
      });
      child.on('close', (code) => {
        clearTimeout(timer);
        if (failure) reject(failure);
        else if (code !== 0) reject(new Error(stderr || `Benchmark exited with ${code}.`));
        else {
          try {
            resolve(JSON.parse(stdout));
          } catch (error) {
            reject(error);
          }
        }
      });
    });
  const results = { fresh: [], existing: [] };
  for (let sample = 0; sample < count; sample++) {
    const directory = path.join(root, String(sample));
    const examples = path.join(directory, 'examples');
    await mkdir(examples, { recursive: true });
    for (const [name, source] of Object.entries(files))
      await writeFile(path.join(examples, name), source, { flag: 'wx' });
    for (const mode of ['fresh', 'existing']) {
      const result = await measure(directory);
      results[mode].push(result);
      console.log(JSON.stringify({ mode, sample: sample + 1, ...result }));
    }
  }
  const median = (key) =>
    Object.fromEntries(
      Object.entries(results).map(([mode, samples]) => {
        const values = samples.map((s) => s[key]).sort((a, b) => a - b);
        return [mode, (values[Math.floor((count - 1) / 2)] + values[Math.floor(count / 2)]) / 2];
      }),
    );
  console.log(
    JSON.stringify({
      medianTotalMs: median('totalMs'),
      medianExampleOpenMs: median('exampleOpenMs'),
    }),
  );
}
