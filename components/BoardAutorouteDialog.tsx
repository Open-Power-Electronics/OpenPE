'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import type { PCB, CopperLayer } from '@/lib/pcb';
import type { Point } from '@/lib/circuit';
import type { AdRules } from '@/lib/altium-rules';
import type { PCBFillRuleContext } from '@/lib/pcb-clearance-sources';
import type { PCBDesignRuleThresholds } from '@/lib/design-rule-checks';
import type { BoardRouteResult, RoutingProgress, WholeBoardInput } from '@/lib/board-autoroute';
import { padPosition } from '@/lib/pcb-layout';
import { graphicVertices } from '@/lib/pcb-polygons';
import Dialog from './Dialog';
import FooterAction from './FooterAction';
import Select from './Select';
import type { RouterReply } from './boardAutoroute.worker';
import styles from './BoardAutorouteDialog.module.css';

type Props = {
  board: PCB;
  ad?: AdRules;
  fill?: PCBFillRuleContext;
  thresholds?: PCBDesignRuleThresholds;
  layer: CopperLayer;
  onApply: (board: PCB) => boolean | Promise<boolean>;
  onClose: () => void;
  getRevision?: () => number;
};
const path = (points: Point[]) =>
  points.map(({ x, y }, i) => `${i ? 'L' : 'M'}${x} ${y}`).join(' ');
