import type { Circuit } from '@/lib/circuit';
import type { PCB } from '@/lib/pcb';

/** Renderer observations of one exact preview basis, outside design data. */
export type ModelCheckIssue = {
  code:
    | 'board-preview'
    | 'surface-preview-budget'
    | 'drill-preview-budget'
    | 'component-preview-budget'
    | 'cad-geometry'
    | 'track-mask'
    | 'graphic-mask'
    | 'pad-machining'
    | 'via-treatment'
    | 'via-rings'
    | 'copper-preview'
    | 'solder-mask-artwork'
    | 'mask-preview'
    | 'model-unassigned'
    | 'model-unavailable'
    | 'model-load';
  message: string;
  footprintId?: string;
  severity: 'error' | 'warning';
};
export type ModelCheckReport = {
  board: PCB;
  schematic?: Circuit;
  issues: readonly ModelCheckIssue[];
  state: 'loading' | 'ready' | 'error';
  message: string;
  canLocate: boolean;
};
export type ModelCheckFocus = { request: number; board: PCB; footprintId: string };

/** Renderer diagnostics can include native paths and parser details in UI messages. */
export function modelCheckObservation(boardId: string, report: ModelCheckReport | null) {
  const info = report?.issues ?? [];
  const total = info.length;
  const limit = 256;
  const errors = info.filter(({ severity }) => severity === 'error').length;
  const countsKnown = report?.state === 'ready' || report?.state === 'error';
  return {
    boardId,
    state: report?.state ?? 'unopened',
    errorCount: countsKnown ? errors : null,
    warningCount: countsKnown ? total - errors : null,
    truncated: total > limit,
    issues: info.slice(0, limit).map(({ code, severity, footprintId }) => ({
      code,
      severity,
      ...(footprintId && { footprintId }),
    })),
  };
}
