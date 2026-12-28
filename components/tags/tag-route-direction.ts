import type { PCB } from '@/lib/pcb/board';
import type { CopperPath } from '@/lib/pcb/copper-path';
import type { PCBTagPaths } from '@/lib/pcb/tag-paths';

type Terminal = { path: CopperPath; padId: string; net: string };

// Orient the display without changing extraction terminals. Continue a
// reference through a shared pad, or across a footprint with only two
// participating ends on distinct nets. Leave forks and gaps unpaired.
export function reversedTagReferences(board: PCB, paths?: PCBTagPaths) {
  const reversed = new Set<CopperPath>();
  if (!paths?.nets.length) return reversed;
  const owner = new Map<string, string>();
  for (const f of board.footprints) for (const p of f.pads) owner.set(p.id, f.id);
  const ends: Terminal[] = [];
  for (const net of paths.nets) {
    if (net.error) continue;
    for (const path of net.copper) {
      ends.push(
        { path, net: net.netId, padId: path.startPadId },
        { path, net: net.netId, padId: path.endPadId },
      );
    }
  }
  const pads = new Map<string, Terminal[]>(),
    footprints = new Map<string, Terminal[]>();
  const append = (map: Map<string, Terminal[]>, key: string, end: Terminal) => {
    const list = map.get(key) ?? [];
    list.push(end);
    map.set(key, list);
  };
  for (const end of ends) {
    append(pads, end.padId, end);
    append(footprints, owner.get(end.padId)!, end);
  }
  const seen = new Set<CopperPath>();
  for (const { path } of ends) {
    if (seen.has(path)) continue;
    seen.add(path);
    for (const forward of [true, false]) {
      let pad = forward ? path.endPadId : path.startPadId;
      while (true) {
        const incident = pads.get(pad)!;
        const pair = incident.length === 1 ? footprints.get(owner.get(pad)!)! : incident;
        if (pair.length !== 2 || (incident.length === 1 && pair[0].net === pair[1].net)) break;
        const next = pair.find((end) => !seen.has(end.path));
        if (!next) break;
        seen.add(next.path);
        const enteringStart = next.padId === next.path.startPadId;
        if (enteringStart !== forward) reversed.add(next.path);
        pad = enteringStart ? next.path.endPadId : next.path.startPadId;
      }
    }
  }
  return reversed;
}
