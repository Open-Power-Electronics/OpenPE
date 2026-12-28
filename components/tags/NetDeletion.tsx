import { useEffect, useRef, useState, type RefObject } from 'react';
import { Trash2 } from 'lucide-react';
import type { NetDeletionSummary, NetTarget } from '@/lib/project/net-delete';
import CanvasContextMenu from '../CanvasContextMenu';
import { useVisualizationEditing } from './TagColorEditor';
import { guardButtonActivation } from '../button-activation';

function counts(items: Record<string, number>) {
  return Object.entries(items)
    .filter(([, count]) => count)
    .map(([label, count]) => count + ' ' + label + (count === 1 ? '' : 's'))
    .join(', ');
}

function Review({ summary: s }: { summary: NetDeletionSummary }) {
  return (
    <>
      {s.schematic && (
        <p>
          <strong>Schematic · {s.schematic}</strong>
          {counts({
            wire: s.wires,
            label: s.labels,
            'power symbol': s.powerLabels,
            junction: s.junctions,
          })}
          {s.sheets > 1 && ' across ' + s.sheets + ' sheets'}
        </p>
      )}
      {s.pcb && (
        <p>
          <strong>PCB · {s.pcb}</strong>
          {counts({
            track: s.tracks,
            via: s.vias,
            'copper zone': s.zones,
            'pad connection': s.pads,
          }) || 'Unused net'}
        </p>
      )}
    </>
  );
}

/** One delegated menu for the entire list, including virtual keyboard activation. */
export default function NetDeletion({
  rows,
  side,
}: {
  rows: RefObject<HTMLDivElement | null>;
  side: NetTarget['side'];
}) {
  const editing = useVisualizationEditing();
  const [name, setName] = useState<string>();
  const [review, setReview] = useState<{ target: NetTarget; revision: number }>();
  const [summary, setSummary] = useState<NetDeletionSummary>();
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const cancel = useRef<HTMLButtonElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const host = editing?.host;
  const stale = review && editing?.revision !== review.revision;
  const disabled = !editing || editing.disabled;
  useEffect(() => {
    if (!review || !host || stale || disabled) return;
    const request = new AbortController();
    cancel.current?.focus({ preventScroll: true });
    void host
      .query('project.net.delete.preview', review.target, {
        expectedRevision: String(review.revision),
        signal: request.signal,
      })
      .then(
        (result) => {
          if (!request.signal.aborted) setSummary(result as NetDeletionSummary);
        },
        (reason: Error) => {
          if (!request.signal.aborted) setError(reason.message);
        },
      );
    return () => request.abort();
  }, [review, host, stale, disabled]);

  function close() {
    setReview(undefined);
    setSummary(undefined);
    setError('');
    opener.current?.focus({ preventScroll: true });
  }
  async function remove() {
    if (!review || !summary || !editing || disabled || stale || saving || error) return;
    const block = editing.netDeleteBlock?.();
    if (block) return setError(block);
    setSaving(true);
    try {
      await editing.host.execute('project.net.delete', review.target, {
        expectedRevision: String(review.revision),
      });
      close();
    } catch (reason) {
      setError((reason as Error).message);
    } finally {
      setSaving(false);
    }
  }
  if (!editing) return null;
  if (!review)
    return (
      <>
        <CanvasContextMenu
          target={rows}
          active={!disabled}
          identity={editing.revision}
          label="Net actions"
          onOpen={(target) => {
            const row =
              target instanceof Element ? target.closest<HTMLElement>('[data-net-name]') : null;
            opener.current = row?.querySelector('button') ?? null;
            setName(row?.dataset.netName);
            setError('');
          }}
          onDismiss={() => setName(undefined)}
          onError={setError}
          actions={
            name
              ? [
                  {
                    id: 'delete-net',
                    group: 'remove',
                    icon: Trash2,
                    label: 'Delete net',
                    description: 'Review connections for “' + name + '” in the schematic and PCB.',
                    destructive: true,
                    run: () => {
                      const block = editing.netDeleteBlock?.();
                      if (block) return setError(block);
                      setReview({ target: { side, name }, revision: editing.revision });
                    },
                  },
                ]
              : []
          }
        />
        {error && (
          <p role="alert" className="dialog-error">
            {error}
          </p>
        )}
      </>
    );
  const warning = stale ? 'The project changed. Cancel and review this net again.' : error;
  return (
    <section
      className="net-delete-review"
      aria-label="Review net deletion"
      onKeyDown={(event) => {
        guardButtonActivation(event);
        if (event.defaultPrevented || event.key !== 'Escape' || event.repeat || saving) return;
        event.preventDefault();
        event.stopPropagation();
        close();
      }}
      onKeyUp={guardButtonActivation}
    >
      <strong>Delete “{review.target.name}”?</strong>
      {warning ? (
        <p role="alert" className="dialog-error">
          {warning}
        </p>
      ) : summary ? (
        <Review summary={summary} />
      ) : (
        <p role="status">Checking connections…</p>
      )}
      <div>
        <button type="button" ref={cancel} disabled={saving} onClick={close}>
          Cancel
        </button>
        <button
          type="button"
          disabled={!summary || !!warning || disabled || saving}
          onClick={remove}
        >
          Delete
        </button>
      </div>
    </section>
  );
}
