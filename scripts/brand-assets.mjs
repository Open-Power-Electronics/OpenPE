import sharp from 'sharp';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { writeInstallerUi } from './installer-ui-assets.mjs';

// The editable mark is the only source for icon geometry. All exports retain
// transparency; the presentation sheet alone supplies light and dark surfaces.
const root = new URL('../', import.meta.url);
const at = (name) => fileURLToPath(new URL(name, root));
const master = await readFile(at('public/brand/openpe-mark.svg'), 'utf8');
const paths = (svg) => svg.match(/<path\b[^>]*\/>/g)?.join('\n');
const geometry = paths(master);
const body = geometry?.match(/<path\b[^>]*data-role="body"[^>]*\/>/)?.[0];
const signal = geometry?.match(/<path\b[^>]*data-role="signal"[^>]*\/>/)?.[0];
if (!geometry || !body || !signal)
  throw new Error('The OpenPE logo master must contain body and signal SVG paths.');
const signalGreen = signal.match(/\bstroke="(#[\da-f]{6})"/i)?.[1];
const outlineGreen = body.match(/\bstroke="(#[\da-f]{6})"/i)?.[1];
if (!signalGreen || !outlineGreen)
  throw new Error('The OpenPE signal and outline must have six-digit stroke colours.');
const loadingLayer = (title, path) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 64 64">\n  <title>OpenPE — ${title}</title>\n  ${path}\n</svg>\n`;
await writeFile(
  at('public/brand/openpe-loading-body.svg'),
  loadingLayer('Loading mark', body),
);
await writeFile(at('public/brand/openpe-signal.svg'), loadingLayer('Loading signal', signal));

const charcoal = '#292929';
const lightHeading = '#1f2622';
const darkHeading = '#f0f0f0';
const mono = master
  .replace(
    /(<path data-role="body"[^>]*?) stroke="[^"]*" stroke-width="[^"]*" stroke-linejoin="[^"]*" paint-order="[^"]*"/,
    '$1',
  )
  .replaceAll(signalGreen, charcoal)
  .replace('</title>', ', monochrome</title>');
await writeFile(at('public/brand/openpe-mark-mono.svg'), mono);

const wordmark = paths(await readFile(at('assets/openpe-wordmark.svg'), 'utf8'));
if (!wordmark) throw new Error('The OpenPE wordmark must contain SVG paths.');

// Match the website hero at its desktop size, where the wordmark is 0.72 of the mark size.
const markSize = 59;
const gap = 10;
const padding = 5;
const wordmarkScale = (markSize * 0.72) / 19;
const wordmarkHeight = 28 * wordmarkScale;
const lockupWidth = Math.ceil(2 * padding + markSize + gap + 70 * wordmarkScale);
const lockupHeight = Math.ceil(2 * padding + Math.max(markSize, wordmarkHeight));

function lockup(foreground) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${lockupWidth}" height="${lockupHeight}" viewBox="0 0 ${lockupWidth} ${lockupHeight}">
  <title>OpenPE</title>
  <g transform="translate(${padding} ${(lockupHeight - markSize) / 2}) scale(${markSize / 64})">${geometry}</g>
  <g transform="translate(${padding + markSize + gap} ${((lockupHeight - wordmarkHeight) / 2).toFixed(3)}) scale(${wordmarkScale.toFixed(5)})" fill="${foreground}">${wordmark}</g>
