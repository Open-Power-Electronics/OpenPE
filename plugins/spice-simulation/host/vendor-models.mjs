import { CatalogHttpError, readCatalogBytes } from '../../../server/library/online-fetch.mjs';
import sources from '../resources/model-sources.json' with { type: 'json' };
import { archiveLimit } from './model-import.mjs';
import { searchTiModels, tiProductNumber } from './ti-model-search.mjs';

const names = new Map(sources.map(({ value, label }) => [value, label]));
const origins = {
  ti: 'https://www.ti.com',
  adi: 'https://www.analog.com',
  infineon: 'https://www.infineon.com',
  wurth: 'https://www.we-online.com',
  st: 'https://www.st.com',
  vishay: 'https://www.vishay.com',
  toshiba: 'https://toshiba.semicon-storage.com',
  onsemi: 'https://www.onsemi.com',
  coilcraft: 'https://www.coilcraft.com',
  nexperia: 'https://www.nexperia.com',
  microchip: 'https://www.microchip.com',
};

export function modelPartNumber(source, input) {
  if (!names.has(source) || typeof input !== 'string' || input.length > 40) return null;
  if (/[^\x20-\x7e]/.test(input) || input.includes('..')) return null;
  if (source === 'ti') return tiProductNumber(input);
  const part = input.trim().toUpperCase();
  if (!part && (source === 'wurth' || source === 'coilcraft')) return '';
  return /^[A-Z0-9][A-Z0-9_.-]{1,39}$/.test(part) ? part : null;
}

// Official family archives. Numeric prefixes locate series, not individual
// declarations. Only the inspected library can establish device membership.
const wurthSeries = [
  ['WE-PD', /^7(?:4477[0178]|68771)/, '26a'],
  ['WE-PD2', /^74477[3-6]/, '26a'],
  ['WE-HCI', /^7443(?:1[01346]|2[35]|55)/, '26a'],
  ['WE-MAPI', /^744383/, '24a'],
  ['WE-LHMI', /^744373/, '24b'],
  ['WE-XHMI', /^744393/, '25b'],
  ['WE-TPC', /^7440(?:2[589]|3[01]|[45][23]|6[25689]|7[01])/, '23a'],
  ['WE-DD', /^74487[013478]/, '22a'],
  ['WE-CMB', /^74482[1-6]/, '26a'],
  ['WE-CMBNC', /^74480[1-6]/, '25a'],
  ['WE-OLLT', /^750(?:31[267]|81[137])/, '25a'],
  ['WE-FB', /^750(?:31[01]|370|811)/, '22b', '22a'],
  ['WE-FLEX', /^749196/, null, '23a'],
];

function wurthModels(part) {
  return wurthSeries.flatMap(([series, prefix, pspice, ltspice = pspice]) => {
    if (part && part !== series && !(/^\d{7,15}$/.test(part) && prefix.test(part))) return [];
    return [
      ['PSpice', pspice],
      ['LTSpice', ltspice],
    ].flatMap(([format, revision]) => {
      if (!revision) return [];
      const stem = `${format}_${series}`;
      return [
        {
          title: `${series} series · ${format === 'LTSpice' ? 'LTspice' : format}`,
          filename: `${stem} (rev${revision}).zip`,
          url: `${origins.wurth}/components/products/download/${stem}%20%28rev${revision}%29.zip`,
        },
      ];
    });
  });
}

const coilcraftModels = [
  {
    title: 'Coilcraft power and RF inductors · PSpice library',
    filename: 'Coilcraft_PSpiceLib.zip',
    url: 'https://www.coilcraft.com/getmedia/83078e07-32c0-4803-97a6-644708a2e94d/Coilcraft_PSpiceLib.zip',
  },
  // LTspice members depend on CoilcraftTemplates.lib. Do not present an
  // isolated template or a partial multi-file device as a local library.
  {
    title: 'Coilcraft power and RF inductors · LTspice library',
    filename: 'CoilcraftLTLibrary.zip',
    url: manufacturerPage('coilcraft', ''),
    website: true,
  },
];

// These parts publish standalone text models on the manufacturer's asset host.
// The product page's Support table is populated in the browser.
const nexperiaTextModels = new Set([
  '1N4148',
  'BAS16',
  'BAV99',
  'BC807DS',
  'BC807-25',
  'BC817-25',
  'BC817-40',
  'BC846B',
  'BC847A',
  'BC847B',
  'BC847C',
  'BC856B',
  'BC857B',
  'MMBT3904',
]);

