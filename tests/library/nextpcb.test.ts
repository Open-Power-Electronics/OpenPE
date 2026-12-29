import assert from 'node:assert/strict';
import test from 'node:test';
import { LibraryAssetUnavailable } from '../../server/library/asset-error.mjs';
import { createNextPcbLibrary } from '../../server/library/nextpcb.mjs';
import { createLibraryService } from '../../server/library/service.mjs';
import { prepareLibraryPackage } from '../../server/assembly/component-models.mjs';
import { child, children, propertyValue, val, type LibraryEntry } from '../../lib/library/catalog';
import { footprintModels } from '../../lib/pcb/models';
import { quote } from '../../lib/kicad/sexpr';
import {
  hqList,
  hqSearch,
  hqTree,
  shopCategories,
  shopPage,
  shopRow,
} from '../fixtures/hq-product';

const origin = 'https://library.nextpcb.com';
const symbolUrl = 'https://file.eda.cn/web1/M00/03/F2/vendor.kicad_sym';
const footprintUrl = 'https://file.eda.cn/web1/M00/07/D4/vendor.kicad_mod';
const id = 'NextPCB:9728_LM358';
const symbol = `(kicad_symbol_lib (version 20231120)
  (symbol "VendorPart" (in_bom yes) (on_board yes) (exclude_from_sim no)
    (property "Reference" "U?" (at 0 5 0) (effects (font (size 1.27 1.27))))
    (property "Value" "VendorPart" (at 0 3 0) (effects (font (size 1.27 1.27))))
    (property "Footprint" "untrusted:old" (at 0 0 0) (effects (font (size 1.27 1.27)) (hide yes)))
    (property "VendorHidden" "keep-me" (at 0 0 0) (effects (font (size 1.27 1.27)) (hide yes)))
    (symbol "VendorPart_0_1" (rectangle (start -2.54 -2.54) (end 2.54 2.54)
      (stroke (width 0) (type default)) (fill (type background))))
    (symbol "VendorPart_1_1"
      (pin passive line (at -5.08 0 0) (length 2.54)
        (name "IN" (effects (font (size 1.27 1.27)))) (number "1" (effects (font (size 1.27 1.27)))))
      (pin passive line (at 5.08 0 180) (length 2.54)
        (name "OUT" (effects (font (size 1.27 1.27)))) (number "2" (effects (font (size 1.27 1.27))))))))`;
const footprint = `(footprint "vendor" (version 20240108) (layer "F.Cu")
  (pad "1" smd rect (at -1 0) (size 1 1) (layers "F.Cu" "F.Paste" "F.Mask"))
  (pad "2" smd rect (at 1 0) (size 1 1) (layers "F.Cu" "F.Paste" "F.Mask")))`;
const row = {
  manufacturer_id: '9728',
  manufacturer: 'MSKSEMI',
  mpn: 'LM358',
  category: 'Operational Amplifiers',
  Description: 'Dual operational amplifier',
  package: 'SOP8',
  footprintFileUrl: footprintUrl,
};
const product = {
  mfgId: 9728,
  mfg: 'MSKSEMI',
  mpn: 'LM358',
  description: 'Dual operational amplifier',
  mfPackageCode: 'SOP8',
  cadUrlList: [
    { type: 'symbol', fileUrl: symbolUrl },
    { type: 'footprint', fileUrl: footprintUrl },
  ],
};
const json = (result: unknown, extra = {}) =>
  new Response(JSON.stringify({ code: 200000, result, ...extra }), {
    headers: { 'Content-Type': 'application/json' },
  });

function fixture(
  respond?: (url: string, options: RequestInit) => Response | Promise<Response> | undefined,
) {
  const calls: { url: string; options: RequestInit }[] = [];
  const fetcher: typeof fetch = async (input, options = {}) => {
    const url = String(input);
    calls.push({ url, options });
    const custom = respond?.(url, options);
    if (custom) return custom;
    if (url === hqSearch || url === hqList) return shopPage([shopRow()]);
    if (url === `${origin}/api/chiplet/products/kicad/queryPage`) return json([row], { total: 1 });
    if (url === hqTree) return shopCategories();
    if (url === `${origin}/api/chiplet/kicad/productDetail`) return json(product);
    if (url === symbolUrl) return new Response(symbol);
    if (url === footprintUrl) return new Response(footprint);
    throw new Error('Unexpected mock request.');
  };
  return { service: createNextPcbLibrary({ fetcher }), calls, fetcher };
}

test('HQ rechecks connections on validated drawing searches including cached pages', async () => {
  const { fetcher } = fixture();
  const hints: string[] = [];
  const service = createLibraryService({
    nextpcbFetcher: fetcher,
    catalogConnections: { NextPCB: () => hints.push('HQ'), JLCPCB: () => hints.push('JLC') },
  });
  const input = {
    action: 'search', library: 'NextPCB', kind: 'symbols', query: 'LM358', includeAssetStatus: true,
  };
  try {
    await service.request({ action: 'categories', source: 'NextPCB', kind: 'symbols' });
    await assert.rejects(service.request({ ...input, category: '234' }), /category/);
    await assert.rejects(service.request({ ...input, signal: AbortSignal.abort() }));
    await service.request({ ...input, query: 'LM', includeAssetStatus: false });
    assert.deepEqual(hints, []);
    await service.request(input);
    await service.request(input);
    assert.deepEqual(hints, ['HQ', 'HQ']);
  } finally {
    service.close();
  }
});

test('HQ Online starts search and validates complete order numbers before joining NextPCB CAD', async () => {
  const part = 'AD8368ACPZ-REEL7';
  const { service, calls } = fixture((url, options) => {
    const body = JSON.parse(String(options.body));
    if (url === hqSearch) {
      assert.deepEqual(body, { keyword: part, current: 3, size: 50 });
      return shopPage(
        [
          { ...shopRow(part, 'ADI', 55), encap: 'LFCSP-24-EP(4x4)' },
          shopRow(part, 'Unrelated', 56),
          shopRow(part + 'A', 'ADI', 57),
        ],
        103,
        3,
      );
    }
    assert.ok(url.endsWith('/queryPage'));
    assert.equal(body.pageSize, 50);
    assert.equal(body.haveEdaModel, 1);
    return json(
      [
        { ...row, manufacturer_id: '444', manufacturer: 'Analog Devices', mpn: part },
        { ...row, manufacturer_id: '445', manufacturer: 'Analog Devices', mpn: part + '-WP' },
      ],
      { total: 2 },
    );
  });
  const input = { action: 'search', kind: 'symbols', library: 'NextPCB', query: part, offset: 100 };
  try {
    const page = await service.request(input);
    assert.equal(calls[0].url, hqSearch);
    assert.equal(page.total, 103);
    assert.equal(page.nextOffset, null);
    assert.deepEqual(
      page.entries.map((e: LibraryEntry) => e.id),
      ['NextPCB:444_' + part],
    );
    assert.equal(page.entries[0].package, 'LFCSP-24-EP(4x4)');
    assert.equal(page.entries[0].hasPrice, true);
    assert.equal(page.entries[0].inStock, true);
    assert.doesNotMatch(JSON.stringify(page), /https:|unitPrice|IC55/);
    const count = calls.length;
    page.entries[0].name = 'mutated';
    assert.equal((await service.request({ ...input, kind: 'footprints' })).entries[0].name, part);
    assert.equal(calls.length, count);
    for (const { options } of calls) {
      assert.equal(options.method, 'POST');
      assert.equal(options.redirect, 'error');
      assert.equal(options.credentials, 'omit');
    }
  } finally {
    service.close();
  }
});

test('HQ rejects ambiguous same-maker CAD and mismatched SKU evidence, deduplicates repeated goods', async () => {
  const { service } = fixture((url) => {
    if (url === hqSearch)
      return shopPage([
        { ...shopRow('Missing maker'), brandName: null },
        shopRow(),
        shopRow('LM358', 'MSKSEMI', 49),
        shopRow('Other', 'MSKSEMI', 47),
        { ...shopRow('Not-linked'), url: 'https://other.invalid/product-detail/test-42' },
      ]);
    if (url.endsWith('/queryPage'))
      return json(
        [
          row,
          { ...row, mpn: 'Other' },
          { ...row, mpn: 'Other', manufacturer_id: '444' },
          { ...row, mpn: 'Not-linked' },
        ],
        { total: 4 },
      );
  });
  try {
    const page = await service.request({ action: 'search', kind: 'symbols', query: 'LM358' });
    assert.deepEqual(
      page.entries.map((e: LibraryEntry) => e.id),
      [id],
    );
  } finally {
    service.close();
  }
});

test('HQ applies price, stock and package before resolving CAD, then checks the linked symbol and model', async () => {
  const { fetcher, calls } = fixture((url) => {
    if (url === hqSearch)
      return shopPage([
        { ...shopRow('No-stock'), spotNumber: 0 },
        { ...shopRow('No-price'), price: [] },
        { ...shopRow('Wrong-package'), encap: 'SOT-23' },
        { ...shopRow('Bad-tier'), price: [{ purchases: 1, goodsId: '5', unitPrice: 1 }] },
        shopRow(),
      ]);
    if (url === footprintUrl)
      return new Response(
        footprint.slice(0, -1) +
          ' (model "${KICAD10_3DMODEL_DIR}/Package_SO.3dshapes/SOIC-8.step"))',
      );
    if (url.endsWith('/productDetail'))
      return json({
        ...product,
        datasheet: '//file.elecfans.com/web2/M00/a.pdf',
      });
  });
  const service = createLibraryService({ nextpcbFetcher: fetcher });
  const input = {
    action: 'search',
    library: 'NextPCB',
    query: 'package:SOP8',
    requirePrice: true,
    requireStock: true,
    requireModel: true,
    requireDatasheet: true,
  };
  try {
    const page = await service.request({ ...input, kind: 'symbols', requireFootprint: true });
    assert.equal(page.entries.length, 1);
    assert.equal(page.entries[0].footprintPreview, '2d-and-3d');
    assert.equal(page.entries[0].hasDatasheet, true);
    assert.equal(
      (await service.request({ ...input, kind: 'footprints', terminalCount: 2 })).entries[0].id,
      id,
    );
    assert.equal(
      (await service.request({ ...input, kind: 'footprints', terminalCount: 3 })).entries.length,
      0,
    );
    assert.deepEqual(
      calls
        .filter(({ url }) => url.endsWith('/queryPage'))
        .map(({ options }) => JSON.parse(String(options.body)).desc),
      ['LM358'],
    );
    assert.equal(calls.filter(({ url }) => url === hqSearch).length, 1);
    assert.equal(calls.filter(({ url }) => url === symbolUrl).length, 1);
  } finally {
    service.close();
  }
});

