import { useEffect, useMemo, useState } from 'react';
import type { PCB } from '@/lib/pcb/board';
import type { Polygon } from '@/lib/pcb/polygons';
import type { PCBNetFocus, PCBRouteGroup, PCBTagPaths } from '@/lib/pcb/tag-paths';
import { isOwnedPCB } from '@/lib/project/immutable';
import { useLayoutTagPaths } from '../layout/LayoutTagAnalysis';
import { useNetHighlight, useTagColors, useTagHighlight } from '../tags/TagVisualization';

// Returning from a net to the same tag should not copy the full board into
// another worker. Keys use the net ID or ordered tag members and color, scoped to this
// mounted view and the exact internally owned board. Never retain failures.
function useAssemblyPaths(board: PCB, active: boolean, group?: PCBRouteGroup) {
  const recent = useMemo(
    () => (isOwnedPCB(board) ? new Map<string, PCBTagPaths>() : undefined),
    [board],
  );
  const key = useMemo(
    () => (active && recent && group ? JSON.stringify(group) : undefined),
    [active, recent, group],
  );
  const cached = key ? recent?.get(key) : undefined;
  const paths = useLayoutTagPaths(active && !cached ? board : undefined, group);
  useEffect(() => {
    if (!recent || !key || !paths || paths.warnings.length || key.length > 65536) return;
    let remaining = 8192;
    const fills = new Set<Polygon>();
    for (const net of paths.nets) {
      if (net.error) return;
      remaining -= 1 + net.airwires.length;
      for (const pair of net.copper) {
        remaining -= 1 + pair.steps.length;
        for (const { plane } of pair.steps) {
          if (!plane || fills.has(plane)) continue;
          fills.add(plane);
          remaining -= plane.outer.length;
          for (const hole of plane.holes) remaining -= hole.length;
        }
      }
      if (remaining < 0) return;
    }
    recent.set(key, paths);
    if (recent.size > 6) recent.delete(recent.keys().next().value!);
  }, [recent, key, paths]);
  return cached ?? paths;
}

export function useAssemblyRoutes(board: PCB, active: boolean, readOnly: boolean) {
  const tag = useTagHighlight();
  const colors = useTagColors();
  const [hiddenNets, setHiddenNets] = useState<Set<string>>(() => new Set());
  const [whole, setChoice] = useNetHighlight<PCBNetFocus>(board);
  const paths = useAssemblyPaths(board, active, whole ?? tag);
  const footprintFocus = useMemo(() => {
    if (readOnly || (!whole && !colors.size)) return undefined;
    if (whole) {
      const members = new Set<string>();
      for (const { id, pads } of board.footprints)
        if (pads.some((pad) => pad.netId === whole.netId)) members.add(id);
      return members;
    }
    const map = new Map<string, string>();
    for (const { id, symbolId } of board.footprints) {
      const color = symbolId && colors.get(symbolId);
      if (color) map.set(id, color);
    }
    return map;
  }, [board.footprints, readOnly, colors, whole]);

  function selectNet(netId?: string) {
    setChoice(netId === undefined ? undefined : { netId });
  }
  return { paths, footprintFocus, whole, selectNet, hiddenNets, setHiddenNets };
}

export type AssemblyRoutes = ReturnType<typeof useAssemblyRoutes>;
