import { useRef } from 'react';
import { Eraser, Eye, EyeOff } from 'lucide-react';
import { guardButtonActivation } from '../button-activation';
import { focusHighlightedCanvas } from '../drawing/highlight-view';
import NetDeletion from './NetDeletion';
import SearchField from '../SearchField';

export default function NetVisibilityPanel({
  side,
  nets,
  netEdges,
  netSearch,
  onNetSearchChange,
  highlightNets,
  onSelectNet,
  hiddenNets,
  onHiddenNetsChange,
  connectivityError,
  rendering,
}: {
  side: 'schematic' | 'pcb';
  nets: readonly { id: string; name: string }[];
  netSearch: string;
  onNetSearchChange: (value: string) => void;
  highlightNets: ReadonlySet<string>;
  onSelectNet: (id?: string) => void;
  connectivityError?: string;
  rendering?: boolean;
  netEdges?: readonly { netId: string }[];
  hiddenNets: ReadonlySet<string>;
  onHiddenNetsChange: (nets: Set<string>) => void;
}) {
  const netSearchInput = useRef<HTMLInputElement>(null);
  const rows = useRef<HTMLDivElement>(null);
  const netCounts = new Map<string, number>();
  for (const edge of netEdges ?? [])
    netCounts.set(edge.netId, (netCounts.get(edge.netId) ?? 0) + 1);
  const query = netSearch.trim().toLowerCase();
  const matchingNets = nets.filter((net) => net.name.toLowerCase().includes(query));
  return (
    <div className="layout-net-panel" role="group" aria-label="Net visibility" data-edit-action>
      <div className="layout-net-controls">
        <div className="layout-net-search-row">
          <SearchField
            className="layout-net-search-field"
            inputRef={netSearchInput}
            aria-label="Search nets"
            clearLabel="Clear net search"
            placeholder="Search nets"
            value={netSearch}
            onChange={onNetSearchChange}
          />
          {highlightNets.size > 0 && (
            <button
              type="button"
              className="layout-net-clear-highlight"
              aria-label="Clear net highlight"
              title="Clear net highlight"
              onKeyDown={guardButtonActivation}
              onClick={(event) => {
                const returnFocus =
                  event.detail === 0 && document.activeElement === event.currentTarget;
                onSelectNet();
                if (returnFocus) netSearchInput.current?.focus({ preventScroll: true });
              }}
            >
              <Eraser size={17} aria-hidden />
            </button>
          )}
        </div>
        <NetDeletion rows={rows} side={side} />
      </div>
      <div ref={rows} tabIndex={-1}>
        {matchingNets.map((net) => (
          <div
            className="layout-net-row editor-visibility-row"
            key={net.id}
            data-net-name={net.name}
            data-active={highlightNets.has(net.id)}
          >
            <button
              type="button"
              className="layout-net-name editor-visibility-name"
              aria-label={`Highlight ${net.name}`}
              title={rendering ? net.name + ' · Turn off Render to see net highlights.' : net.name}
              onKeyDown={guardButtonActivation}
              aria-pressed={highlightNets.has(net.id)}
              onClick={(event) => {
                const pressed = highlightNets.has(net.id);
                onSelectNet(pressed ? undefined : net.id);
                if (!pressed && !rendering && event.detail)
                  focusHighlightedCanvas(event.currentTarget);
              }}
            >
              <span>{net.name}</span>
              {!!netCounts.get(net.id) && (
                <small className="layout-net-count">{netCounts.get(net.id)}</small>
              )}
            </button>
            <label
              className="editor-visibility-toggle"
              aria-description={hiddenNets.has(net.id) ? `Show ${net.name}` : `Hide ${net.name}`}
            >
              {hiddenNets.has(net.id) ? (
                <EyeOff size={15} aria-hidden />
              ) : (
                <Eye size={15} aria-hidden />
              )}
              <input
                type="checkbox"
                onKeyDown={guardButtonActivation}
                aria-label={`Show ${netEdges ? 'airwires' : 'connections'} for ${net.name}`}
                checked={!hiddenNets.has(net.id)}
                onChange={(event) => {
                  const next = new Set(hiddenNets);
                  if (event.target.checked) next.delete(net.id);
                  else next.add(net.id);
                  onHiddenNetsChange(next);
                }}
              />
            </label>
          </div>
        ))}
      </div>
      {!nets.length && !connectivityError && (
        <p className="layout-sidebar-empty">
          {netEdges ? 'No nets in this board.' : 'No nets in this schematic.'}
        </p>
      )}
      {!!nets.length && !matchingNets.length && (
        <p className="layout-sidebar-empty">No matching nets.</p>
      )}
      {connectivityError && <p role="alert">{connectivityError}</p>}
    </div>
  );
}
