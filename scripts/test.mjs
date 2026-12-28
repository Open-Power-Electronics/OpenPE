import childProcess from 'node:child_process';
import { lstat, mkdir, open, readFile, readdir, rename, unlink } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { availableParallelism } from 'node:os';
import path from 'node:path';
import { finished } from 'node:stream/promises';
import { run } from 'node:test';
import { spec } from 'node:test/reporters';
import { fileURLToPath } from 'node:url';
import { resourceTests } from './ci-impact.mjs';

const timingFile = '.openpe/test-timings-v1.json';

// Group CPU-intensive suites on the runner that skips resource preparation.
function standaloneTest(file) {
  return (
    !resourceTests.has(file) &&
    (file.endsWith('.serial.test.ts') ||
      file === 'tests/examples/emc-flyback-parasitics.test.ts' ||
      file.startsWith('tests/owned-') ||
      /^tests\/(?:agent|layout|native|pcb|project)\//.test(file))
  );
}

export function parseTestArguments(args, cpus = availableParallelism()) {
  const options = {
    concurrency: Math.max(1, Math.min(16, cpus - 1)),
    files: [],
    testNamePatterns: [],
    testSkipPatterns: [],
    only: false,
  };
  let positional = false;
  for (let index = 0; index < args.length; index++) {
    const arg = args[index];
    if (arg === '--' && !positional) {
      positional = true;
      continue;
    }
    if (positional || !arg.startsWith('-')) {
      options.files.push(arg);
      continue;
    }
    if (arg === '--test-only') {
      options.only = true;
      continue;
    }
    if (arg.startsWith('--test-shard=')) {
      if (options.shard || !/^--test-shard=[12]\/2$/.test(arg))
        throw new Error('Specify one test shard: 1/2 or 2/2.');
      options.shard = arg.split('=')[1];
      continue;
    }
    const [flag, ...inline] = arg.split('=');
    if (!['--test-concurrency', '--test-name-pattern', '--test-skip-pattern'].includes(flag))
      throw new Error(`Unsupported test option: ${arg}`);
    const value = inline.length ? inline.join('=') : args[++index];
    if (value === undefined || (!inline.length && value.startsWith('--')))
      throw new Error(`Missing value for ${flag}.`);
    if (flag === '--test-concurrency') {
      const number = Number(value);
      if (!/^[1-9]\d*$/.test(value) || !Number.isSafeInteger(number))
        throw new Error('Test concurrency must be a positive integer.');
      options.concurrency = number;
    } else {
      new RegExp(value);
      options[flag === '--test-name-pattern' ? 'testNamePatterns' : 'testSkipPatterns'].push(value);
    }
  }
  return options;
}

async function readTimings(root) {
  try {
    const file = path.join(root, timingFile);
    const info = await lstat(file);
    if (!info.isFile() || info.size > 1024 * 1024) return {};
    const data = JSON.parse(await readFile(file, 'utf8'));
    if (
      data.version === 1 &&
      data.durations &&
      typeof data.durations === 'object' &&
      !Array.isArray(data.durations) &&
      Object.values(data.durations).every((ms) => Number.isFinite(ms) && ms >= 0)
    )
      return data.durations;
  } catch {
    // Timings only choose execution order. Missing or damaged caches change no coverage.
  }
  return {};
}

export async function discoverTests(root) {
  const files = [];
  async function visit(directory) {
    for (const entry of await readdir(path.join(root, directory), { withFileTypes: true })) {
      if (entry.name.startsWith('.') || entry.name === 'fixtures' || entry.name === 'node_modules')
        continue;
      const file = `${directory}/${entry.name}`;
      if (entry.isFile() && entry.name.endsWith('.test.ts')) files.push(file);
      else if (entry.isDirectory()) await visit(file);
    }
  }
  await visit('tests');
  return files.sort();
}

export async function planTests(args = [], root = process.cwd()) {
  const options = parseTestArguments(args);
  const allFiles = await discoverTests(root);
  const selected = new Set();
  for (const selector of options.files) {
    const pattern = (path.isAbsolute(selector) ? path.relative(root, selector) : selector)
      .replaceAll('\\', '/')
      .replace(/^\.\//, '');
    const matches = allFiles.includes(pattern)
      ? [pattern]
      : allFiles.filter((file) => path.matchesGlob(file, pattern));
    if (!matches.length) throw new Error(`No test files match: ${selector}`);
    for (const file of matches) selected.add(file);
  }
  const durations = await readTimings(root);
  let files = options.files.length ? [...selected] : allFiles;
  if (options.shard) {
    if (
      options.files.length ||
      options.testNamePatterns.length ||
      options.testSkipPatterns.length ||
      options.only
    )
      throw new Error('Test shards cannot be combined with filters.');
    // Keep assignments stable when unrelated files or local timings change.
    const standalone = options.shard === '2/2';
    files = files.filter((file) => standaloneTest(file) === standalone);
  }
  if (!files.length) throw new Error('No test files found under tests/.');
  files.sort((a, b) => (durations[b] ?? 0) - (durations[a] ?? 0) || a.localeCompare(b));
  const full =
    !options.shard &&
    !options.files.length &&
    !options.testNamePatterns.length &&
    !options.testSkipPatterns.length &&
    !options.only;
  return { ...options, files, full };
}

async function saveTimings(root, durations, signal) {
  const target = path.join(root, timingFile);
  const temporary = `${target}.${randomUUID()}.tmp`;
  let created = false;
  try {
    await mkdir(path.dirname(target), { recursive: true });
    if (!(await lstat(path.dirname(target))).isDirectory()) return;
    const existing = await lstat(target).catch(() => null);
    if (existing && !existing.isFile()) return;
    const file = await open(temporary, 'wx');
    created = true;
    try {
      await file.writeFile(JSON.stringify({ version: 1, durations }, null, 2) + '\n');
    } finally {
      await file.close();
    }
    if (!signal?.aborted) await rename(temporary, target);
  } catch {
    // A read-only or unavailable cache must never fail a completed test run.
  } finally {
    if (created) await unlink(temporary).catch(() => {});
  }
}

function captureTestChildren() {
  const children = new Set();
  const prototype = childProcess.ChildProcess.prototype;
  const spawn = prototype.spawn;
  prototype.spawn = function captureSpawn(...args) {
    const result = spawn.apply(this, args);
    children.add(this);
    this.once('exit', () => children.delete(this));
    return result;
  };
  return {
    restore() {
      prototype.spawn = spawn;
    },
    // Node 24 cancels an isolated test file with SIGTERM and stops waiting when
    // the abort signal rejects once(exit). The test-file process handles SIGTERM,
    // so an active handle keeps it alive until SIGKILL.
    async terminate() {
      await Promise.all(
        [...children].map(
          (child) =>
            new Promise((resolve) => {
              child.once('exit', () => resolve());
              if (child.exitCode !== null || child.signalCode !== null) {
                resolve();
                return;
              }
              try {
                child.kill('SIGKILL');
              } catch (error) {
                if (error.code !== 'ESRCH') throw error;
                resolve();
              }
            }),
        ),
      );
    },
  };
}

export async function runTests(
  args = [],
  { root = process.cwd(), signal, output = process.stdout } = {},
) {
  const plan = await planTests(args, root);
  if (signal?.aborted) return 1;
  const captured = captureTestChildren();
  try {
    output.write(`Running ${plan.files.length} test files with concurrency ${plan.concurrency}.\n`);
    const durations = {};
    // Keep timing-sensitive tests away from other test processes, even on a
    // full run or when a selector matches both groups.
    const serial = plan.files.filter((file) => file.endsWith('.serial.test.ts'));
    const parallel = plan.files.filter((file) => !file.endsWith('.serial.test.ts'));
    let success = true;
    for (const { files, concurrency } of [
      { files: serial, concurrency: 1 },
      { files: parallel, concurrency: plan.concurrency },
    ]) {
      if (!files.length) continue;
      if (signal?.aborted) return 1;
      if (files === serial) output.write('Running separately: ' + files.join(', ') + '\n');
      let passed = false;
      const tests = run({
        cwd: root,
        files: files.map((file) => path.join(root, file)),
        concurrency,
        isolation: 'process',
        execArgv: ['--import', 'tsx'],
        testNamePatterns: plan.testNamePatterns.length ? plan.testNamePatterns : undefined,
        testSkipPatterns: plan.testSkipPatterns.length ? plan.testSkipPatterns : undefined,
        only: plan.only,
        signal,
        setup(stream) {
          stream.on('test:summary', (summary) => {
            if (summary.file) {
              const file = path.relative(root, summary.file).replaceAll('\\', '/');
              if (summary.success && plan.files.includes(file))
                durations[file] = summary.duration_ms;
            } else passed = summary.success;
          });
        },
      });
      const reporter = tests.compose(spec);
      reporter.pipe(output, { end: false });
      await finished(reporter);
      if (!passed) success = false;
    }
    if (!success || signal?.aborted) return 1;
    if (plan.full && Object.keys(durations).length === plan.files.length)
      await saveTimings(root, durations, signal);
    return 0;
  } finally {
    if (signal?.aborted) await captured.terminate();
    captured.restore();
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const controller = new AbortController();
  const stop = () => controller.abort();
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
  try {
    process.exitCode = await runTests(process.argv.slice(2), { signal: controller.signal });
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  } finally {
    process.off('SIGINT', stop);
    process.off('SIGTERM', stop);
  }
}
