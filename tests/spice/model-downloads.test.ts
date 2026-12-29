import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import { ProjectCore } from '../../core/project-core';
import { createPart, emptyCircuit } from '../../lib/circuit';
import { exportZip } from '../../lib/export/zip';
import { partFields } from '../../lib/library/catalog';
import {
  createProject,
  projectFromNativeFiles,
  projectNativeFiles,
  projectSchematicPages,
} from '../../lib/project/model';
import { createSession } from '../../lib/agent/chat-sessions';
import { validateDraftReferences } from '../../lib/agent/references';
import { prepareSpiceModelRequest } from '../../plugins/spice-simulation/renderer/model-request';
import { startServer } from '../../server/index.mjs';
import { atomicWrite } from '../../server/atomic-write.mjs';
import {
  prepareBoundModelFiles,
  readCachedModelLibrary,
} from '../../server/project/model-files.mjs';
import { createModelLibrary } from '../../plugins/spice-simulation/host/model-library.mjs';
import { inspectModelPackage } from '../../plugins/spice-simulation/host/model-import.mjs';
import {
  fetchVendorPackage,
  manufacturerPage,
  searchModelPackages,
} from '../../plugins/spice-simulation/host/vendor-models.mjs';
import sources from '../../plugins/spice-simulation/resources/model-sources.json';

const require = createRequire(import.meta.url);
const { FileGrants } = require('../../electron/file-grants.cjs');
const { readNativeProject, writeNativeProject } = require('../../electron/native-project.cjs');
const {
  registerSpiceModelPicker,
} = require('../../plugins/spice-simulation/electron/spice-model-picker.cjs');
const {
  inspectSpiceModelLibrary,
} = require('../../plugins/spice-simulation/host/spice-model-declarations.cjs');

const model =
  '* Keep this exact vendor notice\r\n.subckt RES_A P N\r\nR1 P N 125\r\n.ends RES_A\r\n';
const bytes = Buffer.from(model);
const sha256 = createHash('sha256').update(bytes).digest('hex');
const zip = Buffer.from(exportZip([{ name: 'Vendor_model.lib', source: model }]));
const signal = new AbortController().signal;
const authorize = () => {};

async function temporaryRoot(t: TestContext) {
  const root = await mkdtemp(path.join(tmpdir(), 'openpe-spice-downloads-'));
  t.after(async () => {
    assert.equal(path.dirname(root), path.resolve(tmpdir()));
    assert.ok(path.basename(root).startsWith('openpe-spice-downloads-'));
    await rm(root, { force: true, recursive: true });
  });
  return root;
}

const productPages: Record<string, string> = {
  'www.analog.com':
    '<a href="/en/license/spice-models.html?mediaPath=/media/en/simulation-models/spice-models/AD8605.cir&amp;modelType=spice-models">AD8605 SPICE</a>',
  'www.infineon.com':
    '<a href="/assets/row/public/documents/24/49/infineon-mosfet-pspice-simulationmodels-en.zip">Power MOSFET PSpice</a>',
  'www.st.com':
    '<a href="/resource/en/spice_model/st_power_schottky_diodes_pspice_models_v6.zip">SPICE</a>',
  'www.vishay.com':
    '<script id="__NEXT_DATA__" type="application/json">' +
    JSON.stringify({
      props: {
        pageProps: {
          queryResults: [
            {
              design_tool_type: 'SPICE Model',
              P1006: 'Si2302CDS',
              design_tool_url: '/docs/63302/si2302cd.txt',
            },
            {
              design_tool_type: 'SPICE Model',
              P1006: 'Si2302CDS',
              design_tool_url: '/docs/63302/si2302cd.txt',
            },
            {
              design_tool_type: 'SPICE Model',
              P1006: 'Other',
              design_tool_url: '/docs/63302/other.txt',
            },
            {
              design_tool_type: 'SPICE Model',
              P1006: 'Si2302CDS',
              design_tool_url: 'https://example.com/other.txt',
            },
          ],
        },
      },
    }) +
    '</script>',
  'toshiba.semicon-storage.com':
    '<a href="/info/docget.jsp?did=12345&amp;prodName=TK190E60Z1&amp;displang=en">PSpice Model</a>',
  'www.onsemi.com':
    '<a href="/download/models/mod/2n7000.mod" data-gate-level="0">SPICE model</a>' +
    '<a href="/download/models/lib/gated.lib" data-gate-level="2">PSpice</a>',
  'www.nexperia.com':
    '<a href="https://assets.nexperia.com/documents/spice-model/1N4148.prm">SPICE model</a>',
  'www.microchip.com':
    '<a href="https://ww1.microchip.com/downloads/en/DeviceDoc/MCP6001.zip">SPICE Model</a>',
};
function catalog(url: string) {
  const { hostname, pathname } = new URL(url);
  if (hostname === 'toshiba.semicon-storage.com' && pathname === '/info/lookup.jsp')
    return new Response(null, {
      status: 301,
      headers: { Location: '/us/semiconductor/product/mosfets/detail.TK190E60Z1.html' },
    });
  const html = productPages[hostname];
  assert.ok(html, 'Unexpected product catalog ' + url);
  return new Response(
    html +
      '<a href="https://example.com/download/models/lib/fake.lib" data-gate-level="0">SPICE</a>' +
      '<a href="/download/models/lib/../escape.lib" data-gate-level="0">SPICE</a>' +
      '<a href="https://www.st.com.evil.test/resource/en/spice_model/fake.zip">SPICE</a>',
  );
}

