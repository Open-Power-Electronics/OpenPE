import { useMemo } from 'react';
import type { PCB } from '@/lib/pcb/board';
import type { createPCBPresentationAnalysis } from '../layout/pcb-presentation-analysis';
import NetVisibilityPanel from '../tags/NetVisibilityPanel';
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
  const trace = whole && !rendering ? paths : undefined;
  const messages = [error, trace?.nets[0]?.error, ...(trace?.warnings ?? [])];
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
        connectivityError={messages.filter(Boolean).join(' ')}
        rendering={rendering}
      />
    </div>
  );
}
