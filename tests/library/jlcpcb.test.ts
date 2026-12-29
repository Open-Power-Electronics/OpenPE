import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createCapabilityHost } from '../../api/capabilities';
import SymbolGraphic from '../../components/schematic/SymbolGraphic';
import { ProjectCore } from '../../core/project-core';
import {
  createPart,
  emptyCircuit,
  parseCircuit,
  pinPositions,
  serializeCircuit,
  uid,
} from '../../lib/circuit';
import { createBlankProject } from '../../lib/project/blank';
import { projectFromNativeFiles } from '../../lib/kicad/project';
import { createLibraryPart, partFields, type LibraryEntry } from '../../lib/library/catalog';
import { registerLibraryCapabilities } from '../../lib/library-capabilities';
import { loadLibraryFootprint } from '../../lib/library/package';
import { projectFootprintSource } from '../../lib/library/project-assets';
import { exportProjectFile } from '../../lib/export/manufacturing';
import { GerberLayer } from '../../lib/export/gerber';
import { createPCBFootprint, flipPCBFootprint, insidePolygon } from '../../lib/pcb/layout';
import { boardPolygons, offsetPadPolygons, padPolygon } from '../../lib/pcb/polygons';
import { PCBProjectSync } from '../../lib/pcb/project-sync';
import { updatePCBFromSchematic } from '../../lib/pcb/sync';
import { child, children, parseSExpr, val, type SExpr } from '../../lib/kicad/sexpr';
import { createJlcpcbLibrary } from '../../server/library/jlcpcb.mjs';
import { readCatalogBytes } from '../../server/library/online-fetch.mjs';
import { LibraryAssetUnavailable } from '../../server/library/asset-error.mjs';
import { createLibraryService } from '../../server/library/service.mjs';
import { prepareLibraryPackage } from '../../server/assembly/component-models.mjs';
import { startServer } from '../../server/index.mjs';

const code = 'C123456';
const id = 'JLCPCB:' + code;
const notice = 'Fixture: JLCEDA/EasyEDA Official Library. https://lceda.cn/ https://easyeda.com/';
const catalogUrl =
  'https://jlcpcb.com/api/overseas-pcb-order/v1/shoppingCart/smtGood/selectSmtComponentList/v2';
const cadUrl = `https://easyeda.com/api/products/${code}/components`;
const symbolUuid = 'a'.repeat(32);
const footprintUuid = 'b'.repeat(32);
const row = {
  componentCode: code,
  componentModelEn: 'Fixture-123',
  componentBrandEn: 'Fixture Devices',
  componentSpecificationEn: 'SMD-2',
  componentTypeEn: 'Test category',
  describe: 'Fixture description',
  dataManualFileAccessIdUrl: 'https://example.invalid/signed-url',
};
const jlcCategories = [
  {
    componentSortKeyId: 9,
    sortName: 'Power Management (PMIC)',
    parentId: 0,
    grade: 1,
    childSortList: [0, 1].map(() => ({
      componentSortKeyId: 71,
      sortName: 'Voltage Regulators',
      parentId: 9,
      grade: 2,
      childSortList: null,
    })),
  },
];
const categories = [
  {
    id: '9',
    name: 'Power Management (PMIC)',
    children: [{ id: '71', name: 'Voltage Regulators', children: [] }],
  },
];
const pin = (number: string, x: string, delta: string, angle: string) =>
  `P~show~0~${number}~${x}~0~${angle}~p${number}~0^^${x}~0^^M ${x} 0 h${delta}~#880000^^1~0~0~0~PIN${number}~start~~7pt^^1~0~0~0~${number}~start~~7pt^^0~0~0^^0~M 0 0`;
const document = () => ({
  success: true,
  code: 0,
  result: {
    uuid: symbolUuid,
    docType: 2,
    lcsc: { number: code },
    dataStr: {
      head: {
        uuid: symbolUuid,
        docType: '2',
        editorVersion: '6.5.23',
        x: 10,
        y: 0,
        puuid: footprintUuid,
        c_para: { pre: 'U?', Supplier: 'LCSC', 'Supplier Part': code },
        license: notice,
      },
      shape: [
        pin('1', '-10', '10', '180'),
        pin('2', '30', '-10', '0'),
        'R~0~-4~~~20~8~#880000~1~0~none~r1~0',
      ],
    },
    packageDetail: {
      uuid: footprintUuid,
      docType: 4,
      dataStr: {
        head: {
          uuid: footprintUuid,
          docType: '4',
          editorVersion: '6.5.23',
          x: 4000,
          y: 3000,
          license: notice,
        },
        shape: [
          'PAD~RECT~3996~3000~3.0001~5~1~~1~0~~0~p1~0~~Y~0~0.1~0.2',
          'PAD~OVAL~4004~3000~3~5~1~~2~0~~90~p2~0~~Y~0~0~0.2',
          'TRACK~0.6~3~~3998 2997 4002 2997~g1~0',
          'ARC~0.6~3~~M4002,2997 A3,3 0 0 1 4002,3003~~g2~0',
        ],
      },
    },
  },
});

function fixture(cadResponse?: (partNumber: string) => Response | undefined) {
  const requests: { url: string; body: unknown }[] = [];
  const cad = document();
  const catalogRow = { ...row };
  const fetcher: typeof fetch = async (input, init) => {
    const url = String(input);
    const body = init?.body && JSON.parse(String(init.body));
    requests.push({ url, body });
    assert.equal(init?.redirect, 'error');
    assert.equal(init?.credentials, 'omit');
    assert.ok(init?.signal instanceof AbortSignal);
    if (url === catalogUrl) {
      const { currentPage, pageSize, keyword, searchType } = body;
      if (searchType === 1) {
        assert.deepEqual(body, { searchType: 1, pageSize: 0 });
        return Response.json({ code: 200, data: { sortAndCountVoList: jlcCategories } });
      }
      assert.equal(pageSize, 100);
      if (keyword === 'zero')
        return Response.json({
          code: 200,
          data: { componentPageInfo: { total: 0, pageNum: currentPage, pageSize: 0, list: null } },
        });
      const total = keyword === code ? 1 : 250;
      const count = Math.min(pageSize, total - (currentPage - 1) * pageSize);
      const list =
        keyword === code
          ? [catalogRow]
          : Array.from({ length: count }, (_, i) => ({
              ...row,
              componentCode: 'C' + (currentPage * 1000 + i),
            }));
      return Response.json({
        code: 200,
        data: {
          componentPageInfo: {
            total,
            pageNum: currentPage,
            pageSize,
            list,
          },
        },
      });
    }
    const partNumber = /^https:\/\/easyeda\.com\/api\/products\/(C\d+)\/components$/.exec(url)?.[1];
    assert.ok(partNumber, 'CAD reads use the fixed EasyEDA international endpoint.');
    const custom = cadResponse?.(partNumber);
    if (custom) return custom;
    if (partNumber === code) return Response.json(cad);
    const response = structuredClone(cad);
    response.result.lcsc.number = partNumber;
    response.result.dataStr.head.c_para['Supplier Part'] = partNumber;
    return Response.json(response);
  };
  return { fetcher, requests, cad, catalogRow };
}

test('JLCPCB rechecks connections for cached symbol searches but skips price and category reads', async () => {
  const { fetcher } = fixture();
  const hints: string[] = [];
  const service = createLibraryService({
    jlcpcbFetcher: fetcher,
    catalogConnections: { NextPCB: () => hints.push('HQ'), JLCPCB: () => hints.push('JLC') },
  });
  const input = {
    action: 'search', library: 'JLCPCB', kind: 'symbols', query: code, includeAssetStatus: true,
  };
  try {
    await service.request({ action: 'categories', source: 'JLCPCB', kind: 'symbols' });
    await service.price({ id, kind: 'symbols', source: 'jlcpcb' });
    await assert.rejects(service.request({ ...input, category: '234' }), /category/);
    await assert.rejects(service.request({ ...input, signal: AbortSignal.abort() }));
    await service.request({ ...input, query: 'plain', includeAssetStatus: false });
    assert.deepEqual(hints, []);
    await service.request(input);
    await service.request(input);
    assert.deepEqual(hints, ['JLC', 'JLC']);
  } finally {
    service.close();
  }
});

test('JLCPCB checked symbol searches use the exact signed document locator and numeric stock', async () => {
  for (const [stockCount, expected] of [
    [0, false],
    [3, true],
    [-1, null],
    ['1', null],
  ] as const) {
    const { fetcher, requests, catalogRow } = fixture();
    const valid = stockCount === 0;
    Object.assign(catalogRow, {
      stockCount,
      dataManualFileAccessIdUrl:
        'https://jlc-prod-smt.oss-eu-central-1.aliyuncs.com/smtDataManualFile/123-' +
        (valid ? code : 'C999999') +
        '.pdf?token=private',
    });
    const library = createLibraryService({ jlcpcbFetcher: fetcher });
    try {
      const request = { action: 'search', kind: 'symbols', library: 'JLCPCB', query: code };
      const plain = await library.request(request);
      assert.equal(plain.entries[0].inStock, undefined);
      const page = await library.request({ ...request, includeAssetStatus: true });
      assert.equal(page.entries[0].hasDatasheet, valid);
      assert.equal(page.entries[0].inStock, expected);
      assert.ok(Number.isSafeInteger(page.entries[0].supplyCheckedAt));
      assert.doesNotMatch(JSON.stringify(page), /private|aliyuncs/);
      assert.deepEqual(
        requests.map(({ url }) => url),
        [catalogUrl, cadUrl],
      );
    } finally {
      library.close();
    }
  }
});

test('JLCPCB consumes only a recent verified PDF locator from the same price lookup once', async (t) => {
  const at = Date.UTC(2026, 11, 29, 8);
  let now = at;
  t.mock.method(Date, 'now', () => now);
  const { fetcher, requests, catalogRow } = fixture();
  const library = createJlcpcbLibrary({ fetcher });
  const pdf = 'https://jlc-prod-smt.oss-eu-central-1.aliyuncs.com/smtDataManualFile/123-';
  const dated = pdf + code + '.pdf?x-oss-date=20261229T080000Z&x-oss-expires=3600&token=private%2Btest';
  const fresh = pdf + code + '.pdf?token=fresh';
  const read = () => library.datasheetReference({ id });
  catalogRow.dataManualFileAccessIdUrl = dated;
  try {
    const list = await library.request({ action: 'search', kind: 'symbols', query: code });
    const price = await library.price(id);
    assert.doesNotMatch(JSON.stringify({ list, price }), /private|aliyuncs|x-oss/);
    assert.equal(requests.length, 2);
    catalogRow.dataManualFileAccessIdUrl = fresh;
    assert.deepEqual(await read(), { value: dated, code });
    assert.equal(requests.length, 2);
    assert.deepEqual(await read(), { value: fresh, code });
    assert.equal(requests.length, 3, 'A failed first download must not replay an old signed URL.');
    for (const [value, age] of [
      [dated, 30_000],
      [dated, -1],
      [dated.replace(code, 'C1001'), 0],
      [dated.replace('3600', '50'), 6000],
      [dated.replace('080000Z', '080005Z'), 0],
      [dated.replace('20261229', '20260230'), 0],
      [dated + '&x-oss-expires=60', 0],
      [dated + '&x-oss-date=20261229T080000Z', 0],
      [pdf + code + '.pdf?token=untimed', 0],
    ] as const) {
      now = at;
      catalogRow.dataManualFileAccessIdUrl = value;
      await library.price(id);
      catalogRow.dataManualFileAccessIdUrl = fresh;
      now += age;
      assert.deepEqual(await read(), { value: fresh, code });
    }
  } finally {
    library.close();
  }
});

for (const first of ['PDF', 'quote']) {
  test(`A shared JLCPCB lookup starting with the ${first} consumes the signed locator once`, async () => {
    const { fetcher, catalogRow, requests } = fixture();
    const at = new Date(Date.now() - 3_000).toISOString().replaceAll(/[-:]/g, '').slice(0, 15);
    const url = 'https://jlc-prod-smt.oss-eu-central-1.aliyuncs.com/smtDataManualFile/123-' +
      code + '.pdf?x-oss-date=' + at + 'Z&x-oss-expires=3600';
    const gate = Promise.withResolvers<void>();
    const entered = Promise.withResolvers<void>();
    const library = createJlcpcbLibrary({
      fetcher: async (input, init) => {
        if (requests.length === 1) {
          entered.resolve();
          await gate.promise;
        }
        return fetcher(input, init);
      },
    });
    try {
      catalogRow.dataManualFileAccessIdUrl = url;
      await library.request({ action: 'search', kind: 'symbols', query: code });
      const pending = first === 'quote' ? library.price(id) : library.datasheetReference({ id });
      await entered.promise;
      const second = first === 'quote' ? library.datasheetReference({ id }) : library.price(id);
      gate.resolve();
      const results = await Promise.all([pending, second]);
      assert.deepEqual(results[first === 'quote' ? 1 : 0], { value: url, code });
      assert.equal(requests.length, 2);
      await library.datasheetReference({ id });
      assert.equal(requests.length, 3);
    } finally {
      gate.resolve();
      library.close();
    }
  });
}

test('JLCPCB scans the native catalog for prices and streams matches before CAD finishes', async () => {
  const { fetcher } = fixture();
  const started = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const cad: string[] = [];
  const entries = Array.from({ length: 100 }, (_, index) => ({
    ...row,
    componentCode: 'C' + (1000 + index),
    stockCount: index === 77 ? 5 : 0,
    componentPrices: [{ startNumber: 1, productPrice: 0.123 }],
  }));
  const library = createLibraryService({
    jlcpcbFetcher: async (url, init) => {
      if (String(url) === catalogUrl)
        return Response.json({ code: 200, data: { componentPageInfo: {
          total: 130, pageNum: 1, pageSize: 100, list: entries,
        } } });
      cad.push(String(url));
      started.resolve();
      await release.promise;
      return fetcher(url, init);
    },
  });
  const streamed: string[] = [];
  try {
    const pending = library.request({
      action: 'search', kind: 'symbols', library: 'JLCPCB', query: 'SMD-2',
      requirePrice: true, requireStock: true,
      onEntry: (entry: { id: string }) => streamed.push(entry.id),
    });
    await started.promise;
    assert.deepEqual(streamed, ['JLCPCB:C1077']);
    release.resolve();
    const page = await pending;
    assert.equal(page.nextOffset, 100);
    assert.equal(page.entries.length, 1);
    assert.equal(page.entries[0].id, 'JLCPCB:C1077');
    assert.deepEqual(cad, ['https://easyeda.com/api/products/C1077/components']);
    assert.ok(streamed.every((id) => id === 'JLCPCB:C1077'));
  } finally {
    release.resolve();
    library.close();
  }
});

test('JLCPCB starts exact codes and order numbers first without mixing facts or skipping later rows', async () => {
  const list = Array.from({ length: 10 }, (_, i) => ({
    ...row,
    componentCode: 'C' + (1000 + i),
    componentModelEn: i === 6 ? 'C1008' : row.componentModelEn,
    stockCount: i === 8 ? 2 : 0,
  }));
  const library = createJlcpcbLibrary({
    fetcher: async () => Response.json({
      code: 200,
      data: { componentPageInfo: { total: list.length, pageNum: 1, pageSize: 100, list } },
    }),
  });
  const input = {
    action: 'search', kind: 'symbols', query: ' c1008 ', scanLimit: 5, includeAssetStatus: true,
  };
  try {
    const first = await library.request(input);
    assert.deepEqual(first.entries.map(({ id }: LibraryEntry) => id), [
      'JLCPCB:C1008', 'JLCPCB:C1006', 'JLCPCB:C1000', 'JLCPCB:C1001', 'JLCPCB:C1002',
    ]);
    assert.deepEqual(first.entries.map(({ inStock }: LibraryEntry) => inStock), [
      true, false, false, false, false,
    ]);
    assert.equal(first.nextOffset, 5);
    const second = await library.request({ ...input, offset: first.nextOffset });
    assert.deepEqual(second.entries.map(({ id }: LibraryEntry) => id), [
      'JLCPCB:C1003', 'JLCPCB:C1004', 'JLCPCB:C1005', 'JLCPCB:C1007', 'JLCPCB:C1009',
    ]);
    assert.equal(second.nextOffset, null);
  } finally {
    library.close();
  }
});

test('JLCPCB finishes the exact code before checking unrelated storefront suggestions', async (t) => {
  let now = 10_000;
  t.mock.method(performance, 'now', () => now);
  const reads: string[] = [];
  const { fetcher } = fixture((part) => {
    reads.push(part);
    now += 1_000;
    return undefined;
  });
  const service = createLibraryService({ jlcpcbFetcher: fetcher });
  const input = {
    action: 'search', kind: 'symbols', library: 'JLCPCB', query: 'c1060', requireFootprint: true,
  };
  try {
    const first = await service.request(input);
    assert.deepEqual(reads, ['C1060']);
    assert.equal(first.entries[0].id, 'JLCPCB:C1060');
    assert.equal(first.nextOffset, 1);
    const next = await service.request({ ...input, offset: first.nextOffset });
    assert.equal(next.entries[0].id, 'JLCPCB:C1000');
    assert.equal(next.nextOffset, 5);
    assert.deepEqual(reads, ['C1060', 'C1000', 'C1001', 'C1002', 'C1003']);
  } finally {
    service.close();
  }
});