async function fixture(
  t: TestContext,
  fetcher: typeof fetch = async () => assert.fail('Unexpected fetch'),
) {
  const root = await temporaryRoot(t);
  const grants = new FileGrants();
  const id = grants.create();
  const other = grants.create();
  const server = await startServer({
    dataDir: root,
    simulationModelFetcher: fetcher,
    simulationModelFiles: {
      location: (id: string) => grants.location(id),
      read: async () => null,
      write: async () => assert.fail('Downloads cannot write to a project.'),
    },
  });
  t.after(async () => {
    await server.close();
  });
  function post(route: string, body: unknown, headers = {}) {
    return fetch(server.base + '/api/' + route, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-OpenPE-Token': server.token, ...headers },
      body: JSON.stringify(body),
    });
  }
  const search = (source: string, partNumber: string, fileId = id) =>
    post('simulation/' + source + '-model-search', { fileId, partNumber });
  const download = (source: string, archive: string, fileId = id) =>
    post('simulation/' + source + '-model', { fileId, archive });
  return { root, id, other, server, grants, search, download, post };
}

test('manufacturer search scopes model downloads and browser consent to the latest grant and provider', async (t) => {
  const transfers: string[] = [];
  const f = await fixture(t, async (input, options) => {
    const url = String(input);
    assert.equal(options?.credentials, 'omit');
    assert.equal(options?.cache, 'no-store');
    assert.equal(options?.redirect, url.includes('lookup.jsp') ? 'manual' : 'error');
    if (
      (options?.headers && 'Accept' in options.headers && options.headers.Accept === 'text/html') ||
      url.includes('lookup.jsp')
    )
      return catalog(url);
    transfers.push(url);
    if (url.endsWith('optimos-powermosfet-pspice-80v-n-channel-simulationmodels-en.zip')) {
      // The export writer accepts leaf names only. Put the vendor directory
      // separator in both ZIP headers without changing sizes or payloads.
      const archive = Buffer.from(
        exportZip([
          { name: 'OptiMOS5~OptiMOS5_80V_Spice.lib', source: model },
          { name: 'OptiMOS3~OptiMOS3_80V_Spice.lib', source: model },
        ]),
      );
      return new Response(
        Buffer.from(archive.toString('latin1').replaceAll('~OptiMOS', '/OptiMOS'), 'latin1'),
      );
    }
    return new Response(url.endsWith('.zip') ? zip : bytes);
  });
  const allowed: Record<string, string> = {
    ti: 'www.ti.com',
    adi: 'www.analog.com',
    infineon: 'www.infineon.com',
    wurth: 'www.we-online.com',
    st: 'www.st.com',
    vishay: 'www.vishay.com',
    toshiba: 'toshiba.semicon-storage.com',
    onsemi: 'www.onsemi.com',
    coilcraft: 'www.coilcraft.com',
    nexperia: 'www.nexperia.com',
    microchip: 'www.microchip.com',
  };
  assert.deepEqual(
    sources.map(({ value }) => value),
    Object.keys(allowed),
  );
  const opened: string[] = [];
  const open = async (url: string) => {
    opened.push(url);
  };
  for (const { value: source, example } of sources) {
    const partNumber = example.toUpperCase();
    const selected = { source, partNumber };
    await f.server.spiceModels.openPage(f.id, selected, authorize, open);
    const page = new URL(opened.at(-1)!);
    assert.equal(page.protocol, 'https:');
    assert.equal(page.hostname, allowed[source]);
    assert.equal(new URL(manufacturerPage(source, '')).hostname, allowed[source]);
    if (source === 'ti') continue; // Covered with pinned and unreviewed archives in model-files.
    const count = transfers.length;
    const search = await f.search(source, example);
    assert.equal(search.status, 200, source);
    assert.equal(search.headers.get('cache-control'), 'no-store');
    const result = await search.json();
    assert.equal(result.partNumber, partNumber);
    assert.equal(
      result.models.length,
      source === 'coilcraft' || source === 'wurth' ? 2 : 1,
      source,
    );
    assert.doesNotMatch(JSON.stringify(result), /https?:|example\.com|gated\.lib/);
    const { archive, website } = result.models[0];
    assert.match(archive, /^[A-F0-9]{16}$/);
    assert.equal((await f.download(source, archive, f.other)).status, 422);
    assert.equal((await f.download('ti', archive)).status, 422);
    assert.equal(transfers.length, count);
    if (source === 'adi' || source === 'toshiba') {
      assert.equal(website, true);
      assert.equal((await f.download(source, archive)).status, 422);
      await assert.rejects(
        f.server.spiceModels.openPage(
          f.id,
          { ...selected, archive, partNumber: 'OTHER' },
          authorize,
          open,
        ),
      );
      await f.server.spiceModels.openPage(f.id, { ...selected, archive }, authorize, open);
      assert.equal(new URL(opened.at(-1)!).hostname, allowed[source]);
      assert.match(
        opened.at(-1)!,
        source === 'adi' ? /\/en\/license\/spice-models\.html\?/ : /docget\.jsp\?did=12345/,
      );
      assert.equal(transfers.length, count);
      continue;
    }
    await assert.rejects(
      f.server.spiceModels.openPage(f.id, { ...selected, archive }, authorize, open),
    );
    if (source === 'coilcraft') {
      const templates = result.models[1];
      assert.equal(templates.website, true);
      assert.equal((await f.download(source, templates.archive)).status, 422);
      await f.server.spiceModels.openPage(
        f.id,
        { ...selected, archive: templates.archive },
        authorize,
        open,
      );
      assert.equal(opened.at(-1), manufacturerPage(source, ''));
      assert.equal(transfers.length, count);
    }
    const reply = await f.download(source, archive);
    assert.equal(reply.status, 200, source);
    const { libraries } = await reply.json();
    assert.equal(libraries.length, 1);
    const entry = libraries[0];
    assert.ok(entry.path.startsWith(`models/${source}/${sha256}/`));
    assert.deepEqual(entry.models, [{ kind: 'subcircuit', name: 'RES_A', pins: ['P', 'N'] }]);
    assert.doesNotMatch(JSON.stringify(entry), /Keep this exact|R1 P N|https?:/);
    assert.equal(transfers.length, count + 1);
    assert.equal(
      new URL(transfers.at(-1)!).hostname,
      source === 'nexperia'
        ? 'assets.nexperia.com'
        : source === 'microchip'
          ? 'ww1.microchip.com'
          : allowed[source],
    );
    assert.deepEqual(await readCachedModelLibrary(f.root, entry.path), bytes);
    assert.equal((await f.server.spiceModels.list(f.id, authorize))[0], entry.path);
  }
  assert.equal((await createModelLibrary(f.root).list()).length, 8);
  assert.equal((await (await f.search('wurth', '')).json()).models.length, 25);
  assert.equal(
    (await (await f.search('wurth', '74477110')).json()).models[0].title,
    'WE-PD series · PSpice',
  );
  assert.deepEqual(
    (await (await f.search('wurth', '750310617')).json()).models.map(
      (entry: { filename: string }) => entry.filename,
    ),
    ['PSpice_WE-FB (rev22b).zip', 'LTSpice_WE-FB (rev22a).zip'],
  );
  assert.equal((await (await f.search('wurth', 'WE-UNKNOWN')).json()).models.length, 0);
  assert.equal((await (await f.search('coilcraft', '')).json()).models.length, 2);
});

