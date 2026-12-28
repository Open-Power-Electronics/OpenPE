import type { Circuit, Part } from './circuit';
import { isComponentDistance, MAX_COMPONENT_DISTANCE_MM } from './component-rules';
import type { Footprint, Pad, PCB } from './pcb/board';
import {
  hasConflictingPlacementDistances,
  placementDistanceKeys,
  type PlacementDistances,
} from './placement-distance';
import {
  placementFootprintReference,
  placementPadReference,
  placementPadTargets,
  type PlacementPadTarget,
} from './placement-rule-targets';
import { projectSchematicSymbols, type Project } from './project/model';

export const MAX_PAD_PLACEMENT_RULES = 1000;
export const DEFAULT_PAD_RULE_PAGE_SIZE = 50;
export const MAX_PAD_RULE_PAGE_SIZE = 100;
export const padRuleTargetKinds = ['pad', 'footprint'] as const;

export type PadPlacementRule = PlacementDistances & {
  targetId: string;
  targetKind: (typeof padRuleTargetKinds)[number];
};
export type OwnedPadPlacementRule = PadPlacementRule & { padId: string };
export type PadPlacementRuleDocument = { version: 1; rules: OwnedPadPlacementRule[] };
type PadPlacementTarget =
  | PlacementPadTarget
  | { id: string; kind: 'footprint'; reference: string; value?: string };
export type PadPlacementRuleState = {
  rules: PadPlacementRule[];
  targets: PadPlacementTarget[];
  editable: boolean;
  unavailableReason?: string;
};
type NumericPadPlacementPair = Omit<OwnedPadPlacementRule, keyof PlacementDistances> & {
  minimumMm?: number;
  maximumMm?: number;
};

/** Convert each pair's explicit bounds into one range for DRC. */
function effectivePadPlacementPairs(document: PadPlacementRuleDocument, routed: boolean) {
  const pairs = new Map<string, NumericPadPlacementPair>();
  for (const rule of document.rules) {
    const { targetKind } = rule;
    const minimumMm = routed ? rule.minimumRoutedMm : rule.minimumMm;
    const maximumMm = routed ? rule.maximumRoutedMm : rule.maximumMm;
    if (typeof minimumMm !== 'number' && typeof maximumMm !== 'number') continue;
    const reciprocal = targetKind === 'pad' && rule.padId > rule.targetId;
    const padId = reciprocal ? rule.targetId : rule.padId;
    const targetId = reciprocal ? rule.padId : rule.targetId;
    const key = JSON.stringify([padId, targetKind, targetId]);
    const pair = pairs.get(key) ?? { padId, targetId, targetKind };
    if (typeof minimumMm === 'number') pair.minimumMm = Math.max(pair.minimumMm ?? 0, minimumMm);
    if (typeof maximumMm === 'number')
      pair.maximumMm = Math.min(pair.maximumMm ?? Infinity, maximumMm);
    pairs.set(key, pair);
  }
  return [...pairs.values()];
}

export function effectivePadPlacementRulePairs(document: PadPlacementRuleDocument) {
  return effectivePadPlacementPairs(document, false);
}

export function effectivePadRoutedPlacementRulePairs(document: PadPlacementRuleDocument) {
  return effectivePadPlacementPairs(document, true);
}

function ruleObject(value: unknown, keys: readonly string[]): Record<string, unknown> {
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    Object.keys(value).some((key) => !keys.includes(key))
  )
    throw new Error('Invalid pad placement rule settings.');
  return value as Record<string, unknown>;
}

function ruleId(value: unknown): string {
  if (typeof value !== 'string' || !value.length || value.length > 200)
    throw new Error('Choose a valid PCB pad or footprint for the distance rule.');
  return value;
}

export function validatePadPlacementRuleDocument(input: unknown): PadPlacementRuleDocument {
  const doc = ruleObject(input, ['version', 'rules']);
  if (doc.version !== 1 || !Array.isArray(doc.rules) || doc.rules.length > MAX_PAD_PLACEMENT_RULES)
    throw new Error(`Use version 1 and at most ${MAX_PAD_PLACEMENT_RULES} pad placement rules.`);
  const directed = new Set<string>();
  const rules = doc.rules.map((input): OwnedPadPlacementRule => {
    const row = ruleObject(input, ['padId', 'targetId', 'targetKind', ...placementDistanceKeys]);
    if (row.targetKind !== 'pad' && row.targetKind !== 'footprint')
      throw new Error('Choose a pad or a footprint as the rule target.');
    const rule: OwnedPadPlacementRule = {
      padId: ruleId(row.padId),
      targetId: ruleId(row.targetId),
      targetKind: row.targetKind,
    };
    if (rule.padId === rule.targetId)
      throw new Error('Choose a different object from the rule’s pad.');
    const key = JSON.stringify([rule.padId, rule.targetKind, rule.targetId]);
    if (directed.has(key)) throw new Error('Choose each pad placement rule target once.');
    directed.add(key);
    if (!placementDistanceKeys.some((field) => Object.hasOwn(row, field)))
      throw new Error('Choose a minimum or maximum pad distance.');
    if (hasConflictingPlacementDistances(row))
      throw new Error('Choose one distance type for each pad rule direction.');
    for (const field of placementDistanceKeys) {
      if (!Object.hasOwn(row, field)) continue;
      const value = row[field];
      if (value !== null && !isComponentDistance(value))
        throw new Error(
          `Enter a pad distance from 0 to ${MAX_COMPONENT_DISTANCE_MM} mm or leave it blank.`,
        );
      rule[field] = value;
    }
    return rule;
  });
  const result: PadPlacementRuleDocument = { version: 1, rules };
  for (const pair of [
    ...effectivePadPlacementRulePairs(result),
    ...effectivePadRoutedPlacementRulePairs(result),
  ])
    if ((pair.minimumMm ?? 0) > (pair.maximumMm ?? Infinity))
      throw new Error('The minimum and maximum distances for a pad placement pair conflict.');
  return result;
}

