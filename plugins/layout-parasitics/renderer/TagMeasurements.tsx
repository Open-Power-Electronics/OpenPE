import { useEffect, useMemo, useState } from 'react';
import type { CapabilityHost } from '@/api/capabilities';
import type { Circuit } from '@/lib/circuit';
import type { PCB } from '@/lib/pcb/board';
import type { PCBTagPaths } from '@/lib/pcb/tag-paths';
import { useLayoutTagAnalysis, type TagConnection } from '@/components/layout/LayoutTagAnalysis';
import LoadingSignal from '@/components/LoadingSignal';
import { TagRouteKey } from '@/components/tags/TagRouteKey';
import { reversedTagReferences } from '@/components/tags/tag-route-direction';
import Select from '@/components/Select';
import type { ParasiticsTerminalResult } from '../domain/measurement';
import { padLabel } from '../domain/terminal-labels';

type Result = { measurement: ParasiticsTerminalResult } | { error: string };
type Settings = {
  copperThicknessMm: number;
  viaPlatingMm: number;
  frequencyHz: number;
  meshPitchMm?: number;
};
type Batch = {
  host: CapabilityHost;
  board: PCB;
  revision: number;
  settings: Settings;
  paths?: PCBTagPaths;
  enabled: boolean;
  retry: number;
};

// Each query uses the same two-terminal capability and revision gates as
// manual picking. Yield between queries so switching tabs cancels the queue.
export function useTagMeasurements({
  host,
  board,
  revision,
  paths,
  settings,
  enabled,
  retry,
}: Batch) {
  const request = useMemo(() => {
    if (!enabled || !paths) return;
    const pairs = paths.nets.flatMap((n) => (n.error ? [] : n.copper));
    return { host, board, revision, settings, pairs };
  }, [enabled, paths, host, board, revision, settings, retry]);
  const [results, setResults] = useState<{
    request: typeof request;
    values: Map<TagConnection, Result>;
  }>();
  useEffect(() => {
    if (!request) {
      setResults(undefined);
      return;
    }
    const controller = new AbortController();
    const { signal } = controller;
    const values = new Map<TagConnection, Result>();
    void (async () => {
      for (const pair of request.pairs) {
        await new Promise((resolve) => setTimeout(resolve, 0));
        if (signal.aborted) return;
        try {
          const measurement = (await request.host.query(
            'parasitics.measure',
            {
              boardId: request.board.id,
              startId: pair.startPadId,
              endId: pair.endPadId,
              ...request.settings,
            },
            { signal, expectedRevision: String(request.revision) },
          )) as ParasiticsTerminalResult;
          values.set(pair, { measurement });
        } catch (error) {
          values.set(pair, {
            error: error instanceof Error ? error.message : 'Could not measure this route.',
          });
        }
        if (signal.aborted) return;
        setResults({ request, values: new Map(values) });
      }
    })();
    return () => controller.abort();
  }, [request]);
  const values = request && results?.request === request ? results.values : undefined;
  const pending = !!request && (values?.size ?? 0) < request.pairs.length;
  const failed = !!values && Array.from(values.values()).some((value) => 'error' in value);
  return { values, pending, failed };
}

const swatch = (color: string) => (
  <span className="layout-tag-swatch" aria-hidden style={{ backgroundColor: color }} />
);

export function TagSelection({
  disabled,
  canSelect,
}: {
  disabled: boolean;
  canSelect: () => boolean;
}) {
  const analysis = useLayoutTagAnalysis();
  const options =
    analysis?.tags.map(({ id, name, color }) => ({
      value: id,
      label: name,
      icon: swatch(color),
    })) ?? [];
  const selected = analysis?.selected;
  return (
    <label className="layout-field">
      <span>Tag</span>
      <Select
        label="Component tag"
        value={selected?.id ?? ''}
        options={options}
        icon={selected && swatch(selected.color)}
        placeholder="Select a tag"
        popupMatchWidth="content"
        disabled={!options.length || disabled}
        onBeforeOpen={canSelect}
        onChange={(id) => {
          if (canSelect()) analysis?.select(id);
        }}
      />
    </label>
  );
}

