const manufacturerPaths = new Map([
  ['www.ti.com', /^\/lit\//],
  [
    'www.st.com',
    /^\/(?:resource\/en\/datasheet|content\/ccc\/resource\/technical\/document|internet\/com\/TECHNICAL_RESOURCES)\//,
  ],
  ['ww1.microchip.com', /^\/downloads\//],
  ['www.analog.com', /^\/(?:media|static)\//],
  ['www.onsemi.com', /^\/(?:pub|pub_link|pdf|download)\//],
  ['www.nxp.com', /^\/docs\//],
  ['www.vishay.com', /^\/docs\//],
  ['www.infineon.com', /^\/dgdl\//],
  ['assets.nexperia.com', /^\/documents\//],
  ['www.diodes.com', /^\/(?:assets|_files)\//],
  ['datasheets.maximintegrated.com', /^\/en\/ds\//],
  ['www.minicircuits.com', /^\/pdfs\/[A-Za-z0-9_+.-]+\.pdf$/i],
]);
const nextPcbHosts = new Set(['file.elecfans.com', 'file1.elecfans.com', 'file.eda.cn']);

export function catalogPdfUrl({ value, code }, source) {
  if (source === 'huaqiu' && typeof value === 'string' && value.startsWith('//'))
    value = 'https:' + value;
  if (
    typeof value !== 'string' ||
    value.length > 4096 ||
    !/^https?:\/\//i.test(value) ||
    /[\\\u0000-\u0020\u007f]/.test(value)
  )
    return null;
  const url = URL.parse(value);
  if (!url || url.port || url.username || url.password || !/\.pdf$/i.test(url.pathname))
    return null;
  url.hash = '';
  if (source === 'jlcpcb') {
    const file = /^\/smtDataManualFile\/\d+-(C[1-9]\d{0,11})\.pdf$/.exec(url.pathname);
    return url.protocol === 'https:' &&
      url.hostname === 'jlc-prod-smt.oss-eu-central-1.aliyuncs.com' &&
      file &&
      file[1] === code
      ? url.href
      : null;
  }
  if (source !== 'huaqiu' && source !== 'kicad') return null;
  const supplierAsset =
    source === 'huaqiu' && nextPcbHosts.has(url.hostname) && /^\/web[12]\/M00\//.test(url.pathname);
  if (!supplierAsset && !manufacturerPaths.get(url.hostname)?.test(url.pathname)) return null;
  url.protocol = 'https:';
  url.search = '';
  return url.href;
}
