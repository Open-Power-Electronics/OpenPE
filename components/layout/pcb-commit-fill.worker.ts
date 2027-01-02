import { ownProjectData } from '../../lib/project/immutable';
import { installOpenPEKernel } from '../../lib/kernel/runtime';
import { MAX_NATIVE_PCB_NODES } from '../../lib/project/size-limits';
import { clipCopperZone, type Polygon } from '../../lib/pcb/polygons';
import {
  prepareCopperFill,
  type CopperClipBatches,
  type CopperClipResults,
  type PCBFillPlan,
} from '../../lib/pcb/fill/solve';
import { packPCBFillContours } from '../../lib/pcb/fill/preparation';
import { calculateDisplay, displayTransfers } from '../drawing/copper';
import type { CalculationReply, CopperResult } from './pcb-commit-fill';

const scope = self as unknown as {
  onmessage: ((event: MessageEvent<PCBFillPlan | WebAssembly.Module>) => void) | null;
  postMessage(response: CalculationReply<CopperResult>, transfer?: Transferable[]): void;
};

let kernel: WebAssembly.Module | undefined;

function calculatePair(worker: Worker, [local, remote]: CopperClipBatches) {
  return new Promise<CopperClipResults>((resolve, reject) => {
    let first: Polygon[][] | undefined;
    worker.onerror = (event) => {
      event.preventDefault();
      reject(new Error(event.message || 'Copper zone clipping failed.'));
    };
    worker.onmessageerror = () => reject(new Error('Invalid copper zone reply.'));
    worker.onmessage = ({ data }: MessageEvent<Polygon[][] | null>) => {
      // Chromium starts a nested worker only once its parent yields. Wait
      // for receipt before starting the local batch on the warm engine.
      if (data === null && !first) {
        try {
          first = local.map(clipCopperZone);
        } catch (error) {
          reject(error);
        }
      } else if (first && Array.isArray(data)) resolve([first, data]);
      else reject(new Error('Unexpected copper zone reply.'));
    };
    if (kernel) worker.postMessage(kernel);
    worker.postMessage(remote);
  });
}

// A dedicated single-use channel. A preview response, even for an identical
// pose, can never satisfy a final calculation.
scope.onmessage = async ({ data }) => {
  if (!('board' in data)) {
    installOpenPEKernel(data);
    kernel = data;
    return;
  }
  const boardId = data.board.id;
  let zone: Worker | undefined;
  try {
    const basis = ownProjectData(data.board, undefined, MAX_NATIVE_PCB_NODES);
    // A nested worker shares the transaction lifetime, including termination
    // on Escape. All work on other layers proceeds on this thread.
    const { pair, finish } = prepareCopperFill(
      { ...data, board: basis },
      typeof Worker === 'function' && navigator.hardwareConcurrency >= 4,
    );
    let clips: CopperClipResults | undefined;
    if (pair) {
      zone = new Worker(new URL('./pcb-zone-clip.worker.ts', import.meta.url), {
        type: 'module',
        name: 'OpenPE copper zone',
      });
      clips = await calculatePair(zone, pair);
    }
    const board = finish(clips);
    const contours = packPCBFillContours(data, board);
    const result: CopperResult = { contours };
    try {
      // A teardrop batch contains temporary clipping regions only.
      if (!data.teardropClips)
        result.display = calculateDisplay(ownProjectData(board, basis, MAX_NATIVE_PCB_NODES));
    } catch {
      // Only contours are required to complete the transaction.
    }
    const buffers = contours.map(({ data }) => data.buffer);
    scope.postMessage({ boardId, result }, buffers.concat(displayTransfers(result.display)));
  } catch (error) {
    scope.postMessage({
      boardId,
      error: (error instanceof Error ? error.message : String(error)).slice(0, 4096),
    });
  } finally {
    zone?.terminate();
  }
};