function stCategory(part) {
  if (/^(?:STPS|STTH|STBR|STTA)/.test(part)) return 'diodes-and-rectifiers';
  if (/^(?:ESD|ESDA|SMAJ|SMBJ|SMCJ|USB|SMA6|SM6|P6KE)/.test(part))
    return 'protections-and-emi-filters';
  return 'power-transistors';
}

// No renderer-supplied URL is ever opened. Product and index pages are also
// available when a manufacturer requires sign-in or a browser-only download.
export function manufacturerPage(source, input) {
  if (!names.has(source)) throw new Error('Choose a SPICE model manufacturer.');
  const part = input === '' ? '' : modelPartNumber(source, input);
  if (part === null) throw new Error('Enter a manufacturer part number.');
  const lower = part.toLowerCase();
  const routes = {
    ti: part ? `/product/${part}` : '/en-us/design-development/design-simulation-tools',
    adi: part
      ? `/en/products/${lower}.html`
      : '/en/resources/design-tools-and-calculators/ltspice-simulator.html',
    infineon: part
      ? `/part/${part}`
      : '/design-resources/simulation-modeling/power-mosfet-simulation-models',
    wurth: /^WE-[A-Z0-9-]+$/.test(part)
      ? `/en/components/products/${part}`
      : '/en/support/design-tools/libraries/ltspice',
    st: part ? `/en/${stCategory(part)}/${lower}.html` : '/en/power-transistors/power-mosfets.html',
    vishay: '/en/how/design-support-tools/?category=74',
    toshiba: part
      ? `/info/lookup.jsp?pid=${part}`
      : '/us/semiconductor/product/motor-driver-ics/pspice-model-download.html',
    onsemi: '/design/technical-documentation/simulation-spice-models',
    coilcraft: '/en-us/models/spice/',
    nexperia: part ? `/product/${part}` : '/documentation-center?searchSubcategory=model',
    microchip: part ? `/en-us/product/${lower}` : '/en-us/mindi-sw-library',
  };
  return origins[source] + routes[source];
}

const label = (text) =>
  text
    .replace(/<[^>]*>/g, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 200);

function vishayModels(html, part) {
  const script = /<script id="__NEXT_DATA__" type="application\/json">([\s\S]*?)<\/script>/.exec(
    html,
  );
  let rows;
  try {
    rows = script && JSON.parse(script[1]).props?.pageProps?.queryResults;
  } catch {
    throw new Error('Vishay returned unreadable model metadata.');
  }
  if (!Array.isArray(rows)) throw new Error('The Vishay model catalog is unavailable.');
  const results = new Map();
  for (const row of rows) {
    if (
      row?.design_tool_type !== 'SPICE Model' ||
      typeof row.P1006 !== 'string' ||
      typeof row.design_tool_url !== 'string'
    )
      continue;
    const match = /^\/docs\/\d{4,8}\/([a-z0-9][a-z0-9_.-]{0,95}\.(?:lib|txt|mod|zip|cir))$/i.exec(
      row.design_tool_url,
    );
    if (!match || ![row.P1006, match[1]].some((s) => s.toUpperCase().includes(part))) continue;
    const url = origins.vishay + row.design_tool_url;
    if (!results.has(url)) results.set(url, { title: label(row.P1006), filename: match[1], url });
    if (results.size === 48) break;
  }
  return [...results.values()];
}

// Toshiba's public part-number lookup resolves to a regional product page.
// Only follow the exact product on the same origin. Leave the download consent
// form to the user in the system browser.
async function toshibaProduct(part, fetcher, signal) {
  const url = manufacturerPage('toshiba', part);
  const reply = await fetcher(url, {
    signal,
    redirect: 'manual',
    credentials: 'omit',
    cache: 'no-store',
  });
  await reply.body?.cancel();
  if (reply.status === 404) return null;
  const location = reply.headers.get('location');
  if (reply.redirected || ![301, 302, 307, 308].includes(reply.status) || !location)
    throw new Error('Toshiba did not return a product page.');
  const target = new URL(location, url);
  if (
    target.origin !== origins.toshiba ||
    target.username ||
    target.password ||
    target.search ||
    target.hash ||
    !/^\/(?:us|eu|ap|jp|cn|tw|kr)\/semiconductor\/product\/(?:[a-z0-9-]+\/){1,6}detail\.[a-z0-9_.-]+\.html$/i.test(
      target.pathname,
    ) ||
    !target.pathname.endsWith(`/detail.${part}.html`)
  )
    throw new Error('Unexpected Toshiba product location.');
  return target.href;
}

