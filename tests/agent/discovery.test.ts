import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, utimes, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { resolveAgent, validCliPath, versionFolders } from '../../server/agent/discovery.mjs';
import { detectAgent } from '../../server/agent/service.mjs';

const home = 'C:\\Users\\Agent User';
const local = home + '\\AppData\\Local';
const roaming = home + '\\AppData\\Roaming';
const env = { LOCALAPPDATA: local, APPDATA: roaming, USERPROFILE: home };
const win = (files: string[], matches: string[] = []) => ({
  platform: 'win32',
  env: { ...env, Path: matches.map((file) => path.win32.dirname(file)).join(';') },
  exists: (file: string) => files.includes(file),
  exec: async () => assert.fail('PATH lookup must not launch utilities.'),
  versionFolders: async (root: string) =>
    root.startsWith(roaming) ? ['2.1.332'] : ['5449c1f0f26f1f98'],
});

test('PATH discovery preserves Unicode, skips relative and remote Windows entries and checks in order', async () => {
  const first = 'C:\\开发 工具\\claude.exe';
  const second = 'D:\\Application\\claude.exe';
  const checked: string[] = [];
  const launch = await resolveAgent('claude', {
    ...win([]),
    env: {
      Path: 'relative;;\\\\share\\cli;C:tools;\\rooted;"C:\\开发 工具";c:\\开发 工具;D:\\Application',
    },
    exists: async (file: string) => {
      checked.push(file);
      if (file === first) await Promise.resolve();
      return [first, second].includes(file);
    },
  });
  assert.equal(launch.file, first);
  assert.deepEqual(checked, [
    first,
    first.replace('.exe', '.cmd'),
    second,
    second.replace('.exe', '.cmd'),
  ]);
  const control = new AbortController();
  await assert.rejects(
    resolveAgent('claude', {
      ...win([first], [first]),
      signal: control.signal,
      exists: () => {
        control.abort();
        return true;
      },
    }),
    { name: 'AbortError' },
  );
});

test('PATH lookup returns the first match before stalled later checks, and can itself time out or abort', async () => {
  const first = 'C:\\Tools\\claude.exe';
  const later = Promise.withResolvers<boolean>();
  const options = {
    ...win([], [first, 'D:\\Slow\\claude.exe']),
    lookupTimeoutMs: 2000,
    exists: (file: string) => file === first || later.promise,
  };
  try {
    assert.equal((await resolveAgent('claude', options)).file, first);
    const stuck = { ...options, exists: () => later.promise };
    const control = new AbortController();
    const read = resolveAgent('claude', { ...stuck, signal: control.signal });
    control.abort();
    await assert.rejects(read, { name: 'AbortError' });
    await assert.rejects(
      resolveAgent('claude', { ...stuck, lookupTimeoutMs: 5 }),
      /lookup timed out/,
    );
  } finally {
    later.resolve(false);
  }
});

test('a broken npm dsh does not mask an automatic native installation or override a pinned path', async () => {
  const shim = 'C:\\Tools\\dsh.cmd';
  const entry = 'C:\\Tools\\node_modules\\@deepseek-ai\\dsh\\lib\\bin.js';
  const native = 'D:\\Tools\\dsh.exe';
  const options = win([shim, entry, native], [shim, native]);
  assert.equal((await resolveAgent('deepseek', options)).file, native);
  await assert.rejects(
    resolveAgent('deepseek', { ...options, selectedPath: shim }),
    /external Node/,
  );
});

test('GUI sessions discover explicit absolute package bins and the selected nvm Node directory', async () => {
  for (const [platform, env, file] of [
    ['linux', { PNPM_HOME: '/user/pnpm' }, '/user/pnpm/pi'],
    ['darwin', { VOLTA_HOME: '/user/tools' }, '/user/tools/bin/pi'],
    ['linux', { NPM_CONFIG_PREFIX: '/custom/prefix' }, '/custom/prefix/bin/pi'],
    ['win32', { NPM_CONFIG_PREFIX: 'C:\\npm prefix' }, 'C:\\npm prefix\\pi.exe'],
    ['linux', { NVM_DIR: '/opt/nvm' }, '/opt/nvm/versions/node/v24.12.0/bin/pi'],
  ] as const) {
    const launch = await resolveAgent('pi', {
      platform,
      env,
      home: platform === 'win32' ? home : '/user',
      exists: (name: string) => name === file,
      versionFolders: async () => ['v24.12.0'],
    });
    assert.equal(launch.file, file);
    if ('NVM_DIR' in env) assert.ok(launch.env.PATH?.includes(path.posix.dirname(file)));
  }
});

