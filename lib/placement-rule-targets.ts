import type { Part } from './circuit';
import type { Footprint, Pad } from './pcb/board';

export type PlacementPadTarget = {
  id: string;
  kind: 'pad';
  reference: string;
  parent: { id: string; reference: string };
  number: string;
  value?: string;
};

export function placementFootprintReference(footprint: Footprint, part: Part | undefined) {
  return part?.ref || footprint.reference || footprint.libraryId;
}

export function placementPadReference(pad: Pad, footprintReference: string) {
  return `${footprintReference} ${pad.number ? `pad ${pad.number}` : 'unnumbered pad'}`;
}

export function placementPadTargets(
  footprint: Footprint,
  part: Part | undefined,
  { parentId = footprint.id, excludedPadId }: { parentId?: string; excludedPadId?: string } = {},
): PlacementPadTarget[] {
  const reference = placementFootprintReference(footprint, part);
  const padNumbers = new Map<string, number>();
  for (const { number } of footprint.pads)
    padNumbers.set(number, (padNumbers.get(number) ?? 0) + 1);
  const targets: PlacementPadTarget[] = [];
  for (const pad of footprint.pads) {
    if (pad.id === excludedPadId) continue;
    const detail =
      (padNumbers.get(pad.number) ?? 0) > 1
        ? `${Number(pad.x.toFixed(3))}, ${Number(pad.y.toFixed(3))} mm · ${pad.id.slice(0, 8)}`
        : undefined;
    targets.push({
      id: pad.id,
      kind: 'pad',
      reference: placementPadReference(pad, reference),
      parent: { id: parentId, reference },
      number: pad.number,
      ...(detail ? { value: detail } : {}),
    });
  }
  return targets;
}
