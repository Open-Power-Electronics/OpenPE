import { setTimeout as delay } from 'node:timers/promises';

function retryDelay(value) {
  if (!value) return 0;
  const milliseconds = /^\d+$/.test(value)
    ? Number(value) * 1000
    : /^[A-Za-z]{3}/.test(value)
      ? Date.parse(value) - Date.now()
      : NaN;
  return Number.isSafeInteger(milliseconds) && milliseconds > 0 ? milliseconds : 0;
}

export class CatalogHttpError extends Error {
  constructor(provider, status, retryAfter = null) {
    super(
      status === 403
        ? `${provider} denied the request (HTTP 403).`
        : `${provider} request failed (${status}). Retry when online.`,
    );
    this.provider = provider;
    this.status = status;
    this.retryAfterMs = retryDelay(retryAfter);
  }
}

// A selected preview can join the same read as a background status check.
// Each caller cancels independently. The last waiter stops the network read.
export async function shareCatalogRead(pending, key, signal, read, onProgress) {
  signal.throwIfAborted();
  let job = pending.get(key);
  if (!job) {
    const control = new AbortController();
    job = { control, users: 0 };
    job.promise = read(control.signal, (value) => {
      job.progress = value;
      job.listeners?.forEach((notify) => notify(value));
    });
    pending.set(key, job);
  }
  job.users++;
  const notify = (value) => {
    if (!signal.aborted) onProgress(value);
  };
  const cancelled = Promise.withResolvers();
  const abort = () => cancelled.reject(signal.reason);
  signal.addEventListener('abort', abort, { once: true });
  if (signal.aborted) abort();
  try {
    if (onProgress) {
      (job.listeners ??= new Set()).add(notify);
      if (job.progress) notify(job.progress);
    }
    const result = await Promise.race([job.promise, cancelled.promise]);
    signal.throwIfAborted();
    return result;
  } finally {
    job.listeners?.delete(notify);
    signal.removeEventListener('abort', abort);
    if (--job.users === 0) {
      pending.delete(key);
      job.control.abort();
    }
  }
}

// Content-Length describes encoded bytes. Only an unencoded, complete file
// has a denominator comparable with the stream returned by fetch.
export function fileProgress(response, maximum, notify) {
  const header = response.headers.get('content-length');
  const total = Number(header);
  if (
    !notify || response.status !== 200 || response.headers.has('content-range') ||
    response.headers.has('content-encoding') || !/^\d+$/.test(header) ||
    total < 1 || total > maximum
  ) return;
  let percent = 0;
  notify({ completed: 0, total });
  return (completed) => {
    if (completed > total) return;
    const next = Math.floor(completed * 100 / total);
    if (next > percent) {
      percent = next;
      notify({ completed, total });
    }
  };
}

class IncompleteTransfer extends Error {}

const temporaryStatuses = new Set([408, 500, 502, 503, 504]);
const temporaryCodes = new Set([
  'ECONNRESET', 'ECONNREFUSED', 'EPIPE', 'ETIMEDOUT', 'EAI_AGAIN',
  'UND_ERR_SOCKET', 'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_HEADERS_TIMEOUT',
  'UND_ERR_BODY_TIMEOUT', 'UND_ERR_RES_CONTENT_LENGTH_MISMATCH',
]);
const offlineCodes = new Set(['ENETDOWN', 'ENETUNREACH', 'EHOSTUNREACH', 'ENOTFOUND']);

function isTransientConnectionFailure(error) {
  return (
    error instanceof IncompleteTransfer ||
    error?.name === 'TimeoutError' ||
    temporaryCodes.has(error?.cause?.code ?? error?.code) ||
    /^net::ERR_(?:CONNECTION_(?:RESET|CLOSED|TIMED_OUT)|NETWORK_CHANGED|TIMED_OUT|EMPTY_RESPONSE)$/.test(
      error?.message,
    )
  );
}

// A disconnected host can still display verified storefront data. Replaying a
// request immediately won't fix an offline interface, missing route or DNS entry.
export function isCatalogConnectionFailure(error) {
  return (
    isTransientConnectionFailure(error) ||
    offlineCodes.has(error?.cause?.code ?? error?.code) ||
    /^net::ERR_(?:INTERNET_DISCONNECTED|NAME_NOT_RESOLVED|ADDRESS_UNREACHABLE|PROXY_CONNECTION_FAILED)$/.test(
      error?.message,
    )
  );
}

// Leave time for the existing retry. A large file can take the entire caller
// budget as long as it keeps delivering bytes. Never splice two responses.
function watchFirstAttempt(parent, kind) {
  const stalled = new AbortController();
  const expire = () => stalled.abort(new DOMException('Catalog transfer stalled.', 'TimeoutError'));
  let timer = setTimeout(expire, 10_000);
  timer.unref?.();
  function received() {
    clearTimeout(timer);
    timer = setTimeout(expire, kind === 'step' ? 6_000 : 12_000);
    timer.unref?.();
  }
  return {
    signal: AbortSignal.any([parent, stalled.signal]),
    startBody() {
      if (kind === 'headers') {
        clearTimeout(timer);
        return;
      }
      received();
      return received;
    },
    close: () => clearTimeout(timer),
  };
}

