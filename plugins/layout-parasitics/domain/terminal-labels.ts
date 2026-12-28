import type { Circuit } from '../../../lib/circuit';
import type { PCB } from '../../../lib/pcb/board';
import { padPosition } from '../../../lib/pcb/layout';

const coordinateFormat = new Intl.NumberFormat('en', {
  maximumFractionDigits: 3,
  useGrouping: false,
});

export function padLabel(reference: string, number: string) {
  return number ? `${reference}.${number}` : `${reference} (unnumbered pad)`;
}

export function viaLabel({ x, y }: { x: number; y: number }) {
  return `Via (${coordinateFormat.format(x)}, ${coordinateFormat.format(y)}) mm`;
}
export function findCopperTerminal(board: PCB, schematic: Pick<Circuit, 'parts'>, id: string) {
  const via = board.vias.find((via) => via.id === id);
  if (via) return { kind: 'via' as const, x: via.x, y: via.y, netId: via.netId };
  for (const footprint of board.footprints) {
    const pad = footprint.pads.find((pad) => pad.id === id);
    if (!pad) continue;
    const reference =
      schematic.parts.find((part) => part.id === footprint.symbolId)?.ref ??
      footprint.reference ??
      footprint.libraryId;
    return {
      kind: 'pad' as const,
      reference,
      number: pad.number,
      netId: pad.netId,
      ...padPosition(footprint, pad),
    };
  }
}

export function describeTerminal(
  board: PCB,
  schematic: Pick<Circuit, 'parts'>,
  id: string | undefined,
) {
  const terminal = id ? findCopperTerminal(board, schematic, id) : undefined;
  if (!terminal) return;
  const label =
    terminal.kind === 'via' ? viaLabel(terminal) : padLabel(terminal.reference, terminal.number);
  return { label, netId: terminal.netId, position: { x: terminal.x, y: terminal.y } };
}
