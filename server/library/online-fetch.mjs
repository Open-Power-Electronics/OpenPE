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
export async function shareCatalogRead(pending, key, signal, read) {
  signal.throwIfAborted();
  let job = pending.get(key);
  if (!job) {
    const control = new AbortController();
    job = { control, users: 0, promise: read(control.signal) };
    pending.set(key, job);
  }
  job.users++;
  const cancelled = Promise.withResolvers();
  const abort = () => cancelled.reject(signal.reason);
  signal.addEventListener('abort', abort, { once: true });
  if (signal.aborted) abort();
  try {
    const result = await Promise.race([job.promise, cancelled.promise]);
    signal.throwIfAborted();
    return result;
  } finally {
    signal.removeEventListener('abort', abort);
    if (--job.users === 0) {
      pending.delete(key);
      job.control.abort();
    }
  }
}

const temporaryStatuses = new Set([408, 500, 502, 503, 504]);
const temporaryCodes = new Set([
  'ECONNRESET', 'ECONNREFUSED', 'EPIPE', 'ETIMEDOUT', 'EAI_AGAIN',
  'UND_ERR_SOCKET', 'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_HEADERS_TIMEOUT',
  'UND_ERR_BODY_TIMEOUT', 'UND_ERR_RES_CONTENT_LENGTH_MISMATCH',
]);

export function isCatalogConnectionFailure(error) {
  return (
    error?.name === 'TimeoutError' ||
    temporaryCodes.has(error?.cause?.code ?? error?.code) ||
    /^net::ERR_(?:CONNECTION_(?:RESET|CLOSED|TIMED_OUT)|NETWORK_CHANGED|TIMED_OUT|EMPTY_RESPONSE)$/.test(
      error?.message,
    )
  );
}

// These fixed vendor endpoints are read-only, including the JSON search POSTs.
// Retry a broken transfer once inside the original caller's deadline. Never
// replay denials, rate limits, redirects, validation errors or caller aborts.
export async function readCatalogBytes(provider, fetcher, url, options, maximum, signal, spacing = 0) {
  try {
    return await transfer(provider, fetcher, url, options, maximum, signal);
  } catch (error) {
    signal.throwIfAborted();
    const retry = error instanceof CatalogHttpError
      ? temporaryStatuses.has(error.status) && !error.retryAfterMs
      : isCatalogConnectionFailure(error);
    if (!retry) throw error;
    await delay(Math.max(spacing, 200 + Math.random() * 200), undefined, { signal });
    return transfer(provider, fetcher, url, options, maximum, signal);
  }
}

async function transfer(provider, fetcher, url, options, maximum, signal) {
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
  const chunks = [];
  let length = 0;
  try {
    for (;;) {
      signal.throwIfAborted();
      const { done, value } = await reader.read();
      if (done) break;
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
    }
  } catch (error) {
    await reader.cancel().catch(() => {});
    throw error;
  } finally {
    reader.releaseLock();
  }
  signal.throwIfAborted();
  if ((rangeLength !== undefined && length !== rangeLength) || (prefixOnly && length !== 100))
    throw new Error(`${provider} returned an incomplete partial response.`);
  return Buffer.concat(chunks);
}