test('HQ opens a checked PDF without a second product read and refreshes on retry or expiry', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1_000_000 });
  const base = 'https://file.elecfans.com/web2/M00/';
  const input = { id, kind: 'symbols', source: 'huaqiu', page: 1 };
  for (const expired of [false, true]) {
    let records = 0;
    const downloads: string[] = [];
    const { fetcher } = fixture((url) => {
      if (url.endsWith('/productDetail'))
        return json({ ...product, datasheet: base + ++records + '.pdf?ignored=1#anchor' });
    });
    const service = createLibraryService({
      nextpcbFetcher: fetcher,
      datasheetFetcher: async (url) => {
        downloads.push(String(url));
        return new Response(null, { status: 404 });
      },
    });
    try {
      const detail = await service.request({ action: 'detail', kind: 'symbols', id });
      assert.equal(detail.hasDatasheet, true);
      assert.ok(!JSON.stringify(detail).includes(base));
      await assert.rejects(service.datasheet(input, AbortSignal.abort()));
      assert.deepEqual(downloads, []);
      assert.equal(records, 1);
      if (expired) t.mock.timers.tick(300_001);
      const first = expired ? 2 : 1;
      for (const expected of [first, first + 1]) {
        await assert.rejects(service.datasheet(input, new AbortController().signal), /Could not load/);
        assert.equal(records, expected);
        assert.equal(downloads.at(-1), base + expected + '.pdf');
      }
      assert.equal(downloads.length, 2);
    } finally {
      service.close();
    }
  }
});

test('HQ reuses a verified SKU match across search scopes but rechecks new product identities', async () => {
  const { service, calls } = fixture((url) => {
    if (url === hqSearch) return shopPage([shopRow(), shopRow('LM359', 'MSKSEMI', 43)]);
    if (url === hqList) return shopPage([
      { ...shopRow(), spotNumber: 0 },
      shopRow('LM359', 'Other maker', 43),
    ]);
    if (url.endsWith('/queryPage')) return json([row, { ...row, mpn: 'LM359' }], { total: 2 });
  });
  const input = { action: 'search', kind: 'symbols', query: 'LM' };
  try {
    const keyword = await service.request(input);
    assert.equal(keyword.entries.length, 2);
    keyword.entries[0].name = 'edited';
    const category = await service.request({ ...input, category: '1805' });
    assert.equal(category.entries.length, 1);
    assert.equal(category.entries[0].name, 'LM358');
    assert.equal(category.entries[0].inStock, false);
    assert.deepEqual(calls.filter(({ url }) => url.endsWith('/queryPage'))
      .map(({ options }) => JSON.parse(String(options.body)).desc), ['LM', 'LM359']);
  } finally {
    service.close();
  }
});

test('HQ streams a verified prefix while the shared keyword index is still loading', async () => {
  const index = Promise.withResolvers<Response>();
  const { fetcher, calls } = fixture((url, options) => {
    if (url === hqSearch) {
      if (JSON.parse(String(options.body)).keyword === 'LM358') return shopPage([shopRow()]);
      return shopPage([shopRow(), shopRow('LM359', 'MSKSEMI', 43), shopRow('LM360', 'MSKSEMI', 44)]);
    }
    if (url.endsWith('/queryPage') && JSON.parse(String(options.body)).desc === 'LM')
      return index.promise;
    if (url.endsWith('/productDetail'))
      return json({ ...product, mpn: JSON.parse(String(options.body)).mpn });
  });
  const library = createLibraryService({ nextpcbFetcher: fetcher });
  const search = { action: 'search', kind: 'symbols', library: 'NextPCB' };
  try {
    await library.request({ ...search, query: 'LM358' });
    const streamed = new Set<string>();
    const page = library.request({
      ...search, query: 'LM', includeAssetStatus: true, onEntry: (entry) => streamed.add(entry.id),
    });
    await new Promise<void>((resolve) => setImmediate(resolve));
    const prefix = [...streamed];
    index.resolve(json([{ ...row, mpn: 'LM359' }, { ...row, mpn: 'LM360' }], { total: 2 }));
    const result = await page;
    assert.deepEqual(prefix, [id]);
    assert.deepEqual([...streamed], [id, 'NextPCB:9728_LM359', 'NextPCB:9728_LM360']);
    assert.equal(result.nextOffset, null);
    assert.equal(calls.filter(({ url }) => url.endsWith('/queryPage')).length, 2);
  } finally {
    index.resolve(json([], { total: 0 }));
    library.close();
  }
});

test('HQ releases a stalled speculative index and resumes at the first unverified product', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const held = Promise.withResolvers<Response>();
  const parts = ['LM358A', 'LM358B', 'LM358C'];
  let slow: AbortSignal | undefined;
  const { service, calls } = fixture((url, options) => {
    const body = JSON.parse(String(options.body));
    if (url === hqSearch) {
      const names = body.keyword === 'LM358' ? parts : parts.slice(0, 1);
      return shopPage(names.map((name, i) => shopRow(name, 'MSKSEMI', 42 + i)));
    }
    if (url.endsWith('/queryPage')) {
      if (body.desc === 'LM358' && !slow) {
        slow = options.signal!;
        return held.promise;
      }
      const names = body.desc === 'LM358' ? parts : [body.desc];
      return json(names.map((mpn) => ({ ...row, mpn })), { total: names.length });
    }
  });
  const input = { action: 'search', kind: 'symbols', query: 'LM358', includeAssetStatus: true };
  try {
    await service.request({ ...input, query: parts[0] });
    const waiting = service.request(input);
    await new Promise<void>((resolve) => setImmediate(resolve));
    t.mock.timers.tick(3_100);
    await new Promise<void>((resolve) => setImmediate(resolve));
    const released = slow?.aborted;
    held.resolve(json([], { total: 0 }));
    const first = await waiting;
    assert.equal(released, true);
    assert.equal(first.nextOffset, 1);
    const rest = await service.request({ ...input, offset: first.nextOffset });
    assert.deepEqual([...first.entries, ...rest.entries].map((e) => e.name), parts);
    assert.equal(rest.nextOffset, null);
    assert.equal(calls.filter(({ url }) => url === hqSearch).length, 2);
  } finally {
    held.resolve(json([], { total: 0 }));
    service.close();
  }
});

test('HQ uses an exact CAD lookup for missing keyword matches and a verified detail for absent footprint links', async () => {
  const { service, calls } = fixture((url, options) => {
    if (url === hqSearch) return shopPage([shopRow(), shopRow('LM/358&x=1', 'MSKSEMI', 43)]);
    const { desc, mpn } = JSON.parse(String(options.body));
    if (url.endsWith('/queryPage'))
      return desc === 'LM'
        ? json([row], { total: 1 })
        : json([{ ...row, mpn: desc, footprintFileUrl: null }], { total: 1 });
    if (url.endsWith('/productDetail')) return json({ ...product, mpn });
  });
  try {
    const page = await service.request({ action: 'search', kind: 'footprints', query: 'LM' });
    assert.deepEqual(
      page.entries.map((e: LibraryEntry) => e.id),
      [id, 'NextPCB:9728_LM%2F358%26x%3D1'],
    );
    assert.equal(calls.filter((c) => c.url.endsWith('/productDetail')).length, 1);
  } finally {
    service.close();
  }
});

test('HQ category requests use storefront IDs, local keywords and raw page offsets even when no CAD matches', async () => {
  const { service, calls } = fixture((url, options) => {
    if (url === hqList) {
      const body = JSON.parse(String(options.body));
      assert.equal(body.catId, 1805);
      assert.equal(body.size, 50);
      return body.current === 1 ? shopPage([shopRow('Other')], 51) : shopPage([shopRow()], 51, 2);
    }
  });
  const input = { action: 'search', kind: 'symbols', query: 'LM358', category: '1805' };
  try {
    const first = await service.request(input);
    assert.deepEqual(first.entries, []);
    assert.equal(first.nextOffset, 50);
    assert.equal(calls.length, 2);
    const second = await service.request({ ...input, offset: first.nextOffset });
    assert.equal(second.entries[0].id, id);
    assert.equal(second.nextOffset, null);
    await assert.rejects(service.request({ ...input, category: '234' }), /category/);
  } finally {
    service.close();
  }
});

test('HQ exact refresh updates an existing page and cannot be overwritten by older searches', async () => {
  const { service, calls } = fixture((url, options) => {
    if (url === hqSearch && JSON.parse(String(options.body)).keyword === 'IC42')
      return shopPage([{ ...shopRow(), spotNumber: 0 }]);
  });
  try {
    const query = { action: 'search', kind: 'symbols', query: 'LM358' };
    assert.equal((await service.request(query)).entries[0].inStock, true);
    const quote = await service.price(id, new AbortController().signal);
    assert.equal(quote.inStock, false);
    assert.equal(quote.offers[0].stock, 0);
    assert.equal((await service.request(query)).entries[0].inStock, false);
    assert.equal((await service.request({ ...query, requireStock: true })).entries.length, 0);
    assert.equal(calls.length, 3);
  } finally {
    service.close();
  }
});

test('A positive HQ refresh can restore a matching product on an older out-of-stock page', async () => {
  const { service, calls } = fixture((url, options) => {
    if (url === hqSearch && JSON.parse(String(options.body)).keyword === 'LM358')
      return shopPage([{ ...shopRow(), price: [], spotNumber: 0 }]);
  });
  const query = { action: 'search', kind: 'symbols', query: 'LM358' };
  const filtered = { ...query, requirePrice: true, requireStock: true };
  try {
    assert.equal((await service.request(query)).entries[0].inStock, false);
    assert.deepEqual((await service.request(filtered)).entries, []);
    const refreshed = await service.price(id, new AbortController().signal);
    const result = await service.request(filtered);
    assert.equal(result.entries[0].id, id);
    assert.equal(result.entries[0].inStock, true);
    assert.equal(result.entries[0].hasPrice, true);
    assert.equal(result.entries[0].supplyCheckedAt, refreshed.checkedAt);
    assert.equal(calls.length, 3);
  } finally {
    service.close();
  }
});

test('HQ refuses a changed manufacturer, order suffix or SKU on the selected storefront product', async () => {
  const responses = [
    { ...shopRow(), brandName: 'Another brand' },
    { ...shopRow(), goodsName: 'LM358P' },
    { ...shopRow('LM358', 'MSKSEMI', 55), goodsNo: 'IC42' },
    { ...shopRow(), url: hqSearch },
  ];
  const { service } = fixture((url, options) => {
    if (url === hqSearch && JSON.parse(String(options.body)).keyword === 'IC42')
      return shopPage([responses.shift()]);
  });
  try {
    await service.request({ action: 'search', kind: 'symbols', query: 'LM358' });
    for (let i = 0; i < 4; i++)
      await assert.rejects(service.price(id, new AbortController().signal), /HQ Online/);
    assert.equal(responses.length, 0);
  } finally {
    service.close();
  }
});

