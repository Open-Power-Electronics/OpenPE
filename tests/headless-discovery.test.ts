import assert from 'node:assert/strict';
import test from 'node:test';
import { createHeadlessCatalog } from '../scripts/headless-catalog.mjs';
import { checkedCatalogBinding, transientSupportHint } from '../scripts/headless-components.mjs';

test('headless raw batch preserves fifth SKU and quantity breaks for an independent pricing policy', async () => {
  const rows = Array.from({ length: 5 }, (_, i) => ({
    mfgId: 10,
    mpn: 'ITEM',
    vendor: 'hqself',
    sku: 's' + i,
    price: [{ breakMin: 6000, usd: 0.8 }],
  }));
  const c = createHeadlessCatalog({
    fetcher: async (_u, init) => {
      assert.deepEqual(JSON.parse(String(init?.body)), ['10-ITEM']);
      return Response.json({ code: 200000, result: rows });
    },
  });
  try {
    const r = await c.quoteEvidence(
      [{ manufacturer_id: '10', mpn: 'ITEM' }],
      new AbortController().signal,
    );
    assert.deepEqual(r.rows, rows);
  } finally {
    c.close();
  }
});
test('a discovery hint cannot approve the wrong orderable package or swapped physical pins', () => {
  const p = {
    mpn: 'OPA197IDBVR',
    manufacturer: 'Texas Instruments (TI)',
    package: 'SOT5',
    description: 'operational amplifier',
  };
  const pins = { '1': 'OUT', '2': 'V-', '3': 'IN+', '4': 'IN-', '5': 'V+' };
  assert.equal(transientSupportHint(p).status, 'binding_candidate');
  assert.equal(checkedCatalogBinding(p, pins).model?.id, 'catalog-opa197');
  assert.equal(checkedCatalogBinding({ ...p, package: 'DIP-14' }, pins).code, 'PACKAGE_UNVERIFIED');
  assert.equal(checkedCatalogBinding(p, { ...pins, '2': 'V+' }).code, 'PIN_MAP_MISMATCH');
  // The exposed pad is the ninth physical contact of TI's eight-lead DGN package.
  assert.equal(
    checkedCatalogBinding(
      { ...p, mpn: 'TPS7A1650DGNR', package: 'SOP9' },
      {
        '1': 'OUT',
        '2': 'DNC',
        '3': 'PG',
        '4': 'GND',
        '5': 'EN',
        '7': 'DELAY',
        '8': 'IN',
        '9': 'EP',
      },
    ).model?.id,
    'catalog-tps7a1650',
  );
});
