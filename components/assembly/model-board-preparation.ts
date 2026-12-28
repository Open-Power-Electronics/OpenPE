import type { PCB } from '@/lib/pcb/board';
import { configureOpenPEKernel } from '../openpe-kernel';
import {
  buildModelBoard,
  type BoardGeometry,
  type BoardGeometryReply,
  type BoardGeometryRequest,
} from './model-board-geometry';

function startSurfaceWorker() {
  if (typeof Worker !== 'function' || !import.meta.url) return;
  try {
    return configureOpenPEKernel(
      new Worker(new URL('./model-board-geometry.worker.ts', import.meta.url), {
        type: 'module',
        name: 'OpenPE Assembly board',
      }),
    );
  } catch {
    return;
  }
}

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

  const reply = await new Promise<BoardGeometryReply | undefined>((resolve, reject) => {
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
        await waitForActive();
        if (!stopped) worker.postMessage(null);
      } catch (error) {
        if (release()) reject(error);
      }
    };
    try {
      worker.postMessage({
        ...request,
        board: surfaceInputs(request.board),
      } satisfies BoardGeometryRequest);
    } catch {
      cancel();
    }
  });
  signal.throwIfAborted();
  if (reply?.type === 'error') throw new Error(reply.error);
  if (reply?.type === 'complete') return reply.result;
  // A blocked or unavailable module worker can still use the same local
  // stages, yielding to input between each operation.
  await yieldBuild();
  return buildModelBoard(request, yieldBuild);
}
