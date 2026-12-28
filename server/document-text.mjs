import { constants } from 'node:fs';
import { open } from 'node:fs/promises';
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import { maxAgentPdfBytes, maxAgentPdfPages } from './generated/agent-file-format.mjs';
import { renderDatasheetPage } from './datasheets.mjs';
import { officeLimits } from './office-text.mjs';

/** @typedef {{file:string, size:number, mtimeMs:number, type:'pdf'|'docx'|'xlsx'}} DocumentFile */

const timeLimitMs = 20_000;
const damaged = 'is damaged or password protected';

/** Read exactly the file that was found, never a link or a later version of it.
 * @param {DocumentFile} document */
async function readDocument({ file, size, mtimeMs }) {
  const { O_RDONLY, O_NOFOLLOW = 0, O_NONBLOCK = 0 } = constants;
  const handle = await open(file, O_RDONLY | O_NOFOLLOW | O_NONBLOCK);
  try {
    const same = async () => {
      const info = await handle.stat();
      if (!info.isFile() || info.size !== size || info.mtimeMs !== mtimeMs)
        throw new Error('The document changed.');
    };
    await same();
    const bytes = Buffer.allocUnsafeSlow(size);
    let length = 0;
    while (length < size) {
      const { bytesRead } = await handle.read(bytes, length, size - length, length);
      if (!bytesRead) break;
      length += bytesRead;
    }
    await same();
    return bytes;
  } finally {
    await handle.close();
  }
}

/** @param {unknown} content */
function share(content) {
  const text = Buffer.from(JSON.stringify(content));
  const shared = new SharedArrayBuffer(text.length);
  new Uint8Array(shared).set(text);
  return shared;
}

/** @param {DocumentFile} document @param {AbortSignal} signal */
async function pdfText(document, signal) {
  if (document.size > maxAgentPdfBytes) return share({ reason: 'is larger than 12 MiB' });
  const bytes = await readDocument(document);
  if (!bytes.subarray(0, 1024).includes('%PDF-')) return share({ reason: 'is not a PDF file' });
  const result = await renderDatasheetPage(bytes, 1, false, undefined, signal, {
    operation: 'attachment',
  }).catch((error) => {
    signal.throwIfAborted();
    // The parser's own message can quote the document.
    return { rejected: error?.code === 'ERR_WORKER_OUT_OF_MEMORY' ? 'memory' : 'damaged' };
  });
  if (result.rejected)
    return share({
      reason: {
        pages: `has more than ${maxAgentPdfPages} pages`,
        size: 'holds more than 128 KiB of text',
        empty: 'has no text layer. It may be a scan',
        memory: 'is too complex to open',
        damaged,
      }[result.rejected],
    });
  // Words come with their own spacing. One space is enough to find a phrase.
  const parts = result.pages.map((page) =>
    page
      .replace(/[^\S\n]+/g, ' ')
      .replace(/ ?\n ?/g, '\n')
      .trim(),
  );
  return share({ unit: 'page', parts });
}

/** @param {DocumentFile} document @param {AbortSignal} signal @returns {Promise<SharedArrayBuffer>} */
async function officeDocument(document, signal) {
  if (document.size > officeLimits.fileBytes) return share({ reason: 'is larger than 32 MiB' });
  const { buffer } = await readDocument(document);
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./office-worker.mjs', import.meta.url), {
      workerData: { bytes: new Uint8Array(buffer), type: document.type },
      transferList: [buffer],
      execArgv: [],
      resourceLimits: { maxOldGenerationSizeMb: 512 },
    });
    const finish = (settle, value) => {
      signal.removeEventListener('abort', abort);
      settle(value);
      void worker.terminate();
    };
    const abort = () => finish(reject, signal.reason);
    signal.addEventListener('abort', abort, { once: true });
    worker.once('message', (text) => finish(resolve, text));
    worker.once('error', () => finish(resolve, share({ reason: 'is too complex to open' })));
    worker.once('exit', () => finish(resolve, share({ reason: damaged })));
  });
}

