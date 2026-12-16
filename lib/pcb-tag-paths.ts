import type { Point } from './circuit';
import type { PCB } from './pcb';
import { linkPCBPadGroups, pcbPadGroups } from './pcb-connectivity';
import { copperPathFinder, type CopperPath } from './pcb-copper-path';
import { padPosition } from './pcb-layout';
import { borrowFilledCopperPolygons, worldZones, type Polygon } from './pcb-polygons';

export type PCBTag = { id: string; color: string; symbolIds: string[] };
export type PCBNetFocus = { netId: string };
export type PCBRouteGroup = PCBTag | PCBNetFocus;
type Gap = { start: Point; end: Point; startPadId: string; endPadId: string };
export type TagNetPaths = {
  color?: string;
  netId: string;
  name: string;
  copper: CopperPath[];
  airwires: Gap[];
  error?: string;
};
export type PCBTagPaths = { nets: TagNetPaths[]; warnings: string[] };

function group<T>(items: T[], key: (item: T) => string) {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const id = key(item);
    const list = groups.get(id) ?? [];
    list.push(item);
    groups.set(id, list);
  }
  return groups;
}

// Connect tagged owners on each physical island, treating filled areas as
// junctions. Whole-net inspection keeps its individual pad-to-pad paths.
export function pcbTagPaths(board: PCB, tag: PCBRouteGroup): PCBTagPaths {
  const nets: TagNetPaths[] = [];
  const { groups, warnings } = pcbPadGroups(board);
  const saved = borrowFilledCopperPolygons(board);
  const zones = group(
    worldZones(board).filter((z) => z.netId && saved.has(z.id)),
    (z) => z.netId!,
  );
  const names = new Map(board.nets.map((net) => [net.id, net.name]));
  let budget = 60_000_000;
  let work = 0;
  function spend(n = 1) {
    budget -= n;
    work += n;
    if (work > 16_000_000 || budget < 0) throw new Error('Tag path geometry limit reached.');
  }
  // For whole-net inspection each pad is a terminal, even on unlinked
  // footprints or when several pins belong to the same component.
  const symbols = 'symbolIds' in tag ? new Set(tag.symbolIds) : undefined;
  const target = 'netId' in tag ? tag.netId : undefined;
  const pads = board.footprints.flatMap((f) =>
    !symbols || (f.symbolId && symbols.has(f.symbolId))
      ? f.pads
          .filter(
            (p) => p.netId && (target === undefined || p.netId === target) && groups.has(p.id),
          )
          .map((p) => ({
            netId: p.netId!,
            owner: symbols ? f.id : p.id,
            id: p.id,
            point: padPosition(f, p),
            island: groups.get(p.id)!,
          }))
      : [],
  );
  for (const [netId, terminals] of group(pads, (p) => p.netId)) {
    if (!terminals.some((p) => p.owner !== terminals[0].owner)) continue;
    work = 0;
    const result: TagNetPaths = {
      ...('color' in tag ? { color: tag.color } : {}),
      netId,
      name: names.get(netId) ?? netId,
      copper: [],
      airwires: [],
    };
    nets.push(result);
    try {
      const islands = [...group(terminals, (p) => p.island).values()];
      result.airwires = linkPCBPadGroups(
        netId,
        islands.map((island) => island.map((p) => ({ ...p.point, id: p.id }))),
        spend,
      );
      let find: ReturnType<typeof copperPathFinder> | undefined;
      for (const island of islands) {
        const owners = group(island, (p) => p.owner);
        if (owners.size < 2) continue;
        if (!find) {
          const fills = new Map<string, Polygon[]>();
          for (const z of zones.get(netId) ?? []) {
            const polygons = fills.get(z.layer) ?? [];
            polygons.push(...saved.get(z.id)!);
            fills.set(z.layer, polygons);
          }
          find = copperPathFinder(board, netId, fills, spend, symbols ? 'areas' : 'paths');
        }
        const connected = new Set([island[0].owner]);
        while (connected.size < owners.size) {
          const start: string[] = [],
            end: string[] = [];
          for (const pad of island) (connected.has(pad.owner) ? start : end).push(pad.id);
          const path = find(start, end);
          result.copper.push(path);
          connected.add(island.find((p) => p.id === path.endPadId)!.owner);
        }
      }
    } catch (error) {
      result.error = error instanceof Error ? error.message : 'Cannot resolve copper paths.';
    }
  }
  return { nets, warnings };
}
