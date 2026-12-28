import type { Circuit, Part } from './circuit';
import type { Footprint, PCB } from './pcb/board';
import {
  hasConflictingPlacementDistances,
  placementDistanceKeys,
  type PlacementDistances,
} from './placement-distance';
import { placementPadTargets, type PlacementPadTarget } from './placement-rule-targets';
import { projectSchematicPages, projectSchematicSymbols, type Project } from './project/model';
import { partSchematicSection } from './schematic/section';

export const MAX_COMPONENT_DISTANCE_MM = 1000;
export const MAX_COMPONENT_RULES = 1000;
export const DEFAULT_COMPONENT_CLEARANCE_MM = 0;
const maxComponentIdLength = 200;

export type ComponentRuleBounds = { clearanceMm?: number };
type ComponentRuleDistances = PlacementDistances & { targetId: string };
export type ComponentRule = ComponentRuleDistances &
  ({ targetKind?: never } | { targetKind: 'pad' });
type OwnedRule = ComponentRule & { componentId: string };
export type ComponentRuleDocument = {
  version: 1;
  bounds: ComponentRuleBounds;
  rules: OwnedRule[];
};
export type ComponentRuleState = {
  bounds: Required<ComponentRuleBounds>;
  rules: ComponentRule[];
  targets: ({ id: string; reference: string; value: string; kind?: never } | PlacementPadTarget)[];
  editable: boolean;
  unavailableReason?: string;
};

type RulePair = {
  componentId: string;
  targetId: string;
  minimumMm?: number;
  maximumMm?: number;
  unquantifiedMaximum: boolean;
};

export function componentClearance(bounds: ComponentRuleBounds): number {
  return bounds.clearanceMm ?? DEFAULT_COMPONENT_CLEARANCE_MM;
}

export function isComponentDistance(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isFinite(value) &&
    value >= 0 &&
    value <= MAX_COMPONENT_DISTANCE_MM
  );
}

function ruleObject(value: unknown, keys: readonly string[]): Record<string, unknown> {
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    Object.keys(value).some((key) => !keys.includes(key))
  )
    throw new Error('Invalid component rule settings.');
  return value as Record<string, unknown>;
}

function ruleIdentity(value: unknown): string {
  if (typeof value !== 'string' || !value.length || value.length > maxComponentIdLength)
    throw new Error('Choose a valid component for the distance rule.');
  return value;
}

function readDistance(value: unknown): number {
  if (!isComponentDistance(value))
    throw new Error(`Enter a component distance from 0 to ${MAX_COMPONENT_DISTANCE_MM} mm.`);
  return value;
}

function effectiveComponentPairs(document: ComponentRuleDocument, routed: boolean): RulePair[] {
  const pairs = new Map<string, RulePair>();
  const inheritedClearance = componentClearance(document.bounds);
  for (const rule of document.rules) {
    if (rule.targetKind === 'pad') continue;
    const minimum = routed ? (rule.minimumRoutedMm ?? undefined) : rule.minimumMm;
    const maximum = routed ? (rule.maximumRoutedMm ?? undefined) : rule.maximumMm;
    if (minimum === undefined && maximum === undefined) continue;
    const [componentId, targetId] = [rule.componentId, rule.targetId].sort();
    const key = JSON.stringify([componentId, targetId]);
    const pair = pairs.get(key) ?? {
      componentId,
      targetId,
      unquantifiedMaximum: false,
    };
    if (minimum !== undefined)
      pair.minimumMm = Math.max(pair.minimumMm ?? 0, minimum ?? inheritedClearance);
    if (typeof maximum === 'number') pair.maximumMm = Math.min(pair.maximumMm ?? Infinity, maximum);
    pair.unquantifiedMaximum ||= maximum === null;
    pairs.set(key, pair);
  }
  return Array.from(pairs.values(), (pair) => ({
    ...pair,
    unquantifiedMaximum: pair.unquantifiedMaximum && pair.maximumMm === undefined,
  }));
}

export function effectiveComponentRulePairs(document: ComponentRuleDocument) {
  return effectiveComponentPairs(document, false);
}

export function effectiveComponentRoutedRulePairs(document: ComponentRuleDocument) {
  return effectiveComponentPairs(document, true);
}

