// SPDX-License-Identifier: Apache-2.0
// Development-only read-only lookup. Use OpenPE's own catalog providers.
// Only the curated public order codes or exact core MPN leave the machine.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { createJlcpcbLibrary } from '../server/jlcpcb-library.mjs';
import { readLcscPrices } from '../server/library-prices.mjs';

const args = process.argv.slice(2);
const online = args[0] === '--online';
if (online) args.shift();
const { parts, projects } = JSON.parse(
  await readFile('resources/example-catalog/power-sourcing.json', 'utf8'),
);
const used = new Set();
let count = 0;
for (const [stem, entries] of Object.entries(projects)) {
  const refs = new Set();
  for (const [code, list] of Object.entries(entries)) {
    assert.match(code, /^C[1-9]\d{0,11}$/);
    const item = parts[code];
    assert.ok(item?.mpn && item.manufacturer && typeof item.package === 'string', code);
    assert.ok(!item.provider || item.provider === 'LCSC', code);
    if (item.provider) assert.match(item.mpn, /^[A-Za-z0-9._-]{1,48}$/);
    assert.ok(list.length, code);
    used.add(code);
    for (const ref of list) {
      assert.ok(!refs.has(ref), stem + ' ' + ref);
      refs.add(ref);
    }
  }
  count += refs.size;
  console.log(stem, refs.size, 'catalog selections');
}
assert.deepEqual(used, new Set(Object.keys(parts)));
for (const code of args) assert.ok(used.has(code), 'Use a curated order code.');
console.log(count, 'selections across', used.size, 'catalog entries.');
if (!online) console.log('Offline consistency only. Use --online for fresh matches.');
else {
  const service = createJlcpcbLibrary({ allowModelDownloads: false });
  async function verify(code) {
    const item = parts[code];
    if (item.provider === 'LCSC') {
      const offers = await readLcscPrices(fetch, { mpn: item.mpn }, AbortSignal.timeout(24000));
      const match = offers.find((entry) => entry.sku === code);
      assert.equal(
        match?.manufacturer,
        item.manufacturer,
        code + ' exact LCSC MPN or manufacturer changed',
      );
      return;
    }
    const page = await service.request({
      action: 'search',
      kind: 'symbols',
      query: code,
      includeAssetStatus: true,
    });
    const found = page.entries.find((e) => e.id === 'JLCPCB:' + code);
    assert.ok(found, code + ' missing from JLCPCB results');
    assert.deepEqual(
      [found.name, found.manufacturer, found.package === '-' ? '' : found.package],
      [item.mpn, item.manufacturer, item.package],
      code,
    );
  }
  const requested = args.length ? [...new Set(args)] : [...used];
  let valid = 0;
  try {
    for (const code of requested) {
      if (valid) await delay(2500);
      for (let retry = 0; ; retry++) {
        try {
          await verify(code);
          break;
        } catch (error) {
          if (retry >= 2 || error instanceof assert.AssertionError) throw error;
          const limited =
            error.status === 429 ||
            error.status === 403 ||
            /429|403|too many|cooldown/i.test(error.message);
          await delay(
            limited ? Math.max(125000, (error.retryAfterMs || 0) + 1000) : 4000 * (retry + 1),
          );
        }
      }
      console.log(++valid, code, parts[code].mpn);
    }
  } finally {
    service.close();
  }
  console.log(valid, 'live identities matched on', new Date().toISOString());
}