test('Windows finds user and bundled Agent installations without PATH, preserving existing precedence', async () => {
  const root = local + '\\OpenAI\\Codex\\bin';
  const flat = root + '\\codex.exe';
  const nested = root + '\\5449c1f0f26f1f98\\codex.exe';
  const standalone = local + '\\Programs\\OpenAI\\Codex\\bin\\codex.exe';
  const pathCli = 'D:\\Command line\\codex.exe';
  for (const [id, file] of [
    ['codex', flat],
    ['codex', nested],
    ['claude', home + '\\.local\\bin\\claude.exe'],
    ['claude', roaming + '\\Claude\\claude-code\\2.1.332\\claude.exe'],
    ['antigravity', local + '\\agy\\bin\\agy.exe'],
    ['antigravity', home + '\\.gemini\\bin\\agy.exe'],
    ['claude', local + '\\Microsoft\\WinGet\\Links\\claude.exe'],
  ])
    assert.equal((await resolveAgent(id, win([file]))).file, file);
  assert.equal((await resolveAgent('codex', win([flat, nested]))).file, nested);
  assert.equal((await resolveAgent('codex', win([flat, nested, standalone]))).file, standalone);
  const automatic = win([flat, pathCli, standalone], [pathCli]);
  assert.equal((await resolveAgent('codex', automatic)).file, pathCli);
  assert.equal((await resolveAgent('codex', { ...automatic, selectedPath: flat })).file, flat);
  await assert.rejects(
    resolveAgent('codex', { ...automatic, selectedPath: nested }),
    /selected Codex/,
  );
});

test('Only version directories and Codex build hashes participate, with deterministic numeric and time ordering', async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'openpe-versions-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const newer = '0000000000000001',
    older = 'ffffffffffffffff';
  for (const name of [
    '2.1.9',
    '2.1.10',
    newer,
    older,
    'bin',
    '.staging-1',
    '1.2.3.tmp',
    'v24.10.0',
  ])
    await mkdir(path.join(root, name));
  await writeFile(path.join(root, '8.0.0'), 'not a directory');
  await utimes(path.join(root, older), 100, 100);
  await utimes(path.join(root, newer), 200, 200);
  assert.deepEqual(await versionFolders(root, 'codex'), ['2.1.10', '2.1.9', newer, older]);
  assert.deepEqual(await versionFolders(root, 'claude'), ['2.1.10', '2.1.9']);
  assert.deepEqual(await versionFolders(root, 'node'), ['v24.10.0']);
  assert.deepEqual(await versionFolders(path.join(root, 'absent'), 'codex'), []);
});

test('DeepSeek Desktop uses only the packaged dispatcher and retains capability detection', async () => {
  const base = local + '\\Programs\\DeepSeek Harness';
  const file = base + '\\DeepSeek Harness.exe';
  const archive = base + '\\resources\\app.asar';
  const shim = base + '\\resources\\runtime\\cli\\bin\\dsh.cmd';
  const entry = archive + '\\dsh\\node_modules\\@deepseek-ai\\dsh-desktop-host\\lib\\cli.js';
  const args = ['--expose-internals', entry];
  const launch = await resolveAgent('deepseek', win([file, archive, shim]));
  assert.equal(launch.file, file);
  assert.deepEqual(launch.args, args);
  assert.equal(launch.env.ELECTRON_RUN_AS_NODE, '1');
  for (const supports of [true, false]) {
    const detected = await detectAgent('deepseek', {
      resolve: async () => launch,
      exec: async (exe: string, params: string[]) => {
        assert.equal(exe, file);
        assert.deepEqual(params.slice(0, -1), args);
        return {
          stdout:
            params.at(-1) === '--version' ? '0.3.0' : supports ? '--profile --patch' : '--profile',
        };
      },
    });
    assert.equal(detected.path, shim);
    assert.equal(detected.installed, true);
    assert.equal(detected.available, supports);
  }
  await assert.rejects(resolveAgent('deepseek', win([file, shim], [shim])), /Could not detect/);
  const other = 'D:\\Untrusted\\dsh.cmd';
  await assert.rejects(
    resolveAgent('deepseek', win([other, file, archive], [other])),
    /Could not detect/,
  );
});

