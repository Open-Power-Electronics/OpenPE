import { Pencil, Plus, Route, Trash2 } from 'lucide-react';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import type { CapabilityHost } from '@/api/capabilities';
import {
  isComponentDistance,
  MAX_COMPONENT_DISTANCE_MM,
  type ComponentRule,
  type ComponentRuleState,
} from '@/lib/component-rules';
import { isCommandModifier } from '@/lib/command-modifier';
import type { PadPlacementRule, PadPlacementRuleState } from '@/lib/pad-placement-rules';
import type { StartComponentRuleTargetPick } from './component-rule-target';
import { EuclideanDistanceIcon } from './EditorIcons';
import QuantityInput from './QuantityInput';
import Select, { type SelectOption } from './Select';

const distanceKinds = {
  minimumMm: {
    label: 'Keep away',
    bound: 'Minimum distance',
    relation: 'from',
    iconPath: 'M10 12H3M7 8l-4 4 4 4M14 12h7M17 8l4 4-4 4',
    opposite: 'maximumMm',
    placeholder: 'Inherit',
  },
  maximumMm: {
    label: 'Keep close',
    bound: 'Maximum distance',
    relation: 'to',
    iconPath: 'M3 12h7M6 8l4 4-4 4M21 12h-7M18 8l-4 4 4 4',
    opposite: 'minimumMm',
    placeholder: 'Optional',
  },
} as const;

type DistanceKey = keyof typeof distanceKinds;
const distanceKeys = Object.keys(distanceKinds) as DistanceKey[];
const routedDistanceKeys = {
  minimumMm: 'minimumRoutedMm',
  maximumMm: 'maximumRoutedMm',
} as const;
const distanceMetrics = {
  routed: { label: 'Routed', icon: Route },
  euclidean: { label: 'Euclidean', icon: EuclideanDistanceIcon },
};
type DistanceMetric = keyof typeof distanceMetrics;
const newRowKey = 'new';
type InlineRule = Omit<ComponentRule, 'targetKind'> & {
  targetKind?: PadPlacementRule['targetKind'];
};
type RuleTarget = ComponentRuleState['targets'][number] | PadPlacementRuleState['targets'][number];
type RuleState = Omit<ComponentRuleState, 'bounds' | 'rules' | 'targets'> & {
  bounds?: ComponentRuleState['bounds'];
  rules: InlineRule[];
  targets: RuleTarget[];
};
type RuleRow = Pick<InlineRule, 'targetId' | 'targetKind'> & {
  key: string;
  direction: DistanceKey;
  metric: DistanceMetric;
  value: number | null;
};
type NewRow = RuleRow & { text: string };
type DistanceDraft = { row: RuleRow; text: string; metric: DistanceMetric };
type TargetPick = {
  rowKey: string;
  revision: number;
  start: StartComponentRuleTargetPick;
  cancel?: () => void;
};
type RowFocus = { key: string; selector: string };

const noRevision = () => 0;
const noop = () => {};
const keyFor = (targetId: string, direction: DistanceKey) => `${targetId}:${direction}`;
const distanceText = (value: number | null) => String(value ?? '');
const staleMessage = 'The saved rule changed. Press Escape to discard this distance edit.';
const distanceInputSelector = 'input[data-rule-distance]';

function targetOptions(targets: RuleTarget[], pickableIds: ReadonlySet<string>): SelectOption[] {
  const groups = new Map<
    string,
    { reference: string; component?: SelectOption; pads: SelectOption[] }
  >();
  for (const target of targets) {
    const isPad = target.kind === 'pad';
    const parent = isPad ? target.parent : target;
    const group = groups.get(parent.id) ?? { reference: parent.reference, pads: [] };
    const label = isPad
      ? target.number
        ? `Pad ${target.number}`
        : 'Unnumbered pad'
      : parent.reference;
    const option = {
      value: target.id,
      label: isPad && target.value ? `${label} · ${target.value}` : label,
      disabled: !pickableIds.has(target.id),
    };
    if (isPad) group.pads.push(option);
    else group.component = option;
    groups.set(parent.id, group);
  }
  return [...groups].map(([id, { reference, component, pads }]) => {
    if (!pads.length && component) return component;
    const children = component ? [{ ...component, label: 'Whole' }, ...pads] : pads;
    return {
      value: `component:${id}`,
      label: reference,
      children,
      disabled: children.every(({ disabled }) => disabled),
    };
  });
}