</svg>
`;
}
await writeFile(at('public/brand/openpe-lockup.svg'), lockup(lightHeading));
await writeFile(at('public/brand/openpe-lockup-dark.svg'), lockup(darkHeading));
await mkdir(at('build'), { recursive: true });
await sharp(Buffer.from(master)).resize(512, 512).png().toFile(at('public/brand/openpe-icon.png'));
await sharp(at('public/brand/openpe-lockup.svg'))
  .resize(lockupWidth * 4, lockupHeight * 4)
  .png()
  .toFile(at('public/brand/openpe-lockup.png'));
await sharp(at('public/brand/openpe-lockup-dark.svg'))
  .resize(lockupWidth * 4, lockupHeight * 4)
  .png()
  .toFile(at('public/brand/openpe-lockup-dark.png'));

async function writeIcon(file, sizes, render) {
  const images = [];
  for (const size of sizes) images.push(await render(size));
  const header = Buffer.alloc(6 + 16 * sizes.length);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(sizes.length, 4);
  let offset = header.length;
  sizes.forEach((size, i) => {
    const base = 6 + i * 16;
    header[base] = size === 256 ? 0 : size;
    header[base + 1] = header[base];
    header.writeUInt16LE(1, base + 4);
    header.writeUInt16LE(32, base + 6);
    header.writeUInt32LE(images[i].length, base + 8);
    header.writeUInt32LE(offset, base + 12);
    offset += images[i].length;
  });
  await writeFile(at(file), Buffer.concat([header, ...images]));
}
// Native chrome supplies surrounding spacing, so use a tighter square crop.
const windowIcon = master.replace('viewBox="0 0 64 64"', 'viewBox="4 4 56 56"');
const windowIconSizes = [16, 24, 32, 48, 64, 128, 256];
const renderWindowIcon = (size) =>
  sharp(Buffer.from(windowIcon)).resize(size, size).png().toBuffer();
await writeIcon('build/openpe.ico', windowIconSizes, renderWindowIcon);
await writeIcon('public/brand/openpe-window.ico', windowIconSizes, renderWindowIcon);

// Setup uses 32/64 logical pixels. Rasterize common Windows DPI sizes from the
// square master at 4× before downsampling so the native controls stay crisp.
const installerIconSizes = [
  16, 20, 24, 28, 32, 40, 48, 56, 64, 72, 80, 96, 112, 128, 144, 160, 192, 224, 256,
];
await writeIcon('build/installer-mark.ico', installerIconSizes, (size) =>
  sharp(Buffer.from(master), { density: (size * 4 * 72) / 64 })
    .resize(size, size)
    .png()
    .toBuffer(),
);

// NSIS Modern UI accepts uncompressed, bottom-up 24-bit BMPs.
async function writeInstallerBitmap(svg, file) {
  const { data, info } = await sharp(Buffer.from(svg))
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const { width, height } = info;
  const rowBytes = Math.ceil((width * 3) / 4) * 4;
  const bitmap = Buffer.alloc(54 + rowBytes * height);
  bitmap.write('BM');
  bitmap.writeUInt32LE(bitmap.length, 2);
  bitmap.writeUInt32LE(54, 10);
  bitmap.writeUInt32LE(40, 14);
  bitmap.writeInt32LE(width, 18);
  bitmap.writeInt32LE(height, 22);
  bitmap.writeUInt16LE(1, 26);
  bitmap.writeUInt16LE(24, 28);
  bitmap.writeUInt32LE(rowBytes * height, 34);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const source = (y * width + x) * 3;
      const target = 54 + (height - 1 - y) * rowBytes + x * 3;
      bitmap[target] = data[source + 2];
      bitmap[target + 1] = data[source + 1];
      bitmap[target + 2] = data[source];
    }
  }
  await writeFile(at(file), bitmap);
}

const homeCircuit = await readFile(at('public/brand/site-circuit.svg'), 'utf8');
const installerCircuit = homeCircuit
  .replace(
    /^<svg\b[^>]*>/,
    '<svg width="144" height="139" viewBox="0 0 1440 1320" preserveAspectRatio="xMidYMid slice">',
  )
  .replaceAll('black', '#728374');
const installerSidebar = `<svg xmlns="http://www.w3.org/2000/svg" width="288" height="628" viewBox="0 0 144 314">
  <defs>
    <radialGradient id="icon-clear">
      <stop offset=".82" stop-color="#fafafa"/>
      <stop offset="1" stop-color="#fafafa" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <rect width="144" height="314" fill="#fafafa"/>
  <g opacity=".22">${installerCircuit}</g>
  <circle cx="72" cy="69" r="51" fill="url(#icon-clear)"/>
  <path d="M143.5 0v314" stroke="#ededed"/>