test('JLCPCB counts only unverified drawings across catalog boundaries and resumes at the first unread row', async (t) => {
  let now = 10_000;
  t.mock.method(performance, 'now', () => now);
  const reads: string[] = [];
  const { fetcher } = fixture((part) => {
    reads.push(part);
    now += 1_000;
    return undefined;
  });
  const service = createLibraryService({ jlcpcbFetcher: fetcher });
  const input = {
    action: 'search', kind: 'symbols', library: 'JLCPCB', requireFootprint: true, offset: 98,
  };
  try {
    const first = await service.request(input);
    assert.deepEqual(reads, ['C1098', 'C1099', 'C2000', 'C2001']);
    assert.equal(first.entries.length, 4);
    assert.equal(first.nextOffset, 102);
    const warm = await service.request(input);
    assert.equal(warm.entries.length, 8);
    assert.equal(warm.nextOffset, 106);
    assert.equal(reads.length, 8);
    const next = await service.request({ ...input, offset: first.nextOffset });
    assert.equal(next.entries[0].id, 'JLCPCB:C2002');
    assert.equal(next.nextOffset, 110);
    assert.equal(reads.length, 12);
    assert.equal(new Set(reads).size, reads.length);
  } finally {
    service.close();
  }
});

test('JLCPCB publishes more than 16 price matches before any drawing finishes', async () => {
  const control = new AbortController();
  const started = Promise.withResolvers<void>();
  const library = createLibraryService({
    jlcpcbFetcher: async (url, init) => {
      if (String(url) === catalogUrl) {
        const list = Array.from({ length: 60 }, (_, index) => ({
          ...row,
          componentCode: 'C' + (1000 + index),
          stockCount: 1,
          componentPrices: [{ startNumber: 1, productPrice: 0.1 }],
        }));
        return Response.json({
          code: 200,
          data: { componentPageInfo: { total: 60, pageNum: 1, pageSize: 100, list } },
        });
      }
      started.resolve();
      return new Promise<Response>((_, reject) =>
        init!.signal!.addEventListener('abort', () => reject(init!.signal!.reason), { once: true }),
      );
    },
  });
  const matches = new Set<string>();
  const catalogs: unknown[] = [];
  try {
    const pending = library.request({
      action: 'search', kind: 'symbols', library: 'JLCPCB',
      requirePrice: true, requireStock: true, signal: control.signal,
      onEntry: (entry: { id: string }) => matches.add(entry.id),
      onCatalog: (page) => catalogs.push(page),
    });
    await started.promise;
    assert.equal(matches.size, 32);
    assert.deepEqual(catalogs, [{ ids: [...matches], nextOffset: 32 }]);
    control.abort(new Error('Stop pending drawing checks'));
    await assert.rejects(pending, /Stop pending drawing checks/);
  } finally {
    library.close();
  }
});

test('JLCPCB identifies a reset after the final retry and allows a fresh search', async () => {
  const { fetcher } = fixture();
  let requests = 0;
  const library = createJlcpcbLibrary({
    fetcher: async (url, options) => {
      if (++requests === 1) throw new Error('net::ERR_CONNECTION_CLOSED');
      if (requests === 2) throw new Error('net::ERR_CONNECTION_RESET');
      return fetcher(url, options);
    },
  });
  const search = { action: 'search', kind: 'symbols', query: '' };
  try {
    await assert.rejects(library.request(search), /JLCPCB connection failed.*ERR_CONNECTION_RESET.*retry/);
    assert.equal(requests, 2);
    assert.ok((await library.request(search)).entries.length);
    assert.equal(requests, 3);
  } finally {
    library.close();
  }
});

test('JLCPCB shares concurrent catalog reads, isolates cancellation and retries transient failures once', async () => {
  const { fetcher } = fixture();
  const first = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  let attempts = 0;
  const library = createJlcpcbLibrary({
    fetcher: async (url, init) => {
      if (++attempts === 1) {
        first.resolve();
        await release.promise;
        assert.equal(init?.signal?.aborted, false);
        return new Response(null, { status: 503 });
      }
      return fetcher(url, init);
    },
  });
  const search = { action: 'search', kind: 'symbols', query: code };
  const control = new AbortController();
  try {
    const cancelled = library.request({ ...search, signal: control.signal });
    await first.promise;
    const remaining = library.request(search);
    control.abort();
    await assert.rejects(cancelled, /cancelled/);
    release.resolve();
    assert.equal((await remaining).entries[0].id, id);
    assert.equal(attempts, 2);
  } finally {
    release.resolve();
    library.close();
  }
});

test('A stalled JLCPCB storefront attempt leaves time for one shared retry before the original deadline', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { fetcher } = fixture();
  const sent = Promise.withResolvers<AbortSignal>();
  let attempts = 0;
  const library = createJlcpcbLibrary({
    fetcher: async (url, init) => {
      if (++attempts > 1) return fetcher(url, init);
      sent.resolve(init!.signal!);
      return new Promise<Response>((_, reject) => {
        init!.signal!.addEventListener('abort', () => reject(new TypeError('cancelled')), { once: true });
      });
    },
  });
  const search = { action: 'search', kind: 'symbols', query: code };
  const reads = [library.request(search), library.request(search)];
  try {
    const first = await sent.promise;
    t.mock.timers.tick(9_999);
    assert.equal(first.aborted, false);
    t.mock.timers.tick(1);
    assert.equal(first.aborted, true);
    await new Promise<void>((resolve) => setImmediate(resolve));
    t.mock.timers.tick(500);
    for (const result of await Promise.all(reads)) assert.equal(result.entries[0].id, id);
    assert.equal(attempts, 2);
  } finally {
    library.close();
    await Promise.allSettled(reads);
  }
});

test('The storefront header deadline cannot interrupt a valid streaming response', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { fetcher } = fixture();
  const opened = Promise.withResolvers<AbortSignal>();
  let finish!: () => void;
  let attempts = 0;
  const library = createJlcpcbLibrary({
    fetcher: async (url, init) => {
      attempts++;
      const body = await (await fetcher(url, init)).bytes();
      return new Response(new ReadableStream({
        start(controller) {
          finish = () => {
            controller.enqueue(body);
            controller.close();
          };
          opened.resolve(init!.signal!);
        },
      }));
    },
  });
  try {
    const reading = library.request({ action: 'categories', kind: 'symbols' });
    const signal = await opened.promise;
    await new Promise<void>((resolve) => setImmediate(resolve));
    t.mock.timers.tick(12_000);
    const interrupted = signal.aborted;
    finish();
    assert.deepEqual((await reading).categories, categories);
    assert.equal(interrupted, false);
    assert.equal(attempts, 1);
  } finally {
    library.close();
  }
});

test('JLCPCB shows only validated assembly tiers for the exact code, including after refresh', async () => {
  const { fetcher, catalogRow } = fixture();
  const prices = [
    { startNumber: 200, productPrice: 0.0083 },
    { startNumber: 1, productPrice: 0.0106 },
  ];
  Object.assign(catalogRow, {
    stockCount: 12,
    componentPrices: prices,
    buyComponentPrices: [{ startNumber: 1, productPrice: 0.0102 }],
    dataManualFileAccessIdUrl: `https://jlc-prod-smt.oss-eu-central-1.aliyuncs.com/smtDataManualFile/123-${code}.pdf?token=private`,
  });
  const library = createLibraryService({
    jlcpcbFetcher: fetcher,
    nextpcbFetcher: async () => assert.fail('Unexpected HQ request'),
    priceFetcher: async () => assert.fail('Unexpected LCSC request'),
  });
  try {
    for (const kind of ['symbols', 'footprints']) {
      const input = {
        action: 'search',
        kind,
        library: 'JLCPCB',
        query: code,
        requirePrice: true,
        requireStock: true,
        requireDatasheet: true,
      };
      const quote = () => library.price({ id, kind, source: 'jlcpcb' });
      const result = await quote();
      assert.equal(result.offers[0].sku, code);
      assert.equal(result.offers[0].stock, 12);
      assert.deepEqual(result.offers[0].tiers, [
        { quantity: 1, unitPrice: 0.0106 },
        { quantity: 200, unitPrice: 0.0083 },
      ]);
      const page = await library.request(input);
      assert.equal(page.entries[0].id, id);
      assert.equal(page.entries[0].inStock, true);
      assert.equal(page.entries[0].hasPrice, true);
      assert.doesNotMatch(JSON.stringify(page), /private|aliyuncs|unitPrice/);
      for (const componentPrices of [
        [],
        null,
        [prices[0], prices[0]],
        [{ startNumber: 1, productPrice: -1 }],
      ]) {
        Object.assign(catalogRow, { componentPrices });
        assert.deepEqual((await quote()).offers, []);
        assert.deepEqual((await library.request(input)).entries, []);
      }
      Object.assign(catalogRow, { componentPrices: prices, shopShowForeignPriceFlag: false });
      assert.deepEqual((await quote()).offers, []);
      Object.assign(catalogRow, { shopShowForeignPriceFlag: true });
    }
    Object.assign(catalogRow, { componentModelEn: 'Different part' });
    await assert.rejects(
      library.price({ id, kind: 'symbols', source: 'jlcpcb' }),
      /identity changed/,
    );
  } finally {
    library.close();
  }
});

test('A delayed JLCPCB search cannot undo a newer stock refresh or re-admit a filtered row', async () => {
  const delayed = Promise.withResolvers<Response>();
  const page = (stockCount: number) => Response.json({
    code: 200, data: { componentPageInfo: {
      pageNum: 1, total: 1, pageSize: 100,
      list: [{ ...row, stockCount, componentPrices: [{ startNumber: 1, productPrice: 0.1 }] }],
    } },
  });
  let requests = 0;
  const library = createJlcpcbLibrary({
    fetcher: async (url, init) => {
      assert.equal(String(url), catalogUrl);
      requests++;
      return JSON.parse(String(init?.body)).keyword === code ? page(0) : delayed.promise;
    },
  });
  const browse = { action: 'search', kind: 'symbols', query: 'Fixture', includeAssetStatus: true };
  try {
    const loading = library.request(browse);
    const quote = await library.price(id, new AbortController().signal);
    assert.equal(quote.inStock, false);
    delayed.resolve(page(100));
    const result = await loading;
    assert.equal(result.entries[0].inStock, false);
    assert.equal(result.entries[0].supplyCheckedAt, quote.checkedAt);
    assert.deepEqual((await library.request({ ...browse, requireStock: true })).entries, []);
    assert.doesNotMatch(JSON.stringify(result), /sequence|unitPrice|productPrice/);
    assert.equal(requests, 2);
  } finally {
    delayed.resolve(page(100));
    library.close();
  }
});

test('JLCPCB uses fixed hosts, exact IDs and paged keywords without exposing upstream files or tokens', async () => {
  const { fetcher, requests } = fixture();
  const library = createJlcpcbLibrary({ fetcher });
  try {
    await assert.rejects(
      library.request({ action: 'detail', kind: 'symbols', id: 'JLCPCB:C123/elsewhere' }),
      /identity/,
    );
    assert.equal(requests.length, 0);
    const page = await library.request({
      action: 'search',
      kind: 'footprints',
      query: ' fixture ',
      offset: 102,
    });
    assert.deepEqual(requests[0].body, { keyword: 'fixture', currentPage: 2, pageSize: 100 });
    assert.equal(page.total, 250);
    assert.equal(page.entries.length, 98);
    assert.equal(page.nextOffset, 200);
    assert.equal(page.entries[0].id, 'JLCPCB:C2002');
    assert.equal(page.entries[0].manufacturer, 'Fixture Devices');
    assert.equal(page.entries[0].package, 'SMD-2');
    assert.doesNotMatch(JSON.stringify(page), /signed-url/);
    assert.deepEqual(await library.request({ action: 'search', kind: 'symbols', query: 'zero' }), {
      entries: [],
      total: 0,
      nextOffset: null,
      libraries: ['JLCPCB'],
    });
    await library.request({ action: 'search', kind: 'symbols', query: code });
    assert.ok(requests.every((request) => request.url === catalogUrl));
    const symbol = await library.request({ action: 'detail', kind: 'symbols', id });
    assert.equal(symbol.footprint, id);
    assert.equal(symbol.units, 1);
    assert.equal(symbol.warning, undefined);
    assert.deepEqual(symbol.attribution, {
      source: 'JLCEDA/EasyEDA Official Library',
      homepages: ['https://lceda.cn/', 'https://easyeda.com'],
      notice,
    });
    const properties = children(symbol.symbol, 'property');
    assert.deepEqual(properties.map((field) => val(field)), [
      'Reference',
      'Value',
      'Footprint',
      'Description',
      'license',
    ]);
    const license = properties.at(-1)!;
    assert.equal(val(license, 2), notice);
    assert.equal(val(child(child(license, 'effects')!, 'hide')), 'yes');
    const detail = await library.request({ action: 'detail', kind: 'footprints', id });
    const footprint = detail.footprint as SExpr;
    assert.equal(val(footprint), code);
    assert.deepEqual(
      children(footprint, 'pad').map((pad) => child(pad, 'at')),
      [
        ['at', '-1.016', '0', '0'],
        ['at', '1.016', '0', '90'],
      ],
    );
    assert.deepEqual(child(children(footprint, 'pad')[0], 'solder_mask_margin'), [
      'solder_mask_margin',
      '0.0508',
    ]);
    assert.deepEqual(child(children(footprint, 'pad')[0], 'size'), ['size', '0.762025', '1.27']);
    assert.deepEqual(child(children(footprint, 'fp_arc')[0], 'mid'), ['mid', '1.27', '0']);
    assert.deepEqual(detail.models, []);
    assert.equal(requests.filter((request) => request.url === cadUrl).length, 1);
    assert.equal(
      requests.filter((request) => (request.body as { keyword?: string })?.keyword === code).length,
      1,
    );
    const unit = children(symbol.symbol, 'symbol')[1];
    assert.deepEqual(
      children(unit, 'pin').map((pin) => child(pin, 'at')),
      [
        ['at', '-5.08', '0', '0'],
        ['at', '5.08', '0', '180'],
      ],
    );
  } finally {
    library.close();
  }
});

test('EasyEDA silkscreen arcs retain geometry around whitespace and source identifiers', async () => {
  const { fetcher, cad } = fixture();
  const shapes = cad.result.packageDetail.dataStr.shape;
  const path = ' M4001.25 3001.75 A0.5 0.5 0 0 0 4001.75 3001.25 ';
  shapes.push(`ARC~0.6~3~S$164~${path}~ ~corner~0`);
  const library = createJlcpcbLibrary({ fetcher });
  try {
    const detail = await library.request({ action: 'detail', kind: 'footprints', id });
    const arc = children(detail.footprint, 'fp_arc')[1];
    assert.deepEqual(child(arc, 'start'), ['start', '0.3175', '0.4445']);
    assert.deepEqual(child(arc, 'mid'), ['mid', '0.407303', '0.407303']);
    assert.deepEqual(child(arc, 'end'), ['end', '0.4445', '0.3175']);
    assert.deepEqual(child(arc, 'layer'), ['layer', '"F.SilkS"']);
    shapes[shapes.length - 1] = `ARC~0.6~10~S$164~${path}~ ~corner~0`;
    await assert.rejects(
      library.request({ action: 'detail', kind: 'footprints', id: 'JLCPCB:C1000' }),
      /Footprint graphics cannot have electrical nets/,
    );
  } finally {
    library.close();
  }
});

test('EasyEDA footprint document regions with source identifiers leave manufacturing geometry intact', async () => {
  const { fetcher, cad } = fixture();
  const shapes = cad.result.packageDetail.dataStr.shape;
  const path = 'M 3999 2999 L 4001 2999 L 4001 3001 L 3999 3001 Z';
  shapes.push(`SOLIDREGION~12~S$194~${path}~solid~outline~~~~0`);
  const library = createJlcpcbLibrary({ fetcher });
  try {
    const detail = await library.request({ action: 'detail', kind: 'footprints', id });
    assert.deepEqual(detail.pads, ['1', '2']);
    assert.deepEqual(children(detail.footprint, 'fp_poly'), []);
    shapes[shapes.length - 1] = `SOLIDREGION~1~S$194~${path}~solid~outline~~~~0`;
    await assert.rejects(
      library.request({ action: 'detail', kind: 'footprints', id: 'JLCPCB:C1000' }),
      /Unsupported footprint layer/,
    );
  } finally {
    library.close();
  }
});