test('NextPCB streams catalog rows before CAD and shares preview reads with independent cancellation', async () => {
  const started = Promise.withResolvers<void>();
  const release = Promise.withResolvers<Response>();
  const { calls, fetcher } = fixture((url) => {
    if (url === symbolUrl) {
      started.resolve();
      return release.promise;
    }
  });
  const library = createLibraryService({ nextpcbFetcher: fetcher });
  const entries: LibraryEntry[] = [];
  const control = new AbortController();
  try {
    const pending = library.request({
      action: 'search',
      kind: 'symbols',
      library: 'NextPCB',
      query: 'LM358',
      includeAssetStatus: true,
      signal: control.signal,
      onEntry: (entry: LibraryEntry) => entries.push(entry),
    });
    await started.promise;
    assert.equal(entries[0].id, id);
    assert.equal(entries[0].footprintPreview, undefined);
    const beforeCancellation = entries.length;
    const preview = library.request({ action: 'detail', kind: 'symbols', id });
    control.abort(new Error('Stop background checks'));
    await assert.rejects(pending, /Stop background checks/);
    assert.equal(calls.find((item) => item.url === symbolUrl)?.options.signal?.aborted, false);
    release.resolve(new Response(symbol));
    assert.equal((await preview).footprintPreview, '2d');
    assert.equal(calls.filter((item) => item.url === symbolUrl).length, 1);
    assert.equal(entries.length, beforeCancellation, 'No late updates after cancellation');
  } finally {
    library.close();
  }
});

test('HQ storefront and NextPCB matching have independent deadlines and cancel stalled siblings', async (t) => {
  const deadlines: AbortController[] = [];
  t.mock.method(AbortSignal, 'timeout', (ms: number) => {
    assert.equal(ms, 20_000);
    const control = new AbortController();
    deadlines.push(control);
    return control.signal;
  });
  const cad = Promise.withResolvers<Response>();
  const { service, calls } = fixture((url) => {
    if (url.endsWith('/queryPage')) return cad.promise;
    if (url === hqTree || url === hqList) return new Promise<Response>(() => {});
  });
  try {
    const pending = service.request({ action: 'search', kind: 'symbols', query: 'LM358' });
    await new Promise<void>((resolve) => setImmediate(resolve));
    assert.equal(deadlines.length, 2);
    deadlines[0].abort();
    cad.resolve(json([row], { total: 1 }));
    assert.equal((await pending).entries[0].id, id);

    const browsing = service.request({ action: 'search', kind: 'symbols' });
    deadlines.at(-1)!.abort();
    await assert.rejects(browsing, /HQ Online request timed out/);
    const reads = calls.filter(({ url }) => url === hqTree || url === hqList);
    assert.equal(reads.length, 2);
    assert.ok(reads.every(({ options }) => options.signal!.aborted));
  } finally {
    service.close();
  }
});

test('NextPCB shares a single retry when index or product metadata stalls before headers', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  for (const endpoint of ['/queryPage', '/productDetail']) {
    const sent = Promise.withResolvers<AbortSignal>();
    let attempts = 0;
    const { service, calls } = fixture((url, options) => {
      if (!url.endsWith(endpoint) || ++attempts > 1) return;
      const { signal } = options;
      sent.resolve(signal!);
      return new Promise<Response>((_, reject) => {
        signal!.addEventListener('abort', () => reject(new TypeError('cancelled')), { once: true });
      });
    });
    const request = endpoint === '/queryPage'
      ? { action: 'search', kind: 'symbols', query: 'LM358', includeAssetStatus: true }
      : { action: 'detail', kind: 'symbols', id };
    const reads = [service.request(request), service.request(request)];
    try {
      const first = await sent.promise;
      await new Promise<void>((resolve) => setImmediate(resolve));
      t.mock.timers.tick(9_999);
      assert.equal(first.aborted, false);
      t.mock.timers.tick(1);
      assert.equal(first.aborted, true, endpoint);
      await new Promise<void>((resolve) => setImmediate(resolve));
      t.mock.timers.tick(500);
      for (const result of await Promise.all(reads))
        assert.equal(request.action === 'search' ? result.entries[0].id : result.id, id);
      const sentBodies = calls.filter(({ url }) => url.endsWith(endpoint)).map(({ options }) => options.body);
      assert.equal(sentBodies.length, 2);
      assert.equal(sentBodies[0], sentBodies[1]);
    } finally {
      service.close();
      await Promise.allSettled(reads);
    }
  }
});

test('NextPCB native drawing transfers retain their full deadline before headers', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const sent = Promise.withResolvers<AbortSignal>();
  const reply = Promise.withResolvers<Response>();
  const { service, calls } = fixture((url, options) => {
    if (url !== symbolUrl) return;
    sent.resolve(options.signal!);
    return reply.promise;
  });
  try {
    const reading = service.request({ action: 'detail', kind: 'symbols', id });
    const first = await sent.promise;
    t.mock.timers.tick(12_000);
    const interrupted = first.aborted;
    reply.resolve(new Response(symbol));
    assert.equal((await reading).id, id);
    assert.equal(interrupted, false);
    assert.equal(calls.filter(({ url }) => url === symbolUrl).length, 1);
  } finally {
    reply.resolve(new Response(symbol));
    service.close();
  }
});

test('HQ starts first, overlaps only a submitted part index and withholds native reads until the maker matches', async () => {
  const shop = Promise.withResolvers<Response>();
  const { calls, fetcher } = fixture((url) => {
    if (url === hqSearch) return shop.promise;
  });
  const service = createLibraryService({ nextpcbFetcher: fetcher });
  const streamed: string[] = [];
  const input = {
    action: 'search', kind: 'symbols', library: 'NextPCB', query: 'LM358',
    includeAssetStatus: true, onEntry: (entry: LibraryEntry) => streamed.push(entry.id),
  };
  try {
    const pending = service.request(input);
    await new Promise<void>((resolve) => setImmediate(resolve));
    assert.deepEqual(calls.map((item) => item.url), [
      hqSearch, origin + '/api/chiplet/products/kicad/queryPage',
    ]);
    assert.deepEqual(streamed, []);
    shop.resolve(shopPage([shopRow()]));
    const result = await pending;
    assert.equal(result.entries[0].footprintPreview, '2d');
    assert.equal(calls.filter(({ url }) => url.endsWith('/queryPage')).length, 1);
    const count = calls.length;
    assert.deepEqual(await service.request(input), result);
    assert.equal(calls.length, count);
  } finally {
    shop.resolve(shopPage([]));
    service.close();
  }
});

test('HQ cancels unused index lookups and never speculates on supply filters, packages or free text', async () => {
  for (const [filters, shouldOverlap] of [
    [{ query: 'LM358' }, true],
    [{ query: 'LM358', requireStock: true }, false],
    [{ query: 'LM358', requirePrice: true }, false],
    [{ query: 'dual amplifier' }, false],
    [{ query: 'package:SOP8' }, false],
    [{ query: 'LM358', category: '1805' }, false],
    [{ query: 'LM358', offset: 50 }, false],
  ] as const) {
    const { service, calls } = fixture((url, options) => {
      if (url === hqList || url === hqSearch)
        return shopPage([], 0, JSON.parse(String(options.body)).current);
      if (url.endsWith('/queryPage')) return new Promise<Response>((_, reject) =>
        options.signal!.addEventListener('abort', () => reject(options.signal!.reason), { once: true }),
      );
    });
    try {
      const result = await service.request({
        action: 'search', kind: 'symbols', includeAssetStatus: true, ...filters,
      });
      assert.deepEqual(result.entries, []);
      const reads = calls.filter(({ url }) => url.endsWith('/queryPage'));
      assert.equal(reads.length, Number(shouldOverlap));
      if (shouldOverlap) assert.equal(reads[0].options.signal!.aborted, true);
    } finally {
      service.close();
    }
  }
});

test('HQ overlaps the fixed suggestion with its tree and validates before any CAD lookup', async () => {
  const tree = Promise.withResolvers<Response>();
  const { service, calls } = fixture((url) => {
    if (url === hqTree) return tree.promise;
  });
  const request = { action: 'search', kind: 'symbols' };
  try {
    const pending = service.request(request);
    await new Promise<void>((resolve) => setImmediate(resolve));
    assert.deepEqual(calls.map(({ url }) => url).sort(), [hqTree, hqList].sort());
    tree.resolve(Response.json({
      retCode: 200,
      result: [{ firstIndexItemList: [{ catId: 1, itemName: 'Other', secondIndexItemList: [] }] }],
    }));
    await assert.rejects(pending, /category/);
    await assert.rejects(service.request(request), /category/);
    assert.equal(calls.length, 2, 'Cached products cannot bypass tree validation.');
  } finally {
    tree.resolve(shopCategories());
    service.close();
  }
});

test('HQ streams checked matches past cold setup and resumes at a stalled raw position without gaps', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const lookups: string[] = [];
  let stalled: AbortSignal | undefined;
  const { fetcher } = fixture((url, options) => {
    if (url === hqList) return shopPage([
      shopRow(),
      { ...shopRow('Sold out'), spotNumber: 0 },
      shopRow('Slow', 'MSKSEMI', 43),
      shopRow('Ready', 'MSKSEMI', 44),
    ]);
    if (url.endsWith('/queryPage')) {
      const { desc } = JSON.parse(String(options.body));
      lookups.push(desc);
      if (desc === 'Slow' && !stalled) {
        stalled = options.signal!;
        return new Promise<Response>((_, reject) =>
          options.signal!.addEventListener('abort', () => reject(options.signal!.reason), { once: true }),
        );
      }
      return json([{ ...row, mpn: desc }], { total: 1 });
    }
    if (url.endsWith('/productDetail'))
      return json({ ...product, mpn: JSON.parse(String(options.body)).mpn });
  });
  const service = createLibraryService({ nextpcbFetcher: fetcher });
  const input = {
    action: 'search', library: 'NextPCB', kind: 'symbols',
    requirePrice: true, requireStock: true, requireFootprint: true,
  };
  const streamed: string[] = [];
  try {
    const pending = service.request({
      ...input,
      onEntry: (entry: LibraryEntry) => streamed.push(entry.name),
    });
    await new Promise<void>((resolve) => setImmediate(resolve));
    assert.deepEqual(streamed, ['LM358'], 'Native verification overlaps outstanding matches.');
    assert.equal(stalled?.aborted, false);
    t.mock.timers.tick(3100);
    const first = await pending;
    assert.equal(stalled?.aborted, true);
    assert.equal(first.nextOffset, 2);
    assert.deepEqual(first.entries.map((entry: LibraryEntry) => entry.name), ['LM358']);
    const second = await service.request({ ...input, offset: first.nextOffset });
    assert.deepEqual(second.entries.map((entry: LibraryEntry) => entry.name), ['Slow', 'Ready']);
    assert.equal(second.nextOffset, null);
    assert.deepEqual(lookups, ['LM358', 'Slow', 'Ready', 'Slow']);
  } finally {
    service.close();
  }
});

