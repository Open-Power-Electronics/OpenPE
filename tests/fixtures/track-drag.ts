import type { PCB } from '../../lib/pcb/board';
import { defaultPCBDisplay } from '../../lib/pcb/display';
import { createEmptyPCB, type PCBSelection } from '../../lib/pcb/layout';
import { expandPCBTrackSelection } from '../../lib/pcb/track-selection';

export const dragBoard = (): PCB => ({
  ...createEmptyPCB(),
  nets: [
    { id: 'out', name: 'OUT' },
    { id: 'gnd', name: 'GND' },
  ],
});

export const track = (
  id: string,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
): PCB['tracks'][number] => ({
  id,
  start: { x: x1, y: y1 },
  end: { x: x2, y: y2 },
  width: 0.4,
  layer: 'F.Cu',
  netId: 'out',
});

export const selection = (...ids: string[]): PCBSelection[] =>
  ids.map((id) => ({ kind: 'track', id }));

const filters = { footprint: true, track: true, via: true, graphic: true, zone: true };
export const connected = (board: PCB, id: string) =>
  new Set(
    expandPCBTrackSelection(board, selection(id), defaultPCBDisplay(), filters, 'connected').map(
      (item) => item.id,
    ),
  );