test('EasyEDA dense custom pads retain every vertex within the shared limit', async () => {
  const { fetcher, cad } = fixture();
  const shapes = cad.result.packageDetail.dataStr.shape;
  const contour = (count: number) =>
    Array.from({ length: count }, (_, index) => {
      const angle = (2 * Math.PI * index) / count;
      return [(4000 + 4 * Math.cos(angle)).toFixed(6), (3000 + 3 * Math.sin(angle)).toFixed(6)];
    });
  const pad = (vertices: string[][]) =>
    `PAD~POLYGON~4000~3000~6~8~1~~2~0~${[...vertices, vertices[0]].flat().join(' ')}~90~p2~0~~Y~0`;
  const vertices = contour(122);
  shapes[1] = pad(vertices);
  const library = createJlcpcbLibrary({ fetcher });
  try {
    const detail = await library.request({ action: 'detail', kind: 'footprints', id });
    const copper = children(detail.footprint, 'pad')[1];
    assert.equal(val(copper, 3), 'custom');
    const polygon = child(child(copper, 'primitives')!, 'gr_poly')!;
    const mm = (value: number) => String(Number((value * 0.254).toFixed(6)));
    assert.deepEqual(
      children(child(polygon, 'pts')!, 'xy'),
      vertices.map(([x, y]) => ['xy', mm(3000 - Number(y)), mm(Number(x) - 4000)]),
    );
    shapes[1] = pad(contour(129));
    await assert.rejects(
      library.request({ action: 'detail', kind: 'footprints', id: 'JLCPCB:C1000' }),
      /3–128 vertices/,
    );
  } finally {
    library.close();
  }
});

test('EasyEDA footprints retain multi-contour glyph strokes in long labels', async () => {
  const { fetcher, cad } = fixture();
  const shapes = cad.result.packageDetail.dataStr.shape;
  const label = (length: number) => {
    const glyph = Array.from({ length: 40 }, (_, contour) => {
      const x = 4000 + contour;
      const segments = Array.from({ length }, (_, i) => `V ${3001 + i / 10}`);
      return [`M ${x} 3000`, ...segments].join(' ');
    }).join(' ');
    return `TEXT~L~4000~3000~0.8~0~none~3~~8~Non-soldered~${glyph}~~label~0`;
  };
  shapes.push(label(14));
  const library = createJlcpcbLibrary({ fetcher });
  try {
    const detail = await library.request({ action: 'detail', kind: 'footprints', id });
    const glyphs = children(detail.footprint, 'fp_line').slice(1);
    assert.equal(glyphs.length, 560);
    assert.deepEqual(child(glyphs[0], 'start'), ['start', '0', '0']);
    assert.deepEqual(child(glyphs.at(-1)!, 'end'), ['end', '9.906', '0.5842']);
    shapes[shapes.length - 1] = label(40);
    await assert.rejects(
      library.request({ action: 'detail', kind: 'footprints', id: 'JLCPCB:C1000' }),
      /Footprint text has too many glyph points/,
    );
  } finally {
    library.close();
  }
});

test('EasyEDA symbol identity follows the verified supplier part number', async () => {
  const { fetcher, cad } = fixture();
  const head = cad.result.dataStr.head;
  head.uuid = 'c'.repeat(32);
  head.c_para['Supplier Part'] = 'C123457';
  const library = createJlcpcbLibrary({ fetcher });
  try {
    const request = { action: 'detail', kind: 'symbols', id };
    await assert.rejects(library.request(request), /Unsupported library document/);
    head.c_para['Supplier Part'] = code;
    assert.equal((await library.request(request)).footprintPreview, '2d');
    assert.equal((await library.request({ ...request, kind: 'footprints' })).id, id);
  } finally {
    library.close();
  }
});

test('EasyEDA symbols keep exact native circles and approximate closed ellipses', async () => {
  const { fetcher, cad } = fixture();
  cad.result.dataStr.shape.push(
    'E~10~0~27.5~15~#880000~1~0~none~ellipse~0',
    'E~10~0~5~5~#880000~1~0~none~circle~0',
    'R~0~-5~1~1~20~10~#880000~1~0~NONE~rectangle~0',
  );
  const library = createJlcpcbLibrary({ fetcher });
  try {
    const detail = await library.request({ action: 'detail', kind: 'symbols', id });
    const [body] = children(detail.symbol, 'symbol');
    assert.deepEqual(child(child(body, 'circle')!, 'radius'), ['radius', '1.27']);
    const corners = children(body, 'arc');
    assert.equal(corners.length, 4);
    assert.ok(corners.every((arc) => val(child(child(arc, 'fill')!, 'type')) === 'none'));
    const outline = child(child(body, 'polyline')!, 'pts')!;
    const vertices = children(outline, 'xy');
    assert.deepEqual(vertices[0], ['xy', '6.985', '0']);
    assert.deepEqual(vertices.at(-1), vertices[0]);
    assert.ok(vertices.length > 4 && vertices.length <= 513);
    for (let index = 1; index < vertices.length; index++) {
      const x = (Number(vertices[index - 1][1]) + Number(vertices[index][1])) / 2;
      const y = (Number(vertices[index - 1][2]) + Number(vertices[index][2])) / 2;
      assert.ok(Math.abs(1 - Math.hypot(x / 6.985, y / 3.81)) * 6.985 <= 0.001);
    }
  } finally {
    library.close();
  }
});

test('EasyEDA symbols preserve filled rounded rectangular outlines', async () => {
  const { fetcher, cad } = fixture();
  cad.result.dataStr.shape.push('R~-40~0~2~2~81~40~#880000~1~0~#FFFFFF~body~0');
  const library = createJlcpcbLibrary({ fetcher });
  try {
    const detail = await library.request({ action: 'detail', kind: 'symbols', id });
    const [body] = children(detail.symbol, 'symbol');
    const graphic = child(body, 'polyline')!;
    assert.deepEqual(child(graphic, 'fill'), ['fill', ['type', 'background']]);
    const vertices = children(child(graphic, 'pts')!, 'xy');
    assert.deepEqual(vertices[0], ['xy', '7.366', '0']);
    assert.deepEqual(vertices.at(-1), vertices[0]);
    const topRightEnd = vertices.findIndex((node) => node.join() === 'xy,7.874,-0.508');
    assert.ok(topRightEnd > 1);
    for (let i = 1; i <= topRightEnd; i++) {
      const x = (Number(vertices[i - 1][1]) + Number(vertices[i][1])) / 2 - 7.366;
      const y = (Number(vertices[i - 1][2]) + Number(vertices[i][2])) / 2 + 0.508;
      assert.ok(Math.abs(0.508 - Math.hypot(x, y)) <= 0.001);
    }
  } finally {
    library.close();
  }
});

test('EasyEDA relay symbols preserve filled near-circular arcs and omit empty arcs', async () => {
  const { fetcher, cad } = fixture();
  const shapes = cad.result.dataStr.shape;
  shapes.push(
    'A~M 21 5 A 1 1 0 1 0 21 5~~#880000~1~0~none~empty~0',
    'A~M 21 35 A 1 1 0 1 0 21 35.002~~#880000~1~0~none~contact~0',
    'A~M 51 35 A 1 1 0 1 0 51 35.002~~#880000~1~0~#880000~connected~0',
  );
  const library = createJlcpcbLibrary({ fetcher });
  try {
    const detail = await library.request({ action: 'detail', kind: 'symbols', id });
    const [body] = children(detail.symbol, 'symbol');
    const openArcs = children(body, 'arc');
    assert.equal(openArcs.length, 1);
    assert.deepEqual(child(openArcs[0], 'end'), ['end', '2.794', '-8.890508']);
    const filled = child(body, 'polyline')!;
    assert.deepEqual(child(filled, 'fill'), ['fill', ['type', 'outline']]);
    const vertices = children(child(filled, 'pts')!, 'xy');
    assert.deepEqual(vertices[0], ['xy', '10.414', '-8.89']);
    assert.deepEqual(vertices.at(-2), ['xy', '10.414', '-8.890508']);
    assert.deepEqual(vertices.at(-1), vertices[0]);
    assert.ok(vertices.length > 30 && vertices.length <= 512);
    shapes.push('A~M 0 0 A 1 1 0 1 0 0 1~~#880000~1~0~#880000~wideChord~0');
    await assert.rejects(
      library.request({ action: 'detail', kind: 'symbols', id: 'JLCPCB:C1000' }),
      /Filled symbol arcs must have a negligible closing chord/,
    );
  } finally {
    library.close();
  }
});

test('EasyEDA dashed and dotted symbol strokes survive native conversion and rendering', async () => {
  const { fetcher, cad } = fixture();
  cad.result.dataStr.shape.push(
    'PL~-10 30 -10 -40~#880000~1~1~none~dashed~0',
    'PL~10 30 10 -40~#880000~1~2~none~dotted~0',
  );
  const library = createJlcpcbLibrary({ fetcher });
  try {
    const detail = await library.request({ action: 'detail', kind: 'symbols', id });
    const [body] = children(detail.symbol, 'symbol');
    assert.deepEqual(
      children(body, 'polyline').map((line) => child(child(line, 'stroke')!, 'type')),
      [
        ['type', 'dash'],
        ['type', 'dot'],
      ],
    );
    const markup = renderToStaticMarkup(createElement(SymbolGraphic, { library: detail.symbol }));
    assert.match(markup, /<polyline [^>]+stroke-dasharray="1.5 1"/);
    assert.match(markup, /<polyline [^>]+stroke-dasharray="0.2 0.8"/);
  } finally {
    library.close();
  }
});

test('EasyEDA symbols retain mixed pin label visibility and numeric label sizes', async () => {
  const { fetcher, cad } = fixture();
  const shapes = cad.result.dataStr.shape;
  shapes[1] = shapes[1]
    .replace('^^1~0~0~0~PIN2~', '^^0~0~0~0~PIN2~')
    .replace('^^1~0~0~0~2~', '^^0~0~0~0~2~');
  shapes.push('T~L~10~3~0~#880000~Times New Roman~10~ ~ ~~comment~Signal~1~start~label~0');
  const library = createJlcpcbLibrary({ fetcher });
  try {
    const detail = await library.request({ action: 'detail', kind: 'symbols', id });
    const [body, unit] = children(detail.symbol, 'symbol');
    const fontSize = (node: SExpr) => child(child(child(node, 'effects')!, 'font')!, 'size');
    assert.deepEqual(fontSize(child(body, 'text')!), ['size', '2.54', '2.54']);
    const hiddenPin = children(unit, 'pin')[1];
    const name = child(hiddenPin, 'name')!,
      number = child(hiddenPin, 'number')!;
    assert.equal(val(name), 'PIN2');
    assert.equal(val(number), '2');
    assert.deepEqual(fontSize(name), ['size', '0', '0']);
    assert.deepEqual(fontSize(number), ['size', '0', '0']);
    const preview = renderToStaticMarkup(createElement(SymbolGraphic, { library: detail.symbol }));
    assert.match(preview, />PIN1<\/text>/);
    assert.match(preview, />1<\/text>/);
    assert.doesNotMatch(preview, />PIN2<\/text>/);
    assert.match(preview, />2<\/text>/, 'Visible component pins show their assigned numbers.');
    const withoutNumbers = renderToStaticMarkup(
      createElement(SymbolGraphic, { library: detail.symbol, showPinNumbers: false }),
    );
    assert.match(withoutNumbers, />PIN1<\/text>/);
    assert.doesNotMatch(withoutNumbers, />(PIN2|1|2)<\/text>/);
    assert.deepEqual(
      fontSize(number),
      ['size', '0', '0'],
      'Viewing leaves the native size intact.',
    );
  } finally {
    library.close();
  }
});

test('EasyEDA repeated physical terminals retain each anchor and share the package net', async () => {
  const { fetcher, cad } = fixture();
  const shapes = cad.result.dataStr.shape;
  const repeated = pin('1', '50', '-10', '0');
  shapes.push(repeated);
  cad.result.packageDetail.dataStr.shape.push('PAD~RECT~4012~3000~3~5~1~~1~0~~0~p3~0~~Y~0');
  const library = createJlcpcbLibrary({ fetcher });
  try {
    const { symbol } = await library.request({ action: 'detail', kind: 'symbols', id });
    const footprint = await library.request({ action: 'detail', kind: 'footprints', id });
    const circuit = emptyCircuit();
    circuit.libraries[id] = symbol;
    const part = createLibraryPart(circuit, symbol, 0, 0);
    circuit.parts.push(part);
    const anchors = pinPositions(part, symbol);
    assert.deepEqual(anchors, [
      { x: -5.08, y: 0 },
      { x: 5.08, y: 0 },
      { x: 10.16, y: 0 },
    ]);
    circuit.labels.push({ ...anchors[0], id: uid(), text: 'SHIELD' });
    circuit.wires.push({ id: uid(), a: anchors[1], b: anchors[2] });
    const restored = parseCircuit(serializeCircuit(circuit));
    assert.deepEqual(pinPositions(restored.parts[0], restored.libraries[id]), anchors);
    const { board } = updatePCBFromSchematic(restored, undefined, new Map([[id, footprint]]));
    assert.equal(board.nets[0].name, 'SHIELD');
    assert.deepEqual(
      board.footprints[0].pads.map(({ number, netId }) => [number, netId]),
      [
        ['1', board.nets[0].id],
        ['2', board.nets[0].id],
        ['1', board.nets[0].id],
      ],
    );

    shapes[shapes.length - 1] = repeated.replace('PIN1', 'OTHER');
    await assert.rejects(
      library.request({ action: 'detail', kind: 'symbols', id: 'JLCPCB:C1000' }),
      /conflicting names or electrical types/,
    );
  } finally {
    library.close();
  }
});

test('EasyEDA official subparts load as distinct units of the same native footprint', async () => {
  const source = document();
  const { head, shape } = source.result.dataStr;
  const parameters = { ...head.c_para, name: 'Fixture-123' };
  const subparts = [2, 1].map((unit) => {
    const uuid = (unit === 1 ? 'c' : 'd').repeat(32);
    return {
      uuid,
      dataStr: {
        head: {
          uuid,
          docType: '6',
          editorVersion: head.editorVersion,
          x: unit === 1 ? 10 : 20,
          y: 0,
          puuid: footprintUuid,
          c_para: { ...parameters, pre: `U?.${unit}` },
        },
        shape: [shape[unit - 1], shape[2]],
      },
    };
  });
  const { fetcher } = fixture(() =>
    Response.json({
      ...source,
      result: {
        ...source.result,
        dataStr: { ...source.result.dataStr, head: { ...head, c_para: parameters } },
        subparts,
      },
    }),
  );
  const library = createJlcpcbLibrary({ fetcher });
  try {
    const request = { action: 'detail', kind: 'symbols', id };
    subparts[0].dataStr.head.puuid = 'e'.repeat(32);
    await assert.rejects(library.request(request), /Symbol subpart identity or unit number/);
    subparts[0].dataStr.head.puuid = footprintUuid;
    shape.push(pin('3', '-10', '10', '180'));
    await assert.rejects(library.request(request), /parent symbol drawing has pins missing/);
    shape.pop();
    const detail = await library.request(request);
    const footprint = await library.request({ ...request, kind: 'footprints' });
    assert.equal(detail.units, 2);
    assert.deepEqual(
      children(detail.symbol, 'symbol').map((unit) =>
        children(unit, 'pin').map((pin) => val(child(pin, 'number'))),
      ),
      [['1'], ['2']],
    );
    const circuit = emptyCircuit();
    circuit.libraries[id] = detail.symbol;
    for (const index of [1, 2]) {
      const part = createLibraryPart(circuit, detail.symbol, index * 25.4, 0, index);
      circuit.parts.push(part);
      const [anchor] = pinPositions(part, detail.symbol);
      circuit.labels.push({ ...anchor, id: uid(), text: index === 1 ? 'IN' : 'OUT' });
    }
    const restored = parseCircuit(serializeCircuit(circuit));
    assert.deepEqual(
      restored.parts.map(({ ref, unit }) => [ref, unit]),
      [
        ['U1', 1],
        ['U1', 2],
      ],
    );
    const { board } = updatePCBFromSchematic(restored, undefined, new Map([[id, footprint]]));
    assert.equal(board.footprints.length, 1);
    assert.deepEqual(
      board.footprints[0].pads.map((pad) => board.nets.find((net) => net.id === pad.netId)?.name),
      ['IN', 'OUT'],
    );
  } finally {
    library.close();
  }
});

test('EasyEDA symbol paths retain filled outlines, subpaths and pin anchors', async () => {
  const { fetcher, cad } = fixture();
  cad.result.dataStr.shape.push(
    'PT~M 5 -6 L -5 0 L 5 7 Z ~#880000~1~0~#880000~body~0',
    'PT~M 0 0 q 5 10 10 0 m 3 0 h 4~#880000~1~0~none~marks~0',
  );
  const library = createJlcpcbLibrary({ fetcher });
  try {
    const detail = await library.request({ action: 'detail', kind: 'symbols', id });
    const [body, unit] = children(detail.symbol, 'symbol');
    const [triangle, curve, line] = children(body, 'polyline');
    assert.deepEqual(child(triangle, 'fill'), ['fill', ['type', 'outline']]);
    assert.deepEqual(child(triangle, 'pts'), [
      'pts',
      ['xy', '-1.27', '1.524'],
      ['xy', '-3.81', '0'],
      ['xy', '-1.27', '-1.778'],
      ['xy', '-1.27', '1.524'],
    ]);
    assert.ok(children(child(curve, 'pts')!, 'xy').some((node) => node[2] === '-1.27'));
    assert.deepEqual(child(line, 'pts'), ['pts', ['xy', '0.762', '0'], ['xy', '1.778', '0']]);
    assert.deepEqual(
      children(unit, 'pin').map((node) => child(node, 'at')),
      [
        ['at', '-5.08', '0', '0'],
        ['at', '5.08', '0', '180'],
      ],
    );
  } finally {
    library.close();
  }
});

