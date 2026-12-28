import { manufacturerMatches, matchesHqSku } from './hq-product.mjs';

export const hqPageSize = 50;
const origin = 'https://www.hqonline.com/api/goods/';
const invalid = () => new Error('HQ Online returned an invalid search page.');

function label(value) {
  if (typeof value === 'string' && value.length <= 200 && !/[\u0000-\u001f\u007f]/.test(value))
    return value.trim();
}

async function request(read, path, body, signal) {
  const options = body
    ? {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify(body),
        cache: 'no-store',
      }
    : { headers: { Accept: 'application/json' }, cache: 'no-store' };
  const src = await read(origin + path, options, 2_000_000, signal);
  let data;
  try {
    data = JSON.parse(src);
  } catch {
    throw invalid();
  }
  if (data?.retCode !== 200 || !data.result) throw invalid();
  return data.result;
}

export async function hqCategories(read, signal) {
  const groups = await request(read, 'hqEcsDgkCategoryIndex/getList', null, signal);
  if (!Array.isArray(groups) || !groups.length || groups.length > 2000) throw invalid();
  const ids = new Set();
  let count = 0;
  function nodes(rows, root) {
    if (!Array.isArray(rows) || rows.length > 2000) throw invalid();
    const seen = new Map();
    for (const row of rows) {
      const id = String(row?.catId);
      const name = label(row?.itemName);
      if (
        ++count > 2000 ||
        !Number.isSafeInteger(row.catId) ||
        !/^[1-9]\d{0,9}$/.test(id) ||
        !name ||
        !Array.isArray(row.secondIndexItemList) ||
        (!root && row.secondIndexItemList.length)
      )
        throw invalid();
      // The store lists Active Filters twice with the same catId and name.
      if (!root && seen.get(id)?.name === name) continue;
      if (ids.has(id)) throw invalid();
      ids.add(id);
      seen.set(id, { id, name, children: root ? nodes(row.secondIndexItemList, false) : [] });
    }
    return [...seen.values()].sort(
      (a, b) => a.name.localeCompare(b.name, 'en') || a.id.localeCompare(b.id),
    );
  }
  const categories = nodes(
    groups.flatMap((group) => group?.firstIndexItemList),
    true,
  );
  if (!categories.length) throw invalid();
  return { categories, ids: [...ids] };
}

function product(row, prices) {
  // Some storefront products have no maker. Preserve their cursor positions
  // without admitting unverifiable products or dropping a whole search page.
  const sku = String(row?.goodsId);
  const number = label(row?.goodsNo);
  const name = label(row?.goodsName);
  const manufacturer = label(row?.brandName);
  if (
    !Number.isSafeInteger(row?.goodsId) ||
    row.goodsId <= 0 ||
    !number ||
    !/^[A-Za-z0-9_-]{1,64}$/.test(number) ||
    !name ||
    !manufacturer ||
    !matchesHqSku(row.url, sku)
  )
    return null;
  const stock =
    Number.isSafeInteger(row.spotNumber) && row.spotNumber >= 0 ? row.spotNumber : undefined;
  const tiers = [];
  const quantities = new Set();
  let malformed = false;
  if (row.price != null) {
    if (!Array.isArray(row.price) || row.price.length > 32) malformed = true;
    else
      for (const tier of row.price) {
        const quantity = tier?.purchases;
        const unitPrice = tier?.unitPrice;
        if (
          String(tier?.goodsId) !== sku ||
          !Number.isSafeInteger(quantity) ||
          quantity <= 0 ||
          quantities.has(quantity) ||
          !Number.isFinite(unitPrice) ||
          unitPrice <= 0 ||
          unitPrice > 1_000_000_000
        ) {
          malformed = true;
          break;
        }
        quantities.add(quantity);
        tiers.push({ quantity, unitPrice });
      }
  }
  return {
    sku,
    number,
    name,
    manufacturer,
    package: label(row.encap) ?? '',
    description: typeof row.goodsDesc === 'string' ? row.goodsDesc.slice(0, 4096) : '',
    hasPrice: malformed ? null : tiers.length > 0,
    inStock: stock === undefined ? null : stock > 0,
    ...(prices &&
      !malformed &&
      tiers.length && {
        offer: {
          sku,
          manufacturer,
          ...(stock !== undefined && { stock }),
          tiers: tiers.sort((a, b) => a.quantity - b.quantity),
        },
      }),
  };
}

export async function hqPage(read, keyword, category, current, signal, prices = false) {
  const page = await request(
    read,
    category ? 'products/list' : 'products/search',
    {
      ...(category ? { catId: Number(category), attr: [] } : { keyword }),
      current,
      size: hqPageSize,
    },
    signal,
  );
  if (
    !Array.isArray(page.records) ||
    page.records.length > hqPageSize ||
    !Number.isSafeInteger(page.total) ||
    page.total < 0 ||
    page.current !== current ||
    page.size !== hqPageSize ||
    (page.records.length && (current - 1) * hqPageSize + page.records.length > page.total)
  )
    throw invalid();
  const rows = page.records.map((row) => product(row, prices));
  if (
    prices &&
    rows.some(
      (row, i) =>
        !row && (page.records[i]?.goodsNo === keyword || page.records[i]?.goodsName === keyword),
    )
  )
    throw invalid();
  return { rows, total: page.total };
}

export function matchesHqProduct(entry, goods) {
  return (
    entry.name.trim().toUpperCase() === goods.name.toUpperCase() &&
    manufacturerMatches(entry.manufacturer, goods.manufacturer)
  );
}

export async function hqQuote(read, part, known, signal) {
  const { rows } = await hqPage(read, known?.number ?? part.mpn, '', 1, signal, true);
  const entry = { manufacturer: part.manufacturer, name: part.mpn };
  const matches = rows.filter(
    (row) =>
      row &&
      (!known || (row.sku === known.sku && row.number === known.number)) &&
      matchesHqProduct(entry, row),
  );
  if (
    matches.some((row) => row.hasPrice === null) ||
    (known &&
      rows.some((row) => row?.sku === known.sku || row?.number === known.number) &&
      matches.length !== 1)
  )
    throw new Error('HQ Online could not verify the selected product.');
  const distinct = new Map(matches.map((row) => [row.sku, row]));
  if (distinct.size !== matches.length) throw invalid();
  const offers = matches.flatMap((row) => (row.offer ? [row.offer] : [])).slice(0, 4);
  const stock = matches.filter((row) => !offers.length || offers.includes(row.offer));
  return {
    currency: 'USD',
    checkedAt: Date.now(),
    offers,
    inStock: stock.some((row) => row.inStock)
      ? true
      : stock.length && stock.every((row) => row.inStock === false)
        ? false
        : null,
  };
}