test('Windows Pi uses the npm bundle or the managed launcher and never executes a cmd script', async () => {
  const bin = roaming + '\\npm';
  const shim = bin + '\\pi.cmd';
  const dist = bin + '\\node_modules\\@earendil-works\\pi-coding-agent\\dist';
  const bundle = dist + '\\bundle\\cli.js';
  const npm = await resolveAgent('pi', win([shim, bundle, dist + '\\cli.js']));
  assert.deepEqual(npm.args, [bundle]);
  assert.equal(npm.file, process.execPath);
  for (const root of [home + '\\.pi\\agent', 'D:\\Managed Pi']) {
    const entry = root + '\\bin\\pi-launcher.js';
    const options = win([root + '\\bin\\pi.cmd', entry]);
    const launch = await resolveAgent('pi', {
      ...options,
      env: { ...env, PI_CODING_AGENT_DIR: root },
    });
    assert.deepEqual(launch.args, [entry]);
    assert.equal(launch.env.ELECTRON_RUN_AS_NODE, '1');
  }
  await assert.rejects(resolveAgent('pi', win([shim])), /Could not detect/);
});

test('macOS and Linux look up each provider outside a minimal GUI PATH and preserve an explicit choice', async () => {
  const home = '/home/Example User';
  for (const [platform, id, file] of [
    ['darwin', 'codex', '/Applications/Codex.app/Contents/Resources/codex'],
    [
      'darwin',
      'codex',
      home +
        '/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex',
    ],
    [
      'darwin',
      'claude',
      home +
        '/Library/Application Support/Claude/claude-code/2.1.332/claude.app/Contents/MacOS/claude',
    ],
    [
      'darwin',
      'deepseek',
      '/Applications/DeepSeek Harness.app/Contents/Resources/runtime/cli/bin/dsh',
    ],
    ['darwin', 'pi', '/opt/homebrew/bin/pi'],
    ['darwin', 'antigravity', home + '/.gemini/bin/agy'],
    ['linux', 'codex', home + '/.npm-global/bin/codex'],
    ['linux', 'claude', home + '/.local/bin/claude'],
    ['linux', 'deepseek', home + '/.local/bin/dsh'],
    ['linux', 'deepseek', home + '/.nvm/versions/node/v24.10.0/bin/dsh'],
    ['linux', 'pi', home + '/.pi/agent/bin/pi'],
    ['linux', 'antigravity', home + '/.gemini/bin/agy'],
    ['linux', 'pi', '/usr/bin/pi'],
    ['linux', 'codex', '/home/linuxbrew/.linuxbrew/bin/codex'],
  ]) {
    const custom = '/custom dir/' + path.posix.basename(file);
    const options = {
      home,
      platform,
      env: { PATH: '/usr/bin' },
      versionFolders: async (_root: string, kind: string) =>
        kind === 'node' ? ['v24.10.0'] : ['2.1.332'],
      exec: async () => assert.fail('PATH discovery needs no subprocess.'),
      exists: (name: string) => [file, custom, '/bin/sh'].includes(name),
    };
    const resolved = await resolveAgent(id, options);
    assert.equal(resolved.file, file);
    assert.match(resolved.env.PATH!, /^\/usr\/bin:/);
    if (file.includes('/.nvm/')) assert.ok(resolved.env.PATH!.includes(path.posix.dirname(file)));
    assert.equal(options.env.PATH, '/usr/bin');
    assert.equal((await resolveAgent(id, { ...options, selectedPath: custom })).file, custom);
    await assert.rejects(resolveAgent(id, { ...options, selectedPath: '/bin/sh' }), /selected/);
  }
});

test('CLI paths require a local absolute provider launcher and exclude command strings and unsupported shims', () => {
  for (const file of [
    'claude.exe',
    '\\claude.exe',
    '\\\\server\\bin\\claude.exe',
    'C:\\x\\..\\claude.exe',
    'C:\\cmd.exe',
    'C:\\claude.bat',
    'C:\\claude.ps1',
    'C:\\claude.exe --help',
    'C:\\a\nb\\claude.exe',
    'C:\\x:ads\\claude.exe',
  ])
    assert.equal(validCliPath('claude', file, 'win32'), false, file);
  assert.equal(validCliPath('antigravity', 'C:\\bin\\agy.cmd', 'win32'), false);
  assert.equal(validCliPath('claude', '/bin/claude/../claude', 'linux'), false);
  assert.equal(validCliPath('unknown', '/bin/unknown', 'darwin'), false);
});
