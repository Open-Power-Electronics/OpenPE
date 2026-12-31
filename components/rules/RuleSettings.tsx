import { useId, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from 'react';
import { AlertCircle, AlertTriangle, ClipboardCheck, ListChecks } from 'lucide-react';
import { isComponentDistance, type ComponentRuleBounds } from '@/lib/component-rules';
import {
  assemblyRuleDefinitions,
  assemblyRuleIds,
  defaultPCBRuleSeverity,
  pcbDesignRuleLimitChecks,
  pcbDesignRuleLimits,
  schematicRuleDefinitions,
  workbenchPCBDesignRules,
  type AssemblyRuleSeverities,
  type DesignRuleSeverity,
  type PCBDesignRuleConfig,
  type PCBDesignRuleId,
  type PCBDesignRuleLimit,
  type SchematicRuleId,
  type SchematicRuleSeverities,
} from '@/lib/design-rule-checks';
import Dialog, { DialogSummary } from '../Dialog';
import FooterAction from '../FooterAction';
import { NumericalLimitsIcon } from '../EditorIcons';
import {
  parseRuleLimitDrafts,
  ruleLimitCaptions,
  ruleLimitDrafts,
  RuleValue,
  validRuleLimitDraft,
  type RuleLimitDrafts,
} from './RuleLimits';
import Select from '../Select';
import styles from './RuleCheckPanel.module.css';

const tabs = [
  ['schematic', 'Schematic'],
  ['layout', 'Layout'],
  ['assembly', 'Assembly'],
] as const;
export type RuleTab = (typeof tabs)[number][0];

const schematicCheckGroups = {
  'Pin & net checks': [
    'erc.pin-unconnected',
    'erc.input-undriven',
    'erc.power-undriven',
    'erc.output-conflict',
    'erc.pin-conflict',
    'erc.net-name-conflict',
  ],
  'Wiring & markers': [
    'erc.wire-dangling',
    'erc.wire-zero-length',
    'erc.label-dangling',
    'erc.no-connect-misplaced',
    'erc.no-connect-connected',
  ],
  'Symbols & pins': [
    'erc.reference-conflict',
    'erc.sheet-interface',
    'erc.pin-type-unsupported',
    'erc.pin-type-inconsistent',
  ],
} as const satisfies Record<string, readonly SchematicRuleId[]>;

const schematicCheckCaptions: Partial<Record<SchematicRuleId, string>> = {
  'erc.no-connect-misplaced': 'Misplaced no-connect',
  'erc.no-connect-connected': 'Connected no-connect',
};

const boardCheckGroups = {
  'Copper connectivity': [
    ['pcb.short', 'Copper shorts'],
    ['pcb.unrouted', 'Unrouted connections'],
  ],
  'Outline & keepouts': [
    ['pcb.outline', 'Board outline'],
    ['pcb.keepout', 'Keepout violations'],
  ],
  'Footprint courtyards': [
    ['pcb.courtyard-malformed', 'Malformed courtyards'],
    ['pcb.courtyard-overlap', 'Courtyard overlap'],
  ],
  'Component placement': [
    ['pcb.component-distance', 'Component distance'],
    ['pcb.pad-distance', 'Pad distance'],
  ],
} as const satisfies Record<string, readonly (readonly [PCBDesignRuleId, string])[]>;

const boardLimitGroups = {
  'Copper & tracks': ['clearance', 'minTrackWidth'],
  'Holes & vias': [
    'minThroughHole',
    'copperToHole',
    'holeToHole',
    'minViaDiameter',
    'minAnnularRing',
  ],
  'Board edge': ['copperToEdge'],
  Silkscreen: ['minSilkClearance', 'minTextHeight', 'minTextThickness'],
} as const satisfies Record<string, readonly PCBDesignRuleLimit[]>;

const settingsLimitCaptions = {
  ...ruleLimitCaptions,
  clearance: 'Copper clearance',
  minThroughHole: 'Drill diameter',
  copperToEdge: 'Copper to edge',
  minSilkClearance: 'Clearance',
  minTextHeight: 'Text height',
  minTextThickness: 'Text thickness',
};

const severityOptions = [
  {
    value: 'error',
    label: 'Error',
    icon: <AlertCircle className={styles.severityError} size={15} aria-hidden="true" />,
  },
  {
    value: 'warning',
    label: 'Warning',
    icon: <AlertTriangle className={styles.severityWarning} size={15} aria-hidden="true" />,
  },
  { value: 'ignore', label: 'Off' },
];

const severityOrder: Record<DesignRuleSeverity, number> = { error: 0, warning: 1, ignore: 2 };

function sortBySeverity<Row>(rows: readonly Row[], severity: (row: Row) => DesignRuleSeverity) {
  return [...rows].sort(
    (left, right) => severityOrder[severity(left)] - severityOrder[severity(right)],
  );
}

function RuleSeveritySelect({
  label,
  value,
  baseline,
  disabled,
  onChange,
}: {
  label: string;
  value?: DesignRuleSeverity;
  baseline: Exclude<DesignRuleSeverity, 'ignore'>;
  disabled: boolean;
  onChange: (value?: DesignRuleSeverity) => void;
}) {
  const current = value ?? baseline;
  return (
    <div className={styles.severitySelect}>
      <Select
        label={`${label} severity`}
        value={current}
        icon={severityOptions.find((option) => option.value === current)?.icon}
        options={severityOptions}
        popupMatchWidth="content"
        popupClassName={styles.severityMenu}
        disabled={disabled}
        onChange={(next) => onChange(next === baseline ? undefined : (next as DesignRuleSeverity))}
      />
    </div>
  );
}

function RuleSettingGroup({ heading, children }: { heading: string; children: ReactNode }) {
  const id = useId();
  return (
    <div role="group" aria-labelledby={id}>
      <h3 className={styles.settingsGroupHeading} id={id}>
        {heading}
      </h3>
      <div className={styles.limitGrid}>{children}</div>
    </div>
  );
}

function EmptyRuleLimits({ headingId }: { headingId: string }) {
  return (
    <section className={styles.settingsColumn} aria-labelledby={headingId}>
      <h2 className={styles.settingsColumnHeading} id={headingId}>
        <NumericalLimitsIcon size={17} aria-hidden="true" />
        Numerical limits
      </h2>
      <p className={styles.settingsNote}>No settings available.</p>
    </section>
  );
}

export type RuleSettingsDraft = {
  erc: SchematicRuleSeverities;
  arc: AssemblyRuleSeverities;
  limits: RuleLimitDrafts;
  severities: PCBDesignRuleConfig['severities'];
  componentClearance?: string;
  resetToDefault?: boolean;
};

type RuleSettingsProps = {
  erc: SchematicRuleSeverities;
  drc: PCBDesignRuleConfig;
  arc: AssemblyRuleSeverities;
  componentBounds: ComponentRuleBounds;
  retainedDraft: RefObject<RuleSettingsDraft | null>;
  initialTab?: RuleTab;
  blockedReason: string;
  onApply: (
    erc: SchematicRuleSeverities,
    drc: PCBDesignRuleConfig,
    componentBounds: ComponentRuleBounds,
    arc: AssemblyRuleSeverities,
  ) => boolean;
  onClose: () => void;
};

export default function RuleSettings({
  erc,
  drc,
  arc,
  componentBounds,
  retainedDraft,
  initialTab = 'schematic',
  blockedReason,
  onApply,
  onClose,
}: RuleSettingsProps) {
  const id = useId();
  const composing = useRef(false);
  const layoutTab = useRef<HTMLButtonElement>(null);
  const [active, setActive] = useState(initialTab);
  const [confirmReset, setConfirmReset] = useState(false);
  const [draft, setDraft] = useState<RuleSettingsDraft>(
    () =>
      retainedDraft.current ?? {
        erc,
        arc,
        limits: ruleLimitDrafts(drc),
        severities: drc.severities,
      },
  );
  const baseDRC = draft.resetToDefault ? workbenchPCBDesignRules : drc;
  const limits = parseRuleLimitDrafts(draft.limits);
  const appliedClearance = componentBounds.clearanceMm ?? 0;
  const clearanceText = draft.componentClearance ?? String(appliedClearance);
  const clearance = Number(clearanceText);
  const validClearance = isComponentDistance(clearance);
  const nextBounds: ComponentRuleBounds = clearance > 0 ? { clearanceMm: clearance } : {};
  const error = !limits || !validClearance ? 'Enter each limit from 0 to 1000 mm.' : '';
  const nextDRC: PCBDesignRuleConfig | null = limits
    ? {
        ...baseDRC,
        ...limits,
        severities: draft.severities,
      }
    : null;
  const changed =
    JSON.stringify(erc) !== JSON.stringify(draft.erc) ||
    JSON.stringify(arc) !== JSON.stringify(draft.arc) ||
    (nextDRC !== null && JSON.stringify(drc) !== JSON.stringify(nextDRC)) ||
    appliedClearance !== clearance;

  function done() {
    if (composing.current || confirmReset) return;
    if (!nextDRC || error) {
      setActive('layout');
      layoutTab.current?.focus();
      return;
    }
    if (changed && (blockedReason || !onApply(draft.erc, nextDRC, nextBounds, draft.arc))) return;
    retainedDraft.current = null;
    onClose();
  }

  function update(next: RuleSettingsDraft) {
    if (composing.current || blockedReason) return false;
    retainedDraft.current = next;
    setDraft(next);
    return true;
  }

  function boardSeverity(rule: PCBDesignRuleId) {
    return draft.severities[rule] ?? defaultPCBRuleSeverity;
  }

  function boardSeverityControl(rules: readonly PCBDesignRuleId[], label: string) {
    return (
      <RuleSeveritySelect
        label={label}
        value={boardSeverity(rules[0])}
        baseline={defaultPCBRuleSeverity}
        disabled={!!blockedReason}
        onChange={(severity) => {
          const severities = { ...draft.severities };
          for (const rule of rules) {
            if (severity) severities[rule] = severity;
            else delete severities[rule];
          }
          update({ ...draft, severities });
        }}
      />
    );
  }

  function guardKey(event: KeyboardEvent<HTMLElement>) {
    if (composing.current || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) {
      event.preventDefault();
      event.stopPropagation();
    }
  }

  function navigateTabs(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    guardKey(event);
    if (event.defaultPrevented) return;
    let next: number;
    if (event.key === 'ArrowLeft') next = (index + tabs.length - 1) % tabs.length;
    else if (event.key === 'ArrowRight') next = (index + 1) % tabs.length;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = tabs.length - 1;
    else return;
    event.preventDefault();
    setActive(tabs[next][0]);
    event.currentTarget.parentElement
      ?.querySelectorAll<HTMLButtonElement>('[role="tab"]')
      [next]?.focus();
  }

  return (
    <Dialog
      title="Rules"
      allowFullscreen
      icon={<ClipboardCheck size={20} />}
      onClose={onClose}
      footer={
        <div className="dialog-footer-toolbar">
          <FooterAction
            label="Reset"
            variant="secondary"
            disabled={!!blockedReason}
            onPointerDown={(event) => {
              if (composing.current) event.preventDefault();
            }}
            onKeyDown={guardKey}
            onKeyUp={guardKey}
            onClick={() => {
              if (!composing.current && !blockedReason) setConfirmReset(true);
            }}
          />
          <FooterAction
            label="Done"
            onPointerDown={(event) => {
              if (composing.current) event.preventDefault();
            }}
            onKeyDown={guardKey}
            onKeyUp={guardKey}
            onClick={done}
          />
        </div>
      }
    >
      <div
        className={styles.ruleSettings}
        onCompositionStartCapture={() => {
          composing.current = true;
        }}
        onCompositionEndCapture={() => {
          composing.current = false;
        }}
        onClickCapture={(event) => {
          if (
            composing.current &&
            event.target instanceof Element &&
            event.target.closest('button')
          ) {
            event.preventDefault();
            event.stopPropagation();
          }
        }}
      >
        <div
          className={`editor-dock-tabs editor-visualization-tabs ${styles.settingsTabs}`}
          role="tablist"
          aria-label="Rule categories"
        >
          {tabs.map(([key, label], index) => (
            <button
              key={key}
              ref={key === 'layout' ? layoutTab : undefined}
              type="button"
              className="editor-dock-tab"
              role="tab"
              id={`${id}-${key}-tab`}
              aria-selected={active === key}
              aria-controls={`${id}-${key}-panel`}
              tabIndex={active === key ? 0 : -1}
              data-autofocus={active === key || undefined}
              onPointerDown={(event) => {
                if (composing.current) event.preventDefault();
              }}
              onClick={() => setActive(key)}
              onKeyDown={(event) => navigateTabs(event, index)}
              onKeyUp={guardKey}
            >
              {label}
            </button>
          ))}
        </div>
        <div
          role="tabpanel"
          id={`${id}-schematic-panel`}
          aria-labelledby={`${id}-schematic-tab`}
          hidden={active !== 'schematic'}
        >
          <div className={styles.settingsColumns}>
            <section className={styles.settingsColumn} aria-labelledby={`${id}-schematic-checks`}>
              <h2 className={styles.settingsColumnHeading} id={`${id}-schematic-checks`}>
                <ListChecks size={17} aria-hidden="true" />
                Severity levels
              </h2>
              <div className={styles.settingsGroups}>
                {Object.entries(schematicCheckGroups).map(([heading, rules]) => (
                  <RuleSettingGroup key={heading} heading={heading}>
                    {sortBySeverity(
                      rules,
                      (rule) => draft.erc[rule] ?? schematicRuleDefinitions[rule][1],
                    ).map((rule) => {
                      const [name, baseline] = schematicRuleDefinitions[rule];
                      return (
                        <div className={styles.limitField} key={rule}>
                          <span>{schematicCheckCaptions[rule] ?? name}</span>
                          <RuleSeveritySelect
                            label={name}
                            value={draft.erc[rule]}
                            baseline={baseline}
                            disabled={!!blockedReason}
                            onChange={(severity) => {
                              const erc = { ...draft.erc };
                              if (severity) erc[rule] = severity;
                              else delete erc[rule];
                              update({ ...draft, erc });
                            }}
                          />
                        </div>
                      );
                    })}
                  </RuleSettingGroup>
                ))}
              </div>
            </section>
            <EmptyRuleLimits headingId={`${id}-schematic-limits`} />
          </div>
        </div>
        <div
          role="tabpanel"
          id={`${id}-layout-panel`}
          aria-labelledby={`${id}-layout-tab`}
          hidden={active !== 'layout'}
        >
          <div className={styles.settingsColumns}>
            <section className={styles.settingsColumn} aria-labelledby={`${id}-layout-checks`}>
              <h2 className={styles.settingsColumnHeading} id={`${id}-layout-checks`}>
                <ListChecks size={17} aria-hidden="true" />
                Severity levels
              </h2>
              <div className={styles.settingsGroups}>
                {Object.entries(boardCheckGroups).map(([heading, rules]) => (
                  <RuleSettingGroup key={heading} heading={heading}>
                    {sortBySeverity<readonly [PCBDesignRuleId, string]>(rules, ([rule]) =>
                      boardSeverity(rule),
                    ).map(([rule, name]) => (
                      <div className={styles.limitField} key={rule}>
                        <span>{name}</span>
                        {boardSeverityControl([rule], name)}
                      </div>
                    ))}
                  </RuleSettingGroup>
                ))}
              </div>
            </section>
            <section className={styles.settingsColumn} aria-labelledby={`${id}-limits`}>
              <h2 className={styles.settingsColumnHeading} id={`${id}-limits`}>
                <NumericalLimitsIcon size={17} aria-hidden="true" />
                Numerical limits
              </h2>
              <fieldset className={styles.settingsGroups} disabled={!!blockedReason}>
                <RuleSettingGroup heading="Component placement">
                  <RuleValue
                    id={`${id}-component-clearance`}
                    label="Component clearance"
                    caption="Component clearance"
                    value={clearanceText}
                    enabled={boardSeverity('pcb.component-clearance') !== 'ignore'}
                    valid={validClearance}
                    action={boardSeverityControl(
                      ['pcb.component-clearance'],
                      'Component clearance',
                    )}
                    onChange={(componentClearance) => update({ ...draft, componentClearance })}
                  />
                </RuleSettingGroup>
                {Object.entries(boardLimitGroups).map(([heading, limits]) => (
                  <RuleSettingGroup key={heading} heading={heading}>
                    {sortBySeverity(limits, (limit) =>
                      boardSeverity(pcbDesignRuleLimitChecks(limit)[0]),
                    ).map((limit) => {
                      const [, , , name] = pcbDesignRuleLimits[limit];
                      const rules = pcbDesignRuleLimitChecks(limit);
                      return (
                        <RuleValue
                          key={limit}
                          id={`${id}-${limit}`}
                          label={name}
                          caption={settingsLimitCaptions[limit]}
                          value={draft.limits[limit]}
                          enabled={rules.some((rule) => draft.severities[rule] !== 'ignore')}
                          valid={validRuleLimitDraft(draft.limits[limit])}
                          action={boardSeverityControl(rules, name)}
                          onChange={(value) =>
                            update({ ...draft, limits: { ...draft.limits, [limit]: value } })
                          }
                        />
                      );
                    })}
                  </RuleSettingGroup>
                ))}
              </fieldset>
            </section>
          </div>
        </div>
        <div
          role="tabpanel"
          id={`${id}-assembly-panel`}
          aria-labelledby={`${id}-assembly-tab`}
          hidden={active !== 'assembly'}
        >
          <div className={styles.settingsColumns}>
            <section className={styles.settingsColumn} aria-labelledby={`${id}-assembly-checks`}>
              <h2 className={styles.settingsColumnHeading} id={`${id}-assembly-checks`}>
                <ListChecks size={17} aria-hidden="true" />
                Severity levels
              </h2>
              <div className={styles.settingsGroups}>
                <RuleSettingGroup heading="3D models">
                  {assemblyRuleIds.map((rule) => {
                    const [name, baseline] = assemblyRuleDefinitions[rule];
                    return (
                      <div className={styles.limitField} key={rule}>
                        <span>{name}</span>
                        <RuleSeveritySelect
                          label={name}
                          value={draft.arc[rule]}
                          baseline={baseline}
                          disabled={!!blockedReason}
                          onChange={(severity) => {
                            const arc = { ...draft.arc };
                            if (severity) arc[rule] = severity;
                            else delete arc[rule];
                            update({ ...draft, arc });
                          }}
                        />
                      </div>
                    );
                  })}
                </RuleSettingGroup>
              </div>
            </section>
            <EmptyRuleLimits headingId={`${id}-assembly-limits`} />
          </div>
        </div>
        {(blockedReason || error) && (
          <p className={styles.ruleSettingsError} role="alert">
            {blockedReason || error}
          </p>
        )}
        {confirmReset && (
          <Dialog
            compact
            title="Reset rule settings?"
            onClose={() => setConfirmReset(false)}
            footer={
              <>
                <FooterAction
                  label="Cancel"
                  variant="secondary"
                  data-autofocus
                  onClick={() => setConfirmReset(false)}
                />
                <FooterAction
                  label="Reset"
                  disabled={!!blockedReason}
                  onClick={() => {
                    if (
                      update({
                        erc: {},
                        arc: {},
                        limits: ruleLimitDrafts(workbenchPCBDesignRules),
                        severities: workbenchPCBDesignRules.severities,
                        componentClearance: '0',
                        resetToDefault: true,
                      })
                    )
                      setConfirmReset(false);
                  }}
                />
              </>
            }
          >
            <DialogSummary>Restore default rule settings.</DialogSummary>
          </Dialog>
        )}
      </div>
    </Dialog>
  );
}