function ruleRows(rules: InlineRule[]): RuleRow[] {
  return rules.flatMap((rule) =>
    distanceKeys.flatMap((direction) => {
      const routed = rule[routedDistanceKeys[direction]];
      const value = routed === undefined ? rule[direction] : routed;
      return value === undefined
        ? []
        : [
            {
              key: keyFor(rule.targetId, direction),
              targetId: rule.targetId,
              targetKind: rule.targetKind,
              direction,
              metric: routed === undefined ? 'euclidean' : 'routed',
              value,
            },
          ];
    }),
  );
}

function collectRules(rows: RuleRow[]) {
  const rules = new Map<string, InlineRule>();
  for (const { targetId, targetKind, direction, metric, value } of rows) {
    const rule = rules.get(targetId) ?? (targetKind ? { targetId, targetKind } : { targetId });
    rule[metric === 'routed' ? routedDistanceKeys[direction] : direction] = value;
    rules.set(targetId, rule);
  }
  return [...rules.values()];
}

function parseDistance(value: string): number | null {
  const text = value.trim();
  if (!text) return null;
  const distance = Number(text);
  if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(text) || !isComponentDistance(distance))
    throw new Error(
      `Enter a distance from 0 to ${MAX_COMPONENT_DISTANCE_MM} mm or leave it blank.`,
    );
  return distance;
}