test('EasyEDA compound filled symbol paths leave the independent footprint available', async () => {
  const { fetcher, cad } = fixture();
  cad.result.dataStr.shape.push('PT~M0 0 H8 V8 H0 Z M2 2 H6 V6 H2 Z~#880000~1~0~#880000~ring');
  const library = createJlcpcbLibrary({ fetcher });
  try {
    await assert.rejects(
      library.request({ action: 'detail', id, kind: 'symbols' }),
      /Filled symbol paths require one closed contour/,
    );
    const detail = await library.request({ action: 'detail', id, kind: 'footprints' });
    assert.deepEqual(detail.pads, ['1', '2']);
  } finally {
    library.close();
  }
});

test('EasyEDA pin paths use the connection dot at either axis endpoint', async () => {
  const { fetcher, cad } = fixture();
  cad.result.dataStr.shape[0] = pin('1', '-10', '10', '180')
    .replace('~1~-10~0~180', '~1~0~0~180')
    .replace('M -10 0 h10', 'M 0 0 h -10');
  cad.result.dataStr.shape[1] = pin('2', '30', '-10', '90').replace('M 30 0 h-10', 'M 30 10 v -10');
  const library = createJlcpcbLibrary({ fetcher });
  try {
    const detail = await library.request({ action: 'detail', kind: 'symbols', id });
    const unit = children(detail.symbol, 'symbol')[1];
    const pins = children(unit, 'pin');
    assert.deepEqual(
      pins.map((node) => child(node, 'at')),
      [
        ['at', '-5.08', '0', '0'],
        ['at', '5.08', '0', '270'],
      ],
    );
    assert.deepEqual(
      pins.map((node) => child(node, 'length')),
      [
        ['length', '2.54'],
        ['length', '2.54'],
      ],
    );
  } finally {
    library.close();
  }
});

test('EasyEDA clock pins retain the native marker, connection anchor and length', async () => {
  const { fetcher, cad } = fixture();
  const shapes = cad.result.dataStr.shape;
  shapes[0] = shapes[0].replace('^^0~M 0 0', '^^1~M 0 3 L 3 0 L 0 -3');
  const library = createJlcpcbLibrary({ fetcher });
  try {
    const detail = await library.request({ action: 'detail', kind: 'symbols', id });
    const pin = children(children(detail.symbol, 'symbol')[1], 'pin')[0];
    assert.equal(pin[2], 'clock');
    assert.deepEqual(child(pin, 'at'), ['at', '-5.08', '0', '0']);
    assert.deepEqual(child(pin, 'length'), ['length', '2.54']);
    assert.equal(val(child(pin, 'number')), '1');
    const markup = renderToStaticMarkup(createElement(SymbolGraphic, { library: detail.symbol }));
    assert.match(markup, /M 2\.54 -0\.7 l 0\.9 0\.7 l -0\.9 0\.7/);
    shapes[0] = shapes[0].replace('L 3 0', 'L -3 0');
    await assert.rejects(
      library.request({ action: 'detail', kind: 'symbols', id: 'JLCPCB:C1000' }),
      /Unsupported clock pin marker/,
    );
  } finally {
    library.close();
  }
});

test('JLCPCB category browsing applies verified parents and children and shares its tree between library kinds', async () => {
  const { fetcher, requests } = fixture();
  const library = createJlcpcbLibrary({ fetcher });
  try {
    const all = { action: 'search', kind: 'symbols' };
    const unfilteredFirst = await library.request(all);
    const unfilteredSecond = await library.request({
      ...all,
      offset: unfilteredFirst.nextOffset,
    });
    assert.equal(unfilteredFirst.entries.length, 100);
    assert.equal(unfilteredSecond.entries.length, 100);
    assert.equal(unfilteredFirst.total, 250);
    assert.equal(unfilteredFirst.entries[0].id, 'JLCPCB:C1000');
    assert.equal(unfilteredSecond.entries[0].id, 'JLCPCB:C2000');
    assert.deepEqual(await library.request({ action: 'categories', kind: 'symbols' }), {
      categories,
    });
    assert.deepEqual(await library.request({ action: 'categories', kind: 'footprints' }), {
      categories,
    });
    const root = await library.request({ action: 'search', kind: 'symbols', category: '9' });
    const leaf = { action: 'search', kind: 'footprints', category: '71', query: 'LDO' };
    const firstPage = await library.request({ ...leaf, offset: 96 });
    const secondPage = await library.request({ ...leaf, offset: firstPage.nextOffset });
    const lastPage = await library.request({ ...leaf, offset: 248 });
    assert.equal(root.entries.length, 100);
    assert.equal(firstPage.entries.length, 4);
    assert.equal(firstPage.nextOffset, 100);
    assert.equal(secondPage.entries[0].id, 'JLCPCB:C2000');
    assert.equal(lastPage.entries.length, 2);
    assert.equal(lastPage.nextOffset, null);
    await assert.rejects(
      library.request({ action: 'search', kind: 'symbols', category: '72' }),
      /available JLCPCB category/,
    );
    assert.deepEqual(
      requests.filter((request) => request.url === catalogUrl).map((request) => request.body),
      [
        { keyword: '', currentPage: 1, pageSize: 100 },
        { keyword: '', currentPage: 2, pageSize: 100 },
        { searchType: 1, pageSize: 0 },
        { keyword: '', currentPage: 1, pageSize: 100, firstSortName: 'Power Management (PMIC)' },
        ...[1, 2, 3].map((currentPage) => ({
          keyword: 'LDO',
          currentPage,
          pageSize: 100,
          firstSortName: 'Power Management (PMIC)',
          secondSortName: 'Voltage Regulators',
        })),
      ],
    );
  } finally {
    library.close();
  }
});

test('JLCPCB bare and explicit package searches find declared matches beyond the first raw batch', async () => {
  const fetcher: typeof fetch = async (url, options) => {
    assert.equal(String(url), catalogUrl);
    const body = JSON.parse(String(options?.body));
    const chip = body.keyword === '0603';
    assert.deepEqual(body, {
      keyword: chip ? '0603' : 'smd2',
      currentPage: 1,
      pageSize: 100,
    });
    return Response.json({
      code: 200,
      data: {
        componentPageInfo: {
          total: 21,
          pageNum: 1,
          pageSize: 100,
          list: [
            ...Array.from({ length: 20 }, (_, index) => ({
              ...row,
              componentCode: 'C' + (999 + index),
              componentModelEn: (chip ? '0603' : 'SMD2') + '-Other',
              componentSpecificationEn: chip ? '0201 (0603 Metric)' : 'SMD-4',
            })),
            { ...row, componentSpecificationEn: chip ? '0603' : 'SMD-2' },
          ],
        },
      },
    });
  };
  const library = createJlcpcbLibrary({ fetcher });
  try {
    for (const query of ['package:smd2', 'smd2', '0603']) {
      const result = await library.request({ action: 'search', kind: 'symbols', query, scanLimit: 16 });
      assert.deepEqual(result.entries.map((entry: { id: string }) => entry.id), [id], query);
      assert.equal(result.total, 21);
      assert.equal(result.nextOffset, null);
    }
  } finally {
    library.close();
  }
});

test('JLCPCB keeps metadata paging independent of CAD and omits known absent packages', async () => {
  const { fetcher, requests } = fixture((part) =>
    part === 'C1000' ? Response.json({ success: false, code: 404 }) : undefined,
  );
  const library = createJlcpcbLibrary({ fetcher });
  const search = { action: 'search', kind: 'symbols' };
  try {
    const first = await library.request(search);
    assert.equal(first.entries.length, 100);
    assert.equal(first.nextOffset, 100);
    assert.equal(requests.length, 1);
    const id = first.entries[0].id;
    await assert.rejects(
      library.request({ action: 'detail', kind: 'symbols', id }),
      /No EasyEDA CAD data/,
    );
    const refreshed = await library.request(search);
    assert.equal(refreshed.entries.length, 99);
    assert.equal(refreshed.nextOffset, 100);
    assert.ok(!refreshed.entries.some((entry: { id: string }) => entry.id === id));
    assert.equal(requests.length, 2);
  } finally {
    library.close();
  }
});

test('An EasyEDA 403 stops CAD immediately while JLCPCB metadata stays available', async () => {
  let blocked = 'catalog';
  let attempts = 0;
  const { fetcher } = fixture();
  const library = createJlcpcbLibrary({
    fetcher: async (url: RequestInfo | URL, init?: RequestInit) => {
      const endpoint = String(url) === catalogUrl ? 'catalog' : 'cad';
      if (endpoint === 'cad') attempts++;
      if (endpoint === blocked) {
        if (endpoint === 'cad') blocked = '';
        return new Response(null, { status: 403 });
      }
      return fetcher(url, init);
    },
  });
  const search = { action: 'search', kind: 'symbols', query: code };
  try {
    await assert.rejects(library.request(search), /JLCPCB denied the request \(HTTP 403\)/);
    blocked = 'cad';
    const page = await library.request(search);
    assert.equal(page.entries[0].id, id);
    const preview = { action: 'detail', kind: 'symbols', id };
    const first = library.request(preview);
    const joined = library.request({ ...preview, kind: 'footprints' });
    await Promise.all([first, joined].map((read) =>
      assert.rejects(read, /EasyEDA CAD denied the request \(HTTP 403\).*Retry in 60 seconds/),
    ));
    assert.deepEqual(await library.request(search), page);
    await assert.rejects(library.request(preview), /paused \(HTTP 403\)/);
    assert.equal(attempts, 1);
  } finally {
    library.close();
  }
});

test('JLCPCB gives a selected preview the next CAD slot before queued row checks', async (t) => {
  let now = 10_000;
  t.mock.method(performance, 'now', () => now);
  const active = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const order: string[] = [];
  const { fetcher } = fixture();
  const library = createJlcpcbLibrary({
    fetcher: async (url, init) => {
      const code = /products\/(C\d+)\/components$/.exec(String(url))?.[1];
      if (code) {
        order.push(code);
        now += 1_000;
        if (order.length === 1) {
          active.resolve();
          await release.promise;
        }
      }
      return fetcher(url, init);
    },
  });
  try {
    await library.request({ action: 'search', kind: 'symbols', query: '' });
    const signal = new AbortController().signal;
    const first = library.assetStatus('JLCPCB:C1000', signal);
    await active.promise;
    const queued = library.assetStatus('JLCPCB:C1001', signal);
    const preview = library.request({ action: 'detail', kind: 'symbols', id: 'JLCPCB:C1002' });
    release.resolve();
    await Promise.all([first, queued, preview]);
    assert.deepEqual(order, ['C1000', 'C1002', 'C1001']);
    await library.assetStatus('JLCPCB:C1002', signal);
    assert.equal(order.length, 3);
  } finally {
    release.resolve();
    library.close();
  }
});

test('A selected EasyEDA preview keeps the active drawing when the catalog page is cancelled', async (t) => {
  let now = 10_000;
  t.mock.method(performance, 'now', () => now);
  const { fetcher } = fixture();
  const started = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const transfers: AbortSignal[] = [];
  const library = createLibraryService({
    jlcpcbFetcher: async (url, init) => {
      if (String(url) === cadUrl) {
        transfers.push(init!.signal!);
        started.resolve();
        await release.promise;
        now += 1_000;
      }
      return fetcher(url, init);
    },
  });
  const control = new AbortController();
  try {
    const browse = library.request({
      action: 'search', kind: 'symbols', library: 'JLCPCB', query: code,
      includeAssetStatus: true, signal: control.signal,
    });
    await started.promise;
    const preview = library.request({ action: 'detail', kind: 'symbols', id });
    const stopped = assert.rejects(browse, /Page cancelled/);
    control.abort(new Error('Page cancelled'));
    await new Promise<void>((resolve) => setImmediate(resolve));
    const aborted = transfers[0].aborted;
    release.resolve();
    await stopped;
    assert.equal((await preview).id, id);
    assert.equal(aborted, false);
    assert.equal(transfers.length, 1);
    assert.equal((await library.request({ action: 'detail', kind: 'footprints', id })).id, id);
    assert.equal(transfers.length, 1);
  } finally {
    release.resolve();
    library.close();
  }
});

test('EasyEDA stops a shared transfer only after both previews leave and can retry the same ID', async (t) => {
  let now = 10_000;
  t.mock.method(performance, 'now', () => now);
  const { fetcher } = fixture();
  const started = Promise.withResolvers<AbortSignal>();
  let count = 0;
  const library = createJlcpcbLibrary({
    fetcher: async (url, init) => {
      if (String(url) === cadUrl && ++count === 1) {
        const signal = init!.signal!;
        started.resolve(signal);
        return new Promise<Response>((_, reject) =>
          signal.addEventListener('abort', () => reject(signal.reason), { once: true }),
        );
      }
      return fetcher(url, init);
    },
  });
  const symbol = new AbortController();
  const footprint = new AbortController();
  const request = { action: 'detail', kind: 'symbols', id };
  try {
    const first = library.request({ ...request, signal: symbol.signal });
    const transfer = await started.promise;
    const second = library.request({ ...request, kind: 'footprints', signal: footprint.signal });
    symbol.abort();
    await assert.rejects(first, /cancelled/);
    assert.equal(transfer.aborted, false);
    footprint.abort();
    await assert.rejects(second, /cancelled/);
    assert.equal(transfer.aborted, true);
    now += 1_000;
    assert.equal((await library.request(request)).id, id);
    assert.equal(count, 2);
  } finally {
    library.close();
  }
});

test('An EasyEDA drawing joined from a status check survives later scans until its original expiry', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1_000_000 });
  let now = 10_000;
  t.mock.method(performance, 'now', () => now);
  const { fetcher, requests } = fixture(() => {
    now += 1_000;
    return undefined;
  });
  const library = createJlcpcbLibrary({ fetcher });
  const read = (kind: string) => library.request({ action: 'detail', id, kind });
  const cadReads = () => requests.filter(({ url }) => url === cadUrl).length;
  try {
    await library.assetStatus(id, new AbortController().signal);
    (await read('symbols')).symbol.length = 0;
    await library.request({ action: 'search', kind: 'symbols', query: 'other' });
    for (let i = 0; i < 20; i++)
      await library.assetStatus('JLCPCB:C' + (1000 + i), new AbortController().signal);
    t.mock.timers.tick(299_000);
    assert.ok((await read('symbols')).symbol.length);
    assert.equal((await read('footprints')).id, id);
    assert.equal(cadReads(), 1);
    t.mock.timers.tick(1_001);
    await read('symbols');
    assert.equal(cadReads(), 2);
  } finally {
    library.close();
  }
});

test('JLCPCB leaves unchecked rows selectable when recent CAD reads fill the optional budget', async (t) => {
  let now = 10_000;
  t.mock.method(performance, 'now', () => now);
  const { fetcher, requests } = fixture(() => {
    now += 1_000;
    return undefined;
  });
  const service = createLibraryService({ jlcpcbFetcher: fetcher });
  const browse = {
    action: 'search', kind: 'symbols', library: 'JLCPCB', includeAssetStatus: true,
  };
  const view = (id: string) => service.request({ action: 'detail', kind: 'symbols', id });
  const transfers = () => requests.filter(({ url }) => url.startsWith('https://easyeda.com/')).length;
  try {
    const first = await service.request(browse);
    assert.equal(first.nextOffset, 16);
    assert.equal(transfers(), 4);
    assert.equal(first.entries.filter((entry: LibraryEntry) => entry.footprintPreview).length, 4);
    const second = await service.request({ ...browse, offset: first.nextOffset });
    assert.equal(second.nextOffset, 32);
    assert.equal(second.entries.length, 16);
    assert.ok(second.entries.every((entry: LibraryEntry) => entry.footprintPreview === undefined));
    assert.equal(transfers(), 4);
    const selected = second.entries[1].id;
    assert.equal((await view(selected)).id, selected);
    const again = await service.request({ ...browse, offset: 16 });
    assert.equal(again.entries[1].footprintPreview, '2d');
    assert.equal(transfers(), 5);
    const required = await service.request({ ...browse, query: code, requireFootprint: true });
    assert.equal(required.entries[0].footprintPreview, '2d');
    assert.equal(transfers(), 6);
    for (const verified of [5, 9, 13, 16]) {
      now += 60_000;
      const resumed = await service.request({ ...browse, offset: 16 });
      assert.equal(
        resumed.entries.filter((entry: LibraryEntry) => entry.footprintPreview === '2d').length,
        verified,
      );
      assert.equal(transfers(), 5 + verified);
    }
  } finally {
    service.close();
  }
});

