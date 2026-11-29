import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';

const require = createRequire(import.meta.url);
const { createDesktopUpdate } = require('../electron/desktop-update.cjs');
const base = 'https://github.com/Open-Power-Electronics/OpenPE/releases/download';
const cdn = 'https://release-assets.githubusercontent.com/asset?signature=fixture';
const bytes = Buffer.from('OpenPE update fixture');
const sha256 = (value: Uint8Array) => createHash('sha256').update(value).digest('hex');
const asset = (name: string, data: Uint8Array = bytes) => ({
  name,
  state: 'uploaded',
  size: data.length,
  digest: `sha256:${sha256(data)}`,
});
const nsisName = (version: string) => `OpenPE-${version}-x64.exe`;
const appImageName = (version: string) => `OpenPE-${version}.AppImage`;

function release(tag: string, ...assets: ReturnType<typeof asset>[]) {
  return { tag_name: tag, draft: false, prerelease: true, assets };
}

function fixture(
  options: {
    releases?: unknown;
    manifest?: Buffer;
    download?: typeof fetch;
    install?: (file: string) => Promise<void>;
    nsis?: boolean;
  } = {},
) {
  const version = '1.3.0';
  const marker =
    options.manifest ?? Buffer.from(JSON.stringify({ version, sha256: sha256(bytes) }));
  const markerName = `OpenPE-${version}-x64.update.json`;
  const fileName = (options.nsis ? nsisName : appImageName)(version);
  const entries = options.releases ?? [
    release(`v${version}`, asset(fileName), ...(options.nsis ? [asset(markerName, marker)] : [])),
  ];
  const requests: string[] = [];
  const events: { phase: string; progress?: number; error?: string }[] = [];
  const updater = createDesktopUpdate({
    installedVersion: '1.2.0',
    installer: {
      retainsDownload: !!options.nsis,
      assetName: options.nsis ? nsisName : appImageName,
      markerName: options.nsis ? (value: string) => `OpenPE-${value}-x64.update.json` : undefined,
      install: options.install ?? (async () => {}),
    },
    fetcher: async (url: string, init: RequestInit) => {
      requests.push(url);
      assert.equal(init.credentials, 'omit');
      if (url.startsWith('https://api.github.com/')) return Response.json(entries);
      if (url === `${base}/v${version}/${markerName}`) return new Response(new Uint8Array(marker));
      return options.download ? options.download(url, init) : new Response(bytes);
    },
    onChange: (update: (typeof events)[number]) => events.push(update),
  });
  return { updater, requests, events };
}

test('desktop update selects the highest newer eligible release and ignores legacy Windows installers', async (t) => {
  const { updater } = fixture({
    nsis: true,
    releases: [
      release('v1.9.0', asset(nsisName('1.9.0'))),
      release('v1.10.0', asset(nsisName('1.10.0')), asset('OpenPE-1.10.0-x64.update.json')),
      {
        ...release('v9.1.0', asset(nsisName('9.1.0')), asset('OpenPE-9.1.0-x64.update.json')),
        draft: true,
      },
      release('solvers-ngspice-47-darwin-arm64-1', asset(nsisName('9.2.0'))),
      release('v9.3.0', asset(appImageName('9.3.0'))),
      release('v9.4.0\n', asset(nsisName('9.4.0\n')), asset('OpenPE-9.4.0\n-x64.update.json')),
      release('v9.5.0-beta.1', asset(nsisName('9.5.0-beta.1'))),
      release('v09.6.0', asset(nsisName('09.6.0'))),
      release(
        'v9.7.0',
        { ...asset(nsisName('9.7.0')), digest: '' },
        asset('OpenPE-9.7.0-x64.update.json'),
      ),
      release('v1.2.0', asset(nsisName('1.2.0')), asset('OpenPE-1.2.0-x64.update.json')),
      null,
    ],
  });
  t.after(updater.close);
  assert.equal(updater.status(), null);
  await updater.check();
  assert.deepEqual(updater.status(), { version: '1.10.0', phase: 'available' });
});

test('desktop update verifies the official asset, requests restart and reuses it after cancelled review', async (t) => {
  let installCount = 0;
  const { updater, requests, events } = fixture({
    download: async (url, init) => {
      if (url === cdn) {
        assert.equal(init?.redirect, 'error');
        return new Response(bytes);
      }
      assert.equal(init?.redirect, 'manual');
      return Response.redirect(cdn);
    },
    async install(file) {
      assert.deepEqual(await readFile(file), bytes);
      installCount++;
    },
  });
  t.after(updater.close);
  await updater.check();
  await updater.start(() => true);
  assert.deepEqual(updater.status(), { version: '1.3.0', phase: 'restarting' });
  assert.equal(installCount, 0);
  updater.deferRestart();
  assert.equal(updater.status().phase, 'ready');
  await updater.start(() => true);
  await updater.install();
  assert.equal(installCount, 1);
  assert.deepEqual(requests.slice(1), [`${base}/v1.3.0/${appImageName('1.3.0')}`, cdn]);
  assert.deepEqual(
    events.filter(({ phase }) => phase === 'downloading').map(({ progress }) => progress),
    [0, 99],
  );
});

test('desktop update refuses changed bytes, foreign redirects and a mismatched Windows marker', async (t) => {
  const errors = [
    fixture({ download: async () => new Response(Buffer.alloc(bytes.length)) }),
    fixture({ download: async () => new Response(Buffer.concat([bytes, bytes])) }),
    fixture({ download: async () => Response.redirect('https://example.org/installer') }),
    fixture({
      nsis: true,
      manifest: Buffer.from(JSON.stringify({ version: '1.3.0', sha256: 'a'.repeat(64) })),
    }),
  ];
  for (const { updater, requests } of errors) {
    t.after(updater.close);
    await updater.check();
    await updater.start(() => assert.fail('Unverified updates must not request restart.'));
    assert.equal(updater.status().phase, 'available');
    assert.match(updater.status().error, /download or verify/);
    assert.equal(requests.length, 2);
  }
});

test('desktop update aborts a pending check and discards late results', async () => {
  const started = Promise.withResolvers<AbortSignal>();
  const response = Promise.withResolvers<Response>();
  const updater = createDesktopUpdate({
    installedVersion: '1.2.0',
    installer: { assetName: appImageName, retainsDownload: false },
    fetcher: (_url: string, options: RequestInit) => {
      started.resolve(options.signal!);
      return response.promise;
    },
    onChange: () => assert.fail('Aborted checks must not publish status.'),
  });
  const pending = updater.check();
  const signal = await started.promise;
  updater.close();
  assert.equal(signal.aborted, true);
  response.resolve(Response.json([release('v1.3.0', asset(appImageName('1.3.0')))]));
  await pending;
  assert.equal(updater.status(), null);
});
