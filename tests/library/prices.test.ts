import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { libraryPriceSources } from '../../lib/library/catalog';
import { createLibraryService } from '../../server/library/service.mjs';
import { hqProduct, hqUrl, hqSearch, shopRow, shopPage } from '../fixtures/hq-product';
import { readNextpcbSupplyPrices } from '../../server/library/nextpcb-prices.mjs';
import { matchesPricePart, readLcscPrices } from '../../server/library/prices.mjs';
import { verifyHqProduct } from '../../server/library/hq-product.mjs';

test('storefront maker names retain exact order codes and exclude other manufacturers', async () => {
  const signal = new AbortController().signal;
  const part = { manufacturer: 'STMicroelectronics', mpn: 'TIP3055' };
  const product = (productCode: string, brandNameEn: string, productModel: string) => ({
    productCode,
    brandNameEn,
    productModel,
    productPriceList: [{ ladder: 1, usdPrice: 1.25 }],
  });
  const fetcher = async () =>
    Response.json({
      code: 200,
      result: {
        dataList: [
          product('C48859', 'ST', 'TIP3055'),
          product('C2907893', 'SPTECH', 'TIP3055'),
          product('C123', 'ST', 'TIP3055-R'),
          product('C456', 'ST Power', 'TIP3055'),
        ],
      },
    });
  const offers = await readLcscPrices(fetcher, part, signal);
  assert.deepEqual(
    offers.map(({ sku, manufacturer }) => [sku, manufacturer]),
    [['C48859', 'ST']],
  );
  assert.equal(matchesPricePart(part, 'TIP3055', 'ST'), false, 'PDF matching stays unchanged.');
  for (const lcscSku of ['C2907893', 'C123', 'C456', 'C789']) {
    assert.deepEqual(await readLcscPrices(fetcher, { ...part, lcscSku }, signal), []);
  }
  const ti = { manufacturer: 'Texas Instruments', mpn: 'LM358DR', lcscSku: 'C5423' };
  const lcsc = await readLcscPrices(
    async () => Response.json({
      code: 200,
      result: { dataList: [product('C5423', 'TI', 'LM358DR')] },
    }),
    ti,
    signal,
  );
  assert.equal(lcsc[0].sku, ti.lcscSku);
  const sku = '1050956427';
  const distributorUrl = hqUrl(sku);
  const check = (manufacturer: string, mpn: string) =>
    verifyHqProduct(
      async () => hqProduct(distributorUrl, mpn, 'KOA Speer(日本兴亚)'),
      { manufacturer, mpn: 'RK73B2BTTD104J' },
      { sku, distributorUrl },
      signal,
    );
  assert.equal(await check('KOA', 'RK73B2BTTD104J'), 'KOA Speer(日本兴亚)');
  const hqTi = (label: string) =>
    verifyHqProduct(
      async () => hqProduct(distributorUrl, ti.mpn, label),
      { manufacturer: 'Texas Instruments (TI)', mpn: ti.mpn },
      { sku, distributorUrl },
      signal,
    );
  assert.equal(await hqTi('TI(德州仪器)'), 'TI(德州仪器)');
  await assert.rejects(hqTi('TI(Other)'), /identity/);
  await assert.rejects(check('KOA', 'RK73B2BTTD104F'), /identity/);
  await assert.rejects(check('Other', 'RK73B2BTTD104J'), /identity/);
});

test('HQ rejects mismatched storefront manufacturers, order suffixes, page IDs and untrusted links', async () => {
  const part = { manufacturer_id: '8822', manufacturer: 'DOWO', mpn: 'SMCJ15A' };
  const url = hqUrl('1005384411');
  for (const [distributorUrl, page] of [
    [url, hqProduct(url, 'SMCJ15A', 'AnBon')],
    [url, hqProduct(url, 'SMCJ15A-R', 'DOWO')],
    [url, hqProduct(hqUrl('2'), 'SMCJ15A', 'DOWO')],
    [url, new Response('unrecognized page')],
    [url + '?redirect=other', null],
    [url.replace('www.hqonline.com', 'other.invalid'), null],
    [hqUrl('2'), null],
  ] as const) {
    let pageRequests = 0;
    const fetcher: typeof fetch = async (input, init) => {
      if (String(input).endsWith('/searchSupplyChain'))
        return Response.json({
          code: 200000,
          result: [
            {
              mfgId: 8822,
              mpn: part.mpn,
              sku: '1005384411',
              vendor: 'hqself',
              distributorUrl,
              stock: 3021,
              price: [{ breakMin: 5, usd: 0.15224 }],
            },
          ],
        });
      pageRequests++;
      assert.equal(init?.credentials, 'omit');
      assert.equal(init?.redirect, 'error');
      assert.equal(input, url);
      assert.ok(page);
      return page;
    };
    const [result] = await readNextpcbSupplyPrices(fetcher, [part], new AbortController().signal);
    assert.equal(pageRequests, page ? 1 : 0);
    assert.deepEqual(result.quote.offers, []);
    assert.equal(result.inStock, null);
    assert.match(result.error ?? '', /identity/);
  }
});