test('A queued EasyEDA check respects the optional budget after yielding to a selection', async (t) => {
  let now = 10_000;
  t.mock.method(performance, 'now', () => now);
  for (const join of ['none', 'preview', 'filter']) {
    const third = Promise.withResolvers<void>();
    const fourth = Promise.withResolvers<void>();
    const releaseThird = Promise.withResolvers<void>();
    const releaseFourth = Promise.withResolvers<void>();
    const order: string[] = [];
    const { fetcher } = fixture();
    const library = createJlcpcbLibrary({
      fetcher: async (url, init) => {
        const part = /products\/(C\d+)\/components$/.exec(String(url))?.[1];
        if (part) {
          order.push(part);
          now += 1_000;
          if (part === 'C1002') {
            third.resolve();
            await releaseThird.promise;
          } else if (part === 'C1004') {
            fourth.resolve();
            await releaseFourth.promise;
          }
        }
        return fetcher(url, init);
      },
    });
    const read = (part: string, checking = false) => library.request(
      { action: 'detail', kind: 'symbols', id: 'JLCPCB:' + part }, { checking },
    );
    try {
      await library.request({ action: 'search', kind: 'symbols', query: '' });
      await read('C1000');
      await read('C1001');
      const active = read('C1002');
      await third.promise;
      const queued = library.assetStatus('JLCPCB:C1003', new AbortController().signal, true);
      await new Promise<void>((resolve) => setImmediate(resolve));
      const selected = read('C1004');
      releaseThird.resolve();
      await fourth.promise;
      const joined = join === 'none' ? undefined : read('C1003', join === 'filter');
      await new Promise<void>((resolve) => setImmediate(resolve));
      releaseFourth.resolve();
      const [, preview, status, needed] = await Promise.all([active, selected, queued, joined]);
      assert.equal(preview.id, 'JLCPCB:C1004');
      assert.deepEqual(order.slice(0, 4), ['C1000', 'C1001', 'C1002', 'C1004']);
      if (join === 'none') {
        assert.equal(status, undefined);
        assert.equal(order.length, 4);
        assert.equal((await read('C1003')).id, 'JLCPCB:C1003');
      } else {
        assert.equal(needed.id, 'JLCPCB:C1003');
        if (join === 'preview') assert.equal(status, '2d');
      }
      assert.deepEqual(order.slice(4), ['C1003']);
    } finally {
      releaseThird.resolve();
      releaseFourth.resolve();
      library.close();
    }
  }
});

test('JLCPCB pin count scans preserve a viewed part even during a subsequent CAD pause', async (t) => {
  let now = 10_000;
  t.mock.method(performance, 'now', () => now);
  let paused = false;
  const { fetcher, requests } = fixture(() => {
    now += 1_000;
    if (paused) return new Response(null, { status: 429 });
  });
  const service = createLibraryService({ jlcpcbFetcher: fetcher });
  const view = (id: string) => service.request({ action: 'detail', kind: 'symbols', id });
  try {
    await view(id);
    for (let offset = 0; offset < 20; offset += 4) {
      const page = await service.request({
        action: 'search', kind: 'symbols', library: 'JLCPCB', terminalCount: 2, offset,
      });
      assert.equal(page.entries.length, 4);
    }
    paused = true;
    await assert.rejects(view('JLCPCB:C1050'), /429/);
    assert.equal((await view(id)).id, id);
    assert.equal(requests.filter(({ url }) => url === cadUrl).length, 1);
  } finally {
    service.close();
  }
});

test('JLCPCB streams a page tail while waiting for the next storefront page', async (t) => {
  let now = 10_000;
  t.mock.method(performance, 'now', () => now);
  const second = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const { fetcher } = fixture(() => {
    now += 1_000;
    return undefined;
  });
  const library = createLibraryService({
    jlcpcbFetcher: async (url, init) => {
      if (String(url) === catalogUrl && JSON.parse(String(init?.body)).currentPage === 2) {
        second.resolve();
        await release.promise;
      }
      return fetcher(url, init);
    },
  });
  try {
    const rows = new Set<string>();
    const cursors: number[] = [];
    const page = library.request({
      action: 'search', kind: 'symbols', library: 'JLCPCB', offset: 98, includeAssetStatus: true,
      onEntry: (entry) => rows.add(entry.id),
      onCatalog: ({ nextOffset }) => cursors.push(nextOffset),
    });
    await second.promise;
    const initial = [...rows];
    assert.deepEqual(cursors, []);
    release.resolve();
    const result = await page;
    assert.deepEqual(initial, ['JLCPCB:C1098', 'JLCPCB:C1099']);
    assert.equal(result.nextOffset, 114);
    assert.equal(rows.size, 16);
    assert.deepEqual([...rows], result.entries.map((entry: LibraryEntry) => entry.id));
    assert.deepEqual(cursors, [114]);
  } finally {
    release.resolve();
    library.close();
  }
});

test('A waiting EasyEDA status check gets its own transfer deadline when the drawing slot opens', async (t) => {
  let now = 10_000;
  t.mock.method(performance, 'now', () => now);
  const deadlines: AbortController[] = [];
  t.mock.method(AbortSignal, 'timeout', () => {
    const control = new AbortController();
    deadlines.push(control);
    return control.signal;
  });
  const { fetcher } = fixture();
  const release = Promise.withResolvers<void>();
  const active = Promise.withResolvers<void>();
  const library = createJlcpcbLibrary({
    fetcher: async (url, init) => {
      if (String(url).includes('/C1000/')) {
        active.resolve();
        await release.promise;
        now += 13_000;
      }
      if (String(url).includes('/C1001/')) {
        now += 9_000;
        for (const deadline of deadlines.slice(0, 2))
          deadline.abort(new DOMException('Expired', 'TimeoutError'));
      }
      return fetcher(url, init);
    },
  });
  try {
    await library.request({ action: 'search', kind: 'symbols' });
    deadlines.length = 0;
    const signal = new AbortController().signal;
    const first = library.assetStatus('JLCPCB:C1000', signal);
    await active.promise;
    const second = library.assetStatus('JLCPCB:C1001', signal);
    release.resolve();
    assert.deepEqual(await Promise.all([first, second]), ['2d', '2d']);
  } finally {
    release.resolve();
    library.close();
  }
});

test('JLCPCB spaces concurrent CAD reads and skips cancelled reads waiting for a slot', async () => {
  const startTimes: number[] = [];
  const { fetcher } = fixture(() => {
    startTimes.push(performance.now());
    return undefined;
  });
  const library = createJlcpcbLibrary({ fetcher });
  try {
    await library.request({ action: 'search', kind: 'symbols', query: '' });
    const first = library.request({ action: 'detail', kind: 'symbols', id: 'JLCPCB:C1000' });
    const linked = library.request({ action: 'detail', kind: 'footprints', id: 'JLCPCB:C1000' });
    const second = library.request({ action: 'detail', kind: 'symbols', id: 'JLCPCB:C1001' });
    const control = new AbortController();
    const cancelled = assert.rejects(
      library.request({
        action: 'detail',
        kind: 'symbols',
        id: 'JLCPCB:C1002',
        signal: control.signal,
      }),
      /cancelled or timed out/,
    );
    control.abort();
    const [a, b, packageDetail] = await Promise.all([first, second, linked, cancelled]);
    assert.equal(a.id, 'JLCPCB:C1000');
    assert.equal(b.id, 'JLCPCB:C1001');
    assert.equal(packageDetail.id, a.id);
    assert.equal(startTimes.length, 2);
    assert.ok(startTimes[1] - startTimes[0] >= 990);
  } finally {
    library.close();
  }
});

test('Repeated EasyEDA denials back off and early refreshes leave the deadline unchanged', async (t) => {
  let now = 10_000;
  t.mock.method(performance, 'now', () => now);
  let blocked = true;
  let cadReads = 0;
  const { fetcher } = fixture(() => {
    cadReads++;
    if (blocked) return new Response(null, { status: 403 });
  });
  const library = createJlcpcbLibrary({ fetcher });
  const preview = { action: 'detail', kind: 'symbols', id };
  try {
    await assert.rejects(library.request(preview), /Retry in 60 seconds/);
    const deadline = now + 60_000;
    for (const seconds of [54, 30, 1]) {
      now = deadline - seconds * 1000;
      await assert.rejects(library.request(preview), new RegExp(`Retry in ${seconds} second`));
    }
    assert.equal(cadReads, 1);
    const search = await library.request({ action: 'search', kind: 'symbols', query: code });
    assert.equal(search.entries[0].id, id);
    assert.equal(search.entries[0].footprintPreview, undefined);
    now = deadline;
    assert.equal(await library.assetStatus(id, new AbortController().signal, true), undefined);
    assert.equal(cadReads, 1, 'Optional checks must not probe after a denial.');
    await assert.rejects(library.request(preview), /Retry in 120 seconds/);
    assert.equal(cadReads, 2);
    now += 120_000;
    await assert.rejects(library.request(preview), /Retry in 240 seconds/);
    now += 240_000;
    await assert.rejects(library.request(preview), /Retry in 300 seconds/);
    now += 300_000;
    blocked = false;
    assert.equal((await library.request(preview)).id, id);
    assert.equal(cadReads, 5);
    now += 2_000;
    blocked = true;
    await assert.rejects(
      library.request({ ...preview, id: 'JLCPCB:C1000' }),
      /Retry in 60 seconds/,
    );
    assert.equal(cadReads, 6);
  } finally {
    library.close();
  }
});

test('EasyEDA explicit retry follows Retry-After seconds and HTTP dates', async (t) => {
  const wallTime = Date.UTC(2026, 10, 18, 8);
  let now = 0;
  t.mock.method(performance, 'now', () => now);
  t.mock.method(Date, 'now', () => wallTime + now);
  for (const [status, header] of [
    [403, '15'],
    [429, new Date(wallTime + 15_000).toUTCString()],
  ] as const) {
    now = 0;
    let cadReads = 0;
    const { fetcher } = fixture(() => {
      if (++cadReads === 1)
        return new Response(null, { status, headers: { 'Retry-After': header } });
    });
    const library = createJlcpcbLibrary({ fetcher });
    const preview = { action: 'detail', kind: 'symbols', id };
    try {
      await assert.rejects(
        library.request(preview),
        new RegExp(`HTTP ${status}.*Retry in 15 seconds`),
      );
      now = 4000;
      await assert.rejects(library.request(preview), /Retry in 11 seconds/);
      assert.equal(cadReads, 1);
      now = 15_000;
      assert.equal((await library.request(preview)).id, id);
      assert.equal(cadReads, 2);
    } finally {
      library.close();
    }
  }
});

test('An ignored STEP range stops at the verified prefix for known lengths only', async () => {
  const signal = new AbortController().signal;
  const prefix = 'ISO-10303-21;'.padEnd(100);
  const bytes = new TextEncoder();
  const options = { headers: { Range: 'bytes=0-99' } };
  let cancelled = false;
  const stream = new ReadableStream({
    start(reader) {
      reader.enqueue(bytes.encode(prefix.slice(0, 7)));
      reader.enqueue(bytes.encode(prefix.slice(7) + 'unneeded'));
    },
    cancel() { cancelled = true; },
  });
  const result = await readCatalogBytes(
    'EasyEDA STEP',
    async () => new Response(stream, { headers: { 'Content-Length': '1048576' } }),
    'https://modules.easyeda.com/example', options, 1048576, signal,
  );
  assert.equal(result.toString(), prefix);
  assert.equal(cancelled, true);
  await assert.rejects(readCatalogBytes(
    'EasyEDA STEP',
    async () => new Response(prefix.slice(0, 20), { headers: { 'Content-Length': '1048576' } }),
    'https://modules.easyeda.com/example', options, 1048576, signal,
  ), /incomplete partial/);
  const full = prefix + 'full geometry';
  for (const [request, headers] of [
    [{}, { 'Content-Length': String(full.length) }], [options, {}],
  ] as const) {
    const result = await readCatalogBytes(
      'EasyEDA STEP', async () => new Response(full, { headers }),
      'https://modules.easyeda.com/example', request, 1048576, signal,
    );
    assert.equal(result.toString(), full);
  }
});

test('STEP status reads enforce the requested prefix and never accept a partial model for preview', async () => {
  const signal = new AbortController().signal;
  const header = 'ISO-10303-21;'.padEnd(100);
  for (const [range, body] of [
    ['bytes 1-100/900', header],
    ['bytes 0-99/33554433', header],
    ['bytes 0-99/800', header.slice(0, 60)],
    ['bytes 0-99/800', header + 'extra'],
    ['bytes 0-49/800', header.slice(0, 50)],
  ]) {
    await assert.rejects(
      readCatalogBytes(
        'EasyEDA STEP',
        async () => new Response(body, { status: 206, headers: { 'Content-Range': range } }),
        'https://modules.easyeda.com/example',
        { headers: { Range: 'bytes=0-99' } },
        32 * 1024 * 1024,
        signal,
      ),
      /partial response|size limit/,
    );
  }
  const library = createJlcpcbLibrary({
    fetcher: async (_, options) => {
      assert.equal(new Headers(options?.headers).has('Range'), false);
      return new Response(header, { status: 206, headers: { 'Content-Range': 'bytes 0-99/800' } });
    },
  });
  try {
    await assert.rejects(library.modelBytes('JLCPCB:' + 'd'.repeat(32) + '.step', signal), /partial response/);
  } finally {
    library.close();
  }
});

test('EasyEDA spaces background reads more cautiously after a denial, then returns to normal', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let now = 0;
  t.mock.method(performance, 'now', () => now);
  const started: number[] = [];
  const { fetcher } = fixture(() => {
    started.push(now);
    if (started.length === 1)
      return new Response(null, { status: 429, headers: { 'Retry-After': '4' } });
  });
  const library = createJlcpcbLibrary({ fetcher });
  const signal = new AbortController().signal;
  try {
    await library.request({ action: 'search', kind: 'symbols', query: '' });
    await assert.rejects(library.assetStatus('JLCPCB:C1000', signal), /HTTP 429/);
    now = 4000;
    await library.assetStatus('JLCPCB:C1000', signal);
    now = 5000;
    const pending = library.assetStatus('JLCPCB:C1001', signal);
    await new Promise<void>((resolve) => setImmediate(resolve));
    assert.deepEqual(started, [0, 4000]);
    now = 6000;
    t.mock.timers.tick(1000);
    await pending;
    now = 65_000;
    await library.assetStatus('JLCPCB:C1002', signal);
    now += 1000;
    await library.assetStatus('JLCPCB:C1003', signal);
    assert.deepEqual(started, [0, 4000, 6000, 65_000, 66_000]);
  } finally {
    library.close();
  }
});

test('EasyEDA cooldown preserves JLCPCB price matches and the scroll cursor without replaying denied CAD', async (t) => {
  let now = 100_000;
  t.mock.method(performance, 'now', () => now);
  const reads: string[] = [];
  const { fetcher } = fixture((part) => {
    reads.push(part);
    if (reads.length === 1)
      return new Response(null, { status: 403, headers: { 'Retry-After': '20' } });
  });
  const service = createLibraryService({
    jlcpcbFetcher: async (url, init) => {
      if (String(url) !== catalogUrl) return fetcher(url, init);
      const list = Array.from({ length: 60 }, (_, i) => ({
        ...row,
        componentCode: 'C' + (1037 + i),
        stockCount: 6,
        componentPrices: [{ startNumber: 1, productPrice: 0.1 }],
      }));
      return Response.json({ code: 200, data: {
        componentPageInfo: { total: list.length, pageNum: 1, pageSize: 100, list },
      } });
    },
  });
  const search = {
    action: 'search', kind: 'symbols', library: 'JLCPCB', requirePrice: true, requireStock: true,
  };
  try {
    const page = await service.request(search);
    assert.equal(page.entries.length, 32);
    assert.equal(page.nextOffset, 32);
    assert.equal(page.entries[0].hasPrice, true);
    assert.equal(page.entries[0].footprintPreview, undefined);
    const next = await service.request({ ...search, offset: page.nextOffset });
    assert.equal(next.entries.length, 28);
    assert.equal(next.nextOffset, null);
    const selected = { action: 'detail', kind: 'symbols', id: 'JLCPCB:C1037' };
    await assert.rejects(service.request(selected), /requests are paused.*Retry in 20 seconds/);
    assert.deepEqual(reads, ['C1037']);
    now += 20_000;
    assert.equal((await service.request(selected)).id, selected.id);
    assert.deepEqual(reads, ['C1037', 'C1037']);
  } finally {
    service.close();
  }
});