</svg>`;
await writeInstallerBitmap(installerSidebar, 'build/installerSidebar.bmp');
await writeInstallerUi(at('build/installer-ui.dll'));

const icnsTypes = [
  [16, 'icp4'],
  [32, 'icp5'],
  [64, 'icp6'],
  [128, 'ic07'],
  [256, 'ic08'],
  [512, 'ic09'],
  [1024, 'ic10'],
];
const icnsChunks = [];
for (const [size, type] of icnsTypes) {
  const png = await sharp(Buffer.from(windowIcon)).resize(size, size).png().toBuffer();
  const header = Buffer.alloc(8);
  header.write(type, 0, 'ascii');
  header.writeUInt32BE(png.length + 8, 4);
  icnsChunks.push(header, png);
}
const icnsBody = Buffer.concat(icnsChunks);
const icnsHeader = Buffer.alloc(8);
icnsHeader.write('icns', 0, 'ascii');
icnsHeader.writeUInt32BE(icnsBody.length + 8, 4);
await writeFile(at('build/openpe.icns'), Buffer.concat([icnsHeader, icnsBody]));

await mkdir(at('references'), { recursive: true });
const actualSizes = [16, 24, 32, 48];
const sizeSamples = actualSizes
  .map((size, index) => {
    const x = 853 + index * 90;
    return `<g transform="translate(${x - size / 2} ${675 - size / 2}) scale(${size / 64})">${geometry}</g><text x="${x}" y="732" text-anchor="middle" font-family="Segoe UI,Arial,sans-serif" font-size="11" fill="#737373">${size} px</text>`;
  })
  .join('\n');
const preview = `<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="800" viewBox="0 0 1280 800">
  <rect width="1280" height="800" fill="#f6f6f4"/>
  <text x="56" y="63" font-family="Segoe UI,Arial,sans-serif" font-size="24" font-weight="600" letter-spacing="-.5" fill="${charcoal}">OpenPE</text>
  <text x="1224" y="61" text-anchor="end" font-family="Segoe UI,Arial,sans-serif" font-size="12" letter-spacing="1.4" fill="#777777">SIGNAL E / BRAND IDENTITY</text>
  <path d="M56 89h1168" stroke="#dcdcd8"/>
  <rect x="56" y="122" width="568" height="454" rx="24" fill="#ffffff"/>
  <rect x="648" y="122" width="576" height="454" rx="24" fill="#222423"/>
  <g transform="translate(244 174) scale(3)">${geometry}</g>
  <g transform="translate(840 174) scale(3)">${geometry}</g>
  <text x="340" y="431" text-anchor="middle" font-family="Segoe UI,Arial,sans-serif" font-weight="600" font-size="64" letter-spacing="-2.7" fill="${charcoal}">OpenPE</text>
  <text x="936" y="431" text-anchor="middle" font-family="Segoe UI,Arial,sans-serif" font-weight="600" font-size="64" letter-spacing="-2.7" fill="${darkHeading}">OpenPE</text>
  <text x="84" y="548" font-family="Segoe UI,Arial,sans-serif" font-size="10" letter-spacing="1.3" fill="#8a8a86">LIGHT SURFACE</text>
  <text x="676" y="548" font-family="Segoe UI,Arial,sans-serif" font-size="10" letter-spacing="1.3" fill="#979c98">DARK SURFACE</text>
  <path d="M56 614h1168" stroke="#dcdcd8"/>
  <rect x="56" y="651" width="44" height="44" rx="13" fill="${charcoal}"/>
  <text x="115" y="669" font-family="Segoe UI,Arial,sans-serif" font-size="13" font-weight="600" fill="${charcoal}">Charcoal</text>
  <text x="115" y="690" font-family="Segoe UI,Arial,sans-serif" font-size="12" fill="#777777">#292929</text>
  <rect x="268" y="651" width="44" height="44" rx="13" fill="${signalGreen}"/>
  <text x="327" y="669" font-family="Segoe UI,Arial,sans-serif" font-size="13" font-weight="600" fill="${charcoal}">Signal green</text>
  <text x="327" y="690" font-family="Segoe UI,Arial,sans-serif" font-size="12" fill="#777777">${signalGreen.toUpperCase()}</text>
  <rect x="480" y="651" width="44" height="44" rx="13" fill="${outlineGreen}"/>
  <text x="539" y="669" font-family="Segoe UI,Arial,sans-serif" font-size="13" font-weight="600" fill="${charcoal}">Outline green</text>
  <text x="539" y="690" font-family="Segoe UI,Arial,sans-serif" font-size="12" fill="#777777">${outlineGreen.toUpperCase()}</text>
  <text x="56" y="746" font-family="Segoe UI,Arial,sans-serif" font-size="11" fill="#888883">Smooth contours. Transparent master. One continuous signal.</text>
  ${sizeSamples}
</svg>
`;
await writeFile(at('references/openpe-logo-preview.svg'), preview);
await sharp(Buffer.from(preview)).png().toFile(at('references/openpe-logo-preview.png'));
const titlebarPreview = `<svg xmlns="http://www.w3.org/2000/svg" width="880" height="176" viewBox="0 0 880 176">
  <rect width="880" height="176" fill="#fafafa"/>
  <text x="20" y="27" font-family="Segoe UI,Arial,sans-serif" font-size="12" fill="#666666">Native window identity</text>
  <rect x="16" y="44" width="848" height="40" rx="6" fill="#ffffff" stroke="#dbdbdb"/>
  <text x="28" y="69" font-family="Segoe UI,Arial,sans-serif" font-size="13" fill="${charcoal}">OpenPE · Electrical Engineering Studio</text>
  <rect x="16" y="104" width="848" height="40" rx="6" fill="${charcoal}"/>
  <text x="28" y="129" font-family="Segoe UI,Arial,sans-serif" font-size="13" fill="#fafafa">OpenPE · Electrical Engineering Studio</text>
</svg>
`;
await sharp(Buffer.from(titlebarPreview))
  .png()
  .toFile(at('references/openpe-titlebar-preview.png'));
console.log(
  'Generated OpenPE Signal E marks, transparent PNGs, Windows and macOS icons and identity previews.',
);
