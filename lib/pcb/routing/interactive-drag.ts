import type { Point } from '../../circuit';
import { requireSupportedPCBCopper, type PCB } from '../board';
import type { PCBSelection } from '../layout';
import { createPCBFootprintDrag } from './footprint-drag';
import { createPCBTrackDrag } from './track-drag';
import { createPCBTrackJointDrag } from './track-joint-drag';

export function connectedPCBDragKind(selection: readonly PCBSelection[]) {
  const kind = selection[0]?.kind;
  return (kind === 'track' || kind === 'footprint') && selection.every((item) => item.kind === kind)
    ? kind
    : null;
}

/** Shared geometry preparation for canvas gestures and Core/Agent commands. */
export function createPCBInteractiveDrag(
  board: PCB,
  selection: readonly PCBSelection[],
  options: {
    clearance: number;
    mode?: 'connected' | 'corner';
    obstacleMode?: 'shove' | 'walk-around';
    footprintPlacement?: 'free';
    pickup?: Point;
    endpointTolerance?: number;
  },
) {
  requireSupportedPCBCopper(board, 'Connected drag');
  if (options.mode === 'corner') {
    if (selection.length !== 1 || selection[0].kind !== 'track' || !options.pickup)
      throw new Error('Corner drag requires one track and an exact pickup point.');
    return createPCBTrackJointDrag(board, selection[0].id, options.pickup, {
      clearance: options.clearance,
      endpointTolerance: options.endpointTolerance ?? 0.5,
    });
  }
  const kind = connectedPCBDragKind(selection);
  if (kind === 'footprint') {
    if (options.obstacleMode === 'shove')
      throw new Error('Footprint drag uses Walk Around. Omit obstacleMode or select walk-around.');
    return createPCBFootprintDrag(board, selection, options.clearance, options.footprintPlacement);
  }
  if (!kind)
    throw new Error('Connected drag requires a selection of only footprints or only tracks.');
  return createPCBTrackDrag(board, selection, {
    clearance: options.clearance,
    obstacleMode: options.obstacleMode ?? 'shove',
    rerouteSelected: true,
    pickup: options.pickup,
  });
}