const format = new Intl.NumberFormat('en', { maximumSignificantDigits: 4 });
export function TagResults({
  board,
  schematic,
  batch,
  disabled,
  canSelect,
}: {
  board: PCB;
  schematic: Pick<Circuit, 'parts'>;
  batch: ReturnType<typeof useTagMeasurements>;
  disabled: boolean;
  canSelect: () => boolean;
}) {
  const analysis = useLayoutTagAnalysis();
  const reversed = useMemo(
    () => reversedTagReferences(board, analysis?.paths),
    [board, analysis?.paths],
  );
  const labels = useMemo(() => {
    const refs = new Map(schematic.parts.map((p) => [p.id, p.ref]));
    const names = new Map<string, string>();
    for (const f of board.footprints) {
      const ref = (f.symbolId ? refs.get(f.symbolId) : undefined) ?? f.reference ?? f.libraryId;
      for (const p of f.pads) names.set(p.id, padLabel(ref, p.number));
    }
    return names;
  }, [board, schematic.parts]);
  if (!analysis?.selected) return null;
  const { paths, focus, setFocus } = analysis;
  const pending = !paths || batch.pending;
  const rows = paths?.nets.flatMap((n) =>
    [...(n.error ? [] : n.copper), ...n.airwires].map((pair) => ({ name: n.name, pair })),
  );
  const errors = paths && [
    ...paths.warnings,
    ...paths.nets.flatMap((n) => (n.error ? [n.name + ' · ' + n.error] : [])),
  ];
  const focused = focus && batch.values?.get(focus);
  return (
    <section className="layout-property-section" aria-label="Results" aria-busy={pending}>
      <div className="layout-property-section-title">
        <h3>Results</h3>
        {pending && (
          <span role="status" aria-label="Calculating…">
            <LoadingSignal />
          </span>
        )}
      </div>
      {paths && <TagRouteKey paths={paths} focus={focus} />}
      {errors?.map((message, i) => (
        <p key={i} role="alert" className="dialog-error">
          {message}
        </p>
      ))}
      {rows && !rows.length && !errors?.length && (
        <p className="layout-parasitics-padless">No shared PCB nets between tagged components.</p>
      )}
      {!!rows?.length && (
        <table
          className="layout-parasitics-branch-values layout-tag-measurements"
          aria-label="Tagged routes"
        >
          <thead>
            <tr>
              <th>Net / Pads</th>
              <th>R (mΩ)</th>
              <th>L (nH)</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ name, pair }) => {
              const start = labels.get(pair.startPadId);
              const end = labels.get(pair.endPadId);
              const label = !('steps' in pair)
                ? start + ' – ' + end
                : !reversed.has(pair)
                  ? start + ' to ' + end
                  : end + ' to ' + start;
              const value = batch.values?.get(pair);
              const pressed = focus === pair;
              return (
                <tr key={JSON.stringify([pair.startPadId, pair.endPadId])} data-active={pressed}>
                  <th scope="row">
                    <button
                      type="button"
                      disabled={disabled}
                      aria-pressed={pressed}
                      aria-label={name + ' ' + label}
                      onClick={() => {
                        if (canSelect()) setFocus(pressed ? undefined : pair);
                      }}
                    >
                      {name}
                      <span className="layout-parasitics-branch-label">{label}</span>
                    </button>
                  </th>
                  {!('steps' in pair) ? (
                    <td colSpan={2}>Airwire</td>
                  ) : value && 'measurement' in value ? (
                    <>
                      <td>{format.format(value.measurement.shortestResistanceOhm * 1e3)}</td>
                      <td>{format.format(value.measurement.routeSelfInductanceNh)}</td>
                    </>
                  ) : value ? (
                    <td colSpan={2} className="dialog-error" role="alert">
                      {value.error}
                    </td>
                  ) : (
                    <td colSpan={2}>{pending ? '…' : '—'}</td>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
      {focused && 'measurement' in focused && (
        <dl className="layout-parasitics-readout">
          <div>
            <dt>Equivalent resistance</dt>
            <dd>{format.format(focused.measurement.equivalentResistanceOhm * 1e3)} mΩ</dd>
          </div>
          <div>
            <dt>Equivalent partial inductance</dt>
            <dd>{format.format(focused.measurement.equivalentInductanceNh)} nH</dd>
          </div>
          {focused.measurement.meshPitchMm !== undefined && (
            <div>
              <dt>Mesh pitch</dt>
              <dd>{format.format(focused.measurement.meshPitchMm)} mm</dd>
            </div>
          )}
          <div>
            <dt>Route length</dt>
            <dd>{format.format(focused.measurement.shortestLengthMm)} mm</dd>
          </div>
        </dl>
      )}
    </section>
  );
}
