import { parentPort, workerData } from 'node:worker_threads';
import { once } from 'node:events';
import { createRequire } from 'node:module';
import path from 'node:path';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.min.mjs';
import 'pdfjs-dist/legacy/build/pdf.worker.min.mjs';
import { libraryPdfOutline, searchLibraryPdf } from './library/pdf-content.mjs';
import {
  attachmentPage,
  maxAgentPdfPages,
  maxAgentTextBytes,
} from './generated/agent-file-format.mjs';

const root = path
  .dirname(createRequire(import.meta.url).resolve('pdfjs-dist/package.json'))
  .replaceAll('\\', '/');
let loading;
try {
  const [data] = await once(parentPort, 'message');
  loading = getDocument({
    data,
    isEvalSupported: false,
    useSystemFonts: false,
    ...(workerData.includeText ? {} : { canvasMaxAreaInBytes: 128 * 1024 * 1024 }),
    cMapUrl: `${root}/cmaps/`,
    cMapPacked: true,
    standardFontDataUrl: `${root}/standard_fonts/`,
    wasmUrl: `${root}/wasm/`,
  });
  const document = await loading.promise;
  if (workerData.pageCount !== undefined && document.numPages !== workerData.pageCount)
    throw new Error('PDF page count differs from the reviewed document.');
  if (
    workerData.page > document.numPages ||
    (!workerData.includeText && document.numPages > 10_000)
  )
    throw new Error('The PDF page is outside the preview bounds.');
  async function readPage(pageNumber) {
    const page = await document.getPage(pageNumber);
    const result = { page: pageNumber, pageCount: document.numPages };
    if (workerData.includeText) {
      const content = await page.getTextContent();
      const text = content.items
        .map((item) => ('str' in item ? item.str + (item.hasEOL ? '\n' : ' ') : ''))
        .join('');
      if (text.length > 256000) throw new Error('PDF page text exceeds the reader budget.');
      result.text = text;
    }
    if (workerData.image) {
      const original = page.getViewport({ scale: 1 });
      const maximumSize = workerData.operation === 'thumbnail' ? 144 : 2400;
      const scale = Math.min(2, maximumSize / Math.max(original.width, original.height));
      if (!Number.isFinite(scale) || scale <= 0) throw new Error('Invalid PDF page dimensions.');
      const viewport = page.getViewport({ scale });
      const canvas = document.canvasFactory.create(
        Math.min(maximumSize, Math.ceil(viewport.width)),
        Math.min(maximumSize, Math.ceil(viewport.height)),
      );
      try {
        await page.render({ canvasContext: canvas.context, viewport }).promise;
        const png = canvas.canvas.toBuffer('image/png');
        if (png.length > 8 * 1024 * 1024)
          throw new Error('PDF page image exceeds the reader budget.');
        result.image = {
          mimeType: 'image/png',
          data: png.toString('base64'),
          width: canvas.canvas.width,
          height: canvas.canvas.height,
        };
      } finally {
        document.canvasFactory.destroy(canvas);
      }
    }
    page.cleanup();
    return result;
  }
  const { operation, page, query } = workerData;
  async function attachmentText() {
    if (document.numPages > maxAgentPdfPages) return { rejected: 'pages' };
    const pages = [];
    let size = 0;
    let hasText = false;
    for (let number = 1; number <= document.numPages; number++) {
      const { text } = await readPage(number);
      if (text.trim()) hasText = true;
      size += Buffer.byteLength(attachmentPage(text, number)) + (number > 1 ? 2 : 0);
      if (size > maxAgentTextBytes) return { rejected: 'size' };
      pages.push(text);
    }
    return hasText ? { pages } : { rejected: 'empty' };
  }
  parentPort.postMessage(
    operation === 'attachment'
      ? await attachmentText()
      : operation === 'outline'
        ? await libraryPdfOutline(document)
        : operation === 'search'
          ? await searchLibraryPdf(document, page, query)
          : await readPage(page),
  );
} catch (error) {
  parentPort.postMessage({ error: String(error.message).slice(0, 1000) });
} finally {
  await loading?.destroy();
}
