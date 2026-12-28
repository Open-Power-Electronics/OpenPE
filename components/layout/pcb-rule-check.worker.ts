import { ownProjectData } from '../../lib/project/immutable';
import { installOpenPEKernel } from '../../lib/kernel/runtime';
import { MAX_NATIVE_PCB_NODES } from '../../lib/project/size-limits';
import { checkPCBGeometry, type PCBRuleInput } from '../../lib/pcb/checks/rule-check';
import type { CalculationReply } from './pcb-commit-fill';

const scope = self as unknown as {
  onmessage: ((event: MessageEvent<PCBRuleInput | WebAssembly.Module>) => void) | null;
  postMessage(response: CalculationReply<ReturnType<typeof checkPCBGeometry>>): void;
};

scope.onmessage = ({ data }) => {
  if (!('board' in data)) return installOpenPEKernel(data);
  const boardId = data.board.id;
  try {
    // Restore private immutable ownership for shared DRC polygon/edge caches.
    const board = ownProjectData(data.board, undefined, MAX_NATIVE_PCB_NODES);
    scope.postMessage({ boardId, result: checkPCBGeometry({ ...data, board }) });
  } catch (error) {
    scope.postMessage({
      boardId,
      error: (error instanceof Error ? error.message : String(error)).slice(0, 4096),
    });
  }
};
