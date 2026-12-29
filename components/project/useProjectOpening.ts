import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { paintLoading } from '@/lib/paint-loading';
import type { LoadingStatus } from '../WorkspaceLoading';

export type ProjectOpening = {
  rename?: boolean;
  signal: AbortSignal;
  report: (status: LoadingStatus) => void;
  ready: () => Promise<void>;
};

// Each request belongs to the surface that started it. Native reads can
// outlive that surface, so cancelling the UI also invalidates their results.
export function useProjectOpening(
  active: boolean,
  blocked: boolean,
  reportError: (message: string) => void,
  dismissStartup?: () => void,
) {
  const [status, setStatus] = useState<LoadingStatus | null>(null);
  const pending = useRef<AbortController | null>(null);
  const dialog = useRef<Promise<void> | null>(null);
  useLayoutEffect(() => {
    if (!blocked) return;
    const { promise, resolve } = Promise.withResolvers<void>();
    dialog.current = promise;
    return () => {
      dialog.current = null;
      resolve();
    };
  }, [blocked]);

  const cancel = useCallback(() => {
    dismissStartup?.();
    if (!pending.current) return;
    pending.current.abort();
    pending.current = null;
    setStatus(null);
  }, [dismissStartup]);
  useLayoutEffect(() => {
    if (!active) cancel();
    return () => {
      pending.current?.abort();
    };
  }, [active, cancel]);

  async function run(
    initial: LoadingStatus | null,
    action: (opening: ProjectOpening) => Promise<void>,
  ) {
    const opener = document.activeElement;
    dismissStartup?.();
    pending.current?.abort();
    const controller = new AbortController();
    pending.current = controller;
    const { signal } = controller;
    setStatus(initial);
    const report = (stage: LoadingStatus) => {
      if (!signal.aborted && pending.current === controller)
        setStatus((current) => ({ detail: current?.detail, ...stage }));
    };
    const ready = async () => {
      // Paint the filename before CPU-bound validation. A Settings dialog
      // stays on its original surface until the user dismisses it.
      await paintLoading(signal);
      while (dialog.current) {
        signal.throwIfAborted();
        await dialog.current;
      }
      signal.throwIfAborted();
    };
    try {
      await action({ signal, report, ready });
    } catch (error) {
      if (!signal.aborted) reportError((error as Error).message);
    } finally {
      if (pending.current === controller) {
        pending.current = null;
        setStatus(null);
        if (opener instanceof HTMLElement || opener instanceof SVGElement)
          requestAnimationFrame(() => {
            if (!pending.current && opener.isConnected && document.activeElement === document.body)
              opener.focus({ preventScroll: true });
          });
      }
    }
  }
  return { status, run, cancel };
}
