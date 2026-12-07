'use client';

import {
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import {
  AlertCircle,
  AlertTriangle,
  CircleCheck,
  Maximize2,
  Minimize2,
  RefreshCw,
  X,
} from 'lucide-react';
import {
  assemblyCheckCode,
  assemblyCheckName,
  modelCheckLabels,
  type ModelCheckIssue,
  type ModelCheckReport,
} from './model-checks';
import {
  schematicRuleDefinitions,
  type RuleCheckIssue,
  type RuleCheckResult,
  type SchematicRuleId,
} from '@/lib/design-rule-checks';
import type { BoardLine, BoardZone } from '@/lib/pcb';
import { padCopperLayers } from '@/lib/pcb-connectivity';
import type { Project } from '@/lib/project';
import BottomPanelResize from './BottomPanelResize';
import styles from './RuleCheckPanel.module.css';

function ruleLabel(id: string) {
  if (Object.hasOwn(schematicRuleDefinitions, id))
    return schematicRuleDefinitions[id as SchematicRuleId][0];
  if (id === 'pcb.short') return 'Copper short';
  if (id === 'pcb.clearance') return 'Copper clearance';
  const label = id.replace(/^(erc|drc|pcb)[.:/_-]/i, '').replace(/[._-]+/g, ' ');
  return label.charAt(0).toUpperCase() + label.slice(1);
}

type DRCSource = Pick<Project, 'pcb' | 'schematic'>;
type DRCObjectLabel = { object: string; net?: string; layer?: string; ownerId?: string };

function drcObjectLabels({ pcb, schematic }: DRCSource, issues: readonly RuleCheckIssue[]) {
  const labels = new Map<string, DRCObjectLabel>();
  if (!pcb || !issues.length) return labels;
  const ids = new Set(issues.flatMap(({ objectIds }) => objectIds));
  const nets = new Map(pcb.nets.map(({ id, name }) => [id, name]));
  const references = new Map(schematic.parts.map(({ id, ref }) => [id, ref]));
  const addZone = ({ id, keepout, netId, layer }: BoardZone) => {
    if (ids.has(id))
      labels.set(id, {
        object: keepout ? 'Rule area' : 'Zone',
        net: keepout ? undefined : nets.get(netId ?? ''),
        layer,
      });
  };
  const addGraphic = ({ id, kind, layer }: BoardLine) => {
    if (ids.has(id)) labels.set(id, { object: kind === 'text' ? 'Text' : 'Graphic', layer });
  };
  if (ids.has(pcb.id)) labels.set(pcb.id, { object: 'Board' });
  for (const track of pcb.tracks) {
    if (ids.has(track.id))
      labels.set(track.id, { object: 'Track', net: nets.get(track.netId), layer: track.layer });
  }
  for (const via of pcb.vias) {
    if (ids.has(via.id)) labels.set(via.id, { object: 'Via', net: nets.get(via.netId) });
  }
  pcb.zones.forEach(addZone);
  pcb.graphics.forEach(addGraphic);
  for (const footprint of pcb.footprints) {
    const reference =
      references.get(footprint.symbolId ?? '') || footprint.reference || footprint.libraryId;
    if (ids.has(footprint.id)) labels.set(footprint.id, { object: reference });
    for (const pad of footprint.pads) {
      if (ids.has(pad.id)) {
        const layers = padCopperLayers(pcb, footprint, pad);
        labels.set(pad.id, {
          object: [reference, 'pad', pad.number].filter(Boolean).join(' '),
          ownerId: footprint.id,
          net: nets.get(pad.netId ?? ''),
          layer: layers.length === 1 ? layers[0] : undefined,
        });
      }
    }
    footprint.zones?.forEach(addZone);
    footprint.graphics.forEach(addGraphic);
  }
  return labels;
}

// The full diagnostic remains available to assistive technology. Only compact
// known DRC message forms when their objects are already shown in the heading.
const drcDetailReplacements: Partial<Record<string, readonly [RegExp, string]>> = {
  'pcb.clearance': [/^.*? clearance is (?=[\d.]+ mm; requires )/s, ''],
  'pcb.copper-edge': [
    /^.*?(?: to board edge\/cutout clearance is (?=[\d.]+ mm; requires )| (?=extends outside the board or into a cutout\.$))/s,
    '',
  ],
  'pcb.copper-hole': [
    /^.*? to ((?:foreign-net plated|non-plated) hole) clearance is (?=-?[\d.]+ mm; requires )/s,
    'Clearance to a $1 is ',
  ],
  'pcb.pad-drill': [/^.*? (?=drill [\d.]+ mm is below )/s, ''],
  'pcb.track-width': [/^Track width (?=[\d.]+ mm is below )/, ''],
  'pcb.annular-ring': [/^.*? has (?=-?[\d.]+ mm minimum annular ring; requires )/s, ''],
  'pcb.unassigned-copper': [
    /^.*? is within ([\d.]+ mm) of .+?, but at least one copper object has no assigned net\./s,
    'Separation is $1. At least one copper object has no assigned net.',
  ],
  'pcb.courtyard-malformed': [/^.+? has a malformed (.+? courtyard\.)/s, 'Malformed $1'],
  'pcb.courtyard-overlap': [/^.+? courtyards overlap on /s, 'Courtyards overlap on '],
  'pcb.component-clearance': [/^.+? have a (?=[\d.]+ mm gap )/s, ''],
  'pcb.component-distance': [/^.+? have a (?=[\d.]+ mm (?:gap|routed distance)\.)/s, ''],
  'pcb.pad-distance': [/^.+? have a (?=[\d.]+ mm (?:gap|routed distance)\.)/s, ''],
  'pcb.keepout': [/^.+? enters a .+? keepout\.$/s, 'Copper enters a restricted area.'],
};

function drcIssueDetail(issue: RuleCheckIssue, labels: readonly DRCObjectLabel[]) {
  if (
    issue.ruleId === 'pcb.short' &&
    labels.every(({ net }) => !!net) &&
    new Set(labels.map(({ net }) => net)).size > 1 &&
    /^.+ touches .+ on a shared copper layer with different or unassigned nets\.$/s.test(
      issue.message,
    )
  )
    return '';
  if (issue.ruleId === 'pcb.unrouted') {
    return issue.message.replace(/^Net (.+) has disconnected pad groups\.$/s, (message, net) =>
      labels.some((label) => label.net === net) ? 'Pad groups are disconnected.' : message,
    );
  }
  const replacement = drcDetailReplacements[issue.ruleId];
  if (!replacement) return issue.message;
  const compact = issue.message.replace(...replacement);
  if (compact === issue.message) return compact;
  const detail = compact.replace(/ \(zone (.+)\)\.$/s, (suffix, label: string) =>
    labels.some(
      ({ object, net, layer }) => object === 'Zone' && `${net || 'Zone'} · ${layer}` === label,
    )
      ? '.'
      : suffix,
  );
  return detail.charAt(0).toUpperCase() + detail.slice(1);
}

const drcTagKinds = ['net', 'layer', 'object'] as const;

function drcIssuePresentation(issue: RuleCheckIssue, labels: ReadonlyMap<string, DRCObjectLabel>) {
  const objects = issue.objectIds.flatMap((id) => {
    const label = labels.get(id);
    return label ? [{ id, ...label }] : [];
  });
  const padOwners = new Set(objects.map(({ ownerId }) => ownerId));
  const visible =
    issue.ruleId === 'pcb.pad-distance' ? objects : objects.filter(({ id }) => !padOwners.has(id));
  const tags = drcTagKinds.flatMap((kind) =>
    [...new Set(visible.map((label) => label[kind]))]
      .filter((text): text is string => !!text)
      .map((text) => ({ kind, text })),
  );
  const detail =
    objects.length && objects.length === issue.objectIds.length
      ? drcIssueDetail(issue, visible)
      : issue.message;
  const minimum =
    /^(-?[\d.]+ mm)(?:(?: minimum annular ring)?; requires | is below )([\d.]+ mm)\.$/.exec(detail);
  const context = drcTagKinds
    .map((kind) =>
      tags
        .filter((tag) => tag.kind === kind)
        .map(({ text }) => text)
        .join(' / '),
    )
    .filter(Boolean)
    .join(' · ');
  return {
    tags,
    context,
    measurement: minimum ? `${minimum[1]} · min ${minimum[2]}` : '',
    detail: minimum ? '' : detail,
  };
}

function RuleIssueContents({
  name,
  severity,
  ruleId,
  measurement,
  detail,
  context,
}: {
  name?: string;
  severity: RuleCheckIssue['severity'];
  ruleId: string;
  measurement?: string;
  detail?: string;
  context?: string;
}) {
  const SeverityIcon = severity === 'error' ? AlertCircle : AlertTriangle;
  const value = measurement && <span className={styles.measurement}>{measurement}</span>;
  return (
    <>
      {name ? (
        <SeverityIcon className={styles.issueIcon} size={15} aria-hidden="true" />
      ) : (
        <span className={styles.issueBullet} aria-hidden="true" />
      )}
      <span className={name ? styles.issueContents : styles.issueLine}>
        {name && (
          <span className={styles.issueHeading}>
            <span className={styles.ruleName} aria-description={ruleId}>
              {name}
            </span>
            {value}
          </span>
        )}
        {detail && <span className={styles.message}>{detail}</span>}
        {context && (
          <span className={styles.issueContext} aria-hidden="true">
            {context}
          </span>
        )}
        {!name && value}
      </span>
    </>
  );
}

function RuleIssueList<T extends Pick<RuleCheckIssue, 'severity'>>({
  label,
  issues,
  ruleId,
  ruleName,
  issueKey,
  renderIssue,
}: {
  label: string;
  issues: readonly T[];
  ruleId: (issue: T) => string;
  ruleName: (issue: T) => string;
  issueKey?: (issue: T) => string;
  renderIssue: (issue: T, name: string, groupIndex?: number) => ReactNode;
}) {
  const id = useId();
  const groups = new Map<string, T[]>();
  for (const issue of issues) {
    const key = ruleId(issue);
    const group = groups.get(key);
    if (group) group.push(issue);
    else groups.set(key, [issue]);
  }
  return (
    <ul className={styles.issues} aria-label={label}>
      {[...groups].map(([key, group]) => {
        const name = ruleName(group[0]);
        if (group.length === 1) return <li key={key}>{renderIssue(group[0], name)}</li>;
        const headingId = `${id}-${key}`;
        const hasError = group.some((issue) => issue.severity === 'error');
        const SeverityIcon = hasError ? AlertCircle : AlertTriangle;
        return (
          <li key={key} className={styles.issueGroup}>
            <h3
              id={headingId}
              className={styles.issueGroupHeading}
              data-severity={hasError ? 'error' : 'warning'}
              aria-description={`${hasError ? 'Error' : 'Warning'} · ${key}`}
            >
              <SeverityIcon className={styles.issueIcon} size={15} aria-hidden="true" />
              {name}
            </h3>
            <ul className={styles.issues} aria-labelledby={headingId}>
              {group.map((issue, index) => (
                <li key={issueKey?.(issue) ?? index}>{renderIssue(issue, name, index)}</li>
              ))}
            </ul>
          </li>
        );
      })}
    </ul>
  );
}

export type RuleCheckKind = 'erc' | 'drc' | 'model';
type RuleCheckPanelProps = {
  panelId?: string;
  kind: RuleCheckKind;
  report: RuleCheckResult | null;
  busy?: boolean;
  quietRefresh?: boolean;
  error?: string;
  stale?: boolean;
  sourcePending?: boolean;
  blockedReason?: string;
  drcSource?: DRCSource | null;
  onRun: () => void;
  onSelectIssue: (issue: RuleCheckIssue) => void;
  modelReport?: ModelCheckReport | null;
  onSelectModelCheckIssue?: (issue: ModelCheckIssue) => void;
  onClose: () => void;
};

export default function RuleCheckPanel({
  panelId,
  kind,
  report,
  busy = false,
  quietRefresh = false,
  error = '',
  stale = false,
  sourcePending = false,
  blockedReason = '',
  drcSource,
  onRun,
  onSelectIssue,
  modelReport,
  onSelectModelCheckIssue,
  onClose,
}: RuleCheckPanelProps) {
  const anchor = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLDialogElement>(null);
  const runButton = useRef<HTMLButtonElement>(null);
  const fullscreenButton = useRef<HTMLButtonElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const composing = useRef(false);
  const restoreRunFocus = useRef(false);
  const [refreshCount, setRefreshCount] = useState(0);
  const [fullscreen, setFullscreen] = useState(false);
  const isModel = kind === 'model';
  const checking = isModel ? modelReport?.state === 'loading' : busy;
  useEffect(() => {
    closeButton.current?.focus({ preventScroll: true });
  }, []);
  useEffect(() => {
    if (checking || !restoreRunFocus.current) return;
    restoreRunFocus.current = false;
    if (document.activeElement !== document.body) return;
    const run = runButton.current;
    (run && !run.disabled ? run : closeButton.current)?.focus({ preventScroll: true });
  }, [checking]);
  const currentReport = report?.kind === kind ? report : null;
  const objectLabels = useMemo(
    () =>
      kind === 'drc' && !stale && drcSource && currentReport
        ? drcObjectLabels(drcSource, currentReport.issues)
        : null,
    [kind, stale, drcSource, currentReport],
  );
  const code = isModel ? assemblyCheckCode : kind.toUpperCase();
  const current = isModel ? modelReport : currentReport;
  const hasIssues = !!current?.issues.length;
  const incomplete = current && (!current.complete || currentReport?.truncated);
  const canRun =
    !checking && !sourcePending && !blockedReason && (!isModel || !!modelReport?.canRecheck);
  const canLocate = !checking && !sourcePending && !blockedReason && !stale;
  const showProgress = checking && !quietRefresh;
  const reportCurrent = !stale && !sourcePending && !blockedReason && !error && !showProgress;
  const clean = reportCurrent && !!current && !incomplete && !hasIssues;
  const partial = reportCurrent && incomplete && (!isModel || modelReport?.state === 'ready');
  const fitContent = !fullscreen && clean;
  useLayoutEffect(() => {
    if (fitContent && anchor.current?.querySelector('.bottom-panel-resize:focus')) {
      closeButton.current?.focus({ preventScroll: true });
    }
  }, [fitContent]);
  const runLabel = `${current ? 'Recheck' : 'Run'} ${code}`;
  const fullscreenLabel = fullscreen ? 'Exit full screen' : 'Full screen';
  const FullscreenIcon = fullscreen ? Minimize2 : Maximize2;
  function restoreDockedReport() {
    if (!fullscreen) return;
    panel.current?.hidePopover();
    setFullscreen(false);
  }
  function dismissReport() {
    restoreDockedReport();
    onClose();
  }
  function blockComposingActivation(event: KeyboardEvent<HTMLElement>) {
    if (composing.current || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) {
      event.preventDefault();
      event.stopPropagation();
    }
  }
  return (
    <div className={styles.anchor} ref={anchor}>
      <dialog
        ref={panel}
        id={panelId}
        popover="manual"
        aria-label="Rule"
        className={kind === 'drc' ? `${styles.panel} ${styles.drc}` : styles.panel}
        data-fit-content={fitContent || undefined}
        onCompositionStartCapture={() => {
          composing.current = true;
        }}
        onCompositionEndCapture={() => {
          composing.current = false;
        }}
        onKeyDown={(event) => {
          event.stopPropagation();
          if (event.key !== 'Escape' || event.defaultPrevented) return;
          if (
            composing.current ||
            event.nativeEvent.isComposing ||
            event.nativeEvent.keyCode === 229
          ) {
            if (fullscreen) event.preventDefault();
            return;
          }
          event.preventDefault();
          if (fullscreen) restoreDockedReport();
          else dismissReport();
        }}
      >
        <BottomPanelResize
          target={anchor}
          visible={!fullscreen && !fitContent}
          label="Resize Rule panel"
          initialMaxHeight={240}
        />
        <div className={styles.header}>
          <h2 className={styles.title} title={isModel ? assemblyCheckName : undefined}>
            {code}
          </h2>
          <div className={styles.actions}>
            <button
              ref={runButton}
              type="button"
              className="tool-button"
              aria-label={runLabel}
              title={runLabel}
              onClick={() => {
                if (composing.current || !canRun) return;
                setRefreshCount((count) => count + 1);
                restoreRunFocus.current = document.activeElement === runButton.current;
                onRun();
              }}
              disabled={!canRun}
              onKeyDown={blockComposingActivation}
              onKeyUp={blockComposingActivation}
            >
              <RefreshCw
                key={refreshCount}
                size={15}
                className={showProgress || refreshCount ? `spin ${styles.refresh}` : undefined}
                data-busy={showProgress}
                aria-hidden="true"
              />
            </button>
            <button
              ref={fullscreenButton}
              type="button"
              className="tool-button"
              aria-label={fullscreenLabel}
              title={fullscreenLabel}
              onClick={() => {
                if (composing.current || !panel.current) return;
                if (fullscreen) restoreDockedReport();
                else {
                  panel.current.showPopover();
                  setFullscreen(true);
                }
                fullscreenButton.current?.focus({ preventScroll: true });
              }}
              onKeyDown={blockComposingActivation}
              onKeyUp={blockComposingActivation}
            >
              <FullscreenIcon size={15} aria-hidden="true" />
            </button>
            <button
              ref={closeButton}
              type="button"
              className="tool-button"
              aria-label="Close Rule"
              title="Close Rule"
              onClick={() => {
                if (!composing.current) dismissReport();
              }}
              onKeyDown={blockComposingActivation}
              onKeyUp={blockComposingActivation}
            >
              <X size={16} aria-hidden="true" />
            </button>
          </div>
        </div>
        <div
          className={styles.body}
          data-rule-body
          role="region"
          aria-label={`${code} report`}
          tabIndex={hasIssues ? 0 : undefined}
        >
          <div className={styles.runStatus} role="status">
            {showProgress ? `Checking ${code}…` : !current ? 'Not checked' : ''}
          </div>
          {clean && (
            <p className={styles.clearResult} role="status">
              <CircleCheck size={16} aria-hidden="true" />
              No violations
            </p>
          )}
          {partial && (
            <p className={styles.statusMessage} role="status">
              Partial report
            </p>
          )}
          {isModel && modelReport && !checking && (
            <>
              {modelReport.state === 'error' && (
                <p className={styles.error} role="alert">
                  Check failed
                </p>
              )}
              {hasIssues && (
                <RuleIssueList
                  label={`${code} issues`}
                  issues={modelReport.issues}
                  ruleId={(issue) => issue.code}
                  ruleName={(issue) => modelCheckLabels[issue.code]}
                  renderIssue={(issue, name, groupIndex) => {
                    const description = `${issue.severity === 'error' ? 'Error' : 'Warning'} · ${name}`;
                    const detail =
                      issue.code === 'board-preview' ||
                      issue.code === 'cad-geometry' ||
                      issue.code === 'copper-preview'
                        ? issue.message
                        : undefined;
                    const contents = (
                      <RuleIssueContents
                        name={groupIndex === undefined ? name : undefined}
                        severity={issue.severity}
                        ruleId={issue.code}
                        detail={detail}
                        context={
                          issue.subject ??
                          (groupIndex !== undefined && !detail
                            ? `Finding ${groupIndex + 1}`
                            : undefined)
                        }
                      />
                    );
                    return issue.footprintId ? (
                      <button
                        type="button"
                        className={styles.issue}
                        data-severity={issue.severity}
                        aria-label={`Locate ${issue.message}`}
                        aria-description={description}
                        disabled={!canLocate || !modelReport.canLocate || !onSelectModelCheckIssue}
                        onClick={() => {
                          if (composing.current) return;
                          restoreDockedReport();
                          onSelectModelCheckIssue?.(issue);
                        }}
                        onKeyDown={blockComposingActivation}
                        onKeyUp={blockComposingActivation}
                      >
                        {contents}
                      </button>
                    ) : (
                      <div
                        className={styles.issue}
                        data-severity={issue.severity}
                        role="group"
                        aria-label={issue.message}
                        aria-description={description}
                      >
                        {contents}
                      </div>
                    );
                  }}
                />
              )}
            </>
          )}
          {sourcePending && (
            <p className={styles.statusMessage} role="status">
              Apply Source edits before checking rules.
            </p>
          )}
          {blockedReason && (
            <p className={styles.statusMessage} role="status">
              {blockedReason}
            </p>
          )}
          {error && (
            <p className={styles.error} role="alert">
              {error}
            </p>
          )}
          {currentReport && (
            <>
              {currentReport.truncated && (
                <p className={styles.statusMessage} role="status">
                  Issue list truncated.
                </p>
              )}
              {!!currentReport.issues.length && (
                <RuleIssueList
                  label={`${code} issues`}
                  issues={currentReport.issues}
                  ruleId={(issue) => issue.ruleId}
                  ruleName={(issue) => ruleLabel(issue.ruleId)}
                  issueKey={(issue) => issue.id}
                  renderIssue={(issue, name, groupIndex) => {
                    const presentation = objectLabels && drcIssuePresentation(issue, objectLabels);
                    const detail = kind === 'drc' ? (presentation?.detail ?? issue.message) : '';
                    const schematic = kind === 'erc' ? issue.schematicContext : undefined;
                    const context = schematic
                      ? [
                          ...new Set([
                            ...schematic.components.map(({ reference, pin }) =>
                              pin ? `${reference} pin ${pin}` : reference,
                            ),
                            ...schematic.nets,
                          ]),
                        ].join(' · ')
                      : presentation?.context;
                    const fallback =
                      groupIndex !== undefined && !context && !detail && !presentation?.measurement
                        ? issue.location
                          ? `(${issue.location.x.toFixed(2)}, ${issue.location.y.toFixed(2)}) mm`
                          : `Finding ${groupIndex + 1}`
                        : undefined;
                    return (
                      <button
                        type="button"
                        className={styles.issue}
                        data-severity={issue.severity}
                        aria-label={`Locate issue: ${issue.message}`}
                        aria-description={[
                          issue.severity === 'error' ? 'Error' : 'Warning',
                          name,
                          fallback,
                          ...(presentation?.tags.map(({ kind, text }) =>
                            kind === 'object'
                              ? text
                              : `${kind === 'net' ? 'Net' : 'Layer'} ${text}`,
                          ) ?? []),
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                        disabled={!canLocate || (!issue.objectIds.length && !issue.location)}
                        onClick={() => {
                          if (composing.current) return;
                          restoreDockedReport();
                          onSelectIssue(issue);
                        }}
                        onKeyDown={(event) => {
                          if (
                            (event.key === 'Enter' || event.key === ' ') &&
                            (composing.current ||
                              event.nativeEvent.isComposing ||
                              event.nativeEvent.keyCode === 229)
                          ) {
                            event.preventDefault();
                            event.stopPropagation();
                          }
                        }}
                      >
                        <RuleIssueContents
                          name={groupIndex === undefined ? name : undefined}
                          severity={issue.severity}
                          ruleId={issue.ruleId}
                          measurement={presentation?.measurement}
                          detail={detail}
                          context={context || fallback}
                        />
                      </button>
                    );
                  }}
                />
              )}
            </>
          )}
        </div>
      </dialog>
    </div>
  );
}
