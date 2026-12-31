import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdir, mkdtemp, readFile, rm, unlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createAgentCliSettings } from '../../server/agent/cli-settings.mjs';
import { detectAgent } from '../../server/agent/service.mjs';
import { startServer } from '../../server/index.mjs';

const { registerAgentCliPicker } = createRequire(import.meta.url)(
  '../../electron/agent-cli-picker.cjs',
);
const filename = (dir: string, name: string) =>
  path.join(dir, name + (process.platform === 'win32' ? '.exe' : ''));
const authorize = () => {};
const settings = 'agent-clis-v1.json';

test('native CLI choice only dispatches host paths, excludes foreign or stale callers and serializes dialogs', async () => {
  let generation = 1,
    picks = 0;
  let result = Promise.withResolvers<{ canceled: boolean; filePaths: string[] }>();
  const writes: unknown[] = [];
  let invoke!: (...args: unknown[]) => Promise<boolean>;
  registerAgentCliPicker({
    ipcMain: {
      handle: (channel: string, handler: typeof invoke) => {
        assert.equal(channel, 'openpe:configure-agent-cli');
        invoke = handler;
      },
    },
    authorize: (sender: string) => {
      if (sender !== 'main') throw Error('unauthorized');
    },
    getWindow: () => ({}),
    generation: () => generation,
    dialog: {
      showOpenDialog: async (
        _window: unknown,
        options: { properties: string[]; title: string },
      ) => {
        assert.ok(options.properties.includes('openFile'));
        assert.ok(!options.properties.includes('multiSelections'));
        assert.match(options.title, /Codex/);
        picks++;
        return result.promise;
      },
    },
    service: {
      describeAgentCli: (id: string) => {
        if (id !== 'codex') throw Error('unknown');
        return { name: 'Codex', command: 'codex' };
      },
      configureAgentCli: async (id: string, file: string | null, check: () => void) => {
        check();
        writes.push([id, file]);
      },
    },
  });
  const choose = () => invoke('main', 'codex', 'choose');
  await assert.rejects(invoke('subframe', 'codex', 'choose'), /unauthorized/);
  await assert.rejects(invoke('main', 'bad', 'choose'), /unknown/);
  await assert.rejects(invoke('main', 'codex', 'choose', 'unexpected path'), /Invalid/);
  await assert.rejects(invoke('main', 'codex', 'D:\\other.exe'), /Invalid/);
  assert.equal(picks, 0);
  const canceled = choose();
  await assert.rejects(choose(), /progress/);
  result.resolve({ canceled: true, filePaths: [] });
  assert.equal(await canceled, false);
  const selected = filename(os.tmpdir(), 'codex');
  result = Promise.withResolvers();
  const stale = choose();
  generation++;
  result.resolve({ canceled: false, filePaths: [selected] });
  await assert.rejects(stale, /closed/);
  assert.deepEqual(writes, []);
  assert.equal(await choose(), true);
  assert.equal(await invoke('main', 'codex', 'automatic'), true);
  assert.deepEqual(writes, [
    ['codex', selected],
    ['codex', null],
  ]);
  assert.equal(picks, 3);
});

test('verified choices survive a restart and missing paths stay pinned until explicitly reset', async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'openpe-cli-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const chosen = filename(root, 'codex'),
    claude = filename(root, 'claude');
  for (const file of [chosen, claude]) await writeFile(file, 'fixture', { mode: 0o700 });
  let invalid = false;
  const exec = async (file: string, args: string[]) => {
    assert.ok([chosen, claude].includes(file));
    if (invalid) return { stdout: 'unexpected program' };
    if (args[0] === '--help') return { stdout: '--bare --effort' };
    return { stdout: file === chosen ? 'codex-cli 0.177.4' : '2.1.332 (Claude Code)' };
  };
  const store = await createAgentCliSettings(root, { exec });
  await assert.rejects(store.change('codex', claude, authorize), /Choose/);
  await assert.rejects(store.change('unknown', null, authorize), /Unknown/);
  await store.change('codex', chosen, authorize);
  await store.change('claude', claude, authorize);
  const saved = path.join(root, settings);
  const initial = await readFile(saved, 'utf8');
  assert.deepEqual(JSON.parse(initial), { codex: chosen, claude });
  invalid = true;
  await assert.rejects(store.change('codex', chosen, authorize), /verify/);
  invalid = false;
  let checks = 0;
  await assert.rejects(
    store.change('codex', null, () => {
      if (++checks > 1) throw Error('revoked');
    }),
    /revoked/,
  );
  assert.equal(await readFile(saved, 'utf8'), initial);
  const reopened = await createAgentCliSettings(root);
  assert.equal((await reopened.resolve('codex')).file, chosen);
  const detected = await detectAgent('codex', { ...reopened, exec });
  assert.equal(detected.custom, true);
  assert.equal(detected.path, chosen);
  await unlink(chosen);
  const missing = await detectAgent('codex', { ...reopened, exec });
  assert.equal(missing.custom, true);
  assert.equal(missing.installed, false);
  assert.equal(missing.path, chosen);
  assert.ok('error' in missing);
  assert.match(missing.error, /automatic detection/);
  await reopened.change('codex', null, authorize);
  assert.equal(reopened.selection('codex'), undefined);
  assert.deepEqual(JSON.parse(await readFile(saved, 'utf8')), { claude });
  await unlink(saved);
  await mkdir(saved);
  await assert.rejects(reopened.change('claude', null, authorize));
  assert.equal(reopened.selection('claude'), claude);
});