function effectiveComponentPadPairs(document: ComponentRuleDocument, routed: boolean) {
  return document.rules.flatMap((rule) => {
    const { componentId, targetId, targetKind } = rule;
    const minimumMm = routed ? rule.minimumRoutedMm : rule.minimumMm;
    const maximumMm = routed ? rule.maximumRoutedMm : rule.maximumMm;
    return targetKind === 'pad' && (typeof minimumMm === 'number' || typeof maximumMm === 'number')
      ? [
          {
            componentId,
            targetId,
            ...(typeof minimumMm === 'number' ? { minimumMm } : {}),
            ...(typeof maximumMm === 'number' ? { maximumMm } : {}),
          },
        ]
      : [];
  });
}

export function effectiveComponentPadRulePairs(document: ComponentRuleDocument) {
  return effectiveComponentPadPairs(document, false);
}

export function effectiveComponentPadRoutedRulePairs(document: ComponentRuleDocument) {
  return effectiveComponentPadPairs(document, true);
}

function validateIntervals(document: ComponentRuleDocument) {
  const clearance = componentClearance(document.bounds);
  const directed = new Set<string>();
  for (const rule of document.rules) {
    const key = JSON.stringify([rule.componentId, rule.targetKind ?? null, rule.targetId]);
    if (directed.has(key) || (rule.targetKind !== 'pad' && rule.componentId === rule.targetId))
      throw new Error('Choose each other placement target only once.');
    directed.add(key);
    if (rule.targetKind === 'pad') {
      if (
        (rule.minimumMm ?? 0) > (rule.maximumMm ?? Infinity) ||
        (rule.minimumRoutedMm ?? 0) > (rule.maximumRoutedMm ?? Infinity)
      )
        throw new Error('The minimum and maximum distances for a component and pad conflict.');
      continue;
    }
    if (typeof rule.minimumMm === 'number' && rule.minimumMm < clearance)
      throw new Error('Keep away distance must meet the project clearance.');
    if (typeof rule.maximumMm === 'number' && rule.maximumMm < clearance)
      throw new Error('Keep close distance must allow the project clearance.');
  }
  for (const pair of [
    ...effectiveComponentRulePairs(document),
    ...effectiveComponentRoutedRulePairs(document),
  ])
    if ((pair.minimumMm ?? 0) > (pair.maximumMm ?? Infinity))
      throw new Error('The minimum and maximum distances for a component pair conflict.');
}

export function validateComponentRuleDocument(input: unknown): ComponentRuleDocument {
  const doc = ruleObject(input, ['version', 'bounds', 'rules']);
  if (doc.version !== 1 || !Array.isArray(doc.rules) || doc.rules.length > MAX_COMPONENT_RULES)
    throw new Error(`Use version 1 and at most ${MAX_COMPONENT_RULES} component rules.`);
  const sourceBounds = ruleObject(doc.bounds, ['clearanceMm']);
  const bounds: ComponentRuleBounds = Object.hasOwn(sourceBounds, 'clearanceMm')
    ? { clearanceMm: readDistance(sourceBounds.clearanceMm) }
    : {};
  const rules = doc.rules.map((input): OwnedRule => {
    const row = ruleObject(input, [
      'componentId',
      'targetId',
      'targetKind',
      ...placementDistanceKeys,
    ]);
    if (Object.hasOwn(row, 'targetKind') && row.targetKind !== 'pad')
      throw new Error('Use targetKind pad for a PCB pad target.');
    const rule: ComponentRuleDistances & { componentId: string } = {
      componentId: ruleIdentity(row.componentId),
      targetId: ruleIdentity(row.targetId),
    };
    if (!placementDistanceKeys.some((key) => Object.hasOwn(row, key)))
      throw new Error('Choose a minimum or maximum component distance.');
    if (hasConflictingPlacementDistances(row))
      throw new Error('Choose one distance type for each component rule direction.');
    for (const key of placementDistanceKeys)
      if (Object.hasOwn(row, key)) rule[key] = row[key] === null ? null : readDistance(row[key]);
    return row.targetKind === 'pad' ? { ...rule, targetKind: 'pad' } : rule;
  });
  const document: ComponentRuleDocument = { version: 1, bounds, rules };
  validateIntervals(document);
  return document;
}

/** Use the first physical unit by unit number, independent of sheet ordering. */
export function componentRuleParts(schematic: Pick<Circuit, 'parts'>): Map<string, Part> {
  const eligible = schematic.parts.filter((part) => partSchematicSection(part) === 'hardware');
  const byReference = new Map<string, Part>();
  for (const part of eligible) {
    const current = byReference.get(part.ref);
    if (!current || (part.unit ?? 1) < (current.unit ?? 1)) byReference.set(part.ref, part);
  }
  return new Map(eligible.map((part) => [part.id, byReference.get(part.ref)!]));
}

