import { readCatalogBytes } from './online-library-fetch.mjs';
import { isStorefrontAlias } from './library-prices.mjs';

// The supply API can echo the requested manufacturer and MPN for a different SKU.
// Only the canonical storefront product can corroborate that association.
const productUrl =
  /^https:\/\/www\.hqonline\.com\/product-detail\/[a-zA-Z0-9_-]{1,480}-([1-9]\d{0,18})$/;
const mismatch = () => new Error('Could not verify the HQ Online product identity.');

export function matchesHqSku(url, sku) {
  return (
    typeof url === 'string' &&
    url.length <= 560 &&
    typeof sku === 'string' &&
    productUrl.exec(url)?.[1] === sku
  );
}

export function manufacturerMatches(catalog, storefront) {
  if (!catalog?.trim() || !storefront?.trim()) return false;
  const name = catalog.trim().toUpperCase();
  const actual = storefront.trim().toUpperCase();
  if (name === actual) return true;
  const alias = /^(.+) \(([A-Z][A-Z0-9]{1,15})\)$/.exec(name);
  if (alias && (alias[1] === actual || alias[2] === actual)) return true;
  return (
    isStorefrontAlias(name, actual) ||
    (name === 'ANALOG DEVICES' && (actual === 'ADI' || actual === 'ADI(亚德诺)')) ||
    (name === 'PUOLOP' && actual === 'PUOLOP(迪浦)') ||
    (name === 'KOA' && actual === 'KOA SPEER(日本兴亚)') ||
    (name === 'ANBON' && actual === 'ANBON(安邦)')
  );
}

function productFields(html) {
  const fields = new Map();
  const pattern =
    /<span class="info-item-label font-bold"[^>]{0,160}>(Mfr Part #|Manufacturer)<\/span>\s*<span class="info-item-content"[^>]{0,160}>([^<]{1,240})<\/span>/g;
  for (const [, label, value] of html.matchAll(pattern)) {
    if (fields.has(label)) throw mismatch();
    fields.set(label, value.trim().replaceAll('&amp;', '&'));
  }
  return fields;
}

export async function verifyHqProduct(fetcher, part, row, signal) {
  const url = row.distributorUrl;
  if (!matchesHqSku(url, row.sku) || !part.manufacturer?.trim()) throw mismatch();
  const bytes = await readCatalogBytes(
    'HQ Online',
    fetcher,
    url,
    { headers: { Accept: 'text/html' }, cache: 'no-store' },
    512 * 1024,
    signal,
  );
  const html = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  const canonical = [
    ...html.matchAll(/<link\b[^>]{0,256}\brel="canonical"\s+href="([^"]{1,560})"[^>]{0,100}>/g),
  ];
  if (canonical.length !== 1 || canonical[0][1] !== url) throw mismatch();
  const fields = productFields(html);
  const manufacturer = fields.get('Manufacturer');
  if (
    fields.get('Mfr Part #') !== part.mpn ||
    !manufacturer ||
    manufacturer.length > 200 ||
    /[\u0000-\u001f]/.test(manufacturer) ||
    !manufacturerMatches(part.manufacturer, manufacturer)
  )
    throw mismatch();
  return manufacturer;
}
