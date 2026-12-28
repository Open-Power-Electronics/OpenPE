import type { Circuit } from '@/lib/circuit';
import { assemblyRuleDefinitions, type AssemblyRuleSeverities } from '@/lib/design-rule-checks';
import type { PCB } from '@/lib/pcb/board';
import type { ModelCAD } from '@/lib/assembly/cad/geometry';

export const assemblyCheckCode = 'ARC';
export const assemblyCheckName = 'Assembly Rule Check';
export const modelCheckLabels = {
  'board-preview': '3D preview failed',
  'surface-preview-budget': 'Surface detail omitted',
  'drill-preview-budget': 'Drill detail omitted',
  'component-preview-budget': 'Component detail omitted',
  'cad-geometry': 'CAD geometry failed',
  'track-mask': 'Track mask openings omitted',
  'graphic-mask': 'Graphic mask openings omitted',
  'pad-machining': 'Pad machining detail omitted',
  'via-treatment': 'Via bore and treatment detail omitted',
  'via-rings': 'Via ring detail limited',
  'copper-preview': 'Copper preview failed',
  'solder-mask-artwork': 'Solder mask artwork omitted',
  'mask-preview': 'Solder mask preview incomplete',
  'model-unassigned': assemblyRuleDefinitions['model-unassigned'][0],
  'model-unavailable': '3D model unavailable',
  'model-load': '3D model failed to load',
} as const;

/** Renderer observations of one exact preview basis, outside design data. */
export type ModelCheckIssue = {
  code: keyof typeof modelCheckLabels;
  message: string;
  subject?: string;
  footprintId?: string;
  severity: 'error' | 'warning';
};
export type ModelCheckReport = {
  board: PCB;
  schematic?: Circuit;
  modelCad?: ModelCAD | null;
  issues: readonly ModelCheckIssue[];
  state: 'loading' | 'ready' | 'error';
  complete: boolean;
  canLocate: boolean;
  canRecheck: boolean;
};
export type ModelCheckFocus = { request: number; board: PCB; footprintId: string };

export function applyAssemblyRuleSeverities(
  report: ModelCheckReport,
  severities: AssemblyRuleSeverities,
): ModelCheckReport {
  const missingModel = severities['model-unassigned'];
  if (!missingModel || missingModel === assemblyRuleDefinitions['model-unassigned'][1])
    return report;
  return {
    ...report,
    complete: report.complete && missingModel !== 'ignore',
    issues: report.issues.flatMap((issue) =>
      issue.code !== 'model-unassigned'
        ? [issue]
        : missingModel === 'ignore'
          ? []
          : [{ ...issue, severity: missingModel }],
    ),
  };
}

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
    complete: report?.complete ?? false,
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
