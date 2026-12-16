import { useMemo } from 'react';
import type { PCB } from '@/lib/pcb';
import type { createPCBPresentationAnalysis } from './pcbPresentationAnalysis';
import NetVisibilityPanel from './NetVisibilityPanel';
import { TagRouteKey } from './TagRouteKey';
import type { AssemblyRoutes } from './useAssemblyRoutes';

export default function ModelNetList({
  board,
  analysis,
  routes: { whole, paths, selectNet, hiddenNets, setHiddenNets },
  search,
  onSearch,
  rendering,
}: {
  board: PCB;
  analysis: ReturnType<typeof createPCBPresentationAnalysis>;
  routes: AssemblyRoutes;
  search: string;
  onSearch: (value: string) => void;
  rendering: boolean;
}) {
  // Compute board-wide airwire counts only while Nets is open. The highlighted
  // connections can cover a subset of the board and cannot supply these counts.
  const { edges, error } = useMemo(() => {
    try {
      return { edges: analysis.connectivity(board).edges, error: '' };
    } catch (e) {
      return { edges: [], error: (e as Error).message };
    }
  }, [board, analysis]);
  const selected = whole && board.nets.find((n) => n.id === whole.netId);
  const result = paths?.nets[0];
  return (
    <div className="model-net-list" data-edit-action>
      <NetVisibilityPanel
        side="pcb"
        nets={board.nets}
        netEdges={edges}
        netSearch={search}
        onNetSearchChange={onSearch}
        highlightNets={new Set(whole ? [whole.netId] : [])}
        onSelectNet={selectNet}
        hiddenNets={hiddenNets}
        onHiddenNetsChange={setHiddenNets}
        connectivityError={error}
        rendering={rendering}
      />
      {selected && !rendering && (
        <section className="layout-tag-summary" aria-label="Net connections">
          <div className="model-net-result">
            <strong title={selected.name}>{selected.name}</strong>
            {result && (
              <span>
                {result.error ? '—' : result.copper.length} copper{' '}
                {result.copper.length === 1 ? 'path' : 'paths'} · {result.airwires.length}{' '}
                {result.airwires.length === 1 ? 'airwire' : 'airwires'}
              </span>
            )}
          </div>
          {paths ? <TagRouteKey paths={paths} /> : <span role="status">Tracing connections…</span>}
          {result?.error && <p role="alert">{result.error}</p>}
          {paths?.warnings.map((warning, i) => (
            <p role="alert" key={i}>
              {warning}
            </p>
          ))}
        </section>
      )}
    </div>
  );
}
