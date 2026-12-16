import type { PCB } from '../lib/pcb';
import { isOwnedPCB, ownProjectData } from '../lib/immutable-project';
import { MAX_NATIVE_PCB_NODES } from '../lib/project-size-limits';

type Positions = {
  boardId: string;
  footprints: (PCB['footprints'][number] | null)[];
  tracks: (PCB['tracks'][number] | null)[];
};
export type DisplayInput = { board: PCB } | Positions;

// One channel has one fixed basis. A null slot means this exact immutable
// record at this index. New, removed and reordered records use the new order.
export function displayPositions(basis: PCB, board: PCB): Positions | undefined {
  if (!isOwnedPCB(basis) || !isOwnedPCB(board)) return;
  const keys = Object.keys(basis) as (keyof PCB)[];
  if (keys.length !== Object.keys(board).length) return;
  for (const key of keys)
    if (key !== 'footprints' && key !== 'tracks' && !Object.is(board[key], basis[key])) return;
  const changes = <T>(next: T[], initial: T[]) =>
    next.map((item, index) => (item === initial[index] ? null : item));
  return {
    boardId: board.id,
    footprints: changes(board.footprints, basis.footprints),
    tracks: changes(board.tracks, basis.tracks),
  };
}

export function positionDisplayBoard(basis: PCB, input: Positions): PCB {
  if (basis.id !== input.boardId || !isOwnedPCB(basis)) throw new Error('Invalid display basis.');
  const restore = <T>(changes: (T | null)[], initial: T[]) =>
    changes.map((item, index) => (item === null ? initial[index] : item));
  return ownProjectData(
    {
      ...basis,
      footprints: restore(input.footprints, basis.footprints),
      tracks: restore(input.tracks, basis.tracks),
    },
    basis,
    MAX_NATIVE_PCB_NODES,
  );
}
