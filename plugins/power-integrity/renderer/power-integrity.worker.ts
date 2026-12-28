import type { PCB } from '../../../lib/pcb/board';
import {
  solvePowerIntegrityDc,
  type PowerIntegrityInput,
  type PowerIntegrityResult,
} from '../domain/dc';

export type PowerIntegrityWorkerRequest = {
  board: PCB;
  input: PowerIntegrityInput;
  includeField?: boolean;
};
export type PowerIntegrityWorkerResponse = { result: PowerIntegrityResult } | { error: string };

const worker = self as unknown as {
  onmessage: ((event: MessageEvent<PowerIntegrityWorkerRequest>) => void) | null;
  postMessage(response: PowerIntegrityWorkerResponse): void;
};

worker.onmessage = ({ data: { board, input, includeField } }) => {
  try {
    worker.postMessage({ result: solvePowerIntegrityDc(board, input, { includeField }) });
  } catch (error) {
    worker.postMessage({
      error: error instanceof Error ? error.message : 'The DC solve failed.',
    });
  }
};
