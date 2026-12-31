import type { PCB } from '../../lib/pcb/board';
import { isOwnedPCB } from '../../lib/project/immutable';
import type { PCBFillSolver, PCBFillContours } from '../../lib/pcb/fill/preparation';
import type { PCBRuleChecker } from '../../lib/pcb/checks/rule-check';
import { displayPositions, packDisplayBoard, type DisplayInput } from './pcb-display-input';
import { awaitOpenPEKernel, configureOpenPEKernel } from '../openpe-kernel';
import {
  type CalculatedDisplay,
  hasPreparedConnectivity,
  prepareCalculatedDisplay,
} from './pcb-presentation-analysis';

export type CalculationReply<T> =
  { boardId: string; result: T } | { boardId: string; error: string };
export type CopperResult = { contours: PCBFillContours; display?: CalculatedDisplay };

/** Checked calculations have one worker per transaction. Closing it also
 * stops synchronous polygon clipping when the operation is cancelled. */
async function calculate<T>(start: () => Worker, input: { board: PCB }, signal: AbortSignal) {
  signal.throwIfAborted();
  const worker = configureOpenPEKernel(start());
  try {
    return await exchange<T>(worker, input, signal);
  } finally {
    worker.terminate();
  }
}

function exchange<T>(
  worker: Worker,
  input: DisplayInput | { board: PCB },
  signal: AbortSignal,
  transfer: ArrayBuffer[] = [],
): Promise<T> {
  const boardId = 'board' in input ? input.board.id : input.boardId;
  return new Promise((resolve, reject) => {
    signal.throwIfAborted();
    function close() {
      signal.removeEventListener('abort', abort);
      worker.onmessage = worker.onerror = worker.onmessageerror = null;
    }
    function abort() {
      close();
      reject(signal.reason);
    }
    function fail(message: string) {
      close();
      reject(new Error(message || 'The PCB calculation failed.'));
    }
    signal.addEventListener('abort', abort, { once: true });
    worker.onmessage = ({ data }: MessageEvent<CalculationReply<T>>) => {
      if (!data || data.boardId !== boardId) return fail('Unexpected PCB calculation.');
      if ('error' in data) return fail(data.error);
      close();
      resolve(data.result);
    };
    worker.onmessageerror = () => fail('The PCB calculation could not be read.');
    worker.onerror = (event) => {
      event.preventDefault();
      fail(event.message);
    };
    try {
      worker.postMessage(input, transfer);
    } catch (error) {
      close();
      reject(error);
    }
  });
}

export function startDisplayWorker() {
  return new Worker(new URL('./pcb-display.worker.ts', import.meta.url), {
    type: 'module',
    name: 'OpenPE saved copper display',
  });
}

/** A Workbench owns at most one display channel and one immutable starting
 * board. A placement may reuse its decoded contours while Core independently
 * validates and serializes the edit. Publication never waits for this hint. */
export function createPCBDisplaySession(start = startDisplayWorker) {
  type Channel = { worker: Worker; basis: PCB; stop: AbortController; busy: boolean };
  let current: Channel | undefined;
  function dispose() {
    const channel = current;
    current = undefined;
    channel?.stop.abort();
    channel?.worker.terminate();
  }

  async function prepare(
    channel: Channel,
    board: PCB,
    input: DisplayInput,
    signal: AbortSignal,
    transfer?: ArrayBuffer[],
  ) {
    channel.busy = true;
    try {
      const result = await exchange<CalculatedDisplay>(
        channel.worker,
        input,
        AbortSignal.any([signal, channel.stop.signal]),
        transfer,
      );
      if (current === channel && !signal.aborted) prepareCalculatedDisplay(board, result);
      if (current === channel && 'zones' in input) dispose();
    } catch {
      // A stale or failed reply must never be associated with a later request.
      if (current === channel) dispose();
    } finally {
      channel.busy = false;
    }
  }

  return {
    async open(board: PCB, signal: AbortSignal) {
      dispose();
      signal.throwIfAborted();
      if (typeof Worker !== 'function' || !import.meta.url || !isOwnedPCB(board)) return;
      try {
        const request = packDisplayBoard(board);
        if (!request) return;
        const worker = configureOpenPEKernel(start());
        current = { worker, basis: board, stop: new AbortController(), busy: false };
        await prepare(current, board, request.message, signal, request.transfer);
      } catch {
        // Worker startup failure leaves the ordinary local analysis available.
      }
      signal.throwIfAborted();
    },
    position(board: PCB, signal?: AbortSignal) {
      if (!current || current.busy || signal?.aborted || hasPreparedConnectivity(board)) return;
      const input = displayPositions(current.basis, board);
      // A settled preview may become the published board during this request.
      // Its derivative belongs to the exact board and the visible session.
      if (input) void prepare(current, board, input, signal ?? current.stop.signal);
    },
    dispose,
  };
}

const pending = new WeakMap<PCBFillContours, CalculatedDisplay>();
const calculateCopper: PCBFillSolver = async (plan, signal) => {
  await awaitOpenPEKernel(signal);
  const result = await calculate<CopperResult>(
    () =>
      new Worker(new URL('./pcb-commit-fill.worker.ts', import.meta.url), {
        type: 'module',
        name: 'OpenPE copper transaction',
      }),
    plan,
    signal,
  );
  if (result.display) pending.set(result.contours, result.display);
  return result.contours;
};

function prepareCopperDisplay(board: PCB, calculation: PCBFillContours) {
  const display = pending.get(calculation);
  pending.delete(calculation);
  if (display) prepareCalculatedDisplay(board, display);
}

const checkPCB: PCBRuleChecker = (input, signal) =>
  calculate<Awaited<ReturnType<PCBRuleChecker>>>(
    () =>
      new Worker(new URL('./pcb-rule-check.worker.ts', import.meta.url), {
        type: 'module',
        name: 'OpenPE layout checks',
      }),
    input,
    signal,
  );

// Non-module hosts have no URL from which to start a module worker. The
// direct pure functions in Core have the same bounds and acceptance checks.
export const pcbCalculationPorts =
  typeof Worker === 'function' && import.meta.url
    ? { calculateCopper, prepareCopperDisplay, checkPCB }
    : {};