// Infineon lists these public packages in the MOSFET simulation catalog,
// separately from the interactive resources tab on the product page.
const infineonPackages = new Map([
  ['BSC040N08NS5', 'optimos-powermosfet-pspice-80v-n-channel'],
  ['IRF640N', 'spice-irf640n'],
  ['IRF640NS', 'spice-irf640n'],
]);

function microchipFile(url, title) {
  if (typeof url !== 'string' || typeof title !== 'string' || url.includes('..')) return;
  const link =
    /^https:\/\/ww1\.microchip\.com\/downloads\/(?:[a-z0-9_-]+\/){1,8}([a-z0-9_.-]{1,96}\.(?:lib|zip|cir|txt))$/i.exec(
      url,
    );
  if (link && /spice|mindi/i.test(url + title))
    return { filename: link[1], title: label(title) || link[1], url };
}

function microchipModels(html, models) {
  const attribute = /\sdata-spicemodels='([^']+)'/i.exec(html);
  if (!attribute) return;
  let records;
  try {
    records = JSON.parse(attribute[1].replace(/&#34;|&quot;/gi, '"').replace(/&amp;/gi, '&'));
  } catch {
    throw new Error('Microchip returned unreadable SPICE model metadata.');
  }
  if (!Array.isArray(records)) return;
  for (const row of records) {
    const model = microchipFile(row?.['mchp:Link'], row?.['dc:title']);
    if (model) models.set(model.url, model);
    if (models.size >= 48) break;
  }
}

function productModels(source, part, html) {
  const origin = origins[source];
  const models = new Map();
  if (source === 'microchip') microchipModels(html, models);
  // Restrict each catalog to its own model links. Ignore third-party domains,
  // userinfo, traversal, query strings, and product artwork or simulation tools.
  for (const m of html.matchAll(/<a\b([^>]{1,4096})>/gi)) {
    const href = /\shref=["']([^"']{1,1024})["']/i.exec(m[1])?.[1].replace(/&amp;/g, '&');
    if (!href || /(?:\.\.|[\\\x00-\x1f#])/.test(href)) continue;
    const relative = href.startsWith(origin + '/') ? href.slice(origin.length) : href;
    const caption = html
      .slice(m.index + m[0].length, m.index + m[0].length + 1200)
      .split(/<\/a>/i)[0];
    const title = label(caption);
    let model;
    switch (source) {
      case 'adi': {
        const match =
          /^\/(?:en\/license\/spice-models\.html\?mediaPath=\/)?media\/en\/simulation-models\/spice-models\/([a-z0-9_.-]+\.(?:cir|lib|zip|mod|txt))(?:&modelType=spice-models)?$/i.exec(
            relative,
          );
        if (match)
          model = {
            filename: match[1],
            title: title || `${part} SPICE model`,
            website: true,
            url: `${origin}/en/license/spice-models.html?mediaPath=/media/en/simulation-models/spice-models/${match[1]}&modelType=spice-models`,
          };
        break;
      }
      case 'toshiba': {
        const link =
          /^\/info\/docget\.jsp\?did=(\d{1,9})&prodName=([a-z0-9_.-]+)&displang=en$/i.exec(
            relative,
          );
        const format = /\b(PSpice|LTspice|SPICE)\s+Model\b/i.exec(title)?.[1];
        if (link && link[2] === part && format)
          model = {
            filename: `${part} · ${format}`,
            title: `${format} model · Toshiba ${link[1]}`,
            url: origin + relative,
            website: true,
          };
        break;
      }
      case 'onsemi': {
        const link =
          /^\/download\/models\/(lib|mod|sp2|sp3|zip|cir|spice)\/([a-z0-9][a-z0-9 _.-]{0,95}\.\1)$/i.exec(
            relative,
          );
        if (
          link &&
          /\sdata-gate-level="0"/i.test(m[1]) &&
          (link[1] !== 'zip' || /spice/i.test(title + link[2]))
        )
          model = { filename: link[2], title: title || part, url: new URL(relative, origin).href };
        break;
      }
      case 'st': {
        const link =
          /^\/resource\/en\/spice_model\/([a-z0-9_.-]{1,96}\.zip)(?:\?download=true)?$/i.exec(
            relative,
          );
        if (link)
          model = {
            filename: link[1],
            title: title.length > 3 ? title : `${part} SPICE model`,
            url: `${origin}/resource/en/spice_model/${link[1]}`,
          };
        break;
      }
      case 'infineon': {
        const link =
          /^\/assets\/row\/public\/documents\/\d+\/\d+\/([a-z0-9_-]+-simulationmodels-en\.zip)$/i.exec(
            relative,
          );
        if (link && /spice/i.test(link[1] + title))
          model = { filename: link[1], title: title || part, url: origin + relative };
        break;
      }
      case 'nexperia': {
        const link =
          /^https:\/\/assets\.nexperia\.com\/documents\/(?:spice-model|simulation-model)\/([a-z0-9_.-]{1,96}\.(?:prm|lib|mod|zip|cir|txt))$/i.exec(
            href,
          );
        if (link) model = { filename: link[1], title: title || part, url: href };
        break;
      }
      case 'microchip':
        model = microchipFile(href, title);
        break;
    }
    if (model && !models.has(model.url)) models.set(model.url, model);
    if (models.size >= 48) break;
  }
  return [...models.values()];
}

export async function searchModelPackages(source, part, fetcher, signal) {
  if (source === 'ti') return (await searchTiModels(part, fetcher, signal)).models;
  if (source === 'wurth') return wurthModels(part);
  if (source === 'coilcraft') return coilcraftModels;
  if (source === 'infineon' && infineonPackages.has(part)) {
    const filename = `infineon-${infineonPackages.get(part)}-simulationmodels-en.zip`;
    return [
      {
        title: `${part} · MOSFET SPICE models`,
        filename,
        url: `${origins.infineon}/assets/row/public/documents/24/50/${filename}`,
      },
    ];
  }
  // This public package is shared by the five MCP600x product pages. Some
  // regions serve only an interactive shell instead of their resource table.
  if (source === 'microchip' && /^(?:MCP6001[RU]?|MCP6002|MCP6004)$/.test(part))
    return [
      {
        title: 'SPICE model for MCP6001/1R/1U/2/4',
        filename: 'MCP6001_MM_G.zip',
        url: 'https://ww1.microchip.com/downloads/aemDocuments/documents/OTH/ProductDocuments/BoardDesignFiles/MCP6001_MM_G.zip',
      },
    ];
  if (source === 'nexperia' && nexperiaTextModels.has(part))
    return [
      {
        title: `${part} SPICE model`,
        filename: `${part}.txt`,
        url: `https://assets.nexperia.com/documents/spice-model/${part}.txt`,
      },
    ];
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(15000)]);
  const name = names.get(source);
  try {
    const url =
      source === 'toshiba'
        ? await toshibaProduct(part, fetcher, deadline)
        : source === 'onsemi'
          ? `${origins.onsemi}/products/fragment/${part.toLowerCase()}/technical-documentation-tab`
          : manufacturerPage(source, part);
    if (!url) return [];
    const bytes = await readCatalogBytes(
      `${name} model catalog`,
      fetcher,
      url,
      { cache: 'no-store', headers: { Accept: 'text/html' } },
      4 * 1024 * 1024,
      deadline,
    );
    const html = bytes.toString('utf8');
    if (!html.trim())
      throw new Error(`${name} returned no product information. Open the manufacturer site.`);
    return source === 'vishay' ? vishayModels(html, part) : productModels(source, part, html);
  } catch (error) {
    signal.throwIfAborted();
    if (error instanceof CatalogHttpError && error.status === 404) return [];
    if (deadline.aborted) throw new Error(`${name} model search timed out. Try again.`);
    if (error instanceof TypeError)
      throw new Error(`Could not reach ${name}. Check your internet connection and try again.`);
    throw error;
  }
}

export function fetchVendorPackage(source, choice, fetcher, signal) {
  if (choice.website || !choice.url) throw new Error('Use the manufacturer site for this model.');
  return readCatalogBytes(
    `${names.get(source)} model`,
    fetcher,
    choice.url,
    { cache: 'no-store', headers: { Accept: '*/*' } },
    archiveLimit,
    signal,
    source === 'coilcraft' ? { retryStall: 'archive' } : undefined,
  );
}
