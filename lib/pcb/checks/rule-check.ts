import type { Circuit } from '../../circuit';
import type { ComponentRuleDocument } from '../../component-rules';
import type { PCBDesignRuleConfig } from '../../design-rule-checks';
import type { PadPlacementRuleDocument } from '../../pad-placement-rules';
import type { PCB } from '../board';
import { readPCBDesignRuleSourceTexts, type PCBFillRuleContext } from '../clearance-sources';
import { runPCBDesignRules } from './drc';

/** Plain geometry and settings only. Native condition predicates are rebuilt
 * from the same effective rule texts inside the executing realm. */
export type PCBRuleInput = {
  board: PCB;
  settings: PCBDesignRuleConfig;
  schematic: Pick<Circuit, 'parts'>;
  clearance?: PCBFillRuleContext;
  componentRules?: ComponentRuleDocument;
  padRules?: PadPlacementRuleDocument;
};

export function checkPCBGeometry({
  board,
  settings,
  schematic,
  clearance,
  componentRules,
  padRules,
}: PCBRuleInput) {
  const sources =
    clearance &&
    readPCBDesignRuleSourceTexts(board, clearance.projectSource, clearance.rulesSource);
  return {
    ...runPCBDesignRules(board, settings, schematic, sources, componentRules, padRules),
    ...(sources && {
      clearanceSources: {
        zones: sources.zones,
        netClasses: [...sources.classes.values()],
        rules: sources.rules.map(({ key, label, clearance, condition }) => ({
          key,
          label,
          clearance,
          condition,
        })),
        notes: sources.notes,
      },
    }),
  };
}

export type PCBRuleChecker = (
  input: PCBRuleInput,
  signal: AbortSignal,
) => Promise<ReturnType<typeof checkPCBGeometry>>;
