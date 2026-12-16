import { createContext, useContext, useMemo, useState, type ReactNode } from 'react';
import type { CopperLayer } from '@/lib/pcb';
import { pcbCopperLayers } from '@/lib/pcb-layer-stack';
import type { PCBTagPaths } from '@/lib/pcb-tag-paths';
import type { TagConnection } from './LayoutTagAnalysis';
import { guardButtonActivation } from './button-activation';

function useTagDisplay() {
  const [layer, setLayer] = useState<CopperLayer>();
  return useMemo(() => ({ layer, setLayer }), [layer]);
}
const Layers = createContext<ReturnType<typeof useTagDisplay> | null>(null);
export function TagLayerProvider({ children }: { children: ReactNode }) {
  const state = useTagDisplay();
  return <Layers.Provider value={state}>{children}</Layers.Provider>;
}
export const useTagLayer = () => useContext(Layers)?.layer;

export function TagRouteKey({ paths, focus }: { paths: PCBTagPaths; focus?: TagConnection }) {
  const state = useContext(Layers);
  const layers = new Set<CopperLayer>();
  let vias = false,
    airwire = false;
  let copper: string | undefined;
  for (const net of paths.nets) {
    airwire ||= net.airwires.some((w) => !focus || focus === w);
    for (const pair of net.copper) {
      if (focus && focus !== pair) continue;
      vias ||= pair.vias.length > 0;
      if (pair.steps.length) copper = net.color ?? 'currentColor';
      for (const step of pair.steps) layers.add(step.layer);
    }
  }
  if (!layers.size && !airwire) return null;
  const ordered = pcbCopperLayers.filter((layer) => layers.has(layer));
  return (
    <div className="layout-tag-key" role="group" aria-label="Connection layers">
      {ordered.map((layer) => {
        if (!state || layers.size === 1) return <span key={layer}>{layer}</span>;
        const active = state.layer === layer;
        return (
          <button
            type="button"
            key={layer}
            aria-pressed={active}
            title={active ? 'Show all route layers' : 'Emphasize ' + layer}
            onKeyDown={guardButtonActivation}
            onClick={() => state.setLayer(active ? undefined : layer)}
          >
            {layer}
          </button>
        );
      })}
      {copper && (
        <span>
          <i style={{ backgroundColor: copper }} />
          Copper
        </span>
      )}
      {vias && (
        <span>
          <i className="tag-via-key" />
          Via
        </span>
      )}
      {airwire && (
        <span>
          <i className="tag-wire-key" />
          Airwire
        </span>
      )}
    </div>
  );
}