test('model routes and website actions reject injected targets, old searches, changed grants and disabled SPICE', async (t) => {
  const f = await fixture(t);
  const post = (body: unknown, headers = {}) =>
    f.post('simulation/wurth-model-search', body, headers);
  const valid = { fileId: f.id, partNumber: 'WE-PD' };
  for (const body of [
    { ...valid, url: 'https://example.com' },
    { ...valid, partNumber: 'https://example.com' },
    { ...valid, partNumber: 'WE\nPD' },
    { ...valid, partNumber: 'Aß' },
    { ...valid, partNumber: 'WE../PD' },
    { ...valid, partNumber: 'WE..PD' },
    { ...valid, fileId: 'bad' },
    { ...valid, partNumber: [] },
    { ...valid, partNumber: 'X'.repeat(41) },
    { ...valid, partNumber: undefined },
  ])
    assert.equal((await post(body)).status, 400);
  assert.equal((await f.post('simulation/wurth-model-search?url=extra', valid)).status, 400);
  assert.equal((await post(valid, { 'X-OpenPE-Token': 'wrong' })).status, 401);
  assert.equal((await post(valid, { Origin: 'https://other.test' })).status, 403);
  assert.equal((await post({ ...valid, partNumber: 'X'.repeat(4096) })).status, 413);
  assert.equal((await f.search('unknown', 'abc')).status, 404);
  assert.equal((await f.search('adi', '')).status, 400);
  assert.equal((await f.search('st', '../fake')).status, 400);
  const open = async () => assert.fail('Renderer input must not open arbitrary pages.');
  for (const request of [
    { source: 'ti', partNumber: '../../virus' },
    { source: 'ti', partNumber: 'LM5001', archive: undefined },
    { source: 'ti', partNumber: 'LM5001', archive: [] },
    { source: 'ti', partNumber: 'LM5001', archive: 'bad' },
    { source: 'st', partNumber: 'PRODUCT', url: 'https://example.test' },
    { source: 'unknown', partNumber: '' },
    { source: '__proto__', partNumber: 'BAD' },
    { source: 'adi', partNumber: 'ABC', archive: 'FAKE00' },
    { source: 'toshiba', partNumber: 'A'.repeat(2000) },
  ])
    await assert.rejects(f.server.spiceModels.openPage(f.id, request, authorize, open));
  const get = async () => (await (await post(valid)).json()).models[0].archive;
  const old = await get();
  const next = await get();
  assert.notEqual(old, next);
  assert.equal((await f.download('wurth', old)).status, 422);
  f.grants.assign(f.id, path.join(f.root, 'new.kicad_pro'));
  assert.equal((await f.download('wurth', next)).status, 422);
  const current = await get();
  f.server.spiceModels.release(f.id);
  assert.equal((await f.download('wurth', current)).status, 422);
  f.grants.release(f.other);
  assert.equal((await f.search('wurth', 'WE-PD', f.other)).status, 422);
  assert.deepEqual(await f.server.spiceModels.list(f.id, authorize), []);
  assert.equal(
    (await f.post('workbench-plugins', { action: 'disable', id: 'spice-simulation@openpe' }))
      .status,
    200,
  );
  assert.equal((await post(valid)).status, 403);
  assert.equal((await f.download('wurth', current)).status, 403);
  await assert.rejects(f.server.spiceModels.list(f.id, authorize));
  await assert.rejects(
    f.server.spiceModels.openPage(f.id, { source: 'ti', partNumber: '' }, authorize, open),
  );
  await assert.rejects(
    f.server.spiceModels.importPackage(f.id, authorize, async () =>
      assert.fail('No disabled picker'),
    ),
  );
});

