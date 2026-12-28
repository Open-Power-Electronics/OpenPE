import type { BoardZone, Footprint, PCB } from '../../lib/pcb/board';
import { isOwnedPCB, ownProjectData } from '../../lib/project/immutable';
import { decodeZoneContours, encodeZoneContours } from '../../lib/pcb/fill/preparation';
import { MAX_NATIVE_PCB_NODES } from '../../lib/project/size-limits';
import { savedCopperWork } from './pcb-presentation-analysis';

type Zone<T> = Omit<BoardZone, 'filledPolygons'> & { filledPolygons?: T };
type DisplayBoard<T> = Omit<PCB, 'footprints' | 'zones'> & {
  footprints: (Omit<Footprint, 'zones'> & { zones?: Zone<T>[] })[];
  zones: Zone<T>[];
};
type SavedBoard = DisplayBoard<Float64Array<ArrayBuffer>>;
type Positions = {
  boardId: string;
  footprints: (PCB['footprints'][number] | null)[];
  tracks: (PCB['tracks'][number] | null)[];
};
type SavedZones = { boardId: string; zones: SavedBoard['zones'] };
export type DisplayInput = { board: SavedBoard } | SavedZones | Positions;

// Missing, completed empty and populated fills are distinct. Include every
// saved ring regardless of layer visibility, keepout or current fill settings.
function mapZones<A, B>(zones: Zone<A>[], convert: (input: A) => B): Zone<B>[] {
  return zones.map(({ filledPolygons, ...rest }) =>
    filledPolygons === undefined ? rest : { ...rest, filledPolygons: convert(filledPolygons) },
  );
}

function mapContours<A, B>(board: DisplayBoard<A>, convert: (input: A) => B): DisplayBoard<B> {
  return {
    ...board,
    zones: mapZones(board.zones, convert),
    footprints: board.footprints.map(({ zones, ...fp }) =>
      zones ? { ...fp, zones: mapZones(zones, convert) } : fp,
    ),
  };
}

export function packDisplayBoard(board: PCB):
  | { message: { board: SavedBoard } | SavedZones; transfer: ArrayBuffer[] }
  | undefined {
  const work = savedCopperWork(board);
  if (!work) return;
  const transfer: ArrayBuffer[] = [];
  const encode = (polygons: NonNullable<BoardZone['filledPolygons']>) => {
    const data = encodeZoneContours(polygons);
    transfer.push(data.buffer);
    return data;
  };
  const message =
    work === 'zones'
      ? { boardId: board.id, zones: mapZones(board.zones.filter((z) => z.outline.length), encode) }
      : { board: mapContours(board, encode) };
  return { message, transfer };
}

export function unpackDisplayZones(zones: SavedZones['zones']): BoardZone[] {
  const budget = { vertices: 0 };
  return mapZones(zones, (data) => decodeZoneContours(data, budget));
}

export function unpackDisplayBoard(packed: SavedBoard): PCB {
  const budget = { vertices: 0 };
  const board = mapContours(packed, (data) => decodeZoneContours(data, budget));
  // The decoder already owns those point lists. Charge the three nodes
  // skipped by the copier for each point and its two finite coordinates.
  return ownProjectData(board, undefined, MAX_NATIVE_PCB_NODES - 3 * budget.vertices);
}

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