export default function ComponentRules({
  host,
  fileId,
  partId,
  padId,
  active,
  locked,
  getRevision,
  onEditProjectClearance,
  onPickTarget,
  onRequestSave,
}: (
  | { fileId?: string; partId: string; padId?: never }
  | { padId: string; fileId?: never; partId?: never }
) & {
  host?: CapabilityHost;
  active: boolean;
  locked: boolean;
  getRevision?: () => number;
  onEditProjectClearance?: (opener: HTMLButtonElement) => void;
  onPickTarget?: StartComponentRuleTargetPick;
  onRequestSave?: (saveAs: boolean) => void;
}) {
  const composing = useRef(false);
  const submitting = useRef<string | null>(null);
  const requestSave = useRef<typeof onRequestSave>(undefined);
  const ruleSection = useRef<HTMLElement>(null);
  const focusAfterRender = useRef<RowFocus | null>(null);
  const activeTargetPick = useRef<TargetPick | null>(null);
  const [pickingRow, setPickingRow] = useState<string | null>(null);
  const subscribe = useCallback(
    (notify: () => void) =>
      (active &&
        host?.subscribe((event) => {
          if (!event.type.startsWith('capability.')) notify();
        })) ||
      noop,
    [active, host],
  );
  const readRevision = getRevision ?? noRevision;
  const revision = useSyncExternalStore(subscribe, readRevision, readRevision);
  const [read, setRead] = useState<{ revision: number; result: RuleState } | null>(null);
  const [readError, setReadError] = useState('');
  const [readAttempt, setReadAttempt] = useState(0);
  const [newRow, setNewRow] = useState<NewRow | null>(null);
  const [drafts, setDrafts] = useState(() => new Map<string, DistanceDraft>());
  const [error, setError] = useState<{ key: string; message: string } | null>(null);
  const [savingKey, setSavingKey] = useState<string | null>(null);

  useEffect(() => {
    if (!active || !host || (!padId && !fileId)) return;
    const request = new AbortController();
    setReadError('');
    void host
      .query(padId ? 'pad.rules.get' : 'part.rules.get', padId ? { padId } : { fileId, partId }, {
        signal: request.signal,
      })
      .then((result) => {
        if (!request.signal.aborted && revision === readRevision())
          setRead({ revision, result: result as RuleState });
      })
      .catch((failure: unknown) => {
        if (!request.signal.aborted)
          setReadError(failure instanceof Error ? failure.message : 'Could not load the rules.');
      });
    return () => request.abort();
  }, [active, fileId, host, padId, partId, readAttempt, readRevision, revision]);

  const result = read?.result;
  const current = read?.revision === revision && !readError;
  const saved = ruleRows(result?.rules ?? []);
  const savedByKey = new Map(saved.map((row) => [row.key, row]));
  const missingDrafts = [...drafts.values()]
    .filter(({ row }) => current && !savedByKey.has(row.key))
    .map(({ row }) => row);
  const rows = [...saved, ...missingDrafts, ...(newRow ? [newRow] : [])];
  const targets = result?.targets ?? [];
  const targetsById = new Map(targets.map((target) => [target.id, target]));
  const enabled = active && !locked && !!getRevision && result?.editable !== false;
  const canWrite = enabled && !!result && current && savingKey === null;
  useLayoutEffect(() => {
    requestSave.current = enabled ? onRequestSave : undefined;
    return () => {
      requestSave.current = undefined;
    };
  }, [enabled, onRequestSave]);
  const availableFor = (direction: DistanceKey, key = newRowKey) =>
    targets.filter(({ id }) => {
      const existing = savedByKey.get(keyFor(id, direction));
      return !existing || existing.key === key;
    });
  const addDirection = availableFor('minimumMm').length
    ? 'minimumMm'
    : availableFor('maximumMm').length
      ? 'maximumMm'
      : undefined;

  const stopPicking = useCallback(() => {
    const pick = activeTargetPick.current;
    if (!pick) return;
    activeTargetPick.current = null;
    pick.cancel?.();
    setPickingRow(null);
  }, []);

  const dismissTarget = useCallback(
    (pointer?: PointerEvent) => {
      if (pointer?.target instanceof Element && pointer.target.closest('[data-rule-target-pick]'))
        return;
      stopPicking();
    },
    [stopPicking],
  );

  useLayoutEffect(() => {
    const pick = activeTargetPick.current;
    if (pick && (!canWrite || pick.revision !== revision || pick.start !== onPickTarget))
      stopPicking();
  }, [canWrite, onPickTarget, revision, stopPicking]);

  useEffect(
    () => () => {
      const pick = activeTargetPick.current;
      activeTargetPick.current = null;
      pick?.cancel?.();
    },
    [],
  );

  function focusRow({ key, selector }: RowFocus) {
    const row = Array.from(
      ruleSection.current?.querySelectorAll<HTMLElement>('[data-rule-row]') ?? [],
    ).find((item) => item.dataset.ruleRow === key);
    const control = row?.querySelector<HTMLElement>(selector);
    if (!control) return false;
    control.focus({ preventScroll: true });
    return true;
  }

  useLayoutEffect(() => {
    const focus = focusAfterRender.current;
    if (focus && canWrite && focusRow(focus)) focusAfterRender.current = null;
  }, [canWrite, read, newRow, drafts]);

  async function saveRows(next: RuleRow[], key: string) {
    if (!canWrite || !host || (!padId && !fileId) || composing.current || submitting.current)
      return false;
    if (revision !== readRevision()) {
      setError({ key, message: 'The project changed. Review the current rule and try again.' });
      return false;
    }
    stopPicking();
    setError(null);
    submitting.current = key;
    setSavingKey(key);
    try {
      const rules = collectRules(next);
      const accepted = (await host.execute(
        padId ? 'pad.rules' : 'part.rules',
        padId ? { padId, rules } : { fileId, partId, rules },
        { expectedRevision: String(revision) },
      )) as { revision: string };
      const acceptedRevision = Number(accepted.revision);
      if (result && acceptedRevision === readRevision())
        setRead({ revision: acceptedRevision, result: { ...result, rules } });
      setReadAttempt((attempt) => attempt + 1);
      return true;
    } catch (failure: unknown) {
      setError({
        key,
        message: failure instanceof Error ? failure.message : 'Could not save the rule.',
      });
      return false;
    } finally {
      submitting.current = null;
      setSavingKey(null);
    }
  }

  function clearDraft(key: string) {
    if (!drafts.has(key)) return;
    setDrafts((previous) => {
      const next = new Map(previous);
      next.delete(key);
      return next;
    });
  }

  function rowText(row: RuleRow) {
    return row.key === newRowKey
      ? (newRow?.text ?? '')
      : (drafts.get(row.key)?.text ?? distanceText(row.value));
  }

  function rowMetric(row: RuleRow) {
    return drafts.get(row.key)?.metric ?? row.metric;
  }

  async function replaceRow(
    row: RuleRow,
    targetId: string,
    direction: DistanceKey,
    focusSelector?: string,
  ) {
    if (!canWrite || !targetId || composing.current || submitting.current) return false;
    const key = keyFor(targetId, direction);
    if (key !== row.key && savedByKey.has(key)) {
      setError({ key: row.key, message: 'This target already has a rule in that direction.' });
      return false;
    }
    const draft = drafts.get(row.key);
    const savedRow = savedByKey.get(row.key);
    if (draft && (savedRow?.value !== draft.row.value || savedRow?.metric !== draft.row.metric)) {
      setError({ key: row.key, message: staleMessage });
      return false;
    }
    let value: number | null;
    try {
      value = parseDistance(rowText(row));
    } catch (failure) {
      setError({ key: row.key, message: (failure as Error).message });
      return false;
    }
    const metric = rowMetric(row);
    if (key === row.key && row.value === value && row.metric === metric) {
      clearDraft(row.key);
      setError(null);
      return true;
    }
    const target = targetsById.get(targetId);
    const targetKind = target ? target.kind : row.targetKind;
    const updated = { key, targetId, targetKind, direction, metric, value };
    const replacement =
      row.key === newRowKey
        ? [...saved, updated]
        : saved.map((item) => (item.key === row.key ? updated : item));
    const focus = key !== row.key && focusSelector ? { key, selector: focusSelector } : null;
    if (focus) focusAfterRender.current = focus;
    if (!(await saveRows(replacement, row.key))) {
      if (focusAfterRender.current === focus) focusAfterRender.current = null;
      return false;
    }
    clearDraft(row.key);
    if (row.key === newRowKey) setNewRow(null);
    return true;
  }

  function chooseTarget(row: RuleRow, targetId: string) {
    if (!canWrite || composing.current || submitting.current) return;
    if (row.key === newRowKey) {
      const targetKind = targetsById.get(targetId)?.kind;
      setNewRow((pending) => pending && { ...pending, targetId, targetKind });
    }
    void replaceRow(row, targetId, row.direction, '[role="combobox"]');
  }

  function changeDirection(row: RuleRow) {
    if (!canWrite || composing.current || submitting.current) return;
    stopPicking();
    const direction = distanceKinds[row.direction].opposite;
    if (row.key === newRowKey) {
      setNewRow((previous) => previous && { ...previous, direction });
      setError(null);
      return;
    }
    void replaceRow(row, row.targetId, direction, '[data-rule-direction]');
  }

  async function removeRow(row: RuleRow) {
    if (!enabled || composing.current || submitting.current) return;
    stopPicking();
    setError(null);
    if (row.key === newRowKey) setNewRow(null);
    else if (
      savedByKey.has(row.key) &&
      !(await saveRows(
        saved.filter(({ key }) => key !== row.key),
        row.key,
      ))
    )
      return;
    clearDraft(row.key);
  }

  function updateDistance(row: RuleRow, text: string, metric = rowMetric(row)) {
    if (!enabled || submitting.current === row.key) return;
    stopPicking();
    setError(null);
    if (row.key === newRowKey) {
      setNewRow((pending) => pending && { ...pending, text, metric });
      return;
    }
    setDrafts((previous) => {
      const next = new Map(previous);
      const original = previous.get(row.key)?.row ?? row;
      if (
        text === distanceText(row.value) &&
        metric === row.metric &&
        original.value === row.value &&
        original.metric === row.metric
      )
        next.delete(row.key);
      else next.set(row.key, { row: original, text, metric });
      return next;
    });
  }

  function cancelDistance(row: RuleRow) {
    if (submitting.current === row.key) return;
    stopPicking();
    if (row.key === newRowKey)
      setNewRow((pending) => pending && { ...pending, text: '', metric: 'routed' });
    else clearDraft(row.key);
    setError(null);
  }

  async function commitDistance(row: RuleRow, focusSelector?: string) {
    if (!canWrite || submitting.current || composing.current || !row.targetId) return false;
    if (row.key === newRowKey || drafts.has(row.key))
      return replaceRow(row, row.targetId, row.direction, focusSelector);
    return true;
  }

  function startPicking(row: RuleRow, targetIds: readonly string[]) {
    if (!onPickTarget || !canWrite || !targetIds.length || composing.current || submitting.current)
      return;
    stopPicking();
    const pick: TargetPick = { rowKey: row.key, revision, start: onPickTarget };
    activeTargetPick.current = pick;
    function finishPicking() {
      if (activeTargetPick.current !== pick) return false;
      activeTargetPick.current = null;
      setPickingRow(null);
      return true;
    }
    pick.cancel = onPickTarget({
      kind: padId ? 'pad' : 'component',
      targetIds,
      onPick: (id) => {
        if (
          !finishPicking() ||
          readRevision() !== revision ||
          composing.current ||
          !targetIds.includes(id)
        )
          return;
        chooseTarget(row, id);
        focusRow({ key: row.key, selector: '[role="combobox"]' });
      },
      onCancel: () => {
        if (finishPicking()) focusRow({ key: row.key, selector: '[role="combobox"]' });
      },
    });
    if (!pick.cancel) {
      finishPicking();
      return;
    }
    if (activeTargetPick.current === pick) setPickingRow(row.key);
  }

  if (!host || (!padId && !fileId))
    return (
      <p className="component-rule-message">{padId ? 'Pad' : 'Component'} rules are unavailable.</p>
    );

  return (
    <div
      className="component-rules"
      data-pending-edit={!!newRow || drafts.size > 0 || savingKey !== null}
      onBlur={(event) => event.stopPropagation()}
      onCompositionStart={(event) => {
        event.stopPropagation();
        composing.current = true;
        stopPicking();
      }}
      onCompositionEnd={(event) => {
        event.stopPropagation();
        composing.current = false;
      }}
      onPointerDownCapture={(event) => {
        if (!(event.target instanceof Element)) return;
        const button = event.target.closest('button');
        if (!button) return;
        const distance = document.activeElement?.closest('.component-rule-distance');
        const ruleAction =
          button.closest('.component-rule-section') && !button.closest('.component-rule-distance');
        // A row action can apply its distance draft as part of the same transaction.
        if (composing.current || (distance && ruleAction)) event.preventDefault();
      }}
      onClickCapture={(event) => {
        if (composing.current) {
          event.preventDefault();
          event.stopPropagation();
        }
      }}
      onKeyDownCapture={(event) => {
        if (
          composing.current ||
          event.nativeEvent.isComposing ||
          event.nativeEvent.keyCode === 229
        ) {
          if (
            event.key === 'Enter' ||
            event.key === 'Escape' ||
            (event.key === ' ' && event.target instanceof HTMLButtonElement) ||
            (isCommandModifier(event) && event.key.toLowerCase() === 's')
          )
            event.preventDefault();
          event.stopPropagation();
        }
      }}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === 'Escape' && activeTargetPick.current && !event.defaultPrevented) {
          const { rowKey } = activeTargetPick.current;
          stopPicking();
          focusRow({ key: rowKey, selector: '[role="combobox"]' });
          event.preventDefault();
        }
      }}
    >
      {result?.bounds && (
        <dl className="component-rule-clearance">
          <dt>Project clearance</dt>
          <dd>
            <span>{result.bounds.clearanceMm ?? 0} mm</span>
            {onEditProjectClearance && (
              <button
                type="button"
                className="icon-button"
                aria-label="Edit project clearance"
                title="Edit project clearance"
                aria-haspopup="dialog"
                disabled={!active || locked}
                onClick={(event) => onEditProjectClearance(event.currentTarget)}
              >
                <Pencil size={15} aria-hidden="true" />
              </button>
            )}
          </dd>
        </dl>
      )}
      {!result && !readError && (
        <p className="component-rule-message" role="status">
          Loading rules…
        </p>
      )}
      {readError && (
        <>
          <p className="dialog-error" role="alert">
            {readError}
          </p>
          <button
            type="button"
            className="dialog-button secondary"
            disabled={!active}
            onClick={() => setReadAttempt((attempt) => attempt + 1)}
          >
            Retry
          </button>
        </>
      )}
      {result?.editable === false && (
        <p className="component-rule-message">
          {result.unavailableReason ??
            `This ${padId ? 'pad' : 'component'} has no placement rules.`}
        </p>
      )}
      {result && (
        <section
          ref={ruleSection}
          className="component-rule-section"
          aria-label={padId ? 'Pad rules' : 'Component rules'}
        >
          {rows.map((row, index) => {
            const target = targetsById.get(row.targetId);
            const targetName = target?.reference || `target ${index + 1}`;
            const targetLabel =
              target?.kind === 'pad' && target.number
                ? `${target.parent.reference}.${target.number}`
                : target?.reference;
            const kind = distanceKinds[row.direction];
            const pickable = availableFor(row.direction, row.key).map(({ id }) => id);
            const pickableIds = new Set(pickable);
            const picking = pickingRow === row.key;
            const pickPrompt = picking && !row.targetId ? 'Pick in view' : undefined;
            const missing = row.key !== newRowKey && !savedByKey.has(row.key);
            const sibling = savedByKey.has(keyFor(row.targetId, kind.opposite));
            const draft = drafts.get(row.key);
            const message =
              (draft &&
                current &&
                (missing || draft.row.value !== row.value || draft.row.metric !== row.metric) &&
                staleMessage) ||
              (error?.key === row.key ? error.message : undefined);
            const structural = canWrite && !missing;
            const saving = savingKey === row.key;
            const metric = rowMetric(row);
            const { label: metricLabel, icon: DistanceIcon } = distanceMetrics[metric];
            const nextMetric = metric === 'routed' ? 'euclidean' : 'routed';
            const switchMetric = `Switch to ${distanceMetrics[nextMetric].label} distance`;
            const padEndpoint = !!padId || row.targetKind === 'pad';
            const optionalDistance = padEndpoint || metric === 'routed';
            const distanceHint = optionalDistance
              ? 'Optional · Leave blank to guide Agent placement'
              : kind.placeholder;
            const removeAction = missing
              ? 'Discard distance edit'
              : `Remove rule for ${targetName}${sibling ? ` (${kind.label})` : ''}`;
            return (
              <div key={row.key} className="component-rule-entry">
                <div className="component-rule-row" data-rule-row={row.key}>
                  <button
                    type="button"
                    className="icon-button"
                    data-rule-direction
                    aria-label={`${kind.label} ${kind.relation} ${targetName}`}
                    aria-pressed={row.direction === 'maximumMm'}
                    title={kind.label}
                    disabled={!structural || (row.key !== newRowKey && sibling)}
                    onClick={() => changeDirection(row)}
                  >
                    <svg
                      className="component-rule-direction-icon"
                      width="16"
                      height="16"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth={2}
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      aria-hidden="true"
                    >
                      <path d={kind.iconPath} />
                    </svg>
                  </button>
                  <Select
                    label={`Target ${index + 1}`}
                    placeholder={pickPrompt ?? 'Target'}
                    displayValue={
                      pickPrompt && (
                        <span className="select-value" title={pickPrompt}>
                          Pick
                        </span>
                      )
                    }
                    compact
                    popupClassName="component-rule-target-menu"
                    popupMaxHeight={280}
                    triggerClassName={picking ? 'component-rule-target-picking' : undefined}
                    selectedLabel={targetLabel ?? (row.targetId ? 'Unavailable target' : undefined)}
                    options={targetOptions(targets, pickableIds)}
                    disabled={!structural}
                    onBeforeOpen={() => {
                      startPicking(row, pickable);
                      if (activeTargetPick.current?.rowKey === row.key)
                        focusRow({ key: row.key, selector: '[role="combobox"]' });
                      return true;
                    }}
                    onDismiss={dismissTarget}
                    onClosedEscape={stopPicking}
                    value={row.targetId}
                    onChange={(targetId) => {
                      stopPicking();
                      chooseTarget(row, targetId);
                    }}
                  />
                  <div
                    className="component-rule-distance"
                    onFocus={stopPicking}
                    onBlur={(event) => {
                      if (
                        !event.currentTarget.contains(event.relatedTarget) &&
                        !activeTargetPick.current
                      )
                        void commitDistance(row);
                    }}
                    onKeyDownCapture={(event) => {
                      if (isCommandModifier(event) && event.key.toLowerCase() === 's') {
                        event.preventDefault();
                        event.stopPropagation();
                        if (
                          (newRow && row.key !== newRowKey) ||
                          [...drafts.keys()].some((key) => key !== row.key)
                        )
                          return;
                        const saveAs = event.shiftKey;
                        if (requestSave.current)
                          void commitDistance(row, distanceInputSelector).then((committed) => {
                            if (committed && !composing.current) requestSave.current?.(saveAs);
                          });
                      } else if (
                        event.key === 'Escape' &&
                        event.target instanceof HTMLElement &&
                        event.target.getAttribute('aria-expanded') !== 'true'
                      ) {
                        event.preventDefault();
                        event.stopPropagation();
                        cancelDistance(row);
                      }
                    }}
                  >
                    <button
                      type="button"
                      data-rule-metric={metric}
                      aria-label={`Distance type: ${metricLabel}`}
                      aria-description={switchMetric}
                      title={`${metricLabel} distance · ${switchMetric}`}
                      disabled={!enabled || saving}
                      onClick={() => updateDistance(row, rowText(row), nextMetric)}
                    >
                      <DistanceIcon size={16} aria-hidden />
                    </button>
                    <QuantityInput
                      aria-label={`${kind.bound} for ${targetName}`}
                      aria-description={distanceHint}
                      aria-invalid={!!message || undefined}
                      data-rule-distance={row.key}
                      placeholder="—"
                      title={distanceHint}
                      unit="mm"
                      value={rowText(row)}
                      min={0}
                      max={MAX_COMPONENT_DISTANCE_MM}
                      decimalPlaces={padEndpoint || draft || row.key === newRowKey ? undefined : 2}
                      disabled={!enabled}
                      readOnly={saving}
                      onValueChange={(text) => updateDistance(row, text)}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter') {
                          event.preventDefault();
                          event.stopPropagation();
                          void commitDistance(row, distanceInputSelector);
                        }
                      }}
                    />
                  </div>
                  <button
                    type="button"
                    className="component-rule-remove icon-button"
                    aria-label={removeAction}
                    title={removeAction}
                    disabled={!structural && !(missing && enabled)}
                    onClick={() => void removeRow(row)}
                  >
                    <Trash2 size={16} aria-hidden />
                  </button>
                </div>
                {message && (
                  <p className="dialog-error" role="alert">
                    {message}
                  </p>
                )}
              </div>
            );
          })}
          <button
            type="button"
            className="component-rule-add icon-button"
            aria-label="Add target"
            title="Add target"
            disabled={!canWrite || !!newRow || !addDirection}
            onClick={() => {
              if (!addDirection || submitting.current || composing.current) return;
              const row: NewRow = {
                key: newRowKey,
                targetId: '',
                direction: addDirection,
                metric: 'routed',
                value: null,
                text: '',
              };
              setNewRow(row);
              focusAfterRender.current = { key: newRowKey, selector: '[role="combobox"]' };
              startPicking(
                row,
                availableFor(addDirection).map(({ id }) => id),
              );
            }}
          >
            <Plus size={17} aria-hidden />
          </button>
        </section>
      )}
    </div>
  );
}