test('bundled symbols never query prices and online catalogs only accept matching suppliers', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'openpe-price-sources-'));
  const kiCadId = 'Regulator_Switching:LM2596S-5';
  const nextId = 'NextPCB:9728_LM2596S-5.0%2FNOPB';
  const jlcId = 'JLCPCB:C123';
  const calls: string[] = [];
  const nextpcbFetcher: typeof fetch = async (input, init) => {
    const url = String(input);
    if (url.endsWith('/productDetail')) {
      assert.deepEqual(JSON.parse(String(init?.body)), {
        manufacturer_id: '9728',
        mpn: 'LM2596S-5.0/NOPB',
      });
      return Response.json({
        code: 200000,
        result: { mfgId: 9728, mpn: 'LM2596S-5.0/NOPB', mfg: 'Texas Instruments (TI)' },
      });
    }
    assert.equal(url, hqSearch);
    assert.deepEqual(JSON.parse(String(init?.body)), {
      keyword: 'LM2596S-5.0/NOPB', current: 1, size: 50,
    });
    calls.push('huaqiu');
    return shopPage([shopRow('LM2596S-5.0/NOPB', 'TI', 2500013854)]);
  };
  const jlcpcbFetcher: typeof fetch = async (input, init) => {
    assert.match(String(input), /^https:\/\/jlcpcb\.com\//);
    assert.equal(JSON.parse(String(init?.body)).keyword, 'C123');
    return Response.json({
      code: 200,
      data: {
        componentPageInfo: {
          total: 1,
          pageNum: 1,
          pageSize: 100,
          list: [
            {
              componentCode: 'C123',
              componentModelEn: 'LM2596S-5.0/NOPB',
              componentBrandEn: 'TI',
              stockCount: 7,
              componentPrices: [{ startNumber: 1, productPrice: 0.25 }],
            },
          ],
        },
      },
    });
  };
  const priceFetcher: typeof fetch = async (input, init) => {
    const url = String(input);
    assert.equal(init?.redirect, 'error');
    assert.equal(init?.credentials, 'omit');
    assert.equal(init?.cache, 'no-store');
    assert.ok(init?.signal);
    if (url === 'https://wmsc.lcsc.com/ftps/wm/product/query/list') {
      const { keyword } = JSON.parse(String(init?.body));
      calls.push(`lcsc:${keyword}`);
      const row = {
        productCode: 'C123',
        productModel: 'LM2596S-5.0/NOPB',
        brandNameEn: 'Texas Instruments (TI)',
        stockNumber: 7,
        productPriceList: [{ ladder: 1, usdPrice: 0.25 }],
      };
      return Response.json({
        code: 200,
        result: {
          dataList: [
            { ...row, productCode: 'C1234', productModel: 'LM2596T-5.0/NOPB' },
            { ...row, productCode: 'C4321', brandNameEn: 'Different manufacturer' },
            row,
          ],
        },
      });
    }
    assert.fail('Unexpected price request: ' + url);
  };
  const libraries = createLibraryService({
    root,
    nextpcbFetcher,
    jlcpcbFetcher,
    priceFetcher,
  });
  try {
    await mkdir(path.join(root, 'symbols'));
    await mkdir(path.join(root, 'footprints'));
    await writeFile(
      path.join(root, 'symbols', 'Regulator_Switching.kicad_sym'),
      '(kicad_symbol_lib (version 20241209) (symbol "LM2596S-5" (property "Reference" "U") (property "Value" "LM2596S-5") (property "Datasheet" "http://www.ti.com/lit/ds/symlink/lm2596.pdf")))',
    );
    const expectedSku = { jlcpcb: 'C123', lcsc: 'C123', huaqiu: '2500013854' };
    for (const id of [kiCadId, nextId, jlcId]) {
      for (const source of libraryPriceSources) {
        if (
          id === kiCadId ||
          (id === nextId && source !== 'huaqiu') ||
          (id === jlcId && source === 'huaqiu')
        ) {
          for (const kind of ['symbols', 'footprints'])
            await assert.rejects(
              libraries.price({ id, kind, source }),
              /Invalid component price request/,
            );
          continue;
        }
        const quote = await libraries.price({ id, kind: 'symbols', source });
        assert.equal(quote.source, source);
        assert.equal(quote.currency, 'USD');
        assert.deepEqual(
          quote.offers.map((offer) => offer.sku),
          [expectedSku[source]],
        );
        assert.deepEqual(quote.offers[0].tiers, [{ quantity: 1, unitPrice: 0.25 }]);
      }
    }
    assert.deepEqual(calls, ['huaqiu', 'lcsc:C123']);
    await assert.rejects(
      libraries.price({ id: jlcId, kind: 'symbols', source: 'lcsc' }, AbortSignal.abort()),
    );
    const input = { action: 'search', kind: 'symbols', query: 'LM2596S-5', requireDatasheet: true };
    const local = await libraries.request(input);
    assert.equal(local.entries[0].id, kiCadId);
    for (const key of ['requireStock', 'requirePrice'])
      await assert.rejects(
        libraries.request({ ...input, [key]: true }),
        /Invalid library search filter/,
      );
    assert.deepEqual(calls, ['huaqiu', 'lcsc:C123']);
  } finally {
    libraries.close();
    await rm(root, { recursive: true, force: true });
  }
});
