/** Give the first pending paint an opportunity to render, then keep making
 * progress in small tasks. No background timer or full idle period per step. */
export function scheduleProjectSteps(
  advance: () => boolean,
  settled: (error?: Error) => void,
  startInNextTask = false,
) {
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
  if (startInNextTask) port2.postMessage(null);
  else idle = window.requestIdleCallback(() => run(), { timeout: 16 });
  return { finish: () => run(true), cancel: () => close() };
}

/** Idle work is optional. Moving again or leaving the tool cancels it,
 * including a fully prepared candidate that has not been taken on click. */
export function prepareSettledPosition(
  start: (signal: AbortSignal) => (() => boolean) | undefined,
  afterValidation: () => void,
  canRun: () => boolean,
) {
  const control = new AbortController();
  // A constantly animated canvas may offer no long idle periods. After the
  // quiet interval use the same short, cancellable tasks as publication.
  const timer = window.setTimeout(() => {
    if (!canRun()) return;
    try {
      const advance = start(control.signal);
      if (advance)
        void prepareBoardSource(
          () => {
            if (!canRun()) control.abort();
            return control.signal.aborted || advance();
          },
          control.signal,
          () => {
            if (!control.signal.aborted) afterValidation();
          },
        ).catch(() => control.abort());
    } catch {
      // The ordinary click path reports any validation error to the editor.
      control.abort();
    }
  }, 80);
  return () => {
    window.clearTimeout(timer);
    control.abort();
  };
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
      // A position is already drawn. Don't wait for an idle frame on click.
      !!afterValidation,
    );
    signal.addEventListener('abort', job.cancel, { once: true });
  });
}