test('release cancels a download and concurrent requests for that grant cannot replace it', async (t) => {
  const entered = Promise.withResolvers<void>();
  const f = await fixture(t, async (_url, options) => {
    entered.resolve();
    const signal = options!.signal!;
    return new Promise((_resolve, reject) =>
      signal.addEventListener('abort', () => reject(signal.reason), { once: true }),
    );
  });
  const result = await (await f.search('wurth', 'WE-PD')).json();
  const request = f.download('wurth', result.models[0].archive);
  await entered.promise;
  assert.equal((await f.search('wurth', 'WE-HCI')).status, 409);
  assert.equal((await f.search('wurth', 'WE-HCI', f.other)).status, 200);
  f.server.spiceModels.release(f.id);
  assert.equal((await request).status, 409);
  assert.deepEqual(await f.server.spiceModels.list(f.id, authorize), []);
});

test('manufacturer responses cannot authorize arbitrary redirects or external links', async () => {
  const search = (vendor: string, reply: Response) =>
    searchModelPackages(vendor, 'TK190E60Z1', async () => reply, signal);
  const asset = await search('nexperia', catalog('https://www.nexperia.com/product/example'));
  assert.equal(asset[0].url, 'https://assets.nexperia.com/documents/spice-model/1N4148.prm');
  for (const location of [
    'https://other.example/detail.TK190E60Z1.html',
    '/us/semiconductor/product/mosfets/detail.DIFFERENT.html',
    '/us/semiconductor/product/mosfets/detail.TK190E60Z1.html?redirect=external',
  ])
    await assert.rejects(
      search('toshiba', new Response(null, { status: 301, headers: { location } })),
      /Unexpected Toshiba/,
    );
  assert.deepEqual(await search('st', new Response(null, { status: 404 })), []);
  await assert.rejects(search('st', new Response(null, { status: 403 })), /403/);
  await assert.rejects(
    search('st', new Response('x', { headers: { 'content-length': '5000000' } })),
    /size limit/,
  );
  await assert.rejects(
    search('vishay', new Response('Catalog unavailable')),
    /catalog is unavailable/,
  );
  assert.deepEqual(
    await search(
      'microchip',
      new Response(
        '<a href="https://ww1.microchip.com@others.test/downloads/en/a.zip">SPICE</a>' +
          '<a href="https://ww1.microchip.com/downloads/en/a.zip?next=evil">SPICE</a>',
      ),
    ),
    [],
  );
});

