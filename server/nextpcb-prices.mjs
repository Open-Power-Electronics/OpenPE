import { readCatalogBytes } from './online-library-fetch.mjs';
import { verifyHqProduct } from './hq-product.mjs';

const endpoint = 'https://library.nextpcb.com/api/chiplet/kicad/searchSupplyChain';
const manufacturerIdPattern = /^[1-9]\d{0,18}$/;
const maxOffers = 4;
export const nextpcbSupplyBatchLimit = 50;
const invalidResponse = () =>
  new Error('Huaqiu returned an invalid supply-chain pricing response.');

function supplyKey(manufacturerId, mpn) {
  if (
    typeof manufacturerId !== 'string' ||
    !manufacturerIdPattern.test(manufacturerId) ||
    typeof mpn !== 'string' ||
    !mpn.trim() ||
    mpn.length > 200 ||
    /[\u0000-\u001f]/.test(mpn)
  )
    return '';
  return manufacturerId + '-' + mpn;
}

function readUsdOffer(row) {
  if (row.price === null) return null;
  if (!Array.isArray(row.price) || row.price.length > 32) throw invalidResponse();
  const quantities = new Set();
  const tiers = [];
  for (const tier of row.price) {
    if (!tier || !Object.hasOwn(tier, 'usd')) throw invalidResponse();
    if (tier.usd === null) continue;
    if (
      !Number.isSafeInteger(tier.breakMin) ||
      tier.breakMin <= 0 ||
      quantities.has(tier.breakMin) ||
      !Number.isFinite(tier.usd) ||
      tier.usd <= 0 ||
      tier.usd > 1_000_000_000
    )
      throw invalidResponse();
    quantities.add(tier.breakMin);
    tiers.push({ quantity: tier.breakMin, unitPrice: tier.usd });
  }
  if (!tiers.length) return null;
  if (typeof row.sku !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(row.sku))
    throw invalidResponse();
  return {
    sku: row.sku,
    tiers: tiers.sort((a, b) => a.quantity - b.quantity),
    ...(Number.isSafeInteger(row.stock) && row.stock >= 0 ? { stock: row.stock } : {}),
  };
}

/** Raw CAD-index supply response for trusted evidence recorders. This does
 * not establish storefront identity. Never combine manufacturers of the same MPN.
 * @param {typeof fetch} fetcher
 * @param {{manufacturer_id:string, mpn:string}[]} parts
 * @param {AbortSignal} signal
 */
export async function readNextpcbSupplyEvidence(fetcher, parts, signal) {
  if (!Array.isArray(parts) || !parts.length || parts.length > nextpcbSupplyBatchLimit)
    throw new Error('Invalid Huaqiu pricing batch size.');
  const keys = new Set();
  const mpns = new Set();
  for (const part of parts) {
    const key = supplyKey(part?.manufacturer_id, part?.mpn);
    if (!key || mpns.has(part.mpn.trim().toUpperCase()))
      throw new Error('Invalid or duplicate NextPCB pricing identity.');
    keys.add(key);
    mpns.add(part.mpn.trim().toUpperCase());
  }
  return readSupplyRows(fetcher, keys, signal);
}

async function readSupplyRows(fetcher, requests, signal) {
  const bytes = await readCatalogBytes(
    'Huaqiu supply chain',
    fetcher,
    endpoint,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      cache: 'no-store',
      body: JSON.stringify([...requests.keys()]),
    },
    1024 * 1024,
    signal,
  );
  let response;
  try {
    response = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch {
    throw invalidResponse();
  }
  if (
    response?.code !== 200000 ||
    !Array.isArray(response.result) ||
    response.result.length > requests.size * 32
  )
    throw invalidResponse();

  return { rows: response.result, checkedAt: new Date().toISOString(), endpoint };
}

async function readBatch(fetcher, requests, signal) {
  const { rows } = await readSupplyRows(fetcher, requests, signal);
  for (const row of rows) {
    const manufacturerId = Number.isSafeInteger(row?.mfgId) ? String(row.mfgId) : row?.mfgId;
    const key = supplyKey(manufacturerId, row?.mpn);
    if (!key || typeof row.vendor !== 'string') throw invalidResponse();
    const request = requests.get(key);
    if (request && row.vendor === 'hqself') request.rows.push(row);
  }
}

