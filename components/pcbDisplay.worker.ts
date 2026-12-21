import { ownProjectData } from '../lib/immutable-project';
import { analyzePCBConnectivity } from '../lib/pcb-connectivity';
import type { PCB } from '../lib/pcb';
import { MAX_NATIVE_PCB_NODES } from '../lib/project-size-limits';
import type { CalculationReply } from './pcbCommitFill';
import { positionDisplayBoard, type DisplayInput } from './pcbDisplayInput';
import type { CalculatedDisplay } from './pcbPresentationAnalysis';
import { calculateDisplay, displayTransfers } from './drawing/copper';

// This channel observes saved contours only. It never accepts a fill plan.
const scope = self as unknown as {
  onmessage: (event: MessageEvent<DisplayInput>) => void;
  postMessage(response: CalculationReply<CalculatedDisplay>, transfer?: Transferable[]): void;
};
let basis: PCB | undefined;
scope.onmessage = ({ data }) => {
  const boardId = 'board' in data ? data.board.id : data.boardId;
  try {
    if (!('board' in data)) {
      if (!basis) throw new Error('Missing PCB display basis.');
      const board = positionDisplayBoard(basis, data);
      scope.postMessage({ boardId, result: { connectivity: analyzePCBConnectivity(board) } });
      return;
    }
    basis = ownProjectData(data.board, undefined, MAX_NATIVE_PCB_NODES);
    const result = calculateDisplay(basis);
    scope.postMessage({ boardId, result }, displayTransfers(result));
  } catch {
    scope.postMessage({ boardId, error: 'Could not prepare the PCB display.' });
  }
};