test('NextPCB retries a required drawing at the same cursor after a failed native transfer', async () => {
  for (const failed of [symbolUrl, footprintUrl]) {
    let offline = true;
    const { fetcher, calls } = fixture((url) => {
      if (offline && url === failed)
        return new Response(null, { status: 503, headers: { 'Retry-After': '1' } });
    });
    const service = createLibraryService({ nextpcbFetcher: fetcher });
    const input = {
      action: 'search', kind: 'symbols', library: 'NextPCB', query: 'LM358', includeAssetStatus: true,
    };
    try {
      const browse = await service.request(input);
      assert.equal(browse.entries[0].id, id);
      assert.equal(browse.entries[0].footprintPreview, undefined);
      const required = { ...input, requireFootprint: true };
      await assert.rejects(service.request(required), /NextPCB:9728_LM358.*(503|verify the footprint)/);
      offline = false;
      const retry = await service.request(required);
      assert.equal(retry.entries[0].footprintPreview, '2d');
      assert.equal(calls.filter(({ url }) => url === hqSearch).length, 1);
    } finally {
      service.close();
    }
  }
});

test('NextPCB pad matching alone checks four candidates and resumes without repeating reads', async () => {
  const parts = Array.from({ length: 6 }, (_, index) => 'LM' + (100 + index));
  const checked: string[] = [];
  const { fetcher } = fixture((url, options) => {
    if (url === hqSearch) return shopPage(parts.map((part, i) => shopRow(part, 'MSKSEMI', i + 1)));
    if (url.endsWith('/queryPage')) return json(parts.map((mpn) => ({ ...row, mpn })), { total: 6 });
    if (url.endsWith('/productDetail')) {
      const { mpn } = JSON.parse(String(options.body));
      checked.push(mpn);
      return json({ ...product, mpn });
    }
  });
  const library = createLibraryService({ nextpcbFetcher: fetcher });
  const input = {
    action: 'search', kind: 'symbols', library: 'NextPCB', query: 'LM', matchFootprintPads: true,
  };
  try {
    const first = await library.request(input);
    assert.equal(first.nextOffset, 4);
    assert.deepEqual(checked, parts.slice(0, 4));
    const second = await library.request({ ...input, offset: first.nextOffset });
    assert.equal(second.nextOffset, null);
    assert.deepEqual([...first.entries, ...second.entries].map((entry) => entry.name), parts);
    assert.deepEqual(checked, parts);
  } finally {
    library.close();
  }
});

test('NextPCB pin filters retain the cursor on package failure and use the validated PDF status', async () => {
  let interrupted = true;
  const { fetcher } = fixture((url) => {
    if (url === footprintUrl && interrupted)
      return new Response(null, { status: 503, headers: { 'Retry-After': '1' } });
    if (url.endsWith('/productDetail'))
      return json({ ...product, datasheet: '//file.elecfans.com/web2/M00/a.pdf' });
  });
  const library = createLibraryService({ nextpcbFetcher: fetcher });
  const input = {
    action: 'search', kind: 'symbols', library: 'NextPCB', query: 'LM358',
    terminalCount: 2, requireFootprint: true, requireDatasheet: true,
  };
  try {
    await assert.rejects(library.request(input), /NextPCB:9728_LM358.*verify the footprint/);
    interrupted = false;
    const retry = await library.request(input);
    assert.equal(retry.entries[0].id, id);
    assert.equal(retry.entries[0].hasDatasheet, true);
    assert.equal(retry.entries[0].footprintPreview, '2d');
  } finally {
    library.close();
  }
});

test('NextPCB gives slow optional drawings time to finish without starting another wave after ten seconds', async (t) => {
  let now = 0;
  t.mock.method(performance, 'now', () => now);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const release = Promise.withResolvers<void>();
  const parts = Array.from({ length: 5 }, (_, i) => 'LM' + i);
  const reads: AbortSignal[] = [];
  const { fetcher } = fixture((url, options) => {
    if (url === hqSearch) return shopPage(parts.map((part, i) => shopRow(part, 'MSKSEMI', i + 1)));
    if (url.endsWith('/queryPage')) return json(parts.map((mpn) => ({ ...row, mpn })), { total: 5 });
    if (url.endsWith('/productDetail')) {
      reads.push(options.signal!);
      return release.promise.then(() => json({ ...product, mpn: JSON.parse(String(options.body)).mpn }));
    }
  });
  const service = createLibraryService({ nextpcbFetcher: fetcher });
  const input = {
    action: 'search', kind: 'symbols', library: 'NextPCB', query: 'LM', includeAssetStatus: true,
  };
  try {
    const pending = service.request(input);
    await new Promise<void>((resolve) => setImmediate(resolve));
    assert.equal(reads.length, 4);
    const selected = service.request({ action: 'detail', kind: 'symbols', id: 'NextPCB:9728_LM0' });
    now = 12_000;
    t.mock.timers.tick(now);
    const interrupted = reads.some((signal) => signal.aborted);
    release.resolve();
    const [page, drawing] = await Promise.all([pending, selected]);
    assert.equal(interrupted, false);
    assert.equal(drawing.id, page.entries[0].id);
    assert.deepEqual(page.entries.map((entry: LibraryEntry) => entry.footprintPreview),
      ['2d', '2d', '2d', '2d', undefined]);
    assert.equal(reads.length, 4);
    const again = await service.request(input);
    assert.ok(again.entries.every((entry: LibraryEntry) => entry.footprintPreview === '2d'));
    assert.equal(reads.length, 5);
  } finally {
    release.resolve();
    service.close();
  }
});

test('A disconnected NextPCB host stops optional waves without blocking cached HQ rows', async () => {
  const parts = Array.from({ length: 17 }, (_, i) => 'LM' + i);
  let reads = 0;
  const { fetcher } = fixture((url) => {
    if (url === hqSearch) return shopPage(parts.map((part, i) => shopRow(part, 'MSKSEMI', i + 1)));
    if (url.endsWith('/queryPage')) return json(parts.map((mpn) => ({ ...row, mpn })), { total: 17 });
    if (url.endsWith('/productDetail')) {
      reads++;
      throw new TypeError('fetch failed', { cause: { code: 'ENOTFOUND' } });
    }
  });
  const library = createLibraryService({ nextpcbFetcher: fetcher });
  const input = {
    action: 'search', kind: 'symbols', library: 'NextPCB', query: 'LM', includeAssetStatus: true,
  };
  try {
    const result = await library.request(input);
    assert.equal(result.entries.length, 16);
    assert.equal(result.nextOffset, 16);
    assert.ok(result.entries.every((entry: LibraryEntry) => entry.footprintPreview === undefined));
    assert.ok(reads > 0 && reads <= 4, 'Only the initial wave should reach the offline host.');
    await assert.rejects(library.request({ ...input, requireFootprint: true }), /NextPCB:.*retry/i);
  } finally {
    library.close();
  }
});

test('Two HQ pages share four native slots without blocking the next search or a selected preview', async () => {
  const release = Promise.withResolvers<void>();
  let started = 0;
  const { fetcher } = fixture((url, options) => {
    if (url === hqSearch)
      return shopPage(Array.from({ length: 32 }, (_, i) => shopRow('LM' + i, 'MSKSEMI', i + 1)));
    if (url.endsWith('/queryPage'))
      return json(Array.from({ length: 32 }, (_, i) => ({ ...row, mpn: 'LM' + i })), { total: 32 });
    if (url.endsWith('/productDetail')) {
      const { mpn } = JSON.parse(String(options.body));
      if (mpn === 'LM358') return json(product);
      started++;
      return release.promise.then(() => json({ ...product, mpn }));
    }
  });
  const service = createLibraryService({ nextpcbFetcher: fetcher });
  const input = { action: 'search', kind: 'symbols', library: 'NextPCB', query: 'LM', includeAssetStatus: true };
  const page = Promise.withResolvers<number>();
  const controller = new AbortController();
  try {
    const first = service.request({
      ...input, signal: controller.signal, onEntry: () => {},
      onCatalog: ({ nextOffset }) => page.resolve(nextOffset),
    });
    const offset = await page.promise;
    assert.equal(offset, 16);
    const second = service.request({ ...input, offset });
    await new Promise<void>((resolve) => setImmediate(resolve));
    assert.equal(started, 4);
    assert.equal((await service.request({ action: 'detail', kind: 'symbols', id })).id, id);
    controller.abort(new Error('Scroll past previous page'));
    await assert.rejects(first, /Scroll past previous page/);
    release.resolve();
    const result = await second;
    assert.equal(result.entries.length, 16);
    assert.ok(result.entries.every((entry: LibraryEntry) => entry.footprintPreview === '2d'));
    assert.equal(started, 20);
  } finally {
    release.resolve();
    service.close();
  }
});

test('HQ paging prepares only the next four index lookups and releases unused work with the page', async () => {
  const release = Promise.withResolvers<void>();
  const lastLookup = Promise.withResolvers<void>();
  const finishLookup = Promise.withResolvers<void>();
  const cursor = Promise.withResolvers<number>();
  let published = false;
  const lookups: string[] = [];
  const products: string[] = [];
  let slow: AbortSignal | undefined;
  const { fetcher } = fixture((url, options) => {
    if (url === hqList)
      return shopPage(Array.from({ length: 38 }, (_, i) => shopRow('LM' + i, 'MSKSEMI', i + 1)));
    if (url.endsWith('/queryPage')) {
      const { desc } = JSON.parse(String(options.body));
      lookups.push(desc);
      if (desc === 'LM31') {
        lastLookup.resolve();
        return finishLookup.promise.then(() => json([{ ...row, mpn: desc }], { total: 1 }));
      }
      if (desc === 'LM35' && !slow) {
        slow = options.signal!;
        return new Promise<Response>((_, reject) => {
          options.signal!.addEventListener('abort', () => reject(options.signal!.reason), { once: true });
        });
      }
      const candidate = { ...row, mpn: desc };
      if (desc === 'LM34') candidate.manufacturer = 'Different';
      return json([candidate], { total: 1 });
    }
    if (url.endsWith('/productDetail')) {
      const { mpn } = JSON.parse(String(options.body));
      products.push(mpn);
      return release.promise.then(() => json({ ...product, mpn }));
    }
  });
  const service = createLibraryService({ nextpcbFetcher: fetcher });
  const browse = {
    action: 'search', kind: 'symbols', library: 'NextPCB', includeAssetStatus: true, offset: 16,
  };
  const reading = service.request({
    ...browse, onEntry: () => {}, onCatalog: ({ nextOffset }) => {
      published = true;
      cursor.resolve(nextOffset);
    },
  });
  try {
    await Promise.race([lastLookup.promise, reading]);
    await new Promise<void>((resolve) => setImmediate(resolve));
    assert.equal(published, false, 'An unfinished match cannot advance the cursor.');
    assert.deepEqual(lookups.slice(16), ['LM32', 'LM33', 'LM34'], 'Only three index slots are free.');
    assert.equal(products.length, 4);
    finishLookup.resolve();
    assert.equal(await Promise.race([cursor.promise, reading]), 32);
    await new Promise<void>((resolve) => setImmediate(resolve));
    assert.deepEqual(lookups.slice(16), ['LM32', 'LM33', 'LM34', 'LM35']);
    assert.equal(slow?.aborted, false);
    assert.equal(products.length, 4);
    release.resolve();
    const page = await reading;
    assert.equal(page.entries.length, 16);
    assert.equal(page.nextOffset, 32);
    assert.equal(slow?.aborted, true);
    assert.ok(products.every((name) => Number(name.slice(2)) < 32));
    const next = await service.request({ ...browse, offset: page.nextOffset });
    assert.deepEqual(
      next.entries.map((entry: LibraryEntry) => entry.name),
      ['LM32', 'LM33', 'LM35', 'LM36', 'LM37'],
    );
    assert.deepEqual(lookups.slice(20).sort(), ['LM35', 'LM36', 'LM37']);
  } finally {
    finishLookup.resolve();
    release.resolve();
    service.close();
    await Promise.allSettled([reading]);
  }
});

