import { lazy, startTransition, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { PCB } from '@/lib/pcb/board';
import type { Project } from '@/lib/project/model';
import type { OpeningBoard } from '../assembly/model-board-preparation';
import type { OpeningViewport } from '../assembly/model-viewport';
import { startSurfaceWorker } from '../assembly/model-board-worker';
import { createPCBDisplaySession, startDisplayWorker } from '../layout/pcb-commit-fill';

// A resolved dynamic import still suspends on the first render of React.lazy.
// Keep the successful module available synchronously for a new Workbench.
function editorModule<T>(read: () => Promise<T>) {
  let ready: T | undefined;
  return {
    load: async () => (ready ??= await read()),
    get current() {
      return ready;
    },
  };
}
const layoutModule = editorModule(() => import('../layout/LayoutEditor'));
const assemblyModule = editorModule(() => import('../assembly/PCBModelPreview'));
const sourceModule = editorModule(() => import('./SourceEditor'));
const LayoutEditor = lazy(layoutModule.load);
const PCBModelPreview = lazy(assemblyModule.load);
const SourceEditor = lazy(sourceModule.load);

// Only code crosses project boundaries. Start fetching it during the native read,
// before the new Workbench exists. A failed speculative import can be retried.
export function preloadProjectEditors() {
  void Promise.allSettled([layoutModule.load(), sourceModule.load()]);
  return assemblyModule.load().catch(() => undefined);
}

type AssemblyPhase = 'closed' | 'preparing' | 'opening' | 'open';
type LayoutJob = { board: PCB; signal: AbortSignal; result: Promise<void> };

// Load worker code alongside disk reads. A worker that fails to start is
// never handed out. No unvalidated design or file grant goes to a worker.
function reserveWorker(start: () => Worker | undefined) {
  let worker: Worker | undefined;
  const cancel = () => {
    worker?.terminate();
    worker = undefined;
  };
  if (typeof Worker === 'function' && import.meta.url) {
    try {
      worker = start();
      if (worker)
        worker.onerror = (event) => {
          event.preventDefault();
          cancel();
        };
    } catch {
      cancel();
    }
  }
  return {
    cancel,
    take() {
      const current = worker;
      worker = undefined;
      if (current) current.onerror = null;
      return current;
    },
  };
}

// A request owns empty workers and a detached viewport. Admission gives
// them only the validated design. No project is retained by the shell after
// the mounted editors take their jobs.
export class OpeningEditors {
  private readonly controller = new AbortController();
  private readonly layoutWorker = reserveWorker(startDisplayWorker);
  private readonly boardWorker = reserveWorker(startSurfaceWorker);
  readonly display = createPCBDisplaySession(
    () => this.layoutWorker.take() ?? startDisplayWorker(),
  );
  private layout?: LayoutJob;
  private assembly?: OpeningBoard;
  private boardClaimed = false;
  private viewport?: OpeningViewport;

  constructor() {
    const { signal } = this.controller;
    const adapter = Promise.resolve()
      .then(() => navigator.gpu?.requestAdapter() ?? null)
      .catch(() => null);
    void preloadProjectEditors().then((module) => {
      if (module && !signal.aborted) this.viewport = module.prepareOpeningViewport(signal, adapter);
    });
  }

  prepare(project: Project) {
    if (!project.pcb) {
      this.cancel();
      return;
    }
    const { signal } = this.controller;
    const result = this.display.open(project.pcb, signal);
    void result.catch(() => undefined);
    this.layout = { board: project.pcb, signal, result };
    this.layoutWorker.cancel();
    void assemblyModule
      .load()
      .then(({ prepareOpeningBoard }) => {
        if (!signal.aborted && !this.boardClaimed)
          this.assembly = prepareOpeningBoard(
            project,
            signal,
            this.boardWorker.take,
            () => this.boardClaimed,
          );
      })
      .catch(() => undefined)
      .finally(this.boardWorker.cancel);
  }

  takeLayout() {
    const job = this.layout;
    this.layout = undefined;
    return job;
  }

  takeOpeningBoard = () => {
    this.boardClaimed = true;
    const job = this.assembly;
    this.assembly = undefined;
    return job;
  };

  takeOpeningViewport = () => {
    const job = this.viewport;
    this.viewport = undefined;
    return job;
  };

  cancel = () => {
    this.controller.abort();
    // A completed display channel can still hold decoded copper for later
    // edits. Only the mounted Workbench owns it after takeLayout().
    if (this.layout) this.display.dispose();
    this.layoutWorker.cancel();
    this.boardWorker.cancel();
    this.layout = undefined;
    this.assembly = undefined;
    this.viewport = undefined;
  };
}

export function useProjectEditors(
  enabled: boolean,
  board: PCB | undefined,
  restoreSource: boolean,
  display: ReturnType<typeof createPCBDisplaySession>,
  opening?: OpeningEditors,
) {
  // Keep the same component identity even when a pending import settles.
  const [editors] = useState(() => ({
    RetainedLayoutEditor: layoutModule.current?.default ?? LayoutEditor,
    RetainedModelPreview: assemblyModule.current?.default ?? PCBModelPreview,
    RetainedSourceEditor: sourceModule.current?.default ?? SourceEditor,
  }));
  // Only render optional editors immediately if their imports succeeded.
  // A slow or failed speculative import cannot suspend or reject admission.
  const [sourceOpened, setSourceOpened] = useState(
    restoreSource || (enabled && !!opening && !!sourceModule.current),
  );
  const [layoutOpened, setLayoutOpened] = useState(false);
  const [assemblyPhase, setAssemblyPhase] = useState<AssemblyPhase>(
    enabled && board && opening && assemblyModule.current ? 'preparing' : 'closed',
  );
  const pending = useRef<LayoutJob | null>(null);

  useLayoutEffect(() => {
    if (!enabled) opening?.cancel();
    return opening?.cancel;
  }, [enabled, opening]);

  // Let the first editor paint independently. Never select a pane or give
  // a background editor input, file browsing or document editing authority.
  useEffect(() => {
    if (!enabled || sourceOpened) return;
    let cancelled = false;
    void sourceModule.load().then(
      () => {
        if (!cancelled) startTransition(() => setSourceOpened(true));
      },
      () => {},
    );
    return () => {
      cancelled = true;
    };
  }, [enabled, sourceOpened]);

  useEffect(() => {
    if (!enabled || !board || assemblyPhase !== 'closed') return;
    let cancelled = false;
    void assemblyModule.load().then(
      () => {
        if (!cancelled)
          startTransition(() =>
            setAssemblyPhase((phase) => (phase === 'closed' ? 'preparing' : phase)),
          );
      },
      () => {},
    );
    return () => {
      cancelled = true;
    };
  }, [enabled, board, assemblyPhase]);

  useLayoutEffect(() => {
    if (!enabled || layoutOpened) return;
    const controller = new AbortController();
    const { signal } = controller;
    const job = opening?.takeLayout();
    const task = !board
      ? null
      : job?.board === board
        ? job
        : { board, signal, result: display.open(board, signal) };
    pending.current = task;
    // Mounting before the worker replies would compute the same copper again
    // on the main thread. A switch in the meantime joins this exact request.
    void Promise.all([layoutModule.load(), task?.result]).then(
      () => {
        if (!signal.aborted) setLayoutOpened(true);
      },
      () => {},
    );
    return () => {
      pending.current = null;
      controller.abort();
    };
  }, [enabled, layoutOpened, board, display, opening]);

  async function prepareLayout(target: PCB, signal: AbortSignal) {
    const job = pending.current;
    if (job?.board === target) {
      try {
        await job.result;
      } catch (error) {
        // A superseded warm-up has no authority to cancel a user's click.
        // The editor can still read the current copper locally on reveal.
        if (!job.signal.aborted) throw error;
      }
      signal.throwIfAborted();
    } else {
      void layoutModule.load().catch(() => undefined);
      await display.open(target, signal);
    }
  }

  return {
    ...editors,
    sourceOpened,
    setSourceOpened,
    layoutOpened,
    setLayoutOpened,
    prepareLayout,
    assemblyPhase,
    setAssemblyPhase,
  };
}