/** @param {DocumentFile} document @param {AbortSignal} signal */
export const extractDocument = (document, signal) =>
  (document.type === 'pdf' ? pdfText : officeDocument)(document, signal);

/**
 * Extract documents a few at a time and keep their text in memory. A document
 * that outlasts one search still finishes, so the next search can go further.
 */
export function createDocumentTexts({
  extract = extractDocument,
  maxBytes = 64 * 1024 * 1024,
  parallel = 4,
  timeoutMs = timeLimitMs,
} = {}) {
  /** @type {Map<string, {size:number, mtimeMs:number, text:SharedArrayBuffer}>} */
  const texts = new Map();
  const jobs = new Map();
  let total = 0;
  let running = 0;

  const within = (folder, file) => file.startsWith(folder + path.sep);
  function forget(file) {
    total -= texts.get(file)?.text.byteLength ?? 0;
    texts.delete(file);
  }
  function keep(folder, { file, size, mtimeMs }, text) {
    forget(file);
    // Text of the folder in use stays, or a long search would never get to its end.
    for (const other of texts.keys()) {
      if (total + text.byteLength <= maxBytes) break;
      if (!within(folder, other)) forget(other);
    }
    if (total + text.byteLength > maxBytes) return;
    texts.set(file, { size, mtimeMs, text });
    total += text.byteLength;
  }
  const current = ({ file, size, mtimeMs }) => {
    const known = texts.get(file);
    return known?.size === size && known.mtimeMs === mtimeMs ? known.text : undefined;
  };

  function advance() {
    for (const [key, job] of jobs) {
      if (running >= parallel) return;
      if (job.started) continue;
      job.started = true;
      running++;
      const limit = AbortSignal.timeout(timeoutMs);
      void Promise.resolve()
        .then(() => extract(job.document, AbortSignal.any([job.control.signal, limit])))
        .catch((error) => {
          if (job.control.signal.aborted || !limit.aborted) throw error;
          return share({ reason: `takes longer than ${timeoutMs / 1000} seconds to open` });
        })
        .then(
          (text) => {
            if (!job.control.signal.aborted) keep(job.folder, job.document, text);
            for (const { resolve } of job.waiting) resolve(text);
          },
          (error) => {
            for (const { reject } of job.waiting) reject(error);
          },
        )
        .finally(() => {
          running--;
          if (jobs.get(key) === job) jobs.delete(key);
          advance();
        });
    }
  }

  return {
    /** Texts already read from one folder. Shared memory costs nothing to hand over. */
    known: (folder) => new Map([...texts].filter(([file]) => within(folder, file))),
    /**
     * Ask for one document. leave() ends the interest in it. A document that is
     * already open is finished anyway, unless its request was cancelled.
     * @param {string} folder @param {DocumentFile} document
     */
    request(folder, document) {
      const text = current(document);
      if (text) return { text: Promise.resolve(text), leave() {} };
      const key = JSON.stringify([document.file, document.size, document.mtimeMs]);
      const job = jobs.get(key) ?? {
        folder,
        document,
        started: false,
        waiting: new Set(),
        control: new AbortController(),
      };
      jobs.set(key, job);
      const { promise, resolve, reject } = Promise.withResolvers();
      const waiter = { resolve, reject };
      job.waiting.add(waiter);
      advance();
      return {
        text: promise,
        leave(cancelled) {
          job.waiting.delete(waiter);
          if (job.waiting.size || (job.started && !cancelled)) return;
          job.control.abort(new Error('No search needs this document.'));
          if (jobs.get(key) === job) jobs.delete(key);
        },
      };
    },
    /** Forget a folder that no project uses any more. */
    drop(folder) {
      for (const file of [...texts.keys()]) if (within(folder, file)) forget(file);
    },
  };
}