test('A short HQ append can share unfinished index reads for at most two seconds', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const budgets: AbortController[] = [];
  t.mock.method(AbortSignal, 'timeout', (ms: number) => {
    const timer = new AbortController();
    if (ms === 2_000) budgets.push(timer);
    else assert.equal(ms, 20_000);
    return timer.signal;
  });
  for (const action of ['cancel', 'expire', 'resume']) {
    const index = Promise.withResolvers<void>();
    const drawings = Promise.withResolvers<void>();
    const cursor = Promise.withResolvers<number>();
    const slow: AbortSignal[] = [];
    const lookups: string[] = [];
    const { fetcher } = fixture((url, options) => {
      if (url === hqList)
        return shopPage(Array.from({ length: 21 }, (_, i) => shopRow('LM' + i, 'MSKSEMI', i + 1)));
      if (url.endsWith('/queryPage')) {
        const { desc } = JSON.parse(String(options.body));
        lookups.push(desc);
        const result = () => json([{ ...row, mpn: desc }], { total: 1 });
        if (desc !== 'LM17') return result();
        slow.push(options.signal!);
        return index.promise.then(result);
      }
      if (url.endsWith('/productDetail')) {
        const { mpn } = JSON.parse(String(options.body));
        return drawings.promise.then(() => json({ ...product, mpn }));
      }
    });
    const service = createLibraryService({ nextpcbFetcher: fetcher });
    const control = new AbortController();
    const input = {
      action: 'search', kind: 'symbols', library: 'NextPCB', includeAssetStatus: true,
    };
    const first = service.request({
      ...input, offset: 16, signal: control.signal, onEntry: () => {},
      onCatalog: ({ nextOffset }) => cursor.resolve(nextOffset),
    });
    const started = [first];
    try {
      await new Promise<void>((resolve) => setImmediate(resolve));
      t.mock.timers.tick(3100);
      assert.equal(await Promise.race([cursor.promise, first]), 17);
      assert.equal(slow[0].aborted, false);
      assert.equal(budgets.length, 1);
      const deadline = budgets.pop()!;
      const next = action === 'resume' ? service.request({ ...input, offset: 17 }) : undefined;
      if (next) started.push(next);
      await new Promise<void>((resolve) => setImmediate(resolve));
      if (action !== 'cancel') {
        deadline.abort();
        await new Promise<void>((resolve) => setImmediate(resolve));
        assert.equal(slow[0].aborted, action === 'expire');
      }
      control.abort(new Error('Left previous page'));
      await assert.rejects(first, /Left previous page/);
      assert.equal(slow[0].aborted, action !== 'resume');
      assert.equal(slow.length, 1, 'No duplicate transfer at the short-page cursor.');
      assert.deepEqual(lookups, ['LM16', 'LM17', 'LM18', 'LM19', 'LM20']);
      index.resolve();
      drawings.resolve();
      if (next) {
        const page = await next;
        assert.deepEqual(
          page.entries.map((entry: LibraryEntry) => entry.name),
          ['LM17', 'LM18', 'LM19', 'LM20'],
        );
        assert.equal(page.nextOffset, null);
      }
    } finally {
      index.resolve();
      drawings.resolve();
      control.abort();
      service.close();
      await Promise.allSettled(started);
    }
  }
});

test('HQ checked searches span pages without skipping candidates at the boundary', async () => {
  const { fetcher } = fixture((url, options) => {
    if (url === hqSearch) {
      const current = JSON.parse(String(options.body)).current;
      const start = (current - 1) * 50;
      return shopPage(
        Array.from({ length: Math.min(50, 64 - start) }, (_, index) =>
          shopRow('LM' + (start + index), 'MSKSEMI', start + index + 1),
        ),
        64,
        current,
      );
    }
    if (url.endsWith('/queryPage')) {
      const { desc } = JSON.parse(String(options.body));
      return json([{ ...row, mpn: desc }], { total: 1 });
    }
    if (url.endsWith('/productDetail'))
      return json({ ...product, mpn: JSON.parse(String(options.body)).mpn });
  });
  const service = createLibraryService({ nextpcbFetcher: fetcher });
  try {
    const page = await service.request({
      action: 'search',
      kind: 'symbols',
      library: 'NextPCB',
      query: 'LM',
      offset: 48,
      includeAssetStatus: true,
    });
    assert.equal(page.nextOffset, null);
    assert.deepEqual(
      page.entries.map((entry: LibraryEntry) => entry.name),
      Array.from({ length: 16 }, (_, i) => 'LM' + (48 + i)),
    );
  } finally {
    service.close();
  }
});

test('HQ category discovery rejects conflicting IDs and retries the original fixed route', async () => {
  let first = true;
  const { service, calls } = fixture((url) => {
    if (url === hqTree && first) {
      first = false;
      const row = { catId: 1, itemName: 'First', secondIndexItemList: [] };
      return Response.json({
        retCode: 200,
        result: [{ firstIndexItemList: [row, { ...row, itemName: 'Other' }] }],
      });
    }
  });
  const request = { action: 'categories', kind: 'symbols' };
  try {
    await assert.rejects(service.request(request), /invalid/);
    const tree = await service.request(request);
    assert.equal(tree.categories[0].children.length, 1);
    assert.deepEqual(
      calls.map((call) => call.url),
      [hqTree, hqTree],
    );
  } finally {
    service.close();
  }
});

test('NextPCB category cancellation rejects cached responses and shutdown releases its catalog', async () => {
  const { service, calls } = fixture();
  await service.request({ action: 'categories', kind: 'symbols' });
  const control = new AbortController();
  const pending = service.request({
    action: 'categories',
    kind: 'symbols',
    signal: control.signal,
  });
  control.abort();
  await assert.rejects(pending, /cancelled/);
  assert.equal(calls.length, 1);
  service.close();
  await assert.rejects(service.request({ action: 'categories', kind: 'symbols' }), /closed/);
});

test('NextPCB native symbol detail prepares its linked package before placement and retains hidden fields', async () => {
  const { service, calls } = fixture();
  try {
    const result = await service.request({ action: 'detail', kind: 'symbols', id });
    assert.equal(result.id, id);
    assert.equal(result.name, 'LM358');
    assert.equal(result.manufacturer, 'MSKSEMI');
    assert.equal(result.package, 'SOP8');
    assert.equal(result.units, 1);
    assert.equal(val(result.symbol), id);
    assert.equal(propertyValue(result.symbol, 'Value'), 'LM358');
    assert.equal(propertyValue(result.symbol, 'Reference'), 'U');
    assert.equal(propertyValue(result.symbol, 'Footprint'), id);
    assert.equal(propertyValue(result.symbol, 'VendorHidden'), 'keep-me');
    assert.equal(children(result.symbol, 'symbol').length, 2);
    assert.deepEqual(
      children(result.symbol, 'symbol').map((unit) => val(unit)),
      ['9728_LM358_0_1', '9728_LM358_1_1'],
    );
    assert.ok(calls.some((call) => call.url === footprintUrl));
    assert.deepEqual(JSON.parse(String(calls[0].options.body)), {
      manufacturer_id: '9728',
      mpn: 'LM358',
    });
    const packageDetail = await service.request({ action: 'detail', kind: 'footprints', id });
    assert.deepEqual(packageDetail.pads, ['1', '2']);
    assert.deepEqual(packageDetail.models, []);
    assert.equal(val(packageDetail.footprint), id.slice('NextPCB:'.length));
    assert.equal(calls.filter((call) => call.url === footprintUrl).length, 1);
    result.symbol[1] = '"changed"';
    assert.equal(
      val((await service.request({ action: 'detail', kind: 'symbols', id })).symbol),
      id,
    );
    assert.equal(child(packageDetail.footprint, 'version')?.[1], '20240108');
  } finally {
    service.close();
  }
});

test('NextPCB resolves scheme-relative native links and preserves filenames on the supported CDN', async () => {
  const symbolLink = '//file.eda.cn/web2/M00/03/F2/元件 Rev.2.kicad_sym';
  const footprintLink = '//file.eda.cn/web2/M00/07/D4/Package%20(Rev.2).kicad_mod';
  const canonicalSymbol = 'https://file.eda.cn/web2/M00/03/F2/%E5%85%83%E4%BB%B6%20Rev.2.kicad_sym';
  const canonicalFootprint = `https:${footprintLink}`;
  const { service, calls } = fixture((url) => {
    if (url.endsWith('/queryPage'))
      return json([{ ...row, footprintFileUrl: footprintLink }], { total: 1 });
    if (url.endsWith('/productDetail'))
      return json({
        ...product,
        cadUrlList: [
          { type: 'symbol', fileUrl: symbolLink },
          { type: 'footprint', fileUrl: footprintLink },
        ],
      });
    if (url === canonicalSymbol) return new Response(symbol);
    if (url === canonicalFootprint) return new Response(footprint);
  });
  try {
    const results = await service.request({ action: 'search', kind: 'symbols', query: 'LM358' });
    assert.deepEqual(
      results.entries.map((entry: LibraryEntry) => entry.id),
      [id],
    );
    const result = await service.request({ action: 'detail', kind: 'symbols', id });
    assert.equal(result.footprintPreview, '2d');
    assert.equal(result.warning, undefined);
    assert.deepEqual(
      calls.slice(3).map(({ url }) => url),
      [canonicalSymbol, canonicalFootprint],
    );
  } finally {
    service.close();
  }
});