test('invalid saved launchers never execute or silently overwrite the CLI store', async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'openpe-invalid-cli-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  for (const data of ['{', '[]', '{"codex":"../codex"}', '{"id":"claude","args":["--help"]}']) {
    await writeFile(path.join(root, settings), data);
    const store = await createAgentCliSettings(root);
    const status = await detectAgent('codex', store);
    assert.equal(status.available, false);
    assert.ok('error' in status);
    assert.match(status.error, /preserved/);
    await assert.rejects(store.change('codex', null, authorize), /preserved/);
    assert.equal(await readFile(path.join(root, settings), 'utf8'), data);
  }
});

test('the service shares one CLI resolution across chat, models and plugins, never accepting path overrides via HTTP', async (t) => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'openpe-cli-host-'));
  t.after(() => rm(dataDir, { recursive: true, force: true }));
  const codex = filename(dataDir, 'codex');
  await writeFile(codex, 'fixture', { mode: 0o700 });
  await writeFile(path.join(dataDir, settings), JSON.stringify({ codex }));
  const paths: string[] = [];
  const evicted: string[] = [];
  type Resolve = (id: string) => Promise<{ file: string }>;
  const record = async (resolve: Resolve) => {
    paths.push((await resolve('codex')).file);
  };
  const server = await startServer({
    dataDir,
    modelLister: async (_id, _cwd, _signal, options: { resolve?: Resolve } = {}) => {
      await record(options.resolve!);
      return { models: [] };
    },
    agentRunner: async (_id, _request, _cwd, _emit, _signal, options) => {
      await record(options!.resolve!);
      return { outcome: 'completed' };
    },
    pluginServiceFactory: (_cwd, options: { resolve?: Resolve } = {}) => ({
      invalidate: (id: string) => evicted.push(id),
      list: async () => {
        await record(options.resolve!);
        return { plugins: [] };
      },
      change: async () => {
        throw Error('unexpected change');
      },
    }),
  });
  try {
    const headers = { 'X-OpenPE-Token': server.token, 'Content-Type': 'application/json' };
    const get = (route: string) => fetch(server.base + '/api/' + route, { headers });
    const post = (route: string, body: object) =>
      fetch(server.base + '/api/' + route, { headers, method: 'POST', body: JSON.stringify(body) });
    const chat = {
      provider: 'codex',
      sessionId: 'fixture',
      prompt: 'Hello',
      context: { title: 'Fixture' },
      history: [],
    };
    assert.equal((await get('agents?path=program')).status, 400);
    assert.equal(
      (await post('agent-settings', { followUpMode: 'queue', path: codex })).status,
      400,
    );
    assert.equal((await post('chat', { ...chat, path: codex })).status, 400);
    assert.equal((await get('models?provider=codex')).status, 200);
    assert.equal((await get('plugins?provider=codex')).status, 200);
    assert.match(await (await post('chat', chat)).text(), /"outcome":"completed"/);
    assert.deepEqual(paths, [codex, codex, codex]);
    await server.configureAgentCli('codex', null, authorize);
    assert.deepEqual(evicted, ['codex']);
  } finally {
    await server.close();
  }
});