test('An offline CAD host stops optional work, retains the JLCPCB cursor and allows retry', async (t) => {
  let now = 10_000;
  t.mock.method(performance, 'now', () => now);
  const { fetcher } = fixture();
  let offline = true;
  const attempts: string[] = [];
  const service = createLibraryService({
    jlcpcbFetcher: async (url, init) => {
      if (String(url) !== catalogUrl) {
        attempts.push(String(url));
        now += 1_000;
        if (offline) throw new Error('net::ERR_INTERNET_DISCONNECTED');
      }
      return fetcher(url, init);
    },
  });
  const input = {
    action: 'search', kind: 'symbols', library: 'JLCPCB', includeAssetStatus: true,
  };
  try {
    const page = await service.request(input);
    assert.equal(page.entries.length, 16);
    assert.equal(page.nextOffset, 16);
    assert.ok(page.entries.every((entry: LibraryEntry) => entry.footprintPreview === undefined));
    assert.equal(attempts.length, 1);
    const required = { ...input, requireFootprint: true };
    await assert.rejects(service.request(required), /JLCPCB:C1000.*DISCONNECTED/);
    offline = false;
    const retry = await service.request(required);
    assert.equal(retry.entries[0].id, page.entries[0].id);
    assert.equal(retry.entries[0].footprintPreview, '2d');
  } finally {
    service.close();
  }
});

test('A CAD deadline preserves the JLCPCB storefront and leaves required drawings retryable', async (t) => {
  let now = 10_000;
  t.mock.method(performance, 'now', () => now);
  let deadline: AbortController;
  t.mock.method(AbortSignal, 'timeout', () => {
    deadline = new AbortController();
    return deadline.signal;
  });
  let offline = true;
  const { fetcher, requests } = fixture(() => {
    now += 1_000;
    if (offline) deadline.abort(new DOMException('Expired', 'TimeoutError'));
    return undefined;
  });
  const service = createLibraryService({ jlcpcbFetcher: fetcher });
  const input = {
    action: 'search', kind: 'symbols', library: 'JLCPCB', query: code, includeAssetStatus: true,
  };
  try {
    const result = await service.request(input);
    assert.equal(result.entries[0].id, id);
    assert.equal(result.entries[0].footprintPreview, undefined);
    const required = { ...input, requireFootprint: true };
    await assert.rejects(service.request(required), /JLCPCB:C123456.*timed out/);
    offline = false;
    const retry = await service.request(required);
    assert.equal(retry.entries[0].footprintPreview, '2d');
    assert.equal(requests.filter(({ url }) => url === catalogUrl).length, 1);
  } finally {
    service.close();
  }
});

test('JLCPCB keeps verified rows on a CAD pause and retries required drawings at the same cursor', async (t) => {
  let now = 10_000;
  t.mock.method(performance, 'now', () => now);
  let denied = true;
  let stepDenied = true;
  const cadReads: string[] = [];
  const stepReads: string[] = [];
  const models = new Map([
    ['C3046', 'd'.repeat(32)],
    ['C3047', 'e'.repeat(32)],
    ['C3049', 'f'.repeat(32)],
  ]);
  const { fetcher } = fixture((part) => {
    cadReads.push(part);
    now += 1_000;
    if (part === 'C3048') return new Response(null, { status: 404 });
    if (part === 'C3049' && denied)
      return new Response(null, { status: 403, headers: { 'Retry-After': '3' } });
    const uuid = models.get(part);
    if (uuid) {
      const withModel = document();
      withModel.result.lcsc.number = part;
      withModel.result.dataStr.head.c_para['Supplier Part'] = part;
      withModel.result.packageDetail.dataStr.shape.push(
        'SVGNODE~' +
          JSON.stringify({
            layerid: '19',
            attrs: {
              c_etype: 'outline3D',
              uuid,
              c_origin: '3998, 3003',
              c_rotation: '10, -15, 90',
              z: '2.5',
              transform: 'scale(1) translate(0, 0)',
            },
          }),
      );
      return Response.json(withModel);
    }
  });
  const libraries = createLibraryService({
    jlcpcbFetcher: async (url, options) => {
      const step = /^https:\/\/modules\.easyeda\.com\/qAxj6KHrDKw4blvCG8QJPs7Y\/([a-f0-9]{32})$/.exec(
        String(url),
      )?.[1];
      if (!step) return fetcher(url, options);
      assert.equal(new Headers(options?.headers).get('Range'), 'bytes=0-99');
      stepReads.push(step);
      if (step === models.get('C3047')) return new Response(null, { status: 404 });
      if (step === models.get('C3049') && stepDenied) return new Response(null, { status: 429 });
      if (step === models.get('C3046'))
        return new Response('ISO-10303-21;'.padEnd(100), {
          status: 206,
          headers: { 'Content-Range': 'bytes 0-99/1840000' },
        });
      return new Response('ISO-10303-21;\nEND-ISO-10303-21;\n');
    },
  });
  try {
    const browse = {
      action: 'search',
      kind: 'symbols',
      library: 'JLCPCB',
      offset: 245,
    };
    await libraries.request(browse);
    assert.deepEqual(cadReads, []);
    assert.deepEqual(stepReads, []);
    // Keep an older verified row in this five-row window. The next four
    // checks can reach the denial without consuming a foreground slot.
    await libraries.request({ action: 'detail', kind: 'symbols', id: 'JLCPCB:C3045' });
    now += 60_000;
    const progress: Array<{ completed: number; total: number }> = [];
    const checkedBrowse = { ...browse, includeAssetStatus: true };
    const partial = await libraries.request({
      ...checkedBrowse,
      onProgress: (update) => progress.push(update),
    });
    assert.deepEqual(
      partial.entries.map((entry: { footprintPreview?: string }) => entry.footprintPreview),
      ['2d', '2d-and-3d', '2d', 'unavailable', undefined],
    );
    assert.equal(partial.nextOffset, null);
    assert.deepEqual(
      progress,
      [0, 1, 2, 3, 4].map((completed) => ({ completed, total: 5 })),
    );
    assert.deepEqual(cadReads, ['C3045', 'C3046', 'C3047', 'C3048', 'C3049']);
    assert.deepEqual(stepReads, [models.get('C3046'), models.get('C3047')]);
    assert.deepEqual(await libraries.request(checkedBrowse), partial);
    for (const filter of [{ requireFootprint: true }, { requireModel: true }]) {
      await assert.rejects(
        libraries.request({ ...checkedBrowse, ...filter }),
        /JLCPCB:C3049.*EasyEDA CAD requests are paused \(HTTP 403\).*Retry in 3 seconds/,
      );
    }
    assert.equal(cadReads.length, 5);
    const preview = await libraries.request({
      action: 'detail',
      kind: 'symbols',
      id: 'JLCPCB:C3046',
    });
    assert.equal(preview.footprintPreview, '2d-and-3d');
    assert.equal(cadReads.length, 5);

    denied = false;
    now += 3_000;
    assert.deepEqual(await libraries.request(checkedBrowse), partial);
    assert.equal(cadReads.length, 5, 'The optional budget still applies after the CAD pause.');
    await assert.rejects(
      libraries.request({ ...checkedBrowse, requireModel: true }),
      /JLCPCB:C3049.*EasyEDA STEP.*429/,
    );
    await assert.rejects(
      libraries.request({ ...checkedBrowse, requireModel: true }),
      /JLCPCB:C3049.*EasyEDA STEP.*429/,
    );
    assert.equal(stepReads.length, 3, 'A drawing check cannot replay a rate-limited STEP request.');
    assert.equal(cadReads.length, 6);
    assert.equal(cadReads.at(-1), 'C3049');
    stepDenied = false;
    now += 60_000;
    const page = await libraries.request(checkedBrowse);
    assert.deepEqual(
      page.entries.map((entry: { footprintPreview?: string }) => entry.footprintPreview),
      ['2d', '2d-and-3d', '2d', 'unavailable', '2d-and-3d'],
    );
    assert.deepEqual(await libraries.request(checkedBrowse), page);
    const withoutStep = await libraries.request({
      action: 'detail',
      kind: 'symbols',
      id: 'JLCPCB:C3047',
    });
    assert.equal(withoutStep.footprintPreview, '2d', 'A missing STEP stays missing on selection');
    assert.equal(cadReads.length, 6);
    assert.deepEqual(stepReads, [...models.values(), models.get('C3049')]);
  } finally {
    libraries.close();
  }
});

test('unsupported manufacturing geometry and mismatched linked CAD remain retryable', async () => {
  const { fetcher, cad } = fixture();
  const library = createJlcpcbLibrary({ fetcher });
  const packageDocument = cad.result.packageDetail.dataStr;
  try {
    packageDocument.shape.push('SOLIDREGION~5~~M 0 0 L 1 0 R 0 1 Z~solid');
    const symbol = await library.request({ action: 'detail', kind: 'symbols', id });
    assert.match(symbol.warning, /Unsupported SVG path command/);
    assert.equal(symbol.footprintPreview, 'unavailable');
    assert.equal(symbol.footprint, id);
    await assert.rejects(
      library.request({ action: 'detail', kind: 'footprints', id }),
      (error) =>
        error instanceof LibraryAssetUnavailable &&
        /Unsupported SVG path command/.test(error.message),
    );
    packageDocument.shape.pop();
    packageDocument.shape.push(
      'PAD~POLYGON~4010~3004~4~6~11~~1~1~4007 3002 4013 3006 4013 3002 4007 3006~90~p3~0~~Y~0~~~4010,3004',
    );
    await assert.rejects(
      library.request({ action: 'detail', kind: 'footprints', id }),
      /custom pad polygon must be simple and non-self-intersecting/i,
    );
    packageDocument.shape.pop();
    packageDocument.shape.push('PAD~RECT~4010~3004~4~6~11~~1~1~~90~p3~0~~Y~0~~~4010,3002');
    await assert.rejects(
      library.request({ action: 'detail', kind: 'footprints', id }),
      /drill must be smaller than and stay inside its copper pad/,
    );
    packageDocument.shape.pop();
    packageDocument.shape.push('PAD~RECT~4010~3004~4~6~11~~1~1~~0~p3~3~4010 3004 4010.6 3004.8~Y');
    await assert.rejects(
      library.request({ action: 'detail', kind: 'footprints', id }),
      /slot must follow one of the pad axes/,
    );
    packageDocument.shape.pop();
    packageDocument.shape.push(
      'PAD~OVAL~4010~3004~3~6~11~~2~1~~0~badMount~5~4011 3002.5 4011 3005.5~N',
    );
    await assert.rejects(
      library.request({ action: 'detail', kind: 'footprints', id }),
      /A non-plated hole must fit its mask opening/,
    );
    packageDocument.shape.pop();
    packageDocument.shape.push('SOLIDREGION~5~~M 0 0 H 10 V 10 H 0 Z M 2 2 H 4 V 4 H 2 Z~solid');
    await assert.rejects(
      library.request({ action: 'detail', kind: 'footprints', id }),
      /Nested filled contours are unsupported/,
    );
    packageDocument.shape.pop();
    packageDocument.shape.push('SOLIDREGION~5~~M 0 0 L 2 2 L 2 0 L 0 3 Z~solid');
    await assert.rejects(
      library.request({ action: 'detail', kind: 'footprints', id }),
      /Filled region edges must not cross or touch/,
    );
    packageDocument.shape.pop();
    packageDocument.head.uuid = 'c'.repeat(32);
    await assert.rejects(
      library.request({ action: 'detail', kind: 'footprints', id }),
      /Unsupported library document/,
    );
    packageDocument.head.uuid = footprintUuid;
    const detail = await library.request({ action: 'detail', kind: 'footprints', id });
    assert.equal(detail.id, id);
  } finally {
    library.close();
  }
});

test('EasyEDA slots retain their tool centreline when the redundant centre differs slightly', async () => {
  const { fetcher, cad } = fixture();
  const shapes = cad.result.packageDetail.dataStr.shape;
  const slot =
    'PAD~RECT~3957.085~3000~11.4173~11.4173~11~~1~3.3465~~0~slot~7.0276~3956.9227 3000 3957.2573 3000~Y~0~0~0.2~';
  shapes[0] = slot + '3957.085,3000';
  const library = createJlcpcbLibrary({ fetcher });
  try {
    const detail = await library.request({ action: 'detail', kind: 'footprints', id });
    const pad = children(detail.footprint, 'pad')[0];
    assert.deepEqual(child(pad, 'at'), ['at', '-10.89914', '0', '0']);
    assert.deepEqual(child(pad, 'drill'), [
      'drill',
      'oval',
      '1.78501',
      '1.700022',
      ['offset', '-0.00127', '0'],
    ]);
    shapes[0] = slot + '3957.08,3000';
    await assert.rejects(
      library.request({ action: 'detail', kind: 'footprints', id: 'JLCPCB:C1000' }),
      /Slot length, centre and endpoints disagree/,
    );
  } finally {
    library.close();
  }
});

function addPreviewModel(cad: ReturnType<typeof document>, uuid: string) {
  cad.result.packageDetail.dataStr.shape.push(
    'SVGNODE~' +
      JSON.stringify({
        layerid: '19',
        attrs: {
          c_etype: 'outline3D',
          uuid,
          c_origin: '3998, 3003',
          c_rotation: '10, -15, 90',
          z: '2.5',
          transform: 'scale(1) translate(0, 0)',
        },
      }),
  );
}

test('a refused STEP download cannot trigger an automatic probe while the user is waiting', async (t) => {
  let now = 1_000;
  t.mock.method(performance, 'now', () => now);
  for (const [status, seconds] of [[403, 0], [403, 4], [429, 0], [429, 6]]) {
    const { fetcher, cad } = fixture();
    const uuid = 'd'.repeat(32);
    const reference = 'JLCPCB:' + uuid + '.step';
    addPreviewModel(cad, uuid);
    const denied = Promise.withResolvers<Response>();
    let reads = 0;
    const library = createJlcpcbLibrary({
      fetcher: async (url, options) => {
        if (!String(url).startsWith('https://modules.easyeda.com/')) return fetcher(url, options);
        assert.equal(new Headers(options?.headers).get('Range'), null);
        return ++reads === 1 ? denied.promise : new Response('ISO-10303-21;\nDATA;');
      },
    });
    const signal = AbortSignal.timeout(2_000);
    try {
      await library.request({ action: 'detail', kind: 'symbols', id });
      now += 1_000;
      const download = library.modelBytes(reference, signal);
      const waiting = library.assetStatus(id, signal, true);
      denied.resolve(new Response(null, {
        status, headers: seconds ? { 'Retry-After': String(seconds) } : {},
      }));
      await assert.rejects(download, new RegExp(`EasyEDA STEP.*${status}`));
      if (seconds || status === 429) {
        await assert.rejects(waiting, /STEP requests are paused/);
        now += 1_000 * (seconds || 60) - 1;
        await assert.rejects(library.modelBytes(reference, signal), /STEP requests are paused/);
        now++;
      } else {
        assert.equal(await waiting, undefined);
        assert.equal(await library.assetStatus(id, signal, true), undefined);
      }
      assert.equal(reads, 1);
      await library.modelBytes(reference, signal);
      assert.equal(await library.assetStatus(id, signal, true), '2d-and-3d');
      assert.equal(reads, 2);
    } finally {
      library.close();
    }
  }
});

test('a newly selected symbol can open its model before an optional STEP probe starts', async () => {
  for (const optional of [true, false]) {
    const { fetcher, cad } = fixture();
    const uuid = 'd'.repeat(32);
    addPreviewModel(cad, uuid);
    const requests: string[] = [];
    const library = createJlcpcbLibrary({
      fetcher: async (url, options) => {
        if (!String(url).startsWith('https://modules.easyeda.com/')) return fetcher(url, options);
        requests.push(new Headers(options?.headers).get('Range') || 'full');
        return new Response('ISO-10303-21;\nDATA;');
      },
    });
    const signal = AbortSignal.timeout(2_000);
    try {
      await library.request({ action: 'detail', kind: 'symbols', id });
      const status = library.assetStatus(id, signal, optional);
      await new Promise<void>((resolve) => setImmediate(resolve));
      if (optional) await library.modelBytes('JLCPCB:' + uuid + '.step', signal);
      assert.equal(await status, '2d-and-3d');
      assert.deepEqual(requests, optional ? ['full'] : ['bytes=0-99']);
    } finally {
      library.close();
    }
  }
});

test('Optional EasyEDA header checks yield to full STEP reads and reuse a verified header', async () => {
  for (const same of [true, false]) {
    const { fetcher, cad } = fixture();
    const uuid = 'd'.repeat(32);
    addPreviewModel(cad, uuid);
    const release = Promise.withResolvers<void>();
    let checks = 0;
    const library = createJlcpcbLibrary({
      fetcher: async (url, options) => {
        if (!String(url).startsWith('https://modules.easyeda.com/')) return fetcher(url, options);
        if (new Headers(options?.headers).get('Range')) checks++;
        else await release.promise;
        return new Response('ISO-10303-21;\nDATA;');
      },
    });
    const control = new AbortController();
    const reference = 'JLCPCB:' + (same ? uuid : 'e'.repeat(32)) + '.step';
    try {
      await library.request({ action: 'detail', kind: 'symbols', id });
      const download = library.modelBytes(reference, control.signal);
      const status = library.assetStatus(id, control.signal, true);
      await new Promise<void>((resolve) => setImmediate(resolve));
      const during = checks;
      release.resolve();
      await download;
      assert.equal(await status, '2d-and-3d');
      assert.equal(during, 0);
      assert.equal(checks, same ? 0 : 1);
    } finally {
      release.resolve();
      control.abort();
      library.close();
    }
  }
});