test('Microchip resource metadata and fixed manufacturer archives stay on their approved origins', async () => {
  const title = 'SPICE model for MCP6021';
  const file =
    'https://ww1.microchip.com/downloads/aemDocuments/documents/OTH/ProductDocuments/BoardDesignFiles/MCP6021.zip';
  const items = [
    file,
    file + '?next=elsewhere',
    file.replace('ww1.microchip.com', 'ww1.microchip.com.other.test'),
    file.replace('OTH', '..'),
  ].map((url) => ({ 'dc:title': title, 'mchp:Link': url }));
  const html = `<div data-spicemodels='${JSON.stringify(items).replaceAll('"', '&#34;')}'></div>`;
  const results = await searchModelPackages(
    'microchip',
    'MCP6021',
    async () => new Response(html),
    signal,
  );
  assert.deepEqual(results, [{ title, url: file, filename: 'MCP6021.zip' }]);
  for (const [vendor, part, filename] of [
    ['microchip', 'MCP6001', 'MCP6001_MM_G.zip'],
    [
      'infineon',
      'BSC040N08NS5',
      'infineon-optimos-powermosfet-pspice-80v-n-channel-simulationmodels-en.zip',
    ],
  ]) {
    const [archive] = await searchModelPackages(
      vendor,
      part,
      async () => assert.fail('Unexpected catalog request'),
      signal,
    );
    assert.equal(archive.filename, filename);
    assert.equal(
      new URL(archive.url).hostname,
      vendor === 'microchip' ? 'ww1.microchip.com' : 'www.infineon.com',
    );
  }
});

test('Coilcraft discards a stalled transfer once and never repeats a denied request', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const settle = () => new Promise<void>((resolve) => setImmediate(resolve));
  const [choice] = await searchModelPackages('coilcraft', 'XAL4030-332', catalog, signal);
  for (const phase of ['headers', 'body']) {
    const attempts: AbortSignal[] = [];
    const fetcher = async (url: string, init: RequestInit) => {
      assert.equal(url, choice.url);
      attempts.push(init.signal!);
      if (attempts.length === 2) return new Response('complete');
      if (phase === 'headers')
        return new Promise<Response>((_, reject) => {
          init.signal!.addEventListener('abort', () => reject(init.signal!.reason), { once: true });
        });
      return new Response(
        new ReadableStream({
          start(controller) {
            controller.enqueue(new Uint8Array([1]));
          },
        }),
      );
    };
    const download = fetchVendorPackage('coilcraft', choice, fetcher, signal);
    await settle();
    t.mock.timers.tick(phase === 'headers' ? 10000 : 12000);
    await settle();
    assert.equal(attempts[0].aborted, true);
    t.mock.timers.tick(400);
    assert.equal((await download).toString(), 'complete');
    assert.equal(attempts.length, 2);
    assert.equal(attempts[1], signal);
  }
  let denied = 0;
  await assert.rejects(
    fetchVendorPackage(
      'coilcraft',
      choice,
      async () => {
        denied++;
        return new Response(null, { status: 403 });
      },
      signal,
    ),
    /HTTP 403/,
  );
  assert.equal(denied, 1);
});

