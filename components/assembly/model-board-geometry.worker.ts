import { installOpenPEKernel } from '../../lib/kernel/runtime';
import {
  boardGeometryTransfers,
  buildModelBoard,
  type BoardGeometryRequest,
  type BoardGeometryReply,
} from './model-board-geometry';

// One request owns this worker. Wait between phases so a detached project
// can pause construction without dropping work or publishing a stale surface.
function checkpoint() {
  return new Promise<void>((resume) => {
    self.onmessage = () => resume();
    self.postMessage({ type: 'checkpoint' } satisfies BoardGeometryReply);
  });
}

type Request = BoardGeometryRequest & { opening: boolean };
const uninterrupted = () => Promise.resolve();

self.onmessage = async ({ data }: MessageEvent<Request | WebAssembly.Module>) => {
  if (!('board' in data)) return installOpenPEKernel(data);
  try {
    // The opening job is terminated outright on cancellation. It need not
    // wait on a busy renderer between clips while the schematic is mounting.
    const result = await buildModelBoard(data, data.opening ? uninterrupted : checkpoint);
    self.postMessage({ type: 'complete', result } satisfies BoardGeometryReply, {
      transfer: boardGeometryTransfers(result),
    });
  } catch (error) {
    self.postMessage({
      type: 'error',
      error: error instanceof Error ? error.message : 'Assembly surface preparation failed.',
    } satisfies BoardGeometryReply);
  }
};