// These fixed vendor endpoints are read-only, including the JSON search POSTs.
// Retry a broken transfer once inside the original caller's deadline. Never
// replay denials, rate limits, redirects, validation errors or caller aborts.
/** @param {{spacing?: number, retryStall?: 'headers' | 'step' | 'pdf' | 'archive',
 * onProgress?: (position?: { completed: number, total: number }) => void}} [transferOptions] */
export async function readCatalogBytes(
  provider, fetcher, url, options, maximum, signal, transferOptions = {},
) {
  const { spacing = 0, retryStall, onProgress } = transferOptions;
  for (let attempt = 0; ; attempt++) {
    const watch = !attempt && retryStall ? watchFirstAttempt(signal, retryStall) : undefined;
    try {
      return await transfer(provider, fetcher, url, options, maximum, watch?.signal ?? signal, onProgress, watch);
    } catch (error) {
      signal.throwIfAborted();
      const retry = error instanceof CatalogHttpError
        ? temporaryStatuses.has(error.status) && !error.retryAfterMs
        : watch?.signal.aborted || isTransientConnectionFailure(error);
      if (!attempt && retry) {
        await delay(Math.max(spacing, 200 + Math.random() * 200), undefined, { signal });
        continue;
      }
      if (isCatalogConnectionFailure(error) && /^net::ERR_[A-Z_]+$/.test(error?.message))
        throw new Error(`${provider} connection failed (${error.message}). Check your connection and retry.`, {
          cause: error,
        });
      throw error;
    } finally {
      watch?.close();
    }
  }
}

async function transfer(provider, fetcher, url, options, maximum, signal, onProgress, watch) {
  signal.throwIfAborted();
  const response = await fetcher(url, {
    ...options,
    signal,
    redirect: 'error',
    credentials: 'omit',
  });
  if (response.redirected || (response.url && response.url !== url)) {
    await response.body?.cancel();
    throw new Error(`${provider} returned an unexpected response URL.`);
  }
  if (!response.ok) {
    await response.body?.cancel();
    throw new CatalogHttpError(provider, response.status, response.headers.get('retry-after'));
  }
  const announced = response.headers.get('content-length');
  if (announced && (!/^\d+$/.test(announced) || Number(announced) > maximum)) {
    await response.body?.cancel();
    throw new Error(`${provider} response exceeds its supported size limit.`);
  }
  let rangeLength;
  if (response.status === 206) {
    const match = /^bytes 0-(\d{1,2})\/(\d{1,10})$/.exec(response.headers.get('content-range'));
    const total = Number(match?.[2]);
    rangeLength = Number(match?.[1]) + 1;
    if (
      options.headers?.Range !== 'bytes=0-99' ||
      !total ||
      total > maximum ||
      rangeLength !== Math.min(total, 100)
    ) {
      await response.body?.cancel();
      throw new Error(`${provider} returned an invalid partial response.`);
    }
    maximum = rangeLength;
  }
  // Some STEP hosts ignore Range. For a known-size, unencoded response
  // inside the normal download limit, only the requested prefix is needed.
  // Keep the full bounded read if we cannot establish the transfer size.
  const prefixOnly = response.status === 200 && options.headers?.Range === 'bytes=0-99' &&
    Number(announced) > 100 && !response.headers.get('content-encoding');
  const reader = response.body?.getReader();
  if (!reader) throw new Error(`${provider} returned an empty response.`);
  const received = watch?.startBody();
  // Some transports leave a pending body read alive after aborting fetch.
  const cancel = () => { void reader.cancel().catch(() => {}); };
  signal.addEventListener('abort', cancel, { once: true });
  const report = !options.headers?.Range && fileProgress(response, maximum, onProgress);
  const chunks = [];
  let length = 0;
  try {
    for (;;) {
      signal.throwIfAborted();
      const { done, value } = await reader.read();
      signal.throwIfAborted();
      if (done) break;
      if (value.byteLength) received?.();
      length += value.byteLength;
      if (length > maximum)
        throw new Error(`${provider} response exceeds its supported size limit.`);
      if (prefixOnly && length >= 100) {
        if (length > Number(announced))
          throw new Error(`${provider} returned an invalid response length.`);
        chunks.push(value.subarray(0, 100 - (length - value.length)));
        await reader.cancel();
        length = 100;
        break;
      }
      chunks.push(value);
      if (report) report(length);
    }
    if (!options.headers?.Range && announced && !response.headers.has('content-encoding')) {
      if (length < Number(announced))
        throw new IncompleteTransfer(`${provider} returned an incomplete file.`);
      if (length > Number(announced)) throw new Error(`${provider} returned an invalid response length.`);
    }
  } catch (error) {
    await reader.cancel().catch(() => {});
    throw error;
  } finally {
    signal.removeEventListener('abort', cancel);
    if (report) onProgress(undefined);
    reader.releaseLock();
  }
  signal.throwIfAborted();
  if ((rangeLength !== undefined && length !== rangeLength) || (prefixOnly && length !== 100))
    throw new Error(`${provider} returned an incomplete partial response.`);
  return Buffer.concat(chunks);
}
