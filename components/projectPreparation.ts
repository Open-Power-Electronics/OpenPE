/** Give the first pending paint an opportunity to render, then keep making
 * progress in small tasks. No background timer or full idle period per step. */
export function scheduleProjectSteps(advance: () => boolean, settled: (error?: Error) => void) {
  const { port1, port2 } = new MessageChannel();
  let idle: number | undefined;
  let closed = false;
  function close(error?: Error) {
    if (closed) return;
    closed = true;
    if (idle !== undefined) window.cancelIdleCallback(idle);
    port1.close();
    port2.close();
    settled(error);
  }
  function run(immediate = false) {
    if (closed) return;
    const start = performance.now();
    try {
      do {
        if (advance()) return close();
      } while (!closed && (immediate || performance.now() - start < 6));
      if (!closed) port2.postMessage(null);
    } catch (error) {
      close(error instanceof Error ? error : new Error(String(error)));
    }
  }
  port1.onmessage = () => run();
  idle = window.requestIdleCallback(() => run(), { timeout: 16 });
  return { finish: () => run(true), cancel: () => close() };
}

export function prepareBoardSource(
  advance: () => boolean,
  signal: AbortSignal,
  afterValidation?: () => void,
) {
  return new Promise<void>((resolve, reject) => {
    signal.throwIfAborted();
    let prepared = false;
    const job = scheduleProjectSteps(
      () => {
        if (prepared) return true;
        prepared = advance();
        // The first step validates the owned project or finds its exact source.
        afterValidation?.();
        afterValidation = undefined;
        // Publication updates the entire Workbench. Yield to queued input first
        // if the last serialization step exhausted this task's time budget.
        return false;
      },
      (error) => {
        signal.removeEventListener('abort', job.cancel);
        if (signal.aborted) reject(signal.reason);
        else if (error) reject(error);
        else resolve();
      },
    );
    signal.addEventListener('abort', job.cancel, { once: true });
  });
}
