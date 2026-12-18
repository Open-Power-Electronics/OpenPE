import assert from 'node:assert/strict';
import test from 'node:test';
import { createHeadlessCatalog } from '../scripts/headless-catalog.mjs';

const origin = 'https://library.nextpcb.com';
const partNumber = 'LM2596S-5.0/NOPB';
const exactId = 'NextPCB:9728_LM2596S-5.0%2FNOPB';

test('a known supplier identity goes to live product detail and rejects a different returned MPN', async () => {
  let wrong = false;
  const fetcher: typeof fetch = async (input, init) => {
    assert.equal(String(input), origin + '/api/chiplet/kicad/productDetail');
    assert.deepEqual(JSON.parse(String(init?.body)), { manufacturer_id: '9728', mpn: partNumber });
    return Response.json({
      code: 200000,
      result: { mfgId: 9728, mpn: wrong ? 'OTHER' : partNumber, mfg: 'TI' },
    });
  };
  const c = createHeadlessCatalog({ fetcher });
  try {
    assert.equal((await c.readNextPcbIdentity({ identity: exactId })).manufacturer, 'TI');
    wrong = true;
    await assert.rejects(
      c.readNextPcbIdentity({ identity: exactId }),
      /different or invalid component/,
    );
  } finally {
    c.close();
  }
});

const productUrl = origin + '/api/chiplet/kicad/productDetail';
const storeUrl = 'https://www.hqonline.com/api/goods/products/search';
function hqResponse(url: string, stock?: number) {
  if (url === productUrl)
    return Response.json({
      code: 200000,
      result: { mfgId: 9728, mpn: partNumber, mfg: 'Texas Instruments' },
    });
  assert.equal(url, storeUrl);
  const records =
    stock === undefined
      ? []
      : [
          {
            goodsId: 123,
            goodsNo: 'HQ1',
            goodsName: partNumber,
            brandName: 'TI',
            url: 'https://www.hqonline.com/product-detail/ti-123',
            spotNumber: stock,
            price: [
              { goodsId: 123, purchases: 1, unitPrice: 0.25 },
              { goodsId: 123, purchases: 10, unitPrice: 0.2 },
            ],
          },
        ];
  return Response.json({
    retCode: 200,
    result: { records, total: records.length, current: 1, size: 50 },
  });
}

function catalogFixture() {
  const calls: string[] = [];
  const fetcher: typeof fetch = async (input, init) => {
    const url = String(input);
    calls.push(url);
    if (url === `${origin}/api/chiplet/products/kicad/queryPage`) {
      assert.equal(init?.method, 'POST');
      const body = JSON.parse(String(init?.body));
      assert.equal(body.desc, partNumber);
      return Response.json({
        code: 200000,
        total: 2,
        result: [
          { manufacturer_id: '9728', manufacturer: 'Texas Instruments', mpn: partNumber },
          {
            manufacturer_id: '9728',
            manufacturer: 'Texas Instruments',
            mpn: `${partNumber}-ALT`,
          },
        ],
      });
    }
    if (url === storeUrl || url === productUrl) {
      if (url === storeUrl) assert.equal(JSON.parse(String(init?.body)).keyword, partNumber);
      return hqResponse(url, 8);
    }
    if (url === 'https://www.ti.com/product/TPS61046?locale=en-US')
      return new Response(`
        <meta name="idio:page-subtype" content="product" />
        <div>Simulation model</div>
        <h4><a href="/lit/zip/SLVMB38">Unencrypted TPS61046 PSpice model</a></h4>
        <div>SLVMB38A.ZIP (27 KB) - PSpice model</div>
      `);
    if (url === 'https://www.ti.com/product/UNKNOWN-PART?locale=en-US')
      return new Response(null, { status: 404 });
    throw new Error(`Unexpected offline catalog request: ${url}`);
  };
  return { calls, fetcher };
}

test('headless catalog uses exact NextPCB identities and USD quantity tiers', async () => {
  const { calls, fetcher } = catalogFixture();
  const catalog = createHeadlessCatalog({ fetcher });
  try {
    const search = await catalog.searchNextPcb({ mpn: partNumber });
    assert.equal(search.status, 'found');
    assert.deepEqual(search.identities, [
      {
        id: exactId,
        manufacturerId: '9728',
        mpn: partNumber,
        name: partNumber,
        manufacturer: 'Texas Instruments',
        package: null,
      },
    ]);

    const quote = await catalog.quoteNextPcb({ identity: exactId, quantity: 20 });
    assert.equal(quote.status, 'quoted');
    assert.equal(quote.currency, 'USD');
    assert.equal(quote.offers[0].applicableUnitPrice, 0.2);
    assert.equal(quote.offers[0].minimumOrderQuantity, 1);
    assert.equal(quote.offers[0].stockSufficient, false);
    assert.deepEqual(calls, [
      `${origin}/api/chiplet/products/kicad/queryPage`,
      productUrl,
      storeUrl,
    ]);
  } finally {
    catalog.close();
  }
});

