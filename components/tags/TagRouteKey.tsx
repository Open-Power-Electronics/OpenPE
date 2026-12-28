import { createContext, useContext, useMemo, useState, type ReactNode } from 'react';
import type { CopperLayer } from '@/lib/pcb/board';
import { pcbLayerColor } from '@/lib/pcb/display';
import { pcbCopperLayers } from '@/lib/pcb/layer-stack';
import type { PCBTagPaths } from '@/lib/pcb/tag-paths';
import type { TagConnection } from '../layout/LayoutTagAnalysis';
import { guardButtonActivation } from '../button-activation';

function useTagDisplay() {
  // Keep layer emphasis local to the measured paths without retaining old contours.
  const [choice, setChoice] = useState<WeakMap<PCBTagPaths, CopperLayer>>();
  return useMemo(() => ({ choice, setChoice }), [choice]);
}
const Layers = createContext<ReturnType<typeof useTagDisplay> | null>(null);
export function TagLayerProvider({ children }: { children: ReactNode }) {
  const state = useTagDisplay();
  return <Layers.Provider value={state}>{children}</Layers.Provider>;
}
export function useTagLayer(paths?: PCBTagPaths) {
  const state = useContext(Layers);
  return paths && state?.choice?.get(paths);
}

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
        const swatch = <i aria-hidden style={{ backgroundColor: pcbLayerColor(layer) }} />;
        if (!state || layers.size === 1)
          return (
            <span key={layer}>
              {swatch}
              {layer}
            </span>
          );
        const active = state.choice?.get(paths) === layer;
        return (
          <button
            type="button"
            key={layer}
            aria-pressed={active}
            title={active ? 'Show all route layers' : 'Emphasize ' + layer}
            onKeyDown={guardButtonActivation}
            onClick={() => state.setChoice(active ? undefined : new WeakMap([[paths, layer]]))}
          >
            {swatch}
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