test('An encoded EasyEDA preview is private to the checked drawing and model index', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1_000_000 });
  let now = 10_000;
  t.mock.method(performance, 'now', () => now);
  const { fetcher, cad } = fixture(() => {
    now += 1_000;
    return undefined;
  });
  for (const uuid of ['d'.repeat(32), 'e'.repeat(32)]) addPreviewModel(cad, uuid);
  let downloads = 0;
  let parses = 0;
  let prepared = 0;
  const step = 'ISO-10303-21;\nEND-ISO-10303-21;\n';
  const service = createLibraryService({
    jlcpcbFetcher: async (url, options) => {
      if (!String(url).startsWith('https://modules.easyeda.com/')) return fetcher(url, options);
      downloads++;
      return new Response(step, { headers: { 'content-length': String(step.length) } });
    },
    stepParserPool: {
      prepare: () => { prepared++; return undefined; },
      run: async (_bytes, _signal, options) => {
        parses++;
        if (parses === 1) throw new Error('Conversion failed');
        if (!options?.responseModel) return { meshes: [] };
        return Buffer.from(JSON.stringify({ meshes: [parses], model: options.responseModel }));
      },
      close() {},
    },
  });
  const updates: unknown[] = [];
  const read = (index = 0, signal?: AbortSignal) =>
    service.modelResponse(id, index, signal, (value: unknown) => updates.push(value));
  try {
    await assert.rejects(read(), /Conversion failed/);
    const transfer = [{ completed: 0, total: step.length }, { completed: step.length, total: step.length }, undefined];
    assert.deepEqual(updates.splice(0), transfer);
    const first = await read();
    assert.deepEqual(updates.splice(0), transfer);
    const expected = Buffer.from(first);
    first.fill(0);
    assert.deepEqual(await read(), expected);
    await assert.rejects(read(0, AbortSignal.abort()), /cancelled/);
    assert.deepEqual(updates, [], 'Cached previews need no download.');
    assert.equal(prepared, 2);
    assert.equal(downloads, 2);
    assert.notDeepEqual(await read(1), expected);
    assert.equal(downloads, 3);
    assert.equal(parses, 3);
    await service.componentModelBytes(id, 0);
    assert.equal(downloads, 4);
    assert.equal(parses, 3);
    assert.deepEqual((await service.model(id, 0)).meshes, []);
    assert.equal(downloads, 5);
    assert.deepEqual(await read(), expected);
    t.mock.timers.tick(300_001);
    assert.notDeepEqual(await read(), expected);
    assert.equal(downloads, 6);
  } finally {
    service.close();
  }
  await assert.rejects(read(), /cancelled/);
});

test('Online previews bound encoded responses by recency and size across different drawings', async (t) => {
  let now = 10_000;
  t.mock.method(performance, 'now', () => now);
  const { fetcher, cad } = fixture(() => {
    now += 1_000;
    return undefined;
  });
  addPreviewModel(cad, 'd'.repeat(32));
  let parses = 0;
  let oversized = false;
  const service = createLibraryService({
    jlcpcbFetcher: async (url, options) => String(url).startsWith('https://modules.easyeda.com/')
      ? new Response('ISO-10303-21;\nDATA;')
      : fetcher(url, options),
    stepParserPool: {
      prepare: () => undefined,
      run: async () => {
        parses++;
        return oversized ? Buffer.alloc(4 * 1024 * 1024 + 1) : Buffer.from(String(parses));
      },
      close() {},
    },
  });
  const read = (part: number) => service.modelResponse('JLCPCB:C' + part, 0);
  try {
    await service.request({ action: 'search', kind: 'symbols', library: 'JLCPCB' });
    const first = await read(1000);
    for (const part of [1001, 1002, 1003]) await read(part);
    assert.deepEqual(await read(1000), first);
    await read(1004);
    assert.deepEqual(await read(1000), first);
    assert.equal(parses, 5);
    await read(1001);
    assert.equal(parses, 6);
    oversized = true;
    await read(1005);
    await read(1005);
    assert.equal(parses, 8);
    assert.deepEqual(await read(1000), first);
  } finally {
    service.close();
  }
});

test('JLCPCB opens supported STEP previews on demand and materializes portable references on use', async () => {
  const { fetcher, cad } = fixture();
  const [uuid, alternate] = ['d'.repeat(32), 'f'.repeat(32)];
  cad.result.packageDetail.dataStr.shape.push(
    ...[uuid, alternate].map(
      (modelId) =>
        'SVGNODE~' +
        JSON.stringify({
          layerid: '19',
          attrs: {
            c_etype: 'outline3D',
            uuid: modelId,
            c_origin: '3998, 3003',
            c_rotation: '10, -15, 90',
            z: '2.5',
            transform:
              modelId === uuid
                ? 'scale(1) translate(0, 0)'
                : 'scale(1.3703) translate(-1082.8257, -810.9708)',
          },
        }),
    ),
    'SVGNODE~' +
      JSON.stringify({
        layerid: '19',
        attrs: {
          c_etype: 'outline3D',
          uuid: 'e'.repeat(32),
          c_origin: '3998, 3003',
          c_rotation: '10, -15, 90',
          z: '2.5',
          transform: 'scale(-1) translate(0, 0)',
        },
      }),
  );
  const step = 'ISO-10303-21;\nEND-ISO-10303-21;\n';
  let modelReads = 0;
  let modelStatus = 200;
  const libraries = createLibraryService({
    jlcpcbFetcher: async (url, options) => {
      if (!String(url).startsWith('https://modules.easyeda.com/')) return fetcher(url, options);
      const asset = String(url).split('/').at(-1);
      assert.ok(asset === uuid || asset === alternate);
      assert.equal(url, `https://modules.easyeda.com/qAxj6KHrDKw4blvCG8QJPs7Y/${asset}`);
      assert.equal(options?.redirect, 'error');
      assert.equal(options?.credentials, 'omit');
      modelReads++;
      return modelStatus === 200 || asset === alternate
        ? new Response(step)
        : new Response(null, { status: modelStatus });
    },
    stepParserPool: {
      prepare: () => undefined,
      run: async (bytes: Buffer) => {
        assert.equal(bytes.toString(), step);
        return { meshes: [] };
      },
      close() {},
    },
  });
  const modelPath = '${KIPRJMOD}/models/' + 'e'.repeat(64) + '.step';
  let imports = 0;
  const store = {
    async importBytes(bytes: Buffer) {
      assert.equal(bytes.toString(), step);
      imports++;
      return { path: modelPath };
    },
  };
  try {
    await libraries.request({ action: 'search', library: 'JLCPCB', kind: 'footprints' });
    const detail = await libraries.request({ action: 'detail', kind: 'footprints', id });
    const symbol = await libraries.request({ action: 'detail', kind: 'symbols', id });
    assert.equal(symbol.footprintPreview, '2d-and-3d');
    assert.equal(detail.models.length, 2);
    const modelSearch = {
      action: 'search',
      library: 'JLCPCB',
      kind: 'footprints',
      query: code,
      requireModel: true,
    };
    const matches = await libraries.request({ ...modelSearch, terminalCount: detail.pads.length });
    assert.deepEqual(matches.entries.map(({ id }: { id: string }) => id), [id]);
    const excluded = await libraries.request({ ...modelSearch, terminalCount: detail.pads.length + 1 });
    assert.deepEqual(excluded.entries, []);
    assert.equal(modelReads, 0);
    const preview = await libraries.model(id, 1);
    assert.equal(preview.model.path, `JLCPCB:${alternate}.step`);
    assert.deepEqual(preview.model.offset, ['offset', ['xyz', '0.508', '-0.762', '0.635']]);
    assert.deepEqual(preview.model.rotate, ['rotate', ['xyz', '-10', '15', '-90']]);
    assert.equal(modelReads, 1);
    assert.equal(imports, 0);
    const prepared = await prepareLibraryPackage(
      libraries,
      store,
      id,
      new AbortController().signal,
    );
    assert.equal(prepared.models[0].path, modelPath);
    assert.equal(val(child(prepared.footprint, 'model')), modelPath);
    assert.equal(modelReads, 3);
    assert.equal(imports, 2);
    modelStatus = 503;
    await assert.rejects(libraries.model(id, 0), (error) => {
      assert.match((error as Error).message, /503/);
      return !(error instanceof LibraryAssetUnavailable);
    });
    modelStatus = 403;
    await assert.rejects(libraries.model(id, 0), (error) => {
      assert.match((error as Error).message, /EasyEDA STEP denied the request \(HTTP 403\)/);
      return !(error instanceof LibraryAssetUnavailable);
    });
    const deniedModel = await prepareLibraryPackage(
      libraries,
      store,
      id,
      new AbortController().signal,
    );
    assert.deepEqual(deniedModel.models, [{ ...preview.model, path: modelPath }]);
    assert.equal(children(deniedModel.footprint, 'pad').length, 2);
    assert.equal(deniedModel.projectAssets, true);
    modelStatus = 404;
    await assert.rejects(libraries.model(id, 0), LibraryAssetUnavailable);
    const packageOnly = await prepareLibraryPackage(
      libraries,
      store,
      id,
      new AbortController().signal,
    );
    assert.deepEqual(packageOnly.models, [{ ...preview.model, path: modelPath }]);
    const remaining = child(packageOnly.footprint, 'model');
    assert.ok(remaining);
    assert.deepEqual(child(remaining, 'offset'), preview.model.offset);
    assert.deepEqual(child(remaining, 'rotate'), preview.model.rotate);
    assert.equal(children(packageOnly.footprint, 'pad').length, 2);
  } finally {
    libraries.close();
  }
});

test('JLCPCB keyword searches can verify EasyEDA drawings without a package label', async () => {
  const { fetcher, catalogRow } = fixture();
  catalogRow.componentSpecificationEn = '';
  const service = createLibraryService({
    jlcpcbFetcher: (url, init) => {
      if (String(url) !== catalogUrl) return fetcher(url, init);
      return Promise.resolve(Response.json({
        code: 200,
        data: { componentPageInfo: { total: 1, pageNum: 1, pageSize: 100, list: [catalogRow] } },
      }));
    },
  });
  try {
    const request = { action: 'search', query: 'fixture', library: 'JLCPCB' };
    const symbols = await service.request({ ...request, kind: 'symbols', requireFootprint: true });
    assert.equal(symbols.entries[0].id, id);
    assert.equal(symbols.entries[0].footprintPreview, '2d');
    const footprints = await service.request({ ...request, kind: 'footprints', terminalCount: 2 });
    assert.equal(footprints.entries[0].id, id);
    const filtered = await service.request({ ...request, kind: 'symbols', query: 'package:SMD-2' });
    assert.deepEqual(filtered.entries, [], 'An explicit package filter still needs its metadata.');
  } finally {
    service.close();
  }
});

test('verified JLCPCB footprints are independent of symbol artwork and missing catalog package labels', async () => {
  const { fetcher, requests, cad, catalogRow } = fixture();
  catalogRow.componentSpecificationEn = '';
  cad.result.dataStr.shape.push('UNSUPPORTED_GRAPHIC~0');
  const library = createJlcpcbLibrary({ fetcher });
  try {
    const matches = await library.request({ action: 'search', kind: 'footprints', query: code });
    assert.deepEqual(
      matches.entries.map((entry: { id: string }) => entry.id),
      [id],
    );
    await assert.rejects(
      library.request({ action: 'detail', kind: 'symbols', id }),
      /Symbol unavailable: EasyEDA CAD: Unsupported symbol primitive/,
    );
    const detail = await library.request({ action: 'detail', kind: 'footprints', id });
    assert.deepEqual(detail.pads, ['1', '2']);
    assert.equal(requests.filter((request) => request.url === cadUrl).length, 1);
    const circuit = emptyCircuit();
    const part = createPart(circuit, 'R', 0, 0);
    circuit.parts.push(part);
    assert.equal(createPCBFootprint(detail, circuit, part.id, { x: 2, y: 3 }).pads.length, 2);
    const mismatched = structuredClone(detail);
    child(mismatched.footprint, 'pad')![1] = '"9"';
    assert.throws(
      () => createPCBFootprint(mismatched, circuit, part.id, { x: 2, y: 3 }),
      /has no pin 9/,
    );
  } finally {
    library.close();
  }
});

