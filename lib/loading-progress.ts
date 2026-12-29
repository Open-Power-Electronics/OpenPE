/** Counts are for the current operation only, in the same units on both sides. */
export type LoadingProgress = { completed: number; total: number };

export function isLoadingProgress(value: unknown): value is LoadingProgress {
  if (!value || typeof value !== 'object') return false;
  const { completed, total } = value as Partial<LoadingProgress>;
  return (
    typeof completed === 'number' &&
    typeof total === 'number' &&
    Number.isSafeInteger(completed) &&
    Number.isSafeInteger(total) &&
    total > 0 &&
    completed >= 0 &&
    completed <= total
  );
}

/** Multiple selected files can finish out of order. Count each chunk once,
 * sending at most one update per hundredth of the total. */
export function trackBytes(total: number, report: (progress: LoadingProgress) => void) {
  let completed = 0;
  let last = -1;
  return (amount: number) => {
    completed += amount;
    const percent = Math.floor((completed * 100) / total);
    if (percent > last && isLoadingProgress({ completed, total })) {
      last = percent;
      report({ completed, total });
    }
  };
}

export function measuredBody(
  body: ReadableStream<Uint8Array>,
  signal: AbortSignal,
  advance: (amount: number) => void,
) {
  signal.throwIfAborted();
  return new Response(body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      advance(chunk.byteLength);
      controller.enqueue(chunk);
    },
  }), { signal }));
}
