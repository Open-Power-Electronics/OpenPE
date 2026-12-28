import { analyzePCBConnectivity } from '../../lib/pcb/connectivity';
import { installOpenPEKernel } from '../../lib/kernel/runtime';
import type { PCB } from '../../lib/pcb/board';
import type { CalculationReply } from './pcb-commit-fill';
import {
  positionDisplayBoard,
  unpackDisplayBoard,
  unpackDisplayZones,
  type DisplayInput,
} from './pcb-display-input';
import type { CalculatedDisplay } from './pcb-presentation-analysis';
import { calculateDisplay, displayTransfers } from '../drawing/copper';

// This channel observes saved contours only. It never accepts a fill plan.
const scope = self as unknown as {
  onmessage: (event: MessageEvent<DisplayInput | WebAssembly.Module>) => void;
  postMessage(response: CalculationReply<CalculatedDisplay>, transfer?: Transferable[]): void;
};
let basis: PCB | undefined;
scope.onmessage = ({ data }) => {
  if (!('board' in data || 'boardId' in data)) return installOpenPEKernel(data);
  const boardId = 'board' in data ? data.board.id : data.boardId;
  try {
    if ('tracks' in data) {
      if (!basis) throw new Error('Missing PCB display basis.');
      const board = positionDisplayBoard(basis, data);
      scope.postMessage({ boardId, result: { connectivity: analyzePCBConnectivity(board) } });
      return;
    }
    let result: CalculatedDisplay;
    if ('zones' in data) result = calculateDisplay(unpackDisplayZones(data.zones));
    else {
      basis = unpackDisplayBoard(data.board);
      result = calculateDisplay(basis);
    }
    scope.postMessage({ boardId, result }, displayTransfers(result));
  } catch {
    scope.postMessage({ boardId, error: 'Could not prepare the PCB display.' });
  }
};