function boardObjects(board: PCB | null) {
  const footprints = new Map<string, Footprint>();
  const pads = new Map<string, { pad: Pad; footprint: Footprint }>();
  for (const footprint of board?.footprints ?? []) {
    footprints.set(footprint.id, footprint);
    for (const pad of footprint.pads) pads.set(pad.id, { pad, footprint });
  }
  return { pad: pads, footprint: footprints };
}

function partForFootprint(footprint: Footprint, parts: Map<string, Part>) {
  return footprint.symbolId ? parts.get(footprint.symbolId) : undefined;
}

function footprintReference(footprint: Footprint, parts: Map<string, Part>) {
  return placementFootprintReference(footprint, partForFootprint(footprint, parts));
}

const schematicParts = (schematic: Circuit | undefined) =>
  new Map(schematic?.parts.map((part) => [part.id, part]));

export function describePadPlacementRules(
  board: PCB,
  rules: readonly OwnedPadPlacementRule[],
  schematic?: Circuit,
) {
  if (!rules.length) return [];
  const objects = boardObjects(board);
  const parts = schematicParts(schematic);
  const labelPad = (id: string) => {
    const found = objects.pad.get(id);
    return found
      ? placementPadReference(found.pad, footprintReference(found.footprint, parts))
      : null;
  };
  return rules.map((rule) => {
    const footprint =
      rule.targetKind === 'footprint' ? objects.footprint.get(rule.targetId) : undefined;
    return {
      ...rule,
      padReference: labelPad(rule.padId),
      targetReference:
        rule.targetKind === 'pad'
          ? labelPad(rule.targetId)
          : footprint
            ? footprintReference(footprint, parts)
            : null,
    };
  });
}

export function padPlacementRuleState(
  project: Project,
  document: PadPlacementRuleDocument,
  padId: string,
): PadPlacementRuleState {
  const board = project.pcb;
  if (!board?.footprints.some(({ pads }) => pads.some(({ id }) => id === padId)))
    throw new Error('Choose a pad on the current PCB.');
  const parts = schematicParts(projectSchematicSymbols(project));
  const targets: PadPlacementTarget[] = [];
  for (const footprint of board.footprints) {
    const part = partForFootprint(footprint, parts);
    const value = part?.value || footprint.value;
    targets.push({
      id: footprint.id,
      kind: 'footprint',
      reference: placementFootprintReference(footprint, part),
      ...(value ? { value } : {}),
    });
    for (const target of placementPadTargets(footprint, part, { excludedPadId: padId }))
      targets.push(target);
  }
  targets.sort((a, b) => a.reference.localeCompare(b.reference, 'en', { numeric: true }));
  const rules = document.rules
    .filter((rule) => rule.padId === padId)
    .map(({ padId: _owner, ...rule }) => rule);
  return { rules, targets, editable: true };
}

export function replacePadPlacementRules(
  project: Project,
  document: PadPlacementRuleDocument,
  padId: string,
  rules: readonly PadPlacementRule[],
): PadPlacementRuleDocument {
  const objects = boardObjects(project.pcb);
  if (!objects.pad.has(padId)) throw new Error('Choose a pad on the current PCB.');
  if (!Array.isArray(rules) || rules.length > MAX_PAD_PLACEMENT_RULES)
    throw new Error(`Choose at most ${MAX_PAD_PLACEMENT_RULES} pad placement rules.`);
  const previous = document.rules.filter((rule) => rule.padId === padId);
  const retainedTargets = new Set(
    previous.map(({ targetKind, targetId }) => `${targetKind}:${targetId}`),
  );
  const prepared = validatePadPlacementRuleDocument({
    version: 1,
    rules: rules.map((rule) => ({
      ...ruleObject(rule, ['targetId', 'targetKind', ...placementDistanceKeys]),
      padId,
    })),
  });
  for (const { targetKind, targetId } of prepared.rules) {
    if (!objects[targetKind].has(targetId) && !retainedTargets.has(`${targetKind}:${targetId}`))
      throw new Error('Choose a target on the current PCB.');
  }
  if (JSON.stringify(previous) === JSON.stringify(prepared.rules)) return document;
  return validatePadPlacementRuleDocument({
    version: 1,
    rules: [...document.rules.filter((rule) => rule.padId !== padId), ...prepared.rules],
  });
}

/** Keep unresolved Source references and remove objects lost through ordinary board edits. */
export function reconcilePadPlacementRules(
  previous: PCB | null,
  next: PCB | null,
  document: PadPlacementRuleDocument,
): PadPlacementRuleDocument {
  if (!document.rules.length || !previous || previous.footprints === next?.footprints)
    return document;
  const before = boardObjects(previous);
  const after = boardObjects(next);
  const removed = (kind: PadPlacementRule['targetKind'], id: string) =>
    before[kind].has(id) && !after[kind].has(id);
  const rules = document.rules.filter(
    ({ padId, targetKind, targetId }) => !removed('pad', padId) && !removed(targetKind, targetId),
  );
  return rules.length === document.rules.length ? document : { ...document, rules };
}
