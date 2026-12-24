'use client';

import { useMemo, useRef, useState } from 'react';
import type { PCB, CopperLayer } from '@/lib/pcb';
import type { Airwire } from '@/lib/pcb-connectivity';
import {
  adFootprintTarget,
  adLayerAllowed,
  adZoneSettings,
  type AdDocument,
  type AdRules,
  type TestKind,
} from '@/lib/altium-rules';
import {
  adFanoutRule,
  adRouteQueue,
  prepareADConnection,
  prepareADFanout,
} from '@/lib/altium-routing';
import { probeSites, evaluateProbe, usageMode } from '@/lib/altium-checks';
import { compileADQuery } from '@/lib/altium-query';
import {
  adTrackTarget,
  adViaTarget,
  adPadTarget,
  adCopperTarget,
  decodeAD,
  encodeAD,
} from '@/lib/altium-rules';
import Dialog from './Dialog';
import Select from './Select';
import FooterAction from './FooterAction';
import styles from './AltiumRuleDialog.module.css';

type Props = {
  board: PCB;
  rules: AdRules;
  edges: readonly Airwire[];
  layer: CopperLayer;
  selection?: string;
  zoneId?: string;
  onClose: () => void;
  onApply: (board: PCB) => boolean | Promise<boolean>;
  onUpdate: (doc: AdDocument) => boolean;
  onAuto?: () => void;
};
const tabs = ['Route', 'Fanout', 'Testpoints', 'Polygons', 'Height', 'Queries'] as const;
type Tab = (typeof tabs)[number];
function Menu({
  label,
  value,
  options,
  change,
}: {
  label: string;
  value: string;
  options: { label: string; value: string }[];
  change: (v: string) => void;
}) {
  return (
    <label className={styles.field}>
      <span>{label}</span>
      <Select
        label={label}
        value={value}
        options={options}
        onChange={change}
        placeholder="No matching objects"
      />
    </label>
  );
}
const option = (label: string, value = label) => ({ label, value });
export default function AltiumRuleDialog({
  board,
  rules,
  selection,
  zoneId,
  layer,
  edges,
  onClose,
  onApply,
  onUpdate,
  onAuto,
}: Props) {
  const [basis] = useState({ board, rules });
  const [tab, setTab] = useState<Tab>(zoneId ? 'Polygons' : selection ? 'Fanout' : 'Route');
  const [owner, setOwner] = useState(selection ?? board.footprints[0]?.id);
  const [padId, setPad] = useState('');
  const [edgeId, setEdge] = useState('');
  const [zoneChoice, setZone] = useState(zoneId);
  const [method, setMethod] = useState<TestKind>('fabrication');
  const [net, setNet] = useState('');
  const [siteKey, setSite] = useState('');
  const [usageEdit, setUsageEdit] = useState('');
  const [roles, setRoles] = useState<Record<string, 'polygon' | 'plane'>>({});
  const [names, setNames] = useState<Record<string, string>>({});
  const [heights, setHeights] = useState<Record<string, string>>({});
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const composing = useRef(false);
  const stale = board !== basis.board || rules !== basis.rules;
  const { doc } = rules;
  const [ruleIndex, setRuleIndex] = useState(0);
  const [queries, setQueries] = useState<Record<number, Record<string, string>>>({});
  const current = doc.rules[ruleIndex];
  const draft = useMemo(
    () => (current ? { ...current, ...queries[ruleIndex] } : undefined),
    [current, queries, ruleIndex],
  );
  const targets = useMemo(() => {
    if (tab !== 'Queries') return [];
    return [
      ...board.nets.map((n) => ({ type: 'net', net: n.name })),
      ...board.footprints.flatMap((f) => [
        adFootprintTarget(rules, f),
        ...f.pads.map((p) => adPadTarget(rules, board, f, p)),
      ]),
      ...board.tracks.map((t) => adTrackTarget(rules, board, t)),
      ...(board.arcTracks ?? []).map((t) => adTrackTarget(rules, board, t)),
      ...board.vias.map((v) => adViaTarget(rules, board, v)),
      ...board.zones.map((z) => adCopperTarget(rules, board, z)),
    ];
  }, [tab, board, rules]);
  function changeRule(field: string, value: string) {
    setError('');
    setQueries((prev) => ({ ...prev, [ruleIndex]: { ...prev[ruleIndex], [field]: value } }));
  }
  const query = useMemo(() => {
    if (tab !== 'Queries' || !draft) return null;
    try {
      const next = { ...doc, rules: doc.rules.map((r, i) => (i === ruleIndex ? draft : r)) };
      decodeAD(encodeAD(next));
      const counts = ['SCOPE1EXPRESSION', 'SCOPE2EXPRESSION'].map((field) => {
        const match = compileADQuery(draft[field]?.trim() || 'All');
        return targets.filter((t) => match(t, doc)).length;
      });
      return { next, counts };
    } catch (e) {
      return { error: (e as Error).message };
    }
  }, [tab, draft, doc, ruleIndex, targets]);
  const fp = board.footprints.find((f) => f.id === owner);
  const component = fp && doc.components[fp.id];
  const pads = fp?.pads.filter((p) => p.netId && p.type === 'smd') ?? [];
  const pad = pads.find((p) => p.id === padId) ?? pads[0];
  const queue = useMemo(() => adRouteQueue(board, rules, edges), [board, rules, edges]);
  const connection = queue.find((a) => a.edge.id === edgeId) ?? queue[0];
  const plan = useMemo(() => {
    if (stale) return null;
    try {
      if (tab === 'Route' && connection)
        return prepareADConnection(board, rules, connection.edge, layer);
      if (tab === 'Fanout' && fp && pad) return prepareADFanout(board, rules, fp, pad);
    } catch (e) {
      return { error: (e as Error).message };
    }
    return null;
  }, [board, rules, fp, pad, connection, layer, tab, stale]);
  const sites = useMemo(
    () => (tab === 'Testpoints' ? probeSites(board, rules) : []),
    [board, rules, tab],
  );
  const netId = net || sites[0]?.netId || '';
  const choices = sites
    .filter((s) => s.netId === netId)
    .map((s) => ({ site: s, key: s.id + ':' + s.side, ...evaluateProbe(rules, method, s) }))
    .sort((a, b) => Number(!!a.reason) - Number(!!b.reason) || a.score - b.score);
  const picked = choices.find((c) => c.key === siteKey) ?? choices[0];
  const usage = rules.find(method + 'TestPointUsage', {
    type: 'net',
    net: board.nets.find((n) => n.id === netId)?.name,
  });
  const assigned = picked && doc.testpoints[picked.site.id]?.[method]?.includes(picked.site.side);
  const copper = board.zones.filter(
    (z) => !z.keepout && z.layer.endsWith('.Cu') && doc.polygons[z.id]?.kind !== 'solid',
  );
  const polygon = copper.find((z) => z.id === zoneChoice) ?? copper[0];
  const name = polygon ? (names[polygon.id] ?? doc.polygons[polygon.id]?.name ?? '') : '';
  const role = polygon
    ? (roles[polygon.id] ??
      (doc.polygons[polygon.id]?.kind === 'plane' ||
      (!doc.polygons[polygon.id] && /^plane/i.test(doc.layerNames[polygon.layer] ?? ''))
        ? 'plane'
        : 'polygon'))
    : 'polygon';
  const named = polygon
    ? { ...doc, polygons: { ...doc.polygons, [polygon.id]: { kind: role, name } } }
    : doc;
  const zoneRule = polygon ? adZoneSettings({ ...rules, doc: named }, board, polygon) : undefined;
  const height = fp ? (heights[fp.id] ?? String(component?.height ?? '')) : '';
  const heightRule = fp && rules.find('Height', adFootprintTarget(rules, fp));
  const fanout = fp && adFanoutRule(rules, fp);
  const canApply =
    tab === 'Queries'
      ? !!query?.next && !!queries[ruleIndex]
      : tab === 'Testpoints'
        ? usageEdit && usage
          ? true
          : picked && (assigned || !picked.reason)
        : tab === 'Height'
          ? fp &&
            height.trim() !== '' &&
            Number.isFinite(+height) &&
            +height >= 0 &&
            +height <= 10000
          : tab === 'Polygons'
            ? polygon && name.length <= 160
            : plan && 'board' in plan;
  async function apply() {
    if (!canApply || busy || stale || composing.current) return;
    setBusy(true);
    setError('');
    try {
      let applied = false;
      if (tab === 'Queries' && query?.next) {
        applied = onUpdate(query.next);
      } else if (tab === 'Testpoints' && usage && usageEdit) {
        applied = onUpdate({
          ...doc,
          rules: doc.rules.map((r) => (r === usage ? { ...r, VALID: usageEdit } : r)),
        });
      } else if (tab === 'Testpoints' && picked) {
        const { id, side } = picked.site;
        const testpoints = structuredClone(doc.testpoints);
        const current = testpoints[id] ?? {};
        const flags = new Set(current[method] ?? []);
        if (assigned) flags.delete(side);
        else flags.add(side);
        current[method] = [...flags];
        testpoints[id] = current;
        applied = onUpdate({ ...doc, testpoints });
      } else if (tab === 'Polygons') applied = onUpdate(named);
      else if (tab === 'Height' && fp) {
        applied = onUpdate({
          ...doc,
          components: {
            ...doc.components,
            [fp.id]: {
              ref: component?.ref ?? fp.reference ?? '',
              pinCount: component?.pinCount ?? fp.pads.length,
              ...component,
              height: Number(height),
            },
          },
        });
      } else if (plan && 'board' in plan) applied = await onApply(plan.board);
      if (applied) onClose();
      else setError('The edit was not applied. Check the current project and any pending edits.');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog
      title="Altium design rules"
      onClose={onClose}
      busy={busy}
      footer={
        <div className="dialog-footer-actions">
          <FooterAction label="Cancel" variant="secondary" onClick={onClose} />
          <FooterAction
            label={
              tab === 'Queries'
                ? 'Apply query'
                : tab === 'Testpoints'
                  ? usageEdit
                    ? 'Apply usage'
                    : assigned
                      ? 'Remove testpoint'
                      : 'Assign testpoint'
                  : tab === 'Fanout'
                    ? 'Apply fanout'
                    : tab === 'Route'
                      ? 'Apply route'
                      : 'Apply'
            }
            disabled={busy || stale || !canApply}
            onClick={() => void apply()}
          />
        </div>
      }
    >
      <div
        className={styles.body}
        onCompositionStart={() => (composing.current = true)}
        onCompositionEnd={() => (composing.current = false)}
      >
        <div className={styles.tabs} role="group" aria-label="AD tools">
          {tabs.map((t) => (
            <button
              type="button"
              key={t}
              aria-pressed={tab === t}
              onClick={() => {
                setTab(t);
                setError('');
              }}
            >
              {t}
            </button>
          ))}
        </div>
        {tab === 'Route' && onAuto && (
          <div>
            <FooterAction label="Plan whole board" variant="secondary" onClick={onAuto} />
          </div>
        )}
        {(tab === 'Fanout' || tab === 'Height') && (
          <Menu
            label="Component"
            value={fp?.id ?? ''}
            options={board.footprints.map((f) =>
              option((adFootprintTarget(rules, f).ref || '—') + ' · ' + f.libraryId, f.id),
            )}
            change={(v) => {
              setOwner(v);
              setPad('');
            }}
          />
        )}
        {tab === 'Route' &&
          (connection ? (
            <>
              <Menu
                label="Open connection"
                value={connection.edge.id}
                options={queue.map(({ edge, name, priority, topology }) =>
                  option(
                    `${name} · priority ${priority} · ${topology} · ${edge.start.x.toFixed(2)}, ${edge.start.y.toFixed(2)}`,
                    edge.id,
                  ),
                )}
                change={setEdge}
              />
              <p>
                Allowed layers ·{' '}
                {board.layers
                  .filter((l) => adLayerAllowed(rules, board, connection.edge.netId, l))
                  .join(', ') || 'None'}
              </p>
            </>
          ) : (
            <p>No open pad-group connections on this board.</p>
          ))}
        {tab === 'Fanout' && (
          <>
            <Menu
              label="SMT pad"
              value={pad?.id ?? ''}
              options={pads.map((p) =>
                option(
                  p.number + ' · ' + (board.nets.find((n) => n.id === p.netId)?.name ?? ''),
                  p.id,
                ),
              )}
              change={setPad}
            />
            <p>
              {fanout
                ? `${fanout.NAME} · ${fanout.FANOUTSTYLE} · ${fanout.FANOUTDIRECTION} · grid ${fanout.VIAGRID || 'off'}`
                : 'No matching AD fanout rule.'}
            </p>
          </>
        )}
        {plan &&
          ('error' in plan ? (
            <p role="alert">{plan.error}</p>
          ) : (
            <>
              <strong>{plan.caption}</strong>
              <p>
                Path in mm ·{' '}
                {plan.points.map((p) => `(${p.x.toFixed(3)}, ${p.y.toFixed(3)})`).join(' → ')}
              </p>
            </>
          ))}
        {tab === 'Testpoints' && (
          <>
            <Menu
              label="Test method"
              value={method}
              options={[option('Fabrication', 'fabrication'), option('Assembly', 'assembly')]}
              change={(v) => {
                setMethod(v as TestKind);
                setSite('');
                setUsageEdit('');
              }}
            />
            <Menu
              label="Net"
              value={netId}
              options={board.nets.map((n) => option(n.name, n.id))}
              change={(v) => {
                setNet(v);
                setSite('');
                setUsageEdit('');
              }}
            />
            {usage && (
              <Menu
                label="Usage policy"
                value={usageEdit || 'current'}
                options={[
                  option('Current · ' + usageMode(usage), 'current'),
                  option('Required', '0'),
                  option('Prohibited', '1'),
                  option('Optional', '2'),
                ]}
                change={(v) => setUsageEdit(v === 'current' ? '' : v)}
              />
            )}
            {usageEdit ? (
              <p>
                Updates {usage?.NAME} for its full scope ({usage?.SCOPE1EXPRESSION || 'All'}).
              </p>
            ) : (
              <>
                <Menu
                  label="Probe site"
                  value={picked?.key ?? ''}
                  options={choices.map((c) =>
                    option(
                      c.site.label +
                        ' · ' +
                        c.site.side +
                        (doc.testpoints[c.site.id]?.[method]?.includes(c.site.side)
                          ? ' · assigned'
                          : c.reason
                            ? ' · ineligible'
                            : ''),
                      c.key,
                    ),
                  )}
                  change={setSite}
                />
                <p>
                  {picked?.style?.NAME || 'No style'} · {usageMode(picked?.usage)} ·{' '}
                  {choices.filter((c) => !c.reason).length} eligible sites
                </p>
                {picked?.reason && <p role="alert">{picked.reason}</p>}
              </>
            )}
          </>
        )}
        {tab === 'Height' && fp && (
          <>
            <label className={styles.field}>
              <span>Body height (mm)</span>
              <input
                type="number"
                min="0"
                max="10000"
                step="any"
                value={height}
                onChange={(e) => setHeights({ ...heights, [fp.id]: e.target.value })}
              />
            </label>
            <p>
              {heightRule
                ? `${heightRule.NAME} · ${heightRule.MINHEIGHT ?? '0'} to ${heightRule.MAXHEIGHT ?? 'unlimited'} · preferred ${heightRule.PREFHEIGHT ?? 'unspecified'}`
                : 'No matching height rule.'}
            </p>
          </>
        )}
        {tab === 'Polygons' &&
          (polygon ? (
            <>
              <Menu
                label="Copper polygon"
                value={polygon.id}
                options={copper.map((z, i) =>
                  option(
                    `${i + 1} · ${z.layer} · ${board.nets.find((n) => n.id === z.netId)?.name ?? 'Unassigned'}`,
                    z.id,
                  ),
                )}
                change={setZone}
              />
              {(rules.has('PlaneConnect') || rules.has('PlaneClearance')) && (
                <Menu
                  label="Fill policy"
                  options={[option('Polygon', 'polygon'), option('Power plane', 'plane')]}
                  value={role}
                  change={(v) =>
                    setRoles({ ...roles, [polygon.id]: v === 'plane' ? 'plane' : 'polygon' })
                  }
                />
              )}

              <label className={styles.field}>
                <span>AD polygon name</span>
                <input
                  value={name}
                  maxLength={160}
                  onChange={(e) => setNames({ ...names, [polygon.id]: e.target.value })}
                />
              </label>
              <p>
                {zoneRule?.clearance?.NAME || 'Local clearance'} ·{' '}
                {zoneRule?.zone.clearance ?? polygon.clearance} mm ·{' '}
                {zoneRule?.connect?.CONNECTSTYLE ??
                  zoneRule?.connect?.PLANECONNECTSTYLE ??
                  'Local connection'}
              </p>
            </>
          ) : (
            <p>
              No editable polygon pours. Draw a copper polygon to use the imported rules. Solid
              regions retain their original settings.
            </p>
          ))}
        {tab === 'Queries' &&
          (draft ? (
            <div className={styles.queries}>
              <Menu
                label="Design rule"
                value={String(ruleIndex)}
                options={doc.rules.map((r, i) => option(r.NAME + ' · ' + r.RULEKIND, String(i)))}
                change={(v) => {
                  setRuleIndex(+v);
                  setError('');
                }}
              />
              <label className={styles.field}>
                <span>Priority</span>
                <input
                  type="number"
                  min={1}
                  max={999999}
                  value={draft.PRIORITY ?? 1}
                  onChange={(e) => changeRule('PRIORITY', e.target.value)}
                />
              </label>
              {['SCOPE1EXPRESSION', 'SCOPE2EXPRESSION'].map((field, i) => (
                <label className={styles.field} key={field}>
                  <span>Scope {i + 1}</span>
                  <textarea
                    rows={2}
                    maxLength={4096}
                    value={draft[field] ?? 'All'}
                    onChange={(e) => changeRule(field, e.target.value)}
                  />
                </label>
              ))}
              {query?.error ? (
                <p role="alert">{query.error}</p>
              ) : (
                <p>
                  Matching objects · {query?.counts?.join(' / ')}. Counts are per scope, before rule
                  priority and object pairing.
                </p>
              )}
              <p>
                Example ·{' '}
                <code>
                  IsTrack And (Net Like 'V*' Or InNetClass('Power')) And AsMM(Width) Between 0.2 And
                  1
                </code>
              </p>
              <p>
                Project minimums still apply. Changes affect subsequent checks, fills and routing.
              </p>
            </div>
          ) : (
            <p>No editable AD query rules were imported.</p>
          ))}
        <details>
          <summary>{doc.rules.length} imported policies</summary>
          {doc.rules.map((r, i) => (
            <p key={i}>
              {r.NAME} · {r.SCOPE1EXPRESSION || 'All'} · priority {r.PRIORITY || '1'}
            </p>
          ))}
        </details>
        {(error || stale) && (
          <p role="alert">{stale ? 'The project changed. Reopen AD rules.' : error}</p>
        )}
      </div>
    </Dialog>
  );
}