test('JLCPCB uses the authenticated Agent and GUI catalog and adopts a portable footprint in the originating undo', async (t) => {
  let now = 10_000;
  t.mock.method(performance, 'now', () => now);
  const { fetcher, requests, cad } = fixture(() => {
    // At one check per 15 s the oldest of four starts leaves the window
    // exactly as the next row is admitted. Exercise two complete batches.
    now += 15_000;
    return undefined;
  });
  const symbolDocument = cad.result.dataStr;
  symbolDocument.head.editorVersion = '6.3.0.5';
  symbolDocument.shape.push('A~M -5 0 A 5 4 0 0 1 5 0~~#800~1~0~none');
  const packageShapes = cad.result.packageDetail.dataStr.shape;
  for (const i of [0, 1]) {
    const fields = packageShapes[i].split('~');
    fields[17] = '-5';
    if (i === 1) {
      fields[6] = '2';
      fields[11] = '31.25';
    }
    packageShapes[i] = fields.join('~');
  }
  packageShapes.push(
    'SOLIDREGION~5~~M 3995 2999 L 3997 2999 L 3998 3000 L 3997 3001 L 3995 3001 Z~solid',
    'SOLIDREGION~6~~m4001,2998 h3 a1,1 0 0 1 0,2 h-1 v-1 h-2 z~solid',
    'SOLIDREGION~3~~3997 2997 4000 2997 3999 2998 4000 2999 3997 2999~solid',
    'SOLIDREGION~7~~M4000 3014 H4002 V3015 H4000 Z~solid~mask1',
    'SOLIDREGION~8~~M4002 3015 H4003 V3016 H4002 Z~solid~mask2',
    'SOLIDREGION~11~~M4012 3010 H4017 V3012 H4012 Z~npth~cutout',
    'CIRCLE~3993~3012~1.5~0.2~10~circle1',
    'RECT~3998~2996~4~1~13~r1~0~0.2~none~~~',
    'HOLE~4000~3008~1.5~h1~0',
    'PAD~POLYGON~4010~3004~4~6~11~~1~1~4007 3002 4013 3002 4013 3006 4007.5 3006 4007 3005.5 4007 3002~90~p3~0~~Y~0~-5~0.5~4010.75,3003.5',
    'PAD~RECT~4018~3004~5~6~11~~1~1~~90~p4~3.5~4018.75 3004.25 4018.75 3002.75~Y~0~-5~~4018.75,3003.5',
    'PAD~OVAL~4008~3012~3~8~11~~1~1~~90~p5~5~4007 3011.5 4010 3011.5~N~0~~~4008.5,3011.5',
    'PAD~POLYGON~3992~3003~6~4~1~~2~0~3989 3001 3995 3001 3995 3005 3994 3005 3994 3004 3989 3004 3989 3001~90~p6~0~~~0~-0.5~0.5',
    'PAD~POLYGON~4022~3008~4~6~11~~1~1~4020 3005 4024 3005 4024 3010 4023 3011 4020 3011~90~p7~4~4022 3009 4022 3007~Y~0~~~4022,3008',
    'TEXT~L~3998~3001~0.5~0~none~3~~2~+~M3998 3002h2 M3999 3001v2~~label~0',
    'TEXT~L~3998~3001~0.5~0~none~3~~2~Hidden~~none~label2~0',
    'SVGNODE~' +
      JSON.stringify({
        layerid: '4',
        nodeType: 1,
        nodeName: 'path',
        attrs: {
          fill: '#000',
          d: 'M4001 3003 q.5 -1 1 0 t1 0 L4003 3004 H4001 Z M4004 3003 C4004.3 3002.6 4004.7 3002.6 4005 3003 s.7 .4 1 0 A0,1 0 0 1 4007 3003 L4007 3004 H4004 Z',
        },
      }),
  );
  const directory = await mkdtemp(path.join(os.tmpdir(), 'openpe-jlcpcb-'));
  const server = await startServer({ dataDir: directory, jlcpcbFetcher: fetcher });
  const sync = new PCBProjectSync();
  const core = new ProjectCore(createBlankProject(), {
    prepare: (next) => sync.prepare(next)?.project ?? next,
  });
  const host = createCapabilityHost({ revision: () => String(core.getSnapshot().revision) });
  const unregister = registerLibraryCapabilities(host, core);
  const previousWindow = globalThis.window;
  Object.assign(globalThis, {
    window: { openpe: { connection: async () => ({ base: server.base, token: server.token }) } },
  });
  const baseline = core.getNativeFiles();
  try {
    const route = server.base + '/api/libraries/symbols?library=JLCPCB&q=' + code;
    assert.equal((await fetch(route)).status, 401);
    assert.equal(
      (
        await fetch(route, {
          headers: { 'X-OpenPE-Token': server.token, Origin: 'https://example.invalid' },
        })
      ).status,
      403,
    );
    assert.equal(requests.length, 0);
    const args = { kind: 'symbols', library: 'JLCPCB' };
    const initialPage = await fetch(route, { headers: { 'X-OpenPE-Token': server.token } });
    assert.equal(initialPage.status, 200);
    assert.equal(initialPage.headers.get('cache-control'), 'no-store');
    const gui = await host.query('library.search', args);
    assert.equal((gui as { entries: unknown[] }).entries.length, 100);
    assert.deepEqual(await host.query('library.search', args, { actor: 'agent' }), gui);
    const frames: unknown[] = [];
    const checkedPage = (await host.query('library.search', {
      ...args,
      offset: 95,
      includeAssetStatus: true,
    }, { onProgress: (frame) => frames.push(frame) })) as { entries: Array<{ id: string; footprintPreview?: string }>; nextOffset: number };
    assert.equal(checkedPage.nextOffset, 111);
    assert.deepEqual(
      frames.filter((frame) => (frame as { type?: string }).type === 'catalog'),
      [{ type: 'catalog', ids: checkedPage.entries.map((entry) => entry.id), nextOffset: 111 }],
    );
    assert.equal(checkedPage.entries.length, 16);
    assert.deepEqual(
      checkedPage.entries.map((entry) => entry.footprintPreview),
      Array(16).fill('2d'),
    );
    assert.equal(checkedPage.entries[0].id, 'JLCPCB:C1095');
    assert.equal(checkedPage.entries[5].id, 'JLCPCB:C2000');
    const nextCheckedPage = (await host.query('library.search', {
      ...args,
      offset: checkedPage.nextOffset,
      includeAssetStatus: true,
    })) as typeof checkedPage;
    assert.equal(nextCheckedPage.nextOffset, 127);
    assert.equal(nextCheckedPage.entries.length, 16);
    assert.equal(nextCheckedPage.entries[0].id, 'JLCPCB:C2011');
    assert.equal(nextCheckedPage.entries.at(-1)?.footprintPreview, '2d');
    const requestsBeforeRevisit = requests.length;
    assert.deepEqual(
      await host.query('library.search', { ...args, offset: 95, includeAssetStatus: true }),
      checkedPage,
    );
    assert.equal(requests.length, requestsBeforeRevisit);
    assert.equal(
      (
        await fetch(route + '&includeAssetStatus=true', {
          headers: { 'X-OpenPE-Token': server.token },
        })
      ).status,
      400,
    );
    assert.deepEqual(
      await host.query(
        'library.categories',
        { kind: 'symbols', source: 'JLCPCB' },
        { actor: 'agent' },
      ),
      { categories },
    );
    const filtered = await host.query(
      'library.search',
      { ...args, query: '', category: '71' },
      { actor: 'agent' },
    );
    assert.equal((filtered as { total: number }).total, 250);
    assert.deepEqual(core.getNativeFiles(), baseline);
    const detail = (await host.query(
      'library.detail',
      { kind: 'symbols', id },
      { actor: 'agent' },
    )) as {
      id: string;
      symbol: SExpr;
      warning?: string;
    };
    assert.equal(detail.id, id);
    assert.equal(detail.warning, undefined);
    const polyline = child(children(detail.symbol, 'symbol')[0], 'polyline');
    assert.ok(polyline);
    const vertices = children(polyline[1] as SExpr, 'xy');
    assert.deepEqual(vertices[0], ['xy', '-3.81', '0']);
    assert.deepEqual(vertices.at(-1), ['xy', '-1.27', '0']);
    assert.ok(vertices.some((point) => Number(point[2]) > 1.015));
    const prepared = await loadLibraryFootprint(id);
    sync.sources.set(id, prepared);
    try {
      const schematicId = core.getSnapshot().project!.schematic.id;
      await host.execute(
        'schematic.place',
        { schematicId, libraryId: id, x: 0, y: 0 },
        { actor: 'agent' },
      );
      const current = core.getSnapshot();
      assert.equal(current.undoDepth, 1);
      assert.equal(current.project!.schematic.parts[0].fields?.Footprint, id);
      assert.equal(current.project!.schematic.parts[0].fields?.license, notice);
      assert.equal(current.project!.pcb?.footprints.length, 1);
      const native = core.getNativeFiles();
      const asset = native.files.find(
        (file) => file.name === `footprints/JLCPCB.pretty/${code}.kicad_mod`,
      );
      assert.ok(asset);
      assert.ok(asset.source.includes(notice));
      assert.match(asset.source, /fp_poly[\s\S]*\(layer "F\.Paste"\)/);
      const board = parseSExpr(
        native.files.find((file) => file.name.endsWith('.kicad_pcb'))!.source,
      );
      for (const footprint of [parseSExpr(asset.source), child(board, 'footprint')!]) {
        const pads = children(footprint, 'pad');
        const pad = pads[4];
        assert.deepEqual(child(pad, 'at'), ['at', '4.7625', '0.889', '90']);
        assert.deepEqual(child(pad, 'size'), ['size', '1.27', '1.524']);
        assert.deepEqual(child(pad, 'drill'), [
          'drill',
          'oval',
          '0.889',
          '0.508',
          ['offset', '-0.127', '-0.1905'],
        ]);
        const mechanical = pads[5];
        assert.equal(val(mechanical), '1');
        assert.equal(val(mechanical, 2), 'np_thru_hole');
        assert.deepEqual(child(mechanical, 'at'), ['at', '2.159', '2.921', '90']);
        assert.deepEqual(child(mechanical, 'drill'), [
          'drill',
          'oval',
          '0.508',
          '1.27',
          ['offset', '-0.127', '-0.127'],
        ]);
        assert.equal(child(mechanical, 'net'), undefined);
        for (const custom of pads.slice(6)) {
          assert.equal(val(custom, 3), 'custom');
          assert.deepEqual(child(custom, 'size'), ['size', '0.0001', '0.0001']);
          assert.deepEqual(child(custom, 'options'), [
            'options',
            ['clearance', 'outline'],
            ['anchor', 'rect'],
          ]);
          const primitive = child(child(custom, 'primitives')!, 'gr_poly')!;
          assert.deepEqual(child(primitive, 'fill'), ['fill', 'yes']);
        }
      }
      const reopenedProject = projectFromNativeFiles(native);
      assert.equal(partFields(reopenedProject.schematic.parts[0]).license, notice);
      const reopened = reopenedProject.pcb!.footprints[0];
      assert.match(asset.source, /\(layer "Edge\.Cuts"\)/);
      assert.match(asset.source, /\(layer "F\.Mask"\)/);
      assert.match(asset.source, /\(layer "B\.Mask"\)/);
      const edges = reopened.graphics.filter((graphic) => graphic.layer === 'Edge.Cuts');
      assert.deepEqual(
        edges.map((graphic) => [graphic.kind, graphic.fill]),
        [
          ['polygon', false],
          ['circle', false],
        ],
      );
      assert.deepEqual(edges[0].start, { x: 3.048, y: 2.54 });
      assert.deepEqual(edges[0].points, [
        { x: 4.318, y: 2.54 },
        { x: 4.318, y: 3.048 },
      ]);
      const [frontMask, backMask] = reopened.graphics.filter((graphic) =>
        graphic.layer.endsWith('.Mask'),
      );
      assert.deepEqual(
        [frontMask.layer, frontMask.start, frontMask.fill, frontMask.width],
        ['F.Mask', { x: 0, y: 3.556 }, true, 0],
      );
      assert.deepEqual(
        [backMask.layer, backMask.start, backMask.fill, backMask.width],
        ['B.Mask', { x: 0.508, y: 3.81 }, true, 0],
      );
      const fabrication = structuredClone(reopenedProject);
      const corners = [
        { x: reopened.x - 20, y: reopened.y - 20 },
        { x: reopened.x + 20, y: reopened.y - 20 },
        { x: reopened.x + 20, y: reopened.y + 20 },
        { x: reopened.x - 20, y: reopened.y + 20 },
      ];
      fabrication.pcb!.graphics.push(
        ...corners.map((start, i) => ({
          id: uid(),
          layer: 'Edge.Cuts' as const,
          start,
          end: corners[(i + 1) % corners.length],
          width: 0.1,
        })),
      );
      const outline = boardPolygons(fabrication.pcb!);
      assert.equal(outline.length, 1);
      assert.equal(outline[0].holes.length, 2);
      const gerber = new TextDecoder().decode(
        exportProjectFile(fabrication, 'gerber', 'jlc').bytes,
      );
      assert.match(gerber, /jlc\.gts[\s\S]*?TF\.FileFunction,Soldermask,Top\*[\s\S]*?G36\*/);
      assert.match(gerber, /jlc\.gbs[\s\S]*?TF\.FileFunction,Soldermask,Bot\*[\s\S]*?G36\*/);
      assert.match(gerber, /jlc\.gko[\s\S]*?TF\.FileFunction,Profile,NP\*[\s\S]*?D01\*/);
      const backSilk = reopened.graphics.filter((graphic) => graphic.layer === 'B.SilkS');
      assert.equal(backSilk.length, 2);
      assert.ok(backSilk.every((graphic) => graphic.fill && graphic.points!.length > 8));
      assert.deepEqual(reopened.pads[1].layers, ['B.Cu', 'B.Mask', 'B.Paste']);
      assert.equal(reopened.pads[1].rotation, 31.25);
      assert.equal(reopened.pads[2].type, 'np_thru_hole');
      assert.equal(reopened.pads[2].drill, 0.762);
      assert.deepEqual(reopened.pads[2].layers, ['*.Mask']);
      const plated = reopened.pads[3];
      assert.equal(plated.shape, 'roundrect');
      assert.deepEqual(plated.chamfer, ['top_left']);
      assert.equal(plated.chamferRatio, 0.125);
      assert.equal(plated.roundrectRatio, 0);
      assert.equal(plated.solderMaskMargin, 0.127);
      assert.equal(plated.rotation, 90);
      assert.deepEqual(plated.size, { x: 1.016, y: 1.524 });
      assert.deepEqual(plated.drillOffset, { x: 0.127, y: 0.1905 });
      const copper = padPolygon({ ...reopened, x: 0, y: 0 }, plated);
      assert.deepEqual(
        copper.outer.map(({ x, y }) => [Number(x.toFixed(6)), Number(y.toFixed(6))]),
        [
          [1.905, 1.524],
          [1.778, 1.397],
          [1.778, 0.508],
          [3.302, 0.508],
          [3.302, 1.524],
        ],
      );
      const slot = reopened.pads[4];
      assert.equal(slot.drill, 0.508);
      assert.deepEqual(slot.drillSlot, { axis: 'x', length: 0.889 });
      assert.deepEqual(slot.drillOffset, { x: 0.127, y: 0.1905 });
      assert.deepEqual([slot.x, slot.y, slot.rotation], [4.572, 1.016, 90]);
      const mechanical = reopened.pads[5];
      assert.equal(mechanical.number, '1');
      assert.equal(mechanical.type, 'np_thru_hole');
      assert.equal(mechanical.netId, null);
      assert.equal(mechanical.drill, 0.508);
      assert.deepEqual(mechanical.drillSlot, { axis: 'y', length: 1.27 });
      assert.deepEqual(mechanical.drillOffset, { x: 0.127, y: 0.127 });
      assert.deepEqual([mechanical.x, mechanical.y, mechanical.rotation], [2.032, 3.048, 90]);
      const drill = new TextDecoder().decode(
        exportProjectFile(reopenedProject, 'drill', 'jlc').bytes,
      );
      assert.match(drill, /T1C0\.508/);
      assert.ok(
        drill.includes(`X${(reopened.x + 2.7305).toFixed(6)}Y${(-reopened.y - 0.889).toFixed(6)}`),
      );
      const point = (x: number, y: number) =>
        `X${(reopened.x + x).toFixed(6)}Y${(-reopened.y - y).toFixed(6)}`;
      assert.ok(drill.includes(`${point(4.7625, 1.0795)}G85${point(4.7625, 0.6985)}\nG05`));
      assert.ok(drill.includes(`${point(1.778, 2.921)}G85${point(2.54, 2.921)}\nG05`));
      const [custom, customSlot] = reopened.pads.slice(6);
      assert.equal(custom.shape, 'custom');
      assert.deepEqual([custom.x, custom.y, custom.rotation], [-2.032, 0.762, 90]);
      assert.deepEqual(custom.outline, [
        { x: 0.508, y: -0.762 },
        { x: 0.508, y: 0.762 },
        { x: -0.508, y: 0.762 },
        { x: -0.508, y: 0.508 },
        { x: -0.254, y: 0.508 },
        { x: -0.254, y: -0.762 },
      ]);
      const local = { ...reopened, x: 0, y: 0 };
      const customCopper = padPolygon(local, custom);
      assert.equal(insidePolygon({ x: -2.5, y: 0.9 }, customCopper), true);
      assert.equal(insidePolygon({ x: -2.5, y: 1.15 }, customCopper), false);
      assert.equal(offsetPadPolygons(local, custom, custom.solderPasteMargin!).length, 1);
      const paste = new GerberLayer('Paste,Top');
      paste.pad(local, custom, custom.solderPasteMargin);
      assert.match(paste.finish(), /G36\*/);
      const flipped = flipPCBFootprint(reopened);
      assert.deepEqual(
        flipped.pads[6].outline,
        custom.outline!.map(({ x, y }) => ({ x, y: -y })),
      );
      assert.deepEqual(flipped.pads[6].layers, ['B.Cu', 'B.Paste', 'B.Mask']);
      const gerberPoint = (x: number, y: number) =>
        `X${Math.round((reopened.x + x) * 1e6)}Y${Math.round((-reopened.y - y) * 1e6)}`;
      assert.ok(
        gerber.includes(`${gerberPoint(-1.524, 1.27)}D01*\n${gerberPoint(-1.524, 1.016)}D01*`),
      );
      assert.equal(customSlot.shape, 'custom');
      assert.deepEqual(customSlot.drillSlot, { axis: 'x', length: 1.016 });
      assert.ok(drill.includes(`${point(5.588, 2.286)}G85${point(5.588, 1.778)}\nG05`));
      const glyphs = reopened.graphics.filter(
        (graphic) => graphic.layer === 'F.SilkS' && graphic.width === 0.127,
      );
      assert.deepEqual(
        glyphs.map((graphic) => [graphic.start, graphic.end]),
        [
          [
            { x: -0.508, y: 0.508 },
            { x: 0, y: 0.508 },
          ],
          [
            { x: -0.254, y: 0.254 },
            { x: -0.254, y: 0.762 },
          ],
        ],
      );
      const backAperture = reopened.graphics.find((graphic) => graphic.layer === 'B.Paste')!;
      assert.ok(backAperture.points!.length > 16);
      assert.equal(backAperture.fill, true);
      const backStencil = new GerberLayer('Paste,Bot');
      backStencil.graphic(backAperture);
      assert.match(backStencil.finish(), /G36\*/);
      const aperture = reopened.graphics.find((graphic) => graphic.layer === 'F.Paste')!;
      assert.equal(aperture.fill, true);
      assert.equal(aperture.width, 0);
      assert.deepEqual(
        [aperture.start, ...aperture.points!, aperture.end],
        [
          { x: -1.27, y: -0.254 },
          { x: -0.762, y: -0.254 },
          { x: -0.508, y: 0 },
          { x: -0.762, y: 0.254 },
          { x: -1.27, y: 0.254 },
        ],
      );
      const stencil = new GerberLayer('Paste,Top');
      for (const pad of reopened.pads.filter(
        (pad) => pad.type !== 'np_thru_hole' && !pad.outline,
      )) {
        assert.equal(pad.solderPasteMargin, -1.27);
        stencil.pad(reopened, pad, pad.solderPasteMargin);
      }
      stencil.graphic(aperture);
      assert.match(
        stencil.finish(),
        /G36\*\nX-1270000Y254000D02\*\nX-762000Y254000D01\*\nX-508000Y0D01/,
      );
      assert.equal(stencil.finish().match(/G36\*/g)?.length, 1);
      assert.match(
        native.files.find((file) => file.name === 'fp-lib-table')!.source,
        /JLCPCB\.pretty/,
      );
      assert.equal(projectFootprintSource(current.project!, id)?.id, id);
      core.undo();
      assert.deepEqual(core.getNativeFiles(), baseline);
    } finally {
      sync.sources.delete(id);
    }
  } finally {
    unregister();
    host.dispose();
    Object.assign(globalThis, { window: previousWindow });
    server.close();
    assert.equal(path.dirname(path.resolve(directory)), path.resolve(os.tmpdir()));
    assert.ok(path.basename(directory).startsWith('openpe-jlcpcb-'));
    await rm(directory, { recursive: true, force: true });
  }
});
