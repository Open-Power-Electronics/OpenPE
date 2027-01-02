'use client';

import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Plus } from 'lucide-react';
import type { PCB } from '@/lib/pcb/board';
import type { PCBFillRuleContext } from '@/lib/pcb/clearance-sources';
import {
  preparePCBTeardropsAsync,
  sharedTeardropSettings,
  teardropInventory,
  type PCBTeardropInput,
} from '@/lib/pcb/teardrop-edit';
import {
  defaultTeardropParameters as defaults,
  type TeardropTarget,
} from '@/lib/pcb/teardrop-geometry';
import LayoutToolSheet from './LayoutToolSheet';
import QuantityInput from '../QuantityInput';
import Select from '../Select';
import { pcbCalculationPorts } from './pcb-commit-fill';

const connectionOptions: { value: string; label: string; targets: TeardropTarget[] }[] = [
  { value: 'pads-vias', label: 'Pads + vias', targets: ['pth', 'smd', 'via'] },
  { value: 'pads', label: 'Pads', targets: ['pth', 'smd'] },
  { value: 'vias', label: 'Vias', targets: ['via'] },
  { value: 'tracks', label: 'Width changes', targets: ['track_end'] },
  { value: 'all', label: 'All types', targets: ['pth', 'smd', 'via', 'track_end'] },
];
const shapes = [
  { value: 'curved', label: 'Curved' },
  { value: 'straight', label: 'Straight' },
];
const shapeLabels = shapes.map(({ label }) => label);