test('NextPCB preserves valid symbols with a rejected footprint source and retries corrected links', async () => {
  const rejectedFootprint = 'https://example.com/web1/M00/vendor.kicad_mod';
  let repaired = false;
  const { service, calls } = fixture((url) =>
    url.endsWith('/productDetail') && !repaired
      ? json({
          ...product,
          cadUrlList: [product.cadUrlList[0], { type: 'footprint', fileUrl: rejectedFootprint }],
        })
      : undefined,
  );
  try {
    const result = await service.request({ action: 'detail', kind: 'symbols', id });
    assert.equal(propertyValue(result.symbol, 'Footprint'), id);
    assert.equal(result.footprintPreview, 'unavailable');
    assert.match(result.warning, /^Footprint unavailable: .*HTTPS source/);
    assert.equal(JSON.stringify(result).includes(rejectedFootprint), false);
    await assert.rejects(
      service.request({ action: 'detail', kind: 'footprints', id }),
      (error) => error instanceof LibraryAssetUnavailable && /HTTPS source/.test(error.message),
    );
    assert.equal(
      calls.some(({ url }) => url === rejectedFootprint),
      false,
    );

    repaired = true;
    const updated = await service.request({ action: 'detail', kind: 'symbols', id });
    assert.equal(updated.footprintPreview, '2d');
    assert.equal(updated.warning, undefined);
    assert.ok(calls.some(({ url }) => url === footprintUrl));
  } finally {
    service.close();
  }
});

test('NextPCB starts both native reads together and a failed footprint retains its valid schematic symbol', async () => {
  for (const footprintStatus of [200, 404, 503]) {
    const releases = new Map<string, (response: Response) => void>();
    let bothStarted!: () => void;
    const started = new Promise<void>((resolve) => {
      bothStarted = resolve;
    });
    const { service } = fixture((url) => {
      if (![symbolUrl, footprintUrl].includes(url)) return;
      if (releases.has(url)) {
        assert.equal(footprintStatus, 503);
        assert.equal(url, footprintUrl);
        return new Response(null, { status: 503 });
      }
      return new Promise<Response>((resolve) => {
        releases.set(url, resolve);
        if (releases.size === 2) bothStarted();
      });
    });
    const pending = service.request({ action: 'detail', kind: 'symbols', id });
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        started,
        new Promise<never>((_, reject) => {
          timer = setTimeout(
            () => reject(new Error('Both native reads must start before either is released.')),
            1000,
          );
        }),
      ]);
      assert.deepEqual([...releases.keys()], [symbolUrl, footprintUrl]);
      releases.get(footprintUrl)!(
        footprintStatus === 200
          ? new Response(footprint)
          : new Response(null, { status: footprintStatus }),
      );
      await new Promise<void>((resolve) => setImmediate(resolve));
      releases.get(symbolUrl)!(new Response(symbol));
      const result = await pending;
      assert.equal(propertyValue(result.symbol, 'Footprint'), id);
      if (footprintStatus !== 200) {
        assert.ok(result.warning?.includes(`NextPCB request failed (${footprintStatus})`));
        assert.equal(result.footprintPreview, footprintStatus === 404 ? 'unavailable' : undefined);
      } else {
        assert.equal(result.warning, undefined);
        assert.equal(result.footprintPreview, '2d');
        assert.deepEqual(
          (await service.request({ action: 'detail', kind: 'footprints', id })).pads,
          ['1', '2'],
        );
      }
    } finally {
      clearTimeout(timer);
      service.close();
      for (const release of releases.values()) release(new Response(null, { status: 499 }));
      await pending.catch(() => {});
    }
  }
});

test('NextPCB fails a broken symbol immediately and releases its unused package transfer', async () => {
  const stalled = Promise.withResolvers<Response>();
  let broken = true;
  const { service, calls } = fixture((url) => {
    if (broken && url === symbolUrl) return new Response(null, { status: 404 });
    if (broken && url === footprintUrl) return stalled.promise;
  });
  const request = { action: 'detail', kind: 'symbols', id };
  try {
    const failure = assert.rejects(service.request(request), /404/);
    await new Promise<void>((resolve) => setImmediate(resolve));
    const released = calls.find(({ url }) => url === footprintUrl)?.options.signal?.aborted;
    stalled.resolve(new Response(footprint));
    await failure;
    assert.equal(released, true);
    broken = false;
    assert.equal((await service.request(request)).footprintPreview, '2d');
  } finally {
    stalled.resolve(new Response(footprint));
    service.close();
  }
});

test('A malformed NextPCB symbol leaves an independent footprint preview on the same transfer', async () => {
  const symbolResponse = Promise.withResolvers<Response>();
  const packageResponse = Promise.withResolvers<Response>();
  const { service, calls } = fixture((url) => {
    if (url === symbolUrl) return symbolResponse.promise;
    if (url === footprintUrl) return packageResponse.promise;
  });
  try {
    const failure = assert.rejects(
      service.request({ action: 'detail', kind: 'symbols', id }),
      /exactly one component/,
    );
    const preview = service.request({ action: 'detail', kind: 'footprints', id });
    await new Promise<void>((resolve) => setImmediate(resolve));
    symbolResponse.resolve(new Response('(kicad_symbol_lib (version 20231120))'));
    await failure;
    const reads = calls.filter(({ url }) => url === footprintUrl);
    assert.equal(reads.length, 1);
    assert.equal(reads[0].options.signal?.aborted, false);
    packageResponse.resolve(new Response(footprint));
    assert.deepEqual((await preview).pads, ['1', '2']);
  } finally {
    symbolResponse.resolve(new Response(symbol));
    packageResponse.resolve(new Response(footprint));
    service.close();
  }
});

test('NextPCB retains four viewed drawing pairs across status scans without extending their expiry', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1_000_000 });
  const { service, calls } = fixture((url, options) => {
    if (url.endsWith('/productDetail'))
      return json({ ...product, mpn: JSON.parse(String(options.body)).mpn });
  });
  const lookup = (i: number, kind = 'symbols') =>
    service.request({ action: 'detail', kind, id: 'NextPCB:9728_LM' + i });
  const reads = () => calls.filter(({ url }) => url === symbolUrl || url === footprintUrl).length;
  try {
    for (let i = 0; i < 5; i++) await lookup(i);
    for (let i = 10; i < 30; i++)
      await service.assetStatus('NextPCB:9728_LM' + i, new AbortController().signal);
    const before = reads();
    t.mock.timers.tick(299_000);
    for (let i = 1; i < 5; i++) {
      (await lookup(i)).symbol.length = 0;
      (await lookup(i, 'footprints')).pads.length = 0;
    }
    assert.ok((await lookup(1)).symbol.length);
    assert.deepEqual((await lookup(1, 'footprints')).pads, ['1', '2']);
    assert.equal(reads(), before);
    await lookup(0);
    assert.equal(reads(), before + 2, 'The oldest selection must be evicted.');
    t.mock.timers.tick(1_001);
    await lookup(1);
    assert.equal(reads(), before + 4, 'Viewing must not renew the five-minute lifetime.');
  } finally {
    service.close();
  }
});

test('NextPCB validates standalone footprints even when the supplier has no usable symbol', async () => {
  for (const brokenSymbol of [null, 'https://example.org/vendor.kicad_sym', symbolUrl]) {
    const { service, calls } = fixture((url) => {
      if (url.endsWith('/productDetail'))
        return json({
          ...product,
          cadUrlList: [
            { type: 'footprint', fileUrl: footprintUrl },
            ...(brokenSymbol ? [{ type: 'symbol', fileUrl: brokenSymbol }] : []),
          ],
        });
      if (url === symbolUrl) return new Response('Invalid native symbol');
    });
    try {
      const detail = await service.request({ action: 'detail', kind: 'footprints', id });
      assert.deepEqual(detail.pads, ['1', '2']);
      assert.equal(detail.id, id);
      assert.deepEqual(
        calls.map(({ url }) => url),
        [`${origin}/api/chiplet/kicad/productDetail`, footprintUrl],
      );
      await assert.rejects(service.request({ action: 'detail', kind: 'symbols', id }));
    } finally {
      service.close();
    }
  }
});

test('NextPCB display metadata stays optional and is never inferred from keyword or description text', async () => {
  const { service } = fixture((url) => {
    if (url.endsWith('/queryPage'))
      return json(
        [
          {
            ...row,
            manufacturer: null,
            package: null,
            Description: 'MSKSEMI manufacturer SOP8 package',
          },
        ],
        { total: 1 },
      );
    if (url.endsWith('/productDetail')) return json({ ...product, mfg: null, mfPackageCode: null });
  });
  try {
    const search = await service.request({ action: 'search', kind: 'symbols', query: 'LM358' });
    const detail = await service.request({ action: 'detail', kind: 'symbols', id });
    assert.deepEqual(search.entries, [], 'A missing CAD maker cannot be inferred from metadata.');
    assert.equal(Object.hasOwn(detail, 'manufacturer'), false);
    assert.equal(Object.hasOwn(detail, 'package'), false);
  } finally {
    service.close();
  }
});

test('NextPCB accepts multiline descriptions without losing other catalog results or relaxing identity checks', async () => {
  const description = 'Digital microphone\r\nSupply voltage:\t1.8 V';
  let mpn = row.mpn;
  const { service } = fixture((url) => {
    if (url === hqSearch && mpn !== row.mpn) return shopPage([shopRow('LM')]);
    if (url.endsWith('/queryPage'))
      return json(
        [
          { ...row, mpn, Description: description },
          { ...row, manufacturer_id: '9769', manufacturer: 'Other Devices' },
        ],
        { total: 2 },
      );
    if (url.endsWith('/productDetail')) return json({ ...product, description });
  });
  try {
    const request = { action: 'search', kind: 'symbols', query: 'LM358' };
    const { entries } = await service.request(request);
    assert.deepEqual(
      entries.map(({ id }: LibraryEntry) => id),
      [id],
    );
    const detail = await service.request({ action: 'detail', kind: 'symbols', id });
    for (const entry of [entries[0], detail])
      assert.equal(entry.description, 'Digital microphone Supply voltage: 1.8 V');
    mpn = 'LM\n358';
    await assert.rejects(
      service.request({ ...request, query: 'LM' }),
      /invalid component metadata/,
    );
  } finally {
    service.close();
  }
});

test('NextPCB rejects caller URLs, noncanonical identities and invalid search requests without network access', async () => {
  const { service, calls } = fixture();
  try {
    for (const invalid of [
      'https://example.com/a',
      'NextPCB:0_LM358',
      'NextPCB:9728_%4cM358',
      'NextPCB:9728_%00',
      'NextPCB:9728_%ZZ',
    ])
      await assert.rejects(
        service.request({ action: 'detail', kind: 'symbols', id: invalid }),
        /identity/,
      );
    for (const invalid of [
      { query: 'x'.repeat(201) },
      { offset: -1 },
      { offset: 0.5 },
      { library: 'foreign' },
    ])
      await assert.rejects(
        service.request({ action: 'search', kind: 'symbols', query: 'LM358', ...invalid }),
        /search/,
      );
    assert.equal(calls.length, 0);
  } finally {
    service.close();
  }
});

