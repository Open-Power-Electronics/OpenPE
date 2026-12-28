'use client';

import { useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { Redo2, Undo2 } from 'lucide-react';

export type DraftHistoryTarget = RefObject<((redo: boolean) => void) | null>;

/** A stroke, cutter or field edit belongs to its open tool. Only Apply reaches Core. */
export function useModelCadDraftHistory<T>(current: T) {
  const [past, setPast] = useState<T[]>([]);
  const [future, setFuture] = useState<T[]>([]);
  const field = useRef<string | null>(null);
  function endField() {
    field.current = null;
  }
  function record(...changes: T[]) {
    setPast((previous) => [...previous, ...changes].slice(-32));
    setFuture([]);
    endField();
  }
  function remember(key?: string) {
    if (!key || key !== field.current) record(current);
    field.current = key ?? null;
  }
  function step(redo: boolean) {
    const target = (redo ? future : past).at(-1);
    if (target === undefined) return;
    (redo ? setPast : setFuture)((previous) => [...previous.slice(-31), current]);
    (redo ? setFuture : setPast)((previous) => previous.slice(0, -1));
    endField();
    return target;
  }
  function undoPending(pending: T) {
    setFuture([pending]);
    endField();
  }
  function reset() {
    setPast([]);
    setFuture([]);
    endField();
  }
  return {
    canUndo: past.length > 0,
    canRedo: future.length > 0,
    record,
    remember,
    undoPending,
    step,
    reset,
    endField,
  };
}

/** The visible toolbar and the canvas share exactly one local undo/redo handler. */
export function ModelCadDraftHistory({
  target,
  label,
  canUndo,
  canRedo,
  onStep,
}: {
  target: DraftHistoryTarget;
  label: 'sketch edit' | 'profile edit' | 'extrusion edit';
  canUndo: boolean;
  canRedo: boolean;
  onStep: (redo: boolean) => void;
}) {
  useLayoutEffect(() => {
    target.current = (redo) => {
      if (redo ? canRedo : canUndo) onStep(redo);
    };
    return () => {
      target.current = null;
    };
  });
  return (
    <>
      <button
        type="button"
        className="tool-button"
        aria-label={'Undo ' + label}
        aria-keyshortcuts="Control+Z Meta+Z"
        title={'Undo ' + label}
        disabled={!canUndo}
        onClick={() => onStep(false)}
      >
        <Undo2 size={17} aria-hidden />
      </button>
      <button
        type="button"
        className="tool-button"
        aria-label={'Redo ' + label}
        aria-keyshortcuts="Control+Y Meta+Y Control+Shift+Z Meta+Shift+Z"
        title={'Redo ' + label}
        disabled={!canRedo}
        onClick={() => onStep(true)}
      >
        <Redo2 size={17} aria-hidden />
      </button>
    </>
  );
}