export function componentRuleFootprints(board: PCB, components: ReadonlyMap<string, Part>) {
  const footprints = new Map<string, Footprint | null>();
  for (const footprint of board.footprints) {
    const component = footprint.symbolId && components.get(footprint.symbolId);
    if (component)
      footprints.set(component.id, footprints.has(component.id) ? null : footprint);
  }
  return footprints;
}

function componentPadTargetFootprints(
  board: PCB | null,
  components: ReadonlyMap<string, Part>,
  componentId: string,
) {
  if (!board) return [];
  return board.footprints.filter(
    ({ symbolId }) => !symbolId || components.get(symbolId)?.id !== componentId,
  );
}

function canonicalComponentRules(schematic: Circuit, document: ComponentRuleDocument) {
  const parts = componentRuleParts(schematic);
  return document.rules.map((rule) => ({
    ...rule,
    componentId: parts.get(rule.componentId)?.id ?? rule.componentId,
    targetId:
      rule.targetKind === 'pad' ? rule.targetId : (parts.get(rule.targetId)?.id ?? rule.targetId),
  }));
}

/** Native Source can retain unavailable identities. Current physical aliases still share validation. */
export function validateComponentRuleParts(schematic: Circuit, document: ComponentRuleDocument) {
  if (document.rules.length)
    validateIntervals({ ...document, rules: canonicalComponentRules(schematic, document) });
}

export function componentRuleState(
  project: Project,
  document: ComponentRuleDocument,
  fileId: string,
  partId: string,
): ComponentRuleState {
  const sheet = projectSchematicPages(project).find(({ circuit }) => circuit.id === fileId)?.circuit;
  if (!sheet?.parts.some((part) => part.id === partId))
    throw new Error('Choose a component on the current schematic.');
  const schematic = projectSchematicSymbols(project);
  const parts = componentRuleParts(schematic);
  const owner = parts.get(partId);
  const bounds = { clearanceMm: componentClearance(document.bounds) };
  if (!owner)
    return {
      bounds,
      rules: [],
      targets: [],
      editable: false,
      unavailableReason:
        'Placement rules require a board-included component with a footprint assignment.',
    };
  const targets: ComponentRuleState['targets'] = Array.from(new Set(parts.values()))
    .filter((target) => target !== owner)
    .map(({ id, ref, value }) => ({ id, reference: ref, value }));
  const padFootprints = componentPadTargetFootprints(project.pcb, parts, owner.id);
  if (padFootprints.length) {
    const schematicParts = new Map(schematic.parts.map((part) => [part.id, part]));
    for (const footprint of padFootprints) {
      const part = footprint.symbolId ? schematicParts.get(footprint.symbolId) : undefined;
      const parentId = part ? parts.get(part.id)?.id : undefined;
      for (const target of placementPadTargets(footprint, part, { parentId })) targets.push(target);
    }
  }
  targets.sort((a, b) => a.reference.localeCompare(b.reference, 'en', { numeric: true }));
  const rules = canonicalComponentRules(schematic, document)
    .filter((rule) => rule.componentId === owner.id)
    .map(({ componentId: _owner, ...rule }) => rule);
  return { bounds, rules, targets, editable: true };
}