test('NextPCB rejects asset redirects, foreign origins, path escapes and wrong file formats', async () => {
  for (const fileUrl of [
    'http://file.eda.cn/web1/M00/native.kicad_sym',
    'https://file.eda.cn.evil.test/web1/M00/native.kicad_sym',
    '//example.com/web1/M00/native.kicad_sym',
    'https://user:pass@file.eda.cn/web1/M00/native.kicad_sym',
    'https://file.eda.cn:443/web1/M00/native.kicad_sym',
    'https://file.eda.cn:444/web1/M00/native.kicad_sym',
    'https://file.eda.cn/web1/M00/native.kicad_sym?url=http://127.0.0.1',
    'https://file.eda.cn/web1/M00/native.kicad_sym#download',
    'https://file.eda.cn/web1/M00/%2e%2e/native.kicad_sym',
    'https://file.eda.cn/web1/M00/a%2Fnative.kicad_sym',
    'https://file.eda.cn/web1/M00/a%252Fnative.kicad_sym',
    'https://file.eda.cn/web1/M00/a%23native.kicad_sym',
    'https://file.eda.cn/web1/M00/native.zip',
  ]) {
    const { service, calls } = fixture((url) =>
      url.endsWith('/productDetail')
        ? json({ ...product, cadUrlList: [{ type: 'symbol', fileUrl }] })
        : undefined,
    );
    try {
      await assert.rejects(
        service.request({ action: 'detail', kind: 'symbols', id }),
        /HTTPS source/,
      );
      assert.equal(calls.length, 1, 'Invalid assets must not be fetched.');
    } finally {
      service.close();
    }
  }
  const { service } = fixture(
    () => new Response(null, { status: 302, headers: { Location: 'https://example.com' } }),
  );
  try {
    await assert.rejects(
      service.request({ action: 'search', kind: 'symbols', query: 'LM358' }),
      /request failed \(302\)/,
    );
  } finally {
    service.close();
  }
});

test('NextPCB validates response identity and syntax and leaves download failures retryable', async () => {
  let attempts = 0;
  const { service } = fixture((url) => {
    if (url !== symbolUrl) return;
    attempts++;
    return attempts === 1
      ? new Response('<html>temporary upstream error</html>')
      : new Response(symbol);
  });
  try {
    await assert.rejects(
      service.request({ action: 'detail', kind: 'symbols', id }),
      /S-expression/,
    );
    assert.equal((await service.request({ action: 'detail', kind: 'symbols', id })).id, id);
    assert.equal(attempts, 2);
  } finally {
    service.close();
  }
  for (const response of [
    json({ ...product, mpn: 'different' }),
    new Response('not json'),
    json(null),
  ]) {
    const { service: invalid } = fixture(() => response);
    try {
      await assert.rejects(
        invalid.request({ action: 'detail', kind: 'symbols', id }),
        /invalid|different/,
      );
    } finally {
      invalid.close();
    }
  }
});

test('NextPCB catalog rejection reports its business code without misdiagnosing an offline connection', async () => {
  const responses = [
    {
      value: { code: 50000, message: 'Do not forward arbitrary provider diagnostics.' },
      error: /^Error: NextPCB rejected the catalog request \(code 50000\)\.$/,
    },
    {
      value: { code: '50000', result: [] },
      error: /^Error: NextPCB returned an invalid catalog response\.$/,
    },
    {
      value: { code: 200000 },
      error: /^Error: NextPCB returned an invalid catalog response\.$/,
    },
  ];
  for (const { value, error } of responses) {
    let attempts = 0;
    const { service } = fixture((url) => {
      if (!url.endsWith('/queryPage') || attempts++ > 0) return;
      return Response.json(value);
    });
    try {
      await assert.rejects(
        service.request({ action: 'search', kind: 'symbols', query: 'LM358' }),
        error,
      );
      assert.equal(
        (await service.request({ action: 'search', kind: 'symbols', query: 'LM358' })).total,
        1,
        'Rejected responses never poison a later valid retry.',
      );
    } finally {
      service.close();
    }
  }
});

test('NextPCB official model references retain their native path and pose without downloading models during catalog reads', async () => {
  for (const reference of [
    '${KICAD6_3DMODEL_DIR}/Diode_THT.3dshapes/D_DO-35_SOD27_P7.62mm_Horizontal.wrl',
    '${KICAD8_3DMODEL_DIR}/Package_SO.3dshapes/SOIC-8.step',
    '${KICAD10_3DMODEL_DIR}/Package_SO.3dshapes/SOIC-8.step',
  ]) {
    const pose = '(offset (xyz 1.25 -2.5 3)) (scale (xyz 0.5 2 1)) (rotate (xyz 45 0 -90))';
    const { service, calls } = fixture((url) =>
      url === footprintUrl
        ? new Response(
            footprint.replace(
              /\)$/,
              ` (model ${quote(reference)} ${pose} (hide yes) (opacity 0.4)))`,
            ),
          )
        : undefined,
    );
    try {
      const result = await service.request({ action: 'detail', kind: 'symbols', id });
      assert.equal(result.warning, undefined);
      assert.equal(propertyValue(result.symbol, 'Footprint'), id);
      const detail = await service.request({ action: 'detail', kind: 'footprints', id });
      assert.deepEqual(detail.models, [
        {
          path: reference,
          offset: ['offset', ['xyz', '1.25', '-2.5', '3']],
          scale: ['scale', ['xyz', '0.5', '2', '1']],
          rotate: ['rotate', ['xyz', '45', '0', '-90']],
        },
      ]);
      assert.deepEqual(footprintModels(detail.footprint), [
        {
          path: reference,
          offset: { x: 1.25, y: -2.5, z: 3 },
          scale: { x: 0.5, y: 2, z: 1 },
          rotation: { x: 45, y: 0, z: -90 },
          hidden: true,
          opacity: 0.4,
        },
      ]);
      assert.deepEqual(
        calls.map((call) => call.url),
        [`${origin}/api/chiplet/kicad/productDetail`, symbolUrl, footprintUrl],
      );
      detail.models[0].offset[1][1] = '999';
      assert.equal(
        (await service.request({ action: 'detail', kind: 'footprints', id })).models[0]
          .offset[1][1],
        '1.25',
      );
    } finally {
      service.close();
    }
  }
});

test('NextPCB converts the documented inch-based model pose in supported vendor footprints', async () => {
  const reference = '${KICAD6_3DMODEL_DIR}/Package_SO.3dshapes/SOIC-8.wrl';
  const packageWith = (version: string, pose: string) =>
    footprint.replace('20240108', version).replace(/\)$/, ` (model ${quote(reference)} ${pose}))`);
  let native = packageWith('20210108', '(at (xyz 0.05 -0.1 0.2)) (rotate (xyz 0 0 90))');
  const { service } = fixture((url) => (url === footprintUrl ? new Response(native) : undefined));
  try {
    const detail = await service.request({ action: 'detail', kind: 'footprints', id });
    assert.deepEqual(detail.models[0].offset, ['offset', ['xyz', '1.27', '-2.54', '5.08']]);
    assert.deepEqual(footprintModels(detail.footprint)[0].offset, { x: 1.27, y: -2.54, z: 5.08 });
    assert.equal(child(child(detail.footprint, 'model')!, 'at'), undefined);
  } finally {
    service.close();
  }
  for (const file of [
    packageWith('20210108', '(at (xyz 0 0 0)) (offset (xyz 0 0 0))'),
    packageWith('20210108', '(at (xyz 0 0 0)) (at (xyz 0 0 0))'),
    packageWith('20210108', '(at (xyz 0.00000001 0 0))'),
    packageWith('20210108', '(at (xyz Infinity 0 0))'),
    packageWith('20240108', '(at (xyz 0 0 0))'),
  ]) {
    native = file;
    const { service } = fixture((url) => (url === footprintUrl ? new Response(native) : undefined));
    try {
      await assert.rejects(
        service.request({ action: 'detail', kind: 'footprints', id }),
        /NextPCB 3D model offset/,
      );
    } finally {
      service.close();
    }
  }
});

test('NextPCB foreign and malformed model paths warn on symbols and reject package detail without fetching those paths', async () => {
  for (const reference of [
    '/private/foreign.step',
    'C:/private/foreign.step',
    'file:///private/foreign.step',
    'https://example.com/foreign.step',
    '${KIPRJMOD}/models/foreign.step',
    '${KICAD10_3DMODEL_DIR}/../foreign.step',
    '${KICAD10_3DMODEL_DIR}/Package_SO.3dshapes/../../foreign.step',
    '${KICAD10_3DMODEL_DIR}/Package_SO.3dshapes/nested/foreign.step',
    '${KICAD10_3DMODEL_DIR}/Package_SO.3dshapes/foreign.step?source=http://127.0.0.1',
    '${KICAD10_3DMODEL_DIR}/Package_SO.3dshapes/foreign.wrl#part',
    '${KICAD10_3DMODEL_DIR}/Package_SO.3dshapes/foreign.obj',
  ]) {
    const { service, calls } = fixture((url) =>
      url === footprintUrl
        ? new Response(footprint.replace(/\)$/, ` (model ${quote(reference)}))`))
        : undefined,
    );
    try {
      const result = await service.request({ action: 'detail', kind: 'symbols', id });
      assert.match(result.warning, /supported KiCad 3D library/);
      assert.equal(propertyValue(result.symbol, 'Footprint'), id);
      await assert.rejects(
        service.request({ action: 'detail', kind: 'footprints', id }),
        /supported KiCad 3D library/,
      );
      assert.ok(
        calls.every((call) =>
          [`${origin}/api/chiplet/kicad/productDetail`, symbolUrl, footprintUrl].includes(call.url),
        ),
        'A native model path grants neither local file access nor an arbitrary network request.',
      );
    } finally {
      service.close();
    }
  }
});

test('NextPCB shares encoded previews until the provider record expires and always rechecks adoption', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1_000_000 });
  const modelUrl = 'https://file.eda.cn/web1/M00/05/6B/provider.step';
  const started = Promise.withResolvers<void>();
  const finish = Promise.withResolvers<void>();
  let downloads = 0;
  let parses = 0;
  let available = true;
  const { fetcher } = fixture((url) => {
    if (url.endsWith('/productDetail'))
      return json({
        ...product,
        cadUrlList: [...product.cadUrlList, { type: '3d', fileUrl: modelUrl }],
      });
    if (url === footprintUrl) {
      t.mock.timers.tick(10_000);
      return new Response(
        footprint.replace(/\)$/, ' (model "${KICAD6_3DMODEL_DIR}/Diode_THT.3dshapes/D_DO35.wrl"))'),
      );
    }
    if (url === modelUrl) {
      downloads++;
      return available ? new Response('ISO-10303-21;\nDATA;') : new Response(null, { status: 404 });
    }
  });
  const service = createLibraryService({
    nextpcbFetcher: fetcher,
    stepParserPool: {
      prepare: () => assert.fail('NextPCB may have a prepared mesh.'),
      run: async (_bytes, signal) => {
        parses++;
        started.resolve();
        await finish.promise;
        signal?.throwIfAborted();
        return Buffer.from('{"meshes":[]}');
      },
      close() {},
    },
  });
  const read = (signal?: AbortSignal) => service.modelResponse(id, 0, signal);
  try {
    const control = new AbortController();
    const first = read(control.signal);
    await started.promise;
    const other = read();
    await new Promise<void>((resolve) => setImmediate(resolve));
    control.abort();
    finish.resolve();
    await assert.rejects(first);
    const body = await other;
    assert.equal(downloads, 1);
    assert.equal(parses, 1);
    available = false;
    assert.deepEqual(await read(), body);
    assert.equal(downloads, 1);
    await assert.rejects(service.componentModelBytes(id, 0), /404/);
    assert.equal(downloads, 2);
    t.mock.timers.tick(290_001);
    await assert.rejects(read(), /404/);
    assert.equal(downloads, 3);
  } finally {
    finish.resolve();
    service.close();
  }
});