test('inspection preserves text, bounds whole packages and excludes encrypted, unsafe and dependent files', async () => {
  const inspect = (name: string, bytes: Buffer) =>
    inspectModelPackage('local', name, bytes, signal);
  const library = await inspect('part name.sub', bytes);
  assert.equal(library[0].path, `models/local/${sha256}/part_name.lib`);
  assert.deepEqual(library[0].bytes, bytes);
  for (const unsafe of [
    '.include other.lib',
    '.inc data.lib',
    '.lib more.lib',
    '.shell unsafe',
    '.control',
    '.load code',
    '.pre_osdi file',
    '\x00',
  ])
    await assert.rejects(inspect('part.lib', Buffer.from(unsafe + '\n' + model)), /No supported/);
  await assert.rejects(inspect('part.lib', Buffer.from('$CDNENCSTART\n' + model)), {
    code: 'OPENPE_SPICE_MODEL_ENCRYPTED',
  });
  await assert.rejects(
    inspect('part.lib', Buffer.from(model.replace('ends RES_A', 'ends WRONG'))),
    /No supported/,
  );
  await assert.rejects(inspect('part.lib', Buffer.alloc(2 * 1024 * 1024 + 1)), /2 MiB/);
  await assert.rejects(inspect('part.zip', Buffer.alloc(8 * 1024 * 1024 + 1)), /8 MiB/);
  await assert.rejects(inspect('part.zip', bytes), /ZIP archive/);
  const modified = Buffer.from(zip);
  modified[modified.indexOf('notice')] ^= 1;
  await assert.rejects(inspect('part.zip', modified), /integrity/);
  const many = Buffer.from(
    exportZip(Array.from({ length: 17 }, (_, i) => ({ name: 'f' + i + '.lib', source: model }))),
  );
  await assert.rejects(inspect('part.zip', many), /16 libraries/);
  const series = Buffer.from(
    Array.from({ length: 364 }, (_, i) => '.model D' + i + ' D').join('\n'),
  );
  assert.equal((await inspect('series.lib', series))[0].models.length, 364);
  await assert.rejects(inspectModelPackage('ti', 'series.lib', series, signal), /No supported/);
  const large = Buffer.from(
    Array.from({ length: 1025 }, (_, i) => '.model D' + i + ' D').join('\n'),
  );
  await assert.rejects(inspect('large.lib', large), /No supported/);
  await assert.rejects(inspect('CON.lib', bytes), /No supported/);
  await assert.rejects(inspect('../a.lib', bytes), /standalone/);
  assert.throws(() => inspectSpiceModelLibrary(Buffer.from('other'), library[0].path), /changed/);
});

