import { ownProjectData } from '../lib/immutable-project';
import { MAX_NATIVE_PCB_NODES } from '../lib/project-size-limits';
import { solveCopperFill, type PCBFillPlan } from '../lib/pcb-polygons';
import { packPCBFillContours } from '../lib/pcb-fill-preparation';
import { calculateDisplay, displayTransfers } from './pcbPresentationAnalysis';
import type { CalculationReply, CopperResult } from './pcbCommitFill';

const scope = self as unknown as {
  onmessage: ((event: MessageEvent<PCBFillPlan>) => void) | null;
  postMessage(response: CalculationReply<CopperResult>, transfer?: Transferable[]): void;
};

// A dedicated single-use channel. A preview response, even for an identical
// pose, can never satisfy a final calculation.
scope.onmessage = ({ data }) => {
  const boardId = data.board.id;
  try {
    const basis = ownProjectData(data.board, undefined, MAX_NATIVE_PCB_NODES);
    const board = solveCopperFill({ ...data, board: basis });
    const contours = packPCBFillContours(data, board);
    const result: CopperResult = { contours };
    try {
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
  }
};
