import { useEffect, useRef, useState } from 'react';
import type { PCB } from '@/lib/pcb/board';
import { samePCBFillRules, type PCBFillRuleContext } from '@/lib/pcb/clearance-sources';
import { createPCBFillWorkerClient, type PCBFillWorkerResult } from './pcb-fill-worker-client';
import { configureOpenPEKernel, prepareOpenPEKernel } from '../openpe-kernel';

/** Background drawing only. Core always prepares and validates the final edit. */
export function usePCBFillWorker(
  basis: PCB,
  candidate: PCB,
  enabled: boolean,
  revision?: number,
  rules?: PCBFillRuleContext,
) {
  const client = useRef<ReturnType<typeof createPCBFillWorkerClient> | null>(null);
  const origin = useRef(revision);
  const starting = useRef<{ idle: number; submit: () => void } | null>(null);
  const [completed, setCompleted] = useState<{
    result: PCBFillWorkerResult;
    revision?: number;
  } | null>(null);
  const [failure, setFailure] = useState<{
    basis: PCB;
    error: string;
    rules?: PCBFillRuleContext;
  } | null>(null);

  useEffect(() => {
    if (origin.current !== revision || !enabled) {
      if (starting.current) window.cancelIdleCallback(starting.current.idle);
      starting.current = null;
      client.current?.dispose();
      client.current = null;
      origin.current = revision;
      setCompleted(null);
      setFailure(null);
      if (!enabled) return;
    }
    function submit() {
      try {
        if (!client.current) {
          const worker = new Worker(new URL('./pcb-fill.worker.ts', import.meta.url), {
            type: 'module',
            name: 'OpenPE copper preview',
          });
          client.current = createPCBFillWorkerClient(configureOpenPEKernel(worker), (result) => {
            if (result.error !== undefined) {
              setFailure({ basis: result.basis, error: result.error, rules: result.rules });
              if (result.fatal) client.current = null;
            } else {
              setCompleted({ result, revision });
              setFailure(null);
            }
          });
        }
        client.current.submit(basis, candidate, rules);
      } catch (error) {
        client.current?.dispose();
        client.current = null;
        setFailure({ basis, error: (error as Error).message, rules });
      }
    }
    // The local mask is ready immediately. Start the worker and clone the
    // immutable basis after the first drawing opportunity. Newer poses replace
    // this one without repeatedly restarting the deadline during a long drag.
    if (client.current) submit();
    else if (starting.current) starting.current.submit = submit;
    else {
      const idle = window.requestIdleCallback(
        async () => {
          await prepareOpenPEKernel();
          const job = starting.current;
          if (job?.idle !== idle) return;
          starting.current = null;
          job.submit();
        },
        { timeout: 32 },
      );
      starting.current = { idle, submit };
    }
  }, [basis, candidate, enabled, revision, rules]);

  useEffect(
    () => () => {
      if (starting.current) window.cancelIdleCallback(starting.current.idle);
      starting.current = null;
      client.current?.dispose();
      client.current = null;
    },
    [],
  );

  return {
    completed:
      enabled &&
      completed?.result.basis === basis &&
      completed.revision === revision &&
      samePCBFillRules(completed.result.rules, rules)
        ? completed.result
        : null,
    error:
      enabled && failure?.basis === basis && samePCBFillRules(failure.rules, rules)
        ? failure.error
        : '',
  };
}