test('native imports require a live frame and grant, retain bytes privately, and only explicit bindings travel on Save', async (t) => {
  const f = await fixture(t);
  const external = path.join(f.root, 'outside.zip');
  await writeFile(external, zip);
  const projectRoot = path.join(f.root, 'project');
  await mkdir(projectRoot);
  const destination = path.join(projectRoot, 'copy.kicad_pro');
  const handlers = new Map<string, (...args: any[]) => Promise<any>>();
  const urls: string[] = [];
  let trusted = true;
  let pick: () => Promise<{ canceled: boolean; filePaths: string[] }> = async () => ({
    canceled: false,
    filePaths: [external],
  });
  registerSpiceModelPicker({
    ipcMain: {
      handle: (id: string, handler: (...args: any[]) => Promise<any>) => handlers.set(id, handler),
    },
    authorize: (event: string) => {
      if (!trusted || event !== 'trusted') throw new Error('Untrusted frame');
    },
    library: f.server.spiceModels,
    grants: f.grants,
    getWindow: () => 'window',
    openPage: async (url: string) => {
      urls.push(url);
    },
    readPrepared: (name: string) => readCachedModelLibrary(f.root, name),
    dialog: {
      showOpenDialog: async (
        _owner: unknown,
        options: { properties: string[]; filters: { extensions: string[] }[] },
      ) => {
        assert.deepEqual(options.properties, ['openFile']);
        assert.ok(options.filters[0].extensions.includes('zip'));
        assert.ok(options.filters[0].extensions.includes('spi'));
        return pick();
      },
    },
  });
  const invoke = async (channel: string, ...args: unknown[]) =>
    handlers.get('openpe:' + channel)!('trusted', f.id, ...args);
  const list = () => invoke('list-spice-models');
  const add = () => invoke('import-spice-model');
  for (const name of ['list-spice-models', 'import-spice-model', 'open-spice-model-page'])
    await assert.rejects(async () => handlers.get('openpe:' + name)!('foreign', f.id), /Untrusted/);
  await invoke('open-spice-model-page', { source: 'adi', partNumber: 'AD8605' });
  assert.deepEqual(urls, ['https://www.analog.com/en/products/ad8605.html']);
  const result = await add();
  const file = `models/local/${sha256}/Vendor_model.lib`;
  assert.deepEqual(await Promise.all([list(), list()]), [[file], [file]]);
  assert.deepEqual(await invoke('inspect-spice-model', file), result.libraries[0]);
  assert.deepEqual(await readFile(external), zip);
  assert.deepEqual(await readdir(projectRoot), []);
  await add();
  assert.deepEqual(await list(), [file]);
  pick = async () => ({ canceled: true, filePaths: [] });
  assert.equal(await add(), null);
  pick = async () => ({ canceled: false, filePaths: [external + '.exe'] });
  await assert.rejects(add(), /Select one/);
  pick = async () => {
    trusted = false;
    return { canceled: false, filePaths: [external] };
  };
  await assert.rejects(add(), /Untrusted/);
  trusted = true;
  pick = async () => {
    f.grants.assign(f.id, destination);
    return { canceled: false, filePaths: [external] };
  };
  await assert.rejects(add(), /location changed/);
  const circuit = emptyCircuit();
  const part = createPart(circuit, 'R', 0, 0);
  circuit.parts.push(part);
  const project = createProject(circuit);
  const unassigned = projectNativeFiles(project, 'copy.kicad_pro');
  await prepareBoundModelFiles(project, unassigned, destination, null, f.root);
  assert.ok(!unassigned.files.some(({ name }) => name === file));
  part.fields = {
    ...partFields(part),
    'Sim.Library': file,
    'Sim.Name': 'RES_A',
    'Sim.Device': 'SUBCKT',
    'Sim.Pins': '1=P 2=N',
    'OpenPE.ModelSource': 'external',
  };
  const assigned = projectNativeFiles(project, 'copy.kicad_pro');
  await prepareBoundModelFiles(project, assigned, destination, null, f.root);
  assert.equal(assigned.files.find(({ name }) => name === file)?.source, model);
  assert.equal(projectFromNativeFiles(assigned).simulationModels, undefined);
  assert.deepEqual(await readdir(projectRoot), []);
  await writeNativeProject(destination, assigned, atomicWrite);
  assert.deepEqual(await readFile(path.join(projectRoot, file)), bytes);
  assert.deepEqual(await invoke('inspect-spice-model', file), result.libraries[0]);
  const other = path.join(f.root, 'save-as', 'other.kicad_pro');
  const copy = projectNativeFiles(project, 'other.kicad_pro');
  await prepareBoundModelFiles(project, copy, other, destination, path.join(f.root, 'no-cache'));
  assert.equal(copy.files.find(({ name }) => name === file)?.source, model);
  await writeFile(path.join(projectRoot, file), 'changed');
  await assert.rejects(
    prepareBoundModelFiles(project, assigned, destination, null, f.root),
    /has changed/,
  );
  assert.equal(await readFile(path.join(projectRoot, file), 'utf8'), 'changed');
  await writeFile(path.join(f.root, 'local-model-imports', sha256 + '.lib'), 'changed');
  await assert.rejects(readCachedModelLibrary(f.root, file), /changed/);
  f.grants.release(f.id);
  await assert.rejects(list(), /no file access grant/);
});