test('NextPCB STEP adoption returns exact bytes only for one provider asset and one validated native model', async () => {
  const modelUrl = 'https://file.eda.cn/web1/M00/05/6B/provider.step';
  const bytes = Buffer.from('ISO-10303-21;\nDATA;\n', 'utf8');
  const binary = Buffer.concat([bytes, Buffer.from([255, 0, 128])]);
  let modelStatus = 200;
  const { service, calls } = fixture((url) => {
    if (url.endsWith('/productDetail'))
      return json({
        ...product,
        cadUrlList: [...product.cadUrlList, { type: '3d', fileUrl: modelUrl }],
      });
    if (url === footprintUrl)
      return new Response(
        footprint.replace(/\)$/, ' (model "${KICAD6_3DMODEL_DIR}/Diode_THT.3dshapes/D_DO35.wrl"))'),
      );
    if (url === modelUrl)
      return new Response(modelStatus === 200 ? binary : null, { status: modelStatus });
  });
  try {
    assert.equal(
      (await service.request({ action: 'detail', kind: 'symbols', id })).warning,
      undefined,
    );
    assert.equal(
      calls.some((c) => c.url === modelUrl),
      false,
    );
    assert.deepEqual(await service.modelBytes(id, 0), binary);
    assert.equal(calls.filter((c) => c.url === modelUrl).length, 1);
    assert.equal(calls.find((c) => c.url === modelUrl)?.options.credentials, 'omit');
    assert.equal(calls.find((c) => c.url === modelUrl)?.options.redirect, 'error');
    const preparePackage = () =>
      prepareLibraryPackage(
        { request: service.request, componentModelBytes: service.modelBytes },
        { importBytes: async () => assert.fail('A missing model cannot be imported.') },
        id,
        new AbortController().signal,
      );
    modelStatus = 404;
    const packageOnly = await preparePackage();
    assert.equal(packageOnly.projectAssets, true);
    assert.equal(children(packageOnly.footprint, 'pad').length, 2);
    assert.deepEqual(children(packageOnly.footprint, 'model'), []);
    assert.deepEqual(packageOnly.models, []);
    modelStatus = 503;
    await assert.rejects(preparePackage(), /503/);
  } finally {
    service.close();
  }
});

test('NextPCB absent STEP assets stay absent and ambiguous assets or native poses cannot be guessed', async () => {
  const { service } = fixture();
  try {
    assert.equal(await service.modelBytes(id, 0), undefined);
    for (const index of [-1, 32, 0.5]) await assert.rejects(service.modelBytes(id, index), /index/);
  } finally {
    service.close();
  }
  for (const models of [0, 2]) {
    const { service, calls } = fixture((url) => {
      if (url.endsWith('/productDetail'))
        return json({
          ...product,
          cadUrlList: [
            ...product.cadUrlList,
            { type: '3d', fileUrl: 'https://file.eda.cn/web1/M00/test.step' },
          ],
        });
      if (url === footprintUrl)
        return new Response(
          footprint.replace(
            /\)$/,
            ' (model "${KICAD10_3DMODEL_DIR}/Package_SO.3dshapes/SOIC-8.step")'.repeat(models) +
              ')',
          ),
        );
    });
    try {
      await assert.rejects(service.modelBytes(id, 0), /exactly one native/);
      assert.equal(
        calls.some((c) => c.url.endsWith('.step')),
        false,
      );
    } finally {
      service.close();
    }
  }
  const { service: ambiguous } = fixture((url) =>
    url.endsWith('/productDetail')
      ? json({
          ...product,
          cadUrlList: [
            ...product.cadUrlList,
            { type: '3d', fileUrl: 'https://file.eda.cn/web1/M00/a.step' },
            { type: '3d', fileUrl: 'https://file.eda.cn/web1/M00/b.step' },
          ],
        })
      : undefined,
  );
  try {
    await assert.rejects(ambiguous.modelBytes(id, 0), /ambiguous 3D assets/);
  } finally {
    ambiguous.close();
  }
});

test('NextPCB provider STEP URL validation rejects foreign paths and never exposes URLs in public details', async () => {
  for (const url of [
    'http://file.eda.cn/web1/M00/a.step',
    'https://example.com/web1/M00/a.step',
    'https://user:pass@file.eda.cn/web1/M00/a.step',
    'https://file.eda.cn:444/web1/M00/a.step',
    'https://file.eda.cn/web1/M00/a.step?download=1',
    'https://file.eda.cn/web1/M00/a.step#secret',
    'https://file.eda.cn/web1/M00/folder/../a.step',
    'https://file.eda.cn/web1/M00/a.zip',
  ]) {
    const { service, calls } = fixture((u) =>
      u.endsWith('/productDetail')
        ? json({ ...product, cadUrlList: [...product.cadUrlList, { type: '3d', fileUrl: url }] })
        : undefined,
    );
    try {
      const detail = await service.request({ action: 'detail', kind: 'footprints', id });
      assert.equal(JSON.stringify(detail).includes(url), false);
      await assert.rejects(service.modelBytes(id, 0), /HTTPS source/);
      assert.deepEqual(
        calls.map(({ url: called }) => called),
        [`${origin}/api/chiplet/kicad/productDetail`, footprintUrl],
      );
    } finally {
      service.close();
    }
  }
});

test('NextPCB STEP responses enforce announced and streamed byte limits, STEP headers and retryability', async () => {
  const modelUrl = 'https://file.eda.cn/web2/M00/05/provider.stp';
  for (const bad of [
    () => new Response('<html>not a model</html>'),
    () => new Response('ISO-10303-21;', { headers: { 'content-length': '33554433' } }),
    () => new Response(new Uint8Array(33_554_433)),
  ]) {
    let attempts = 0;
    const { service } = fixture((url) => {
      if (url.endsWith('/productDetail'))
        return json({
          ...product,
          cadUrlList: [...product.cadUrlList, { type: '3d', fileUrl: modelUrl }],
        });
      if (url === footprintUrl)
        return new Response(
          footprint.replace(
            /\)$/,
            ' (model "${KICAD10_3DMODEL_DIR}/Package_SO.3dshapes/SOIC-8.step"))',
          ),
        );
      if (url === modelUrl) return ++attempts === 1 ? bad() : new Response('ISO-10303-21;\nDATA;');
    });
    try {
      await assert.rejects(service.modelBytes(id, 0), /invalid STEP|size limit/);
      assert.equal((await service.modelBytes(id, 0)).toString(), 'ISO-10303-21;\nDATA;');
    } finally {
      service.close();
    }
  }
});

test('NextPCB STEP requests share concurrency limits and abort on caller cancellation or shutdown', async () => {
  const modelUrl = 'https://file.eda.cn/web1/M00/test.step';
  const { service } = fixture((url, options) => {
    if (url.endsWith('/productDetail'))
      return json({
        ...product,
        cadUrlList: [...product.cadUrlList, { type: '3d', fileUrl: modelUrl }],
      });
    if (url === footprintUrl)
      return new Response(
        footprint.replace(
          /\)$/,
          ' (model "${KICAD10_3DMODEL_DIR}/Package_SO.3dshapes/SOIC-8.step"))',
        ),
      );
    if (url === modelUrl)
      return new Promise((_, reject) =>
        options.signal?.addEventListener('abort', () => reject(options.signal?.reason), {
          once: true,
        }),
      );
  });
  try {
    await service.request({ action: 'detail', kind: 'footprints', id });
    const controller = new AbortController();
    const first = service.modelBytes(id, 0, controller.signal);
    const rest = Array.from({ length: 7 }, () => service.modelBytes(id, 0));
    await assert.rejects(service.modelBytes(id, 0), /Too many NextPCB/);
    controller.abort();
    await assert.rejects(first, /cancelled/);
    service.close();
    await Promise.all(rest.map((p) => assert.rejects(p, /cancelled/)));
    await assert.rejects(service.modelBytes(id, 0), /closed/);
  } finally {
    service.close();
  }
});

test('NextPCB size limits cover announced and streamed bytes; oversized pages and future versions reject', async () => {
  for (const response of [
    new Response('{}', { headers: { 'content-length': '2000001' } }),
    new Response('x'.repeat(2_000_001)),
    json(
      Array.from({ length: 51 }, () => row),
      { total: 51 },
    ),
  ]) {
    const { service } = fixture(() => response);
    try {
      await assert.rejects(
        service.request({ action: 'search', kind: 'symbols', query: 'LM358' }),
        /size limit|invalid search page/,
      );
    } finally {
      service.close();
    }
  }
  const { service } = fixture((url) =>
    url === footprintUrl ? new Response(footprint.replace('20240108', '99999999')) : undefined,
  );
  try {
    assert.match(
      (await service.request({ action: 'detail', kind: 'symbols', id })).warning,
      /footprint version/,
    );
    await assert.rejects(
      service.request({ action: 'detail', kind: 'footprints', id }),
      /footprint version/,
    );
  } finally {
    service.close();
  }
});

test('NextPCB close and caller cancellation abort network work and do not retain late results', async () => {
  let signal: AbortSignal | undefined;
  const { service } = fixture((_url, options) => {
    signal = options.signal ?? undefined;
    return new Promise<Response>((_resolve, reject) =>
      signal?.addEventListener('abort', () => reject(signal?.reason), { once: true }),
    );
  });
  const control = new AbortController();
  const pending = service.request({
    action: 'search',
    kind: 'symbols',
    query: 'LM358',
    signal: control.signal,
  });
  control.abort();
  await assert.rejects(pending, /cancelled/);
  assert.equal(signal?.aborted, true);
  const closing = service.request({ action: 'search', kind: 'symbols', query: 'LM358' });
  service.close();
  await assert.rejects(closing, /cancelled/);
  await assert.rejects(service.request({ action: 'search', kind: 'symbols' }), /closed/);
});
