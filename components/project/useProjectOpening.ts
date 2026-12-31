import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { paintLoading } from '@/lib/paint-loading';
import { isOwnedProject } from '@/lib/project/immutable';
import type { Project } from '@/lib/project/model';
import type { LoadingStatus } from '../WorkspaceLoading';
import { OpeningEditors } from './useProjectEditors';

export type ProjectOpening = {
  rename?: boolean;
  signal: AbortSignal;
  report: (status: LoadingStatus) => void;
  ready: () => Promise<void>;
  prepareEditors: (project: Project) => void;
  takeEditors: (project: Project) => OpeningEditors;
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
    // A native picker starts with no status. Leave Home alone until a file
    // is actually selected. Progress notifications share one module request.
    let editors = initial ? new OpeningEditors() : undefined;
    let prepared: Project | undefined;
    const release = () => editors?.cancel();
    signal.addEventListener('abort', release, { once: true });
    // Overlap presentation-only work with the grant, conversation read and
    // final serialization. The opener owns it until the exact project mounts.
    const prepareEditors = (project: Project) => {
      signal.throwIfAborted();
      if (project === prepared || !isOwnedProject(project)) return;
      if (prepared) {
        release();
        editors = undefined;
      }
      prepared = project;
      (editors ??= new OpeningEditors()).prepare(project);
    };
    const takeEditors = (project: Project) => {
      prepareEditors(project);
      const current = editors!;
      editors = undefined;
      prepared = undefined;
      return current;
    };
    let needsPaint = true;
    const report = (stage: LoadingStatus) => {
      if (signal.aborted || pending.current !== controller) return;
      editors ??= new OpeningEditors();
      needsPaint = true;
      setStatus((current) => ({ detail: current?.detail, ...stage }));
    };
    const ready = async () => {
      // Paint the filename before CPU-bound validation. A Settings dialog
      // stays on its original surface until the user dismisses it.
      if (needsPaint) {
        needsPaint = false;
        await paintLoading(signal);
      }
      while (dialog.current) {
        signal.throwIfAborted();
        await dialog.current;
      }
      signal.throwIfAborted();
    };
    try {
      await action({ signal, report, ready, prepareEditors, takeEditors });
    } catch (error) {
      if (!signal.aborted) reportError((error as Error).message);
    } finally {
      signal.removeEventListener('abort', release);
      release();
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