export function replaceComponentRules(
  project: Project,
  document: ComponentRuleDocument,
  fileId: string,
  partId: string,
  rules: readonly ComponentRule[],
): ComponentRuleDocument {
  const schematic = projectSchematicSymbols(project);
  const parts = componentRuleParts(schematic);
  const sheet = projectSchematicPages(project).find(({ circuit }) => circuit.id === fileId)?.circuit;
  const owner = sheet?.parts.some((part) => part.id === partId) ? parts.get(partId) : undefined;
  if (!owner)
    throw new Error(
      'Placement rules require a board-included component with a footprint assignment.',
    );
  if (!Array.isArray(rules) || rules.length > MAX_COMPONENT_RULES)
    throw new Error(`Choose at most ${MAX_COMPONENT_RULES} component rules.`);
  const prepared = validateComponentRuleDocument({
    version: 1,
    bounds: document.bounds,
    rules: rules.map((rule) => ({
      ...ruleObject(rule, ['targetId', 'targetKind', ...placementDistanceKeys]),
      componentId: owner.id,
    })),
  });
  const previous = canonicalComponentRules(schematic, document);
  const owned = previous.filter((rule) => rule.componentId === owner.id);
  const targetKey = ({ targetId, targetKind }: ComponentRule) =>
    JSON.stringify([targetKind ?? null, targetId]);
  const retainedTargets = new Set(owned.map(targetKey));
  const padTargets = new Set(
    prepared.rules.some(({ targetKind }) => targetKind === 'pad')
      ? componentPadTargetFootprints(project.pcb, parts, owner.id).flatMap(({ pads }) =>
          pads.map(({ id }) => id),
        )
      : [],
  );
  const rows = prepared.rules.map((rule) => {
    if (rule.targetKind === 'pad') {
      if (!padTargets.has(rule.targetId) && !retainedTargets.has(targetKey(rule)))
        throw new Error('Choose a PCB pad on another footprint.');
      return rule;
    }
    const target = parts.get(rule.targetId);
    if (!target && !retainedTargets.has(targetKey(rule)))
      throw new Error('Choose another board-included component with a footprint assignment.');
    return { ...rule, targetId: target?.id ?? rule.targetId };
  });
  if (JSON.stringify(owned) === JSON.stringify(rows)) return document;
  const result = validateComponentRuleDocument({
    ...document,
    rules: [
      ...document.rules.filter(
        (rule) => (parts.get(rule.componentId)?.id ?? rule.componentId) !== owner.id,
      ),
      ...rows,
    ],
  });
  validateComponentRuleParts(schematic, result);
  return result;
}

export function replaceComponentRuleBounds(
  project: Project,
  document: ComponentRuleDocument,
  bounds: ComponentRuleBounds,
): ComponentRuleDocument {
  const next = validateComponentRuleDocument({ ...document, bounds });
  if (componentClearance(document.bounds) === componentClearance(next.bounds)) return document;
  if (componentClearance(next.bounds) === DEFAULT_COMPONENT_CLEARANCE_MM) next.bounds = {};
  validateComponentRuleParts(projectSchematicSymbols(project), next);
  return next;
}

/** Ordinary deletions remove references in the originating undo edit. Native Source is preserved. */
export function reconcileComponentRuleParts(
  previous: Project,
  next: Project,
  document: ComponentRuleDocument,
): ComponentRuleDocument {
  if (!document.rules.length) return document;
  const previousSchematic = projectSchematicSymbols(previous);
  const nextSchematic = projectSchematicSymbols(next);
  if (previousSchematic === nextSchematic) return document;
  const previousParts = new Map(previousSchematic.parts.map((part) => [part.id, part]));
  const nextIds = new Set(nextSchematic.parts.map((part) => part.id));
  const representatives = componentRuleParts(nextSchematic);
  const survivingUnits = new Map<string, Part>();
  for (const part of previousParts.values()) {
    const replacement = representatives.get(part.id);
    if (replacement) survivingUnits.set(part.ref, replacement);
  }
  const resolve = (id: string) => {
    const old = previousParts.get(id);
    return !old || nextIds.has(id) ? id : survivingUnits.get(old.ref)?.id;
  };
  const rules = document.rules.flatMap((rule) => {
    const componentId = resolve(rule.componentId);
    const targetId = rule.targetKind === 'pad' ? rule.targetId : resolve(rule.targetId);
    if (!componentId || !targetId) return [];
    return [
      componentId === rule.componentId && targetId === rule.targetId
        ? rule
        : { ...rule, componentId, targetId },
    ];
  });
  return rules.length === document.rules.length &&
    rules.every((rule, i) => rule === document.rules[i])
    ? document
    : { ...document, rules };
}

/** Remove mixed rules whose previously present target pads disappeared in an ordinary edit. */
export function reconcileComponentRulePads(
  previous: PCB,
  next: PCB | null,
  document: ComponentRuleDocument,
): ComponentRuleDocument {
  if (
    previous.footprints === next?.footprints ||
    !document.rules.some(({ targetKind }) => targetKind === 'pad')
  )
    return document;
  const before = new Set(previous.footprints.flatMap(({ pads }) => pads.map(({ id }) => id)));
  const after = new Set(next?.footprints.flatMap(({ pads }) => pads.map(({ id }) => id)));
  const rules = document.rules.filter(
    ({ targetKind, targetId }) => targetKind !== 'pad' || !before.has(targetId) || after.has(targetId),
  );
  return rules.length === document.rules.length ? document : { ...document, rules };
}