function Preview({ board, result }: { board: PCB; result: BoardRouteResult }) {
  const picture = useMemo(() => {
    const outlines = board.graphics
      .filter((g) => g.layer === 'Edge.Cuts')
      .map((g) => graphicVertices(g));
    const pads = board.footprints.flatMap((f) => f.pads.map((p) => padPosition(f, p)));
    const added = result.tracks,
      points = [...pads, ...outlines.flat(), ...added.flatMap((t) => [t.start, t.end])];
    let x0 = Infinity,
      y0 = Infinity,
      x1 = -Infinity,
      y1 = -Infinity;
    for (const p of points) {
      x0 = Math.min(x0, p.x);
      x1 = Math.max(x1, p.x);
      y0 = Math.min(y0, p.y);
      y1 = Math.max(y1, p.y);
    }
    if (!points.length) return null;
    const scale = Math.max(1, x1 - x0, y1 - y0) / 360;
    return {
      pads,
      outlines,
      added,
      scale,
      view: [x0 - 10 * scale, y0 - 10 * scale, x1 - x0 + 20 * scale, y1 - y0 + 20 * scale].join(
        ' ',
      ),
    };
  }, [board, result]);
  if (!picture) return null;
  const { outlines, pads, scale, added, view } = picture;
  return (
    <svg
      className={styles.preview}
      role="img"
      aria-label="Proposed tracks and vias"
      viewBox={view}
      fill="none"
      strokeLinecap="round"
    >
      <path d={outlines.map(path).join(' ')} stroke="currentColor" strokeWidth={scale} />
      <path
        d={board.tracks.map((t) => path([t.start, t.end])).join(' ')}
        stroke="currentColor"
        opacity=".25"
        strokeWidth={scale}
      />
      {pads.map((p, i) => (
        <circle key={i} cx={p.x} cy={p.y} r={1.65 * scale} fill="currentColor" opacity=".6" />
      ))}
      {added.map((t) => (
        <path
          key={t.id}
          d={path([t.start, t.end])}
          stroke={t.layer === 'F.Cu' ? '#d6493e' : t.layer === 'B.Cu' ? '#3674c4' : '#8d63c7'}
          strokeWidth={Math.max(scale * 1.45, t.width)}
        />
      ))}
      {result.vias.map((v) => (
        <circle
          key={v.id}
          cx={v.x}
          cy={v.y}
          r={Math.max(v.diameter / 2, scale * 2.5)}
          stroke="currentColor"
          fill="var(--surface)"
          strokeWidth={scale}
        />
      ))}
    </svg>
  );
}
export default function BoardAutorouteDialog({
  board,
  ad,
  fill,
  thresholds,
  layer,
  onApply,
  onClose,
  getRevision,
}: Props) {
  const [basis] = useState(() => ({ board, ad, fill, revision: getRevision?.() }));
  const [vias, setVias] = useState(true);
  const [preferred, setPreferred] = useState(layer);
  const [result, setResult] = useState<BoardRouteResult>();
  const [progress, setProgress] = useState<RoutingProgress>();
  const [error, setError] = useState('');
  const [partial, setPartial] = useState(false);
  const [applying, setApplying] = useState(false);
  const worker = useRef<Worker | null>(null);
  const stale = basis.board !== board || basis.ad !== ad || basis.revision !== getRevision?.();
  const blocks = ad?.doc.routingBlocks ?? [];
  function stop() {
    worker.current?.terminate();
    worker.current = null;
    setProgress(undefined);
  }
  useEffect(
    () => () => {
      worker.current?.terminate();
      worker.current = null;
    },
    [],
  );
  useEffect(() => {
    if (stale) {
      stop();
      setResult(undefined);
    }
  }, [stale]);
  function clear() {
    setError('');
    setResult(undefined);
    setPartial(false);
  }
  function run() {
    if (stale || applying || worker.current || blocks.length) return;
    clear();
    setProgress({ done: 0, total: 0, net: '' });
    try {
      const job = new Worker(new URL('./boardAutoroute.worker.ts', import.meta.url), {
        type: 'module',
      });
      worker.current = job;
      job.onmessage = ({ data }: MessageEvent<RouterReply>) => {
        if (worker.current !== job) return;
        if ('progress' in data) {
          setProgress(data.progress);
          return;
        }
        stop();
        if ('result' in data) setResult(data.result);
        else setError(data.error);
      };
      job.onerror = (e) => {
        if (worker.current === job) {
          stop();
          setError(e.message || 'The routing worker stopped.');
        }
      };
      const request: WholeBoardInput = {
        board,
        profile: ad?.doc,
        preferred,
        allowVias: vias,
        fill,
        thresholds,
      };
      job.postMessage(request);
    } catch (e) {
      stop();
      setError((e as Error).message);
    }
  }
  const canApply =
    !!result?.connected && !stale && !applying && !progress && (!result.remaining || partial);
  async function apply() {
    if (!canApply || !result || basis.board !== board || basis.revision !== getRevision?.()) return;
    setApplying(true);
    try {
      const next = {
        ...board,
        tracks: [...board.tracks, ...result.tracks],
        vias: [...board.vias, ...result.vias],
      };
      if (await onApply(next)) onClose();
      else setError('The edit was rejected. Check the current project and pending edits.');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setApplying(false);
    }
  }
  return (
    <Dialog
      title="Auto route board"
      compact
      wide
      busy={applying}
      onClose={() => {
        stop();
        onClose();
      }}
      footer={
        <div className="dialog-footer-actions">
          <FooterAction
            label={progress ? 'Stop' : 'Cancel'}
            variant="secondary"
            disabled={applying}
            onClick={() => {
              if (progress) stop();
              else onClose();
            }}
          />
          <FooterAction
            label={result ? 'Plan again' : 'Plan routes'}
            variant="secondary"
            disabled={!!progress || applying || stale || !!blocks.length}
            onClick={run}
          />
          <FooterAction
            label={result?.remaining ? 'Apply partial routing' : 'Apply routes'}
            disabled={!canApply}
            onClick={() => void apply()}
          />
        </div>
      }
    >
      <div className={styles.body}>
        <p>
          Route open pad groups using {ad ? 'the imported AD rules' : 'project clearances'}.
          Existing tracks, vias and locked objects stay in place.
        </p>
        <div className={styles.controls}>
          <label>
            Preferred layer
            <Select
              label="Preferred layer"
              value={preferred}
              options={board.layers.map((l) => ({ value: l, label: l }))}
              disabled={!!progress || applying}
              onChange={(v) => {
                clear();
                setPreferred(v as CopperLayer);
              }}
            />
          </label>
          <label>
            <input
              type="checkbox"
              checked={vias}
              disabled={!!progress || applying}
              onChange={(e) => {
                clear();
                setVias(e.target.checked);
              }}
            />{' '}
            Allow through vias
          </label>
        </div>
        {blocks.length > 0 && (
          <p role="alert">
            Automatic routing is blocked by unsupported constraints.{' '}
            {blocks.slice(0, 4).join(' · ')}
          </p>
        )}
        {progress && (
          <div role="status">
            <progress max={progress.total || 1} value={progress.done} />
            {progress.net
              ? ` ${progress.done} / ${progress.total} · ${progress.net}`
              : ' Checking connectivity and clearances…'}
          </div>
        )}
        {result && !stale && (
          <>
            <div role="status" className={styles.summary}>
              <strong>
                {result.initial
                  ? `${result.connected} / ${result.initial} connections routed`
                  : 'No open connections'}
              </strong>
              <span>
                {result.tracks.length} segments · {result.vias.length} vias ·{' '}
                {result.length.toFixed(2)} mm
              </span>
            </div>
            {result.connected > 0 && (
              <>
                <Preview board={board} result={result} />
                <p>
                  New tracks · front red, back blue, inner purple. Review the result and run DRC
                  after applying.
                </p>
              </>
            )}
            {result.notes.map((note) => (
              <p key={note}>{note}</p>
            ))}
            {result.remaining > 0 && (
              <div className={styles.remaining}>
                <strong>{result.remaining} unresolved</strong>
                {result.skipped.slice(0, 100).map(({ name, reason }, i) => (
                  <p key={i}>
                    {name} · {reason}
                  </p>
                ))}
                {result.skipped.length > 100 && (
                  <p>Showing the first 100. See the remaining airwires in Layout.</p>
                )}
              </div>
            )}
            {result.remaining > 0 && result.connected > 0 && (
              <label>
                <input
                  type="checkbox"
                  checked={partial}
                  onChange={(e) => setPartial(e.target.checked)}
                />{' '}
                I accept the remaining open connections
              </label>
            )}
          </>
        )}
        {(stale || error) && (
          <p role="alert">
            {stale ? 'The project changed. Close this plan and start again.' : error}
          </p>
        )}
      </div>
    </Dialog>
  );
}