test('a downloaded model bound on a child sheet follows native Save and whole-project undo', async (t) => {
  const f = await fixture(t, async () => new Response(zip));
  const result = await (await f.search('wurth', 'WE-PD')).json();
  const packet = await (await f.download('wurth', result.models[0].archive)).json();
  const file = packet.libraries[0].path;
  const directory = 'tests/fixtures/schematic-hierarchy';
  const names = (await readdir(directory)).filter((name) => /\.kicad_(pro|sch)$/.test(name));
  const project = projectFromNativeFiles({
    entry: 'hierarchy.kicad_pro',
    files: await Promise.all(
      names.map(async (name) => ({
        name,
        source: await readFile(path.join(directory, name), 'utf8'),
      })),
    ),
  });
  const core = new ProjectCore(project);
  const original = core.getNativeFiles();
  const child = projectSchematicPages(project).find(({ circuit }) =>
    circuit.parts.some(({ ref }) => ref === 'R3'),
  )!.circuit;
  const part = child.parts.find(({ ref }) => ref === 'R3')!;
  assert.notEqual(child.id, project.schematic.id);
  core.execute('part.properties', {
    schematicId: child.id,
    partId: part.id,
    reference: part.ref,
    value: part.value,
    fields: Object.entries({
      ...partFields(part),
      'Sim.Library': file,
      'Sim.Name': 'RES_A',
      'Sim.Device': 'SUBCKT',
      'Sim.Pins': '1=P 2=N',
      'OpenPE.ModelSource': 'external',
    }).map(([name, value]) => ({ name, value })),
  });
  assert.equal(core.getSnapshot().undoDepth, 1);
  const destination = path.join(f.root, 'hierarchy.kicad_pro');
  const prepared = structuredClone(core.getNativeFiles());
  await prepareBoundModelFiles(core.getSnapshot().project, prepared, destination, null, f.root);
  assert.deepEqual(
    prepared.files.filter(({ name }) => name === file),
    [{ name: file, source: model, encoding: 'latin1' }],
  );
  await writeNativeProject(destination, prepared, atomicWrite);
  assert.deepEqual(await readFile(path.join(f.root, file)), bytes);
  const reopened = projectFromNativeFiles(await readNativeProject(destination));
  const saved = projectSchematicPages(reopened)
    .flatMap(({ circuit }) => circuit.parts)
    .find(({ ref }) => ref === 'R3')!;
  assert.equal(partFields(saved)['Sim.Library'], file);
  core.undo();
  assert.deepEqual(core.getNativeFiles(), original);
  const undone = structuredClone(core.getNativeFiles());
  await prepareBoundModelFiles(core.getSnapshot().project, undone, destination, null, f.root);
  assert.ok(!undone.files.some(({ name }) => name === file));
});

test('the shared index serializes different grants and never rewrites a damaged or linked cache', async (t) => {
  const f = await fixture(t);
  const add = (id: string, name: string) =>
    f.server.spiceModels.importPackage(id, authorize, async () => ({ filename: name, bytes }));
  const [a, b] = await Promise.all([add(f.id, 'part A.lib'), add(f.other, 'part B.txt')]);
  const expected = [a.libraries[0].path, b.libraries[0].path].sort();
  const library = createModelLibrary(f.root);
  assert.deepEqual((await library.list()).sort(), expected);
  const index = path.join(f.root, 'spice-model-library.json');
  for (const damaged of [
    '{broken',
    '["../outside.lib"]',
    JSON.stringify([expected[0], expected[0]]),
  ]) {
    await writeFile(index, damaged);
    await assert.rejects(add(f.id, 'new.lib'), /index/);
    assert.equal(await readFile(index, 'utf8'), damaged);
  }
  const linkRoot = path.join(f.root, 'linked');
  const outside = path.join(f.root, 'outside');
  await mkdir(linkRoot);
  await mkdir(outside);
  await symlink(outside, path.join(linkRoot, 'local-model-imports'), 'junction');
  const entries = await inspectModelPackage('local', 'part.lib', bytes, signal);
  await assert.rejects(
    createModelLibrary(linkRoot).add(entries, signal, async () => {}),
    /links/,
  );
  assert.deepEqual(await readdir(outside), []);
});

test('Agent requests a complete SPICE file, preserves the component reference and rejects oversized drafts', () => {
  const target = { kind: 'component' as const, id: 'R-2', sheetId: 'child-sheet', label: 'R2' };
  const old = {
    ...createSession('Check @R1.'),
    references: [{ ...target, id: 'R-1', label: 'R1', start: 6 }],
  };
  const next = prepareSpiceModelRequest(old, target);
  assert.ok(next.draft.startsWith(old.draft + '\n\n'));
  assert.ok(next.draft.includes('SPICE library file (.lib) for @R2.'));
  assert.ok(next.draft.includes('a named .MODEL or .SUBCKT'));
  assert.ok(next.draft.includes('the complete file contents in one code block'));
  assert.equal(next.messages, old.messages);
  assert.deepEqual(next.references?.[0], old.references[0]);
  assert.equal(next.references?.[1].sheetId, target.sheetId);
  validateDraftReferences(next.draft, next.references);
  assert.equal(prepareSpiceModelRequest(next, target), next);
  assert.equal(old.draft, 'Check @R1.');
  assert.throws(
    () => prepareSpiceModelRequest(createSession('x'.repeat(16000)), target),
    /Shorten/,
  );
  assert.throws(
    () =>
      prepareSpiceModelRequest({ ...old, references: Array(8).fill(old.references[0]) }, target),
    /Shorten/,
  );
  assert.throws(
    () => prepareSpiceModelRequest(old, { ...target, id: randomUUID(), label: 'invalid\nlabel' }),
    /cannot be referenced/,
  );
});