export default function LayoutTeardropSettings({
  id,
  board,
  rules,
  netId,
  onNetChange,
  sourcePending,
  syncBlocked,
  getRevision,
  active,
  onCommit,
  pending,
  onClose,
}: {
  id: string;
  board: PCB;
  rules?: PCBFillRuleContext;
  netId?: string;
  onNetChange: (netId?: string) => void;
  sourcePending: boolean;
  syncBlocked: boolean;
  getRevision?: () => number;
  active: boolean;
  onCommit: (candidate: PCB) => boolean | Promise<boolean>;
  pending: boolean;
  onClose: () => void;
}) {
  const [basis] = useState(() => ({ board, rules, revision: getRevision?.() }));
  const [remove, setRemove] = useState(false);
  const [connection, setConnection] = useState(connectionOptions[0]);
  const [length, setLength] = useState<string>();
  const [curved, setCurved] = useState<boolean>();
  const [useDefaults, setUseDefaults] = useState(false);
  const saved = useMemo(() => sharedTeardropSettings(basis.board, netId), [basis, netId]);
  const settings = useDefaults ? defaults : (saved ?? defaults);
  const maxLength = length ?? String(settings.maxLength);
  const curvedEdges = curved ?? settings.curvedEdges;
  const shape = curvedEdges ? 'curved' : 'straight';
  const [partial, setPartial] = useState<{ board: PCB; blocked: number; created: number }>();
  const [consent, setConsent] = useState(false);
  const [calculating, setCalculating] = useState(false);
  const [error, setError] = useState('');
  const running = useRef<AbortController | null>(null);
  const stale = board !== basis.board || basis.revision !== getRevision?.();
  const old = useMemo(() => teardropInventory(basis.board, netId), [basis, netId]);
  const existing = !!(old.owners || old.zones);
  const action = existing ? (remove ? 'remove' : 'replace') : 'add';
  const nets = useMemo(
    () => [
      { value: '', label: 'All nets' },
      ...basis.board.nets.map((net) => ({ value: net.id, label: net.name })),
    ],
    [basis],
  );
  const scope = netId ? (nets.find((net) => net.value === netId)?.label ?? netId) : nets[0].label;
  const unavailable = !active || stale || sourcePending || syncBlocked;
  const disabled = unavailable || pending || calculating;
  function reset() {
    running.current?.abort();
    running.current = null;
    setPartial(undefined);
    setConsent(false);
    setError('');
    setCalculating(false);
  }
  useLayoutEffect(() => {
    reset();
    setUseDefaults(false);
    setRemove(false);
  }, [netId]);
  useLayoutEffect(() => {
    if (unavailable) reset();
    return () => running.current?.abort();
  }, [unavailable]);
  async function apply() {
    if (disabled || running.current || (partial && !consent) || basis.revision !== getRevision?.())
      return;
    const ctrl = new AbortController();
    running.current = ctrl;
    setError('');
    setCalculating(true);
    try {
      let candidate = partial?.board;
      if (!candidate) {
        const input: PCBTeardropInput = { action, ...(netId ? { netId } : {}) };
        if (!remove) {
          input.targets = connection.targets;
          input.settings = { ...settings, maxLength: Number(maxLength.trim()), curvedEdges };
          input.allowPartial = true;
        }
        const result = await preparePCBTeardropsAsync(
          basis.board,
          input,
          basis.rules,
          pcbCalculationPorts.calculateCopper,
          ctrl.signal,
        );
        if (ctrl.signal.aborted || getRevision?.() !== basis.revision) return;
        if (result.board === basis.board) {
          setError('These teardrops are already up to date.');
          return;
        }
        if (result.counts.blocked) {
          setPartial({
            board: result.board,
            blocked: result.counts.blocked,
            created: result.counts.created,
          });
          return;
        }
        candidate = result.board;
      }
      if (await onCommit(candidate)) onClose();
      else if (!ctrl.signal.aborted) {
        reset();
        setError('The board could not be updated. Check the Layout message.');
      }
    } catch (issue) {
      if (!ctrl.signal.aborted) {
        reset();
        setError((issue as Error).message);
      }
    } finally {
      if (running.current === ctrl) {
        running.current = null;
        setCalculating(false);
      }
    }
  }
  const verb = action === 'remove' ? 'Remove' : action === 'replace' ? 'Replace' : 'Add';
  const issue = stale
    ? 'The project changed. Close Teardrops and open it again.'
    : sourcePending
      ? 'Apply or discard the Source draft before editing teardrops.'
      : error;
  const selectProps = {
    active,
    disabled,
    onClosedEscape: onClose,
    popupMatchWidth: 'content',
  } as const;
  return (
    <LayoutToolSheet
      id={id}
      tool="teardrops"
      label="Teardrop settings"
      active={active}
      onClose={onClose}
      action={
        <button
          type="button"
          className="dialog-button primary"
          aria-label={verb + ' teardrops'}
          aria-description={scope}
          title={verb + ' teardrops · ' + scope}
          aria-busy={calculating || pending}
          disabled={disabled || (!!partial && !consent)}
          onClick={apply}
        >
          {pending ? (
            'Applying…'
          ) : calculating ? (
            'Calculating…'
          ) : action === 'add' ? (
            <Plus size={16} aria-hidden="true" />
          ) : (
            verb
          )}
        </button>
      }
    >
      <div className="teardrop-options">
        <div className="layout-field">
          <span>Net</span>
          <Select
            {...selectProps}
            label="Teardrop net"
            triggerClassName="teardrop-net"
            value={netId ?? ''}
            options={nets}
            displayValue={
              netId && (
                <bdi className="select-value" title={scope}>
                  {scope}
                </bdi>
              )
            }
            onChange={(value) => onNetChange(value || undefined)}
          />
        </div>
        {existing && (
          <div className="layout-field">
            <span>Action</span>
            <Select
              {...selectProps}
              label="Teardrop action"
              value={action}
              options={[
                { value: 'replace', label: 'Replace' },
                { value: 'remove', label: 'Remove' },
              ]}
              onChange={(value) => {
                reset();
                setRemove(value === 'remove');
              }}
            />
          </div>
        )}
        {!remove && (
          <>
            <div className="layout-field">
              <span>Type</span>
              <Select
                {...selectProps}
                label="Teardrop connections"
                popupClassName="teardrop-choice-menu"
                value={connection.value}
                options={connectionOptions}
                onChange={(value) => {
                  reset();
                  setConnection(connectionOptions.find((option) => option.value === value)!);
                }}
              />
            </div>
            <label className="layout-field">
              <span>Max length</span>
              <QuantityInput
                aria-label="Max length (mm)"
                unit="mm"
                value={maxLength}
                disabled={disabled}
                onValueChange={(text) => {
                  reset();
                  setLength(text);
                }}
              />
            </label>
            <div className="layout-field">
              <span>Shape</span>
              <Select
                {...selectProps}
                label="Teardrop shape"
                popupClassName="teardrop-choice-menu"
                value={shape}
                options={shapes}
                fitLabels={shapeLabels}
                onChange={(value) => {
                  if (value === shape) return;
                  reset();
                  setCurved(value === 'curved');
                }}
              />
            </div>
          </>
        )}
      </div>
      {partial && !unavailable && (
        <label className="teardrop-option">
          <input
            type="checkbox"
            checked={consent}
            disabled={disabled}
            onChange={(event) => setConsent(event.target.checked)}
          />
          Skip {partial.blocked} blocked connections and apply {partial.created} teardrops
        </label>
      )}
      {issue && (
        <div className="layout-field-issue" role="alert">
          {issue}
          {error && !disabled && !remove && saved && !useDefaults && (
            <button
              type="button"
              className="dialog-button secondary"
              onClick={() => {
                reset();
                setUseDefaults(true);
                setLength(undefined);
                setCurved(undefined);
              }}
            >
              Use defaults
            </button>
          )}
        </div>
      )}
    </LayoutToolSheet>
  );
}
