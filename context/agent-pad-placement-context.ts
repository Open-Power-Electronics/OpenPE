import type { PCB } from '../lib/pcb/board';
import {
  MAX_PAD_PLACEMENT_RULES,
  validatePadPlacementRuleDocument,
  type OwnedPadPlacementRule,
} from '../lib/pad-placement-rules';

const previewLimit = 32;

export type AgentPadPlacementContext = {
  boardId: string;
  total: number;
  items: OwnedPadPlacementRule[];
};

export function captureAgentPadPlacementRules(
  board: PCB,
  rules: readonly OwnedPadPlacementRule[],
  selected: ReadonlySet<string>,
): AgentPadPlacementContext | undefined {
  if (!rules.length) return;
  const related = new Set(selected);
  for (const footprint of board.footprints) {
    if (selected.has(footprint.id)) {
      for (const pad of footprint.pads) related.add(pad.id);
    }
  }
  const priority = ({ padId, targetId }: OwnedPadPlacementRule) => {
    if (selected.has(padId) || selected.has(targetId)) return 2;
    return Number(related.has(padId) || related.has(targetId));
  };
  const items = [...rules]
    .sort((a, b) => priority(b) - priority(a))
    .slice(0, previewLimit)
    .map((rule) => ({ ...rule }));
  return { boardId: board.id, total: rules.length, items };
}

export function validateAgentPadPlacementContext(value: unknown, boardId?: string): void {
  const context = value as AgentPadPlacementContext | null;
  if (
    !context ||
    !boardId ||
    context.boardId !== boardId ||
    Object.keys(context).some((key) => !['boardId', 'total', 'items'].includes(key)) ||
    !Number.isSafeInteger(context.total) ||
    context.total <= 0 ||
    context.total > MAX_PAD_PLACEMENT_RULES ||
    !Array.isArray(context.items) ||
    context.items.length !== Math.min(context.total, previewLimit)
  )
    throw new Error('Invalid Agent pad placement context.');
  validatePadPlacementRuleDocument({ version: 1, rules: context.items });
}
