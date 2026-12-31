import type { PCB } from '@/lib/pcb/board';
import type { Circuit } from '@/lib/circuit';
import { pcbSilkscreen } from '@/lib/pcb/silkscreen';
import { startSurfaceWorker } from './model-board-worker';
import {
  buildModelBoard,
  type BoardGeometry,
  type BoardGeometryReply,
  type BoardGeometryRequest,
} from './model-board-geometry';

// Omit native image records, tables, tuning metadata and component model
// references. The worker only needs PCB artwork and resolved captions.
function surfaceInputs(board: PCB): PCB {
  const { id, thickness, layers, nets, footprints, tracks, arcTracks, vias, graphics, zones } =
    board;
  return {
    id,
    thickness,
    layers,
    nets,
    tracks,
    arcTracks,
    vias,
    graphics,
    zones,
    footprints: footprints.map(({ models: _models, ...footprint }) => footprint),
  };
}

// A just-admitted board can start its worker before the schematic mounts.
// Only the matching scene may adopt the job. The worker stays cancellable
// on either side of the handoff and fallback work waits for a real scene.
export function startOpeningBoard(
  board: PCB,
  schematic: Circuit,
  surfaceVertices: number,
  opening: AbortSignal,
  start = startSurfaceWorker,
) {
  if (opening.aborted) return;
  const request = { board, silkGraphics: pcbSilkscreen(board, schematic), surfaceVertices };
  const worker = start();
  if (!worker) return;
  const control = new AbortController();
  const result = runSurfaceWorker(worker, request, AbortSignal.any([opening, control.signal]));
  const cancel = () => control.abort();
  return async (target: PCB, symbols: Circuit | undefined, limit: number, signal: AbortSignal) => {
    if (target !== board || symbols !== schematic || limit !== surfaceVertices || signal.aborted) {
      cancel();
      return;
    }
    signal.addEventListener('abort', cancel, { once: true });
    const reply = await result;
    signal.removeEventListener('abort', cancel);
    signal.throwIfAborted();
    if (reply?.type === 'error') throw new Error(reply.error);
    if (reply?.type === 'complete') return reply.result;
  };
}

export type OpeningBoard = NonNullable<ReturnType<typeof startOpeningBoard>>;

export async function prepareBoardSurfaces(
  request: BoardGeometryRequest,
  signal: AbortSignal,
  waitForActive: () => Promise<void>,
  yieldBuild: () => Promise<void>,
  start = startSurfaceWorker,
): Promise<BoardGeometry> {
  signal.throwIfAborted();
  const worker = start();
  if (!worker) return buildModelBoard(request, yieldBuild);
  const reply = await runSurfaceWorker(worker, request, signal, waitForActive);
  signal.throwIfAborted();
  if (reply?.type === 'error') throw new Error(reply.error);
  if (reply?.type === 'complete') return reply.result;
  // A blocked or unavailable module worker can still use the same local
  // stages, yielding to input between each operation.
  await yieldBuild();
  return buildModelBoard(request, yieldBuild);
}

function runSurfaceWorker(
  worker: Worker,
  request: BoardGeometryRequest,
  signal: AbortSignal,
  waitForActive?: () => Promise<void>,
) {
  return new Promise<BoardGeometryReply | undefined>((resolve, reject) => {
    let stopped = false;
    const release = () => {
      if (stopped) return false;
      stopped = true;
      signal.removeEventListener('abort', cancel);
      worker.terminate();
      return true;
    };
    const cancel = () => {
      if (release()) resolve(undefined);
    };
    signal.addEventListener('abort', cancel, { once: true });
    worker.onerror = (event) => {
      event.preventDefault();
      cancel();
    };
    worker.onmessageerror = cancel;
    worker.onmessage = async ({ data }: MessageEvent<BoardGeometryReply>) => {
      if (stopped) return;
      if (data.type !== 'checkpoint') {
        if (release()) resolve(data);
        return;
      }
      try {
        await waitForActive?.();
        if (!stopped) worker.postMessage(null);
      } catch (error) {
        if (release()) reject(error);
      }
    };
    try {
      worker.postMessage({
        ...request,
        opening: !waitForActive,
        board: surfaceInputs(request.board),
      } satisfies BoardGeometryRequest & { opening: boolean });
    } catch {
      cancel();
    }
  });
}
