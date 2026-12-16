/** A single immutable scene input, consumed once on an active render tick.
 * Worker results may arrive after the originating camera or view has gone. */
export function prepareRenderTask<T extends object>(
  worker: Worker | undefined,
  request: unknown,
  bake: () => T,
) {
  let reply: T | { error: string } | undefined;
  let closed = false;
  function stop() {
    if (!worker) return;
    worker.onmessage = worker.onerror = worker.onmessageerror = null;
    worker.terminate();
    worker = undefined;
  }
  function finish(data: T | { error: string }) {
    if (closed || reply) return;
    stop();
    reply = data;
  }
  function dispose() {
    closed = true;
    reply = undefined;
    stop();
  }
  if (worker) {
    try {
      worker.onmessage = ({ data }: MessageEvent<T | { error: string }>) => finish(data);
      worker.onerror = (event) => {
        event.preventDefault();
        finish({ error: event.message || 'Render preparation failed.' });
      };
      worker.onmessageerror = () =>
        finish({ error: 'The prepared render data could not be read.' });
      // Source arrays stay attached for the live preview. Only newly baked
      // output buffers are transferred back from the worker.
      worker.postMessage(request);
    } catch (error) {
      dispose();
      throw error;
    }
  } else finish(bake());
  return {
    take(): T | undefined {
      if (closed || !reply) return;
      const data = reply;
      dispose();
      if ('error' in data) throw new Error(String(data.error));
      return data;
    },
    dispose,
  };
}