test('headless TI query needs no desktop grant and distinguishes no models from failure', async () => {
  const { calls, fetcher } = catalogFixture();
  const catalog = createHeadlessCatalog({ fetcher });
  try {
    const found = await catalog.searchTiModels({ partNumber: 'tps61046' });
    assert.equal(found.status, 'found');
    assert.equal(found.models[0].archive, 'SLVMB38A');
    const missing = await catalog.searchTiModels({ partNumber: 'UNKNOWN-PART' });
    assert.deepEqual(missing, { status: 'no_models', partNumber: 'UNKNOWN-PART', models: [] });
    assert.deepEqual(calls, [
      'https://www.ti.com/product/TPS61046?locale=en-US',
      'https://www.ti.com/product/UNKNOWN-PART?locale=en-US',
    ]);
  } finally {
    catalog.close();
  }
});

test('headless quote reports a successful empty catalog response as unquoted', async () => {
  const fetcher: typeof fetch = async (input) => hqResponse(String(input));
  const catalog = createHeadlessCatalog({ fetcher });
  try {
    const quote = await catalog.quoteNextPcb({ identity: exactId, quantity: 1 });
    assert.equal(quote.status, 'unquoted');
    assert.equal(quote.availability, 'not_quoted');
  } finally {
    catalog.close();
  }
});

test('headless quote preserves out-of-stock offers separately from an upstream failure', async () => {
  const outOfStockFetcher: typeof fetch = async (input) => hqResponse(String(input), 0);
  const outOfStockCatalog = createHeadlessCatalog({ fetcher: outOfStockFetcher });
  try {
    const quote = await outOfStockCatalog.quoteNextPcb({ identity: exactId, quantity: 1 });
    assert.equal(quote.status, 'quoted');
    assert.equal(quote.availability, 'out_of_stock');
    assert.equal(quote.offers[0].stockSufficient, false);
  } finally {
    outOfStockCatalog.close();
  }

  const offlineCatalog = createHeadlessCatalog({
    fetcher: async () => {
      throw new TypeError('network offline');
    },
  });
  try {
    await assert.rejects(offlineCatalog.quoteNextPcb({ identity: exactId, quantity: 1 }), {
      message: /NextPCB request failed/,
      cause: new TypeError('network offline'),
    });
  } finally {
    offlineCatalog.close();
  }
});

test('CAD evidence uses separate categories, advancing pages and an unambiguous raw request', async () => {
  const fetcher: typeof fetch = async (input, init) => {
    const body = JSON.parse(String(init?.body));
    if (String(input).endsWith('/cateTree'))
      return Response.json({
        code: 200000,
        result: [{ cateId: 77, level: 1, parentId: 0, cateDisplayName: 'Resistors' }],
      });
    if (String(input).endsWith('/queryPage')) {
      assert.equal(body.cateId, 77);
      assert.ok([1, 2].includes(body.pageNum));
      return Response.json({
        code: 200000,
        total: 51,
        result: [
          {
            manufacturer_id: '9728',
            manufacturer: 'TI',
            category: 'Resistors',
            mpn: 'R' + body.pageNum,
          },
        ],
      });
    }
    assert.equal(String(input), origin + '/api/chiplet/kicad/searchSupplyChain');
    assert.deepEqual(body, ['9728-R1']);
    return Response.json({ code: 200000, result: [] });
  };
  const c = createHeadlessCatalog({ fetcher });
  try {
    const { categories } = await c.categories();
    assert.equal(categories[0].id, '77');
    const first = await c.searchPage({ category: '77' });
    assert.equal(first.items[0].category, 'Resistors');
    assert.equal(first.nextOffset, 50);
    const second = await c.searchPage({ category: '77', offset: 50 });
    assert.equal(second.items[0].mpn, 'R2');
    assert.equal(second.nextOffset, null);
    assert.deepEqual((await c.quoteEvidence([{ manufacturer_id: '9728', mpn: 'R1' }])).rows, []);
    await assert.rejects(
      c.quoteEvidence([
        { manufacturer_id: '9728', mpn: 'R1' },
        { manufacturer_id: '9', mpn: 'r1' },
      ]),
      /duplicate/,
    );
  } finally {
    c.close();
  }
});