async function verifyOffers(fetcher, { part, rows }, signal) {
  const offers = [];
  const checked = new Map();
  let error;
  let inStock = false;
  let unknownStock = false;
  for (const row of rows) {
    if (offers.length >= maxOffers) break;
    let offer;
    try {
      offer = readUsdOffer(row);
    } catch {
      error = invalidResponse().message;
      continue;
    }
    const knownStock = Number.isSafeInteger(row.stock) && row.stock >= 0;
    if (!offer && !knownStock) {
      unknownStock = true;
      continue;
    }
    if (offers.some((item) => item.sku === row.sku)) continue;
    const identity = JSON.stringify([row.sku, row.distributorUrl]);
    if (!checked.has(identity) && checked.size >= maxOffers) {
      unknownStock = true;
      continue;
    }
    try {
      if (!checked.has(identity))
        checked.set(identity, verifyHqProduct(fetcher, part, row, signal));
      const manufacturer = await checked.get(identity);
      if (offer) offers.push({ ...offer, manufacturer });
      if (knownStock) inStock = inStock || row.stock > 0;
      else unknownStock = true;
    } catch (cause) {
      signal.throwIfAborted();
      if (cause.status === 403 || cause.status === 429) throw cause;
      error = 'Could not verify the HQ Online product identity.';
    }
  }
  return {
    quote: { currency: 'USD', checkedAt: Date.now(), offers },
    inStock: inStock ? true : !checked.size || unknownStock || error ? null : false,
    ...(error && !offers.length ? { error } : {}),
  };
}

/**
 * @param {typeof fetch} fetcher
 * @param {{manufacturer_id: string, manufacturer: string, mpn: string}[]} parts
 * @param {AbortSignal} signal
 * @param {(index: number, result: Awaited<ReturnType<typeof verifyOffers>>) => void} [onChecked]
 */
export async function readNextpcbSupplyPrices(fetcher, parts, signal, onChecked) {
  if (!Array.isArray(parts) || !parts.length || parts.length > nextpcbSupplyBatchLimit)
    throw new Error('Invalid Huaqiu pricing batch size.');
  const keys = new Set();
  const occurrences = new Map();
  const batches = [];
  // A repeated MPN in one request gets the first manufacturer's SKU, even
  // when the response has the expected mfgId. Split before sending anything.
  parts.forEach((part, position) => {
    const key = supplyKey(part?.manufacturer_id, part?.mpn);
    if (
      !key ||
      keys.has(key) ||
      typeof part.manufacturer !== 'string' ||
      !part.manufacturer.trim() ||
      part.manufacturer.length > 200
    )
      throw new Error('Invalid or duplicate NextPCB pricing identity.');
    keys.add(key);
    const mpn = part.mpn.trim().toUpperCase();
    const index = occurrences.get(mpn) ?? 0;
    occurrences.set(mpn, index + 1);
    const request = { part, position, rows: [] };
    (batches[index] ??= new Map()).set(key, request);
  });
  const control = new AbortController();
  const checked = AbortSignal.any([signal, control.signal]);
  /** @type {Awaited<ReturnType<typeof verifyOffers>>[]} */
  const results = new Array(parts.length);
  // Keep the worker bound across split MPN batches. A free worker can start
  // the next isolated batch while others verify earlier product pages.
  function* requests() {
    for (const batch of batches) {
      checked.throwIfAborted();
      const loaded = readBatch(fetcher, batch, checked);
      for (const request of batch.values()) yield { request, loaded };
    }
  }
  const queue = requests();
  try {
    await Promise.all(
      Array.from({ length: Math.min(3, parts.length) }, async () => {
        for (const { request, loaded } of queue) {
          await loaded;
          checked.throwIfAborted();
          const result = await verifyOffers(fetcher, request, checked);
          checked.throwIfAborted();
          results[request.position] = result;
          onChecked?.(request.position, result);
        }
      }),
    );
    signal.throwIfAborted();
    return results;
  } finally {
    control.abort();
  }
}
