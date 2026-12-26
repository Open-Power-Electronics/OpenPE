import type { ProjectFilePdf } from './project-directory';

/** Browser-safe view of the folder the user chose for a project. Its path stays in the host. */
export type ProjectFolderState = {
  /** The project has a location on disk, so it can have a folder. */
  located: boolean;
  folder: {
    name: string;
    missing: boolean;
    /** Why the Agent gets no file: Git ignores the folder, or its rules cannot be read. */
    withheld?: 'no-git' | 'unreadable' | 'ignored';
  } | null;
  problem?: string;
};
export type ProjectFolderQuery =
  | { kind: 'list'; folder?: string }
  | { kind: 'search'; query: string; by?: 'content' | 'name'; folder?: string }
  | { kind: 'read'; name: string; sheet?: string; start?: number; end?: number };

type Unit = 'line' | 'page' | 'row';
type Range = readonly [start: number, end: number];
/** Where in one version of a file: lines of text, pages of a PDF, or rows of one sheet. */
export type FilePlace = {
  unit: Unit;
  sheet?: string;
  version: string;
  ranges: readonly Range[];
};
/** One file the Agent received in a turn, with adjoining ranges merged. `folderId` is opaque. */
export type FileRead = { name: string; folderId: string; places: readonly FilePlace[] };
/** One place to open. An empty file has no range. */
export type FileCitation = {
  name: string;
  folderId: string;
  version: string;
  unit: Unit;
  sheet?: string;
  range?: Range;
};
/** A listed file as it is now: a PDF, or text whose lines are the cited lines or rows. */
export type ProjectFolderDocument = { version: string; notes: readonly string[] } & (
  { pdf: ProjectFilePdf } | { text: string; extracted: boolean }
);

const units: readonly unknown[] = ['line', 'page', 'row'];

function merge(ranges: readonly Range[]): Range[] {
  const merged: [number, number][] = [];
  for (const [start, end] of ranges.toSorted((a, b) => a[0] - b[0])) {
    const last = merged.at(-1);
    if (last && start <= last[1] + 1) last[1] = Math.max(last[1], end);
    else merged.push([start, end]);
  }
  return merged;
}

/** What the Agent receives of a read. Only the window needs to find the file again. */
export function readForAgent(result: unknown): unknown {
  const { folderId: _folderId, version: _version, ...rest } = result as Record<string, unknown>;
  return rest;
}

/** Add a successful `project.folder.read` result. Anything else leaves the list alone. */
export function addFileRead(reads: readonly FileRead[], result: unknown): readonly FileRead[] {
  const { name, folderId, version, unit, sheet, start, end } = (result ?? {}) as Record<
    string,
    unknown
  >;
  if (
    typeof name !== 'string' ||
    typeof folderId !== 'string' ||
    typeof version !== 'string' ||
    !units.includes(unit) ||
    typeof start !== 'number' ||
    typeof end !== 'number'
  )
    return reads;
  // Another folder can hold the same name, and a file can change between two reads.
  const read = reads.find((item) => item.name === name && item.folderId === folderId) ?? {
    name,
    folderId,
    places: [],
  };
  const place = read.places.find((item) => item.sheet === sheet && item.version === version) ?? {
    unit: unit as Unit,
    version,
    ...(typeof sheet === 'string' && { sheet }),
    ranges: [],
  };
  // An empty file has no lines, and is still a file the Agent read.
  const next = {
    ...place,
    ranges: merge([...place.ranges, ...(end >= start ? [[start, end] as const] : [])]),
  };
  const places = read.places.includes(place)
    ? read.places.map((item) => (item === place ? next : item))
    : [...read.places, next];
  const added = { name, folderId, places };
  return reads.includes(read)
    ? reads.map((item) => (item === read ? added : item))
    : [...reads, added];
}

type Place = Pick<FilePlace, 'unit' | 'sheet' | 'ranges'>;
/** One label for each range. The first also names the sheet and the unit. */
export function rangeLabels({ unit, sheet, ranges }: Place): string[] {
  const one = ranges.length === 1 && ranges[0][0] === ranges[0][1];
  const [first, ...others] = ranges.map(([start, end]) =>
    start === end ? `${start}` : `${start}–${end}`,
  );
  const place = first ? `${unit}${one ? '' : 's'} ${first}` : 'empty';
  return [
    sheet === undefined ? place[0].toUpperCase() + place.slice(1) : `${sheet}, ${place}`,
    ...others,
  ];
}
/** For example `Lines 3–9, 14`, `Page 4` or `BOM, rows 2–30`. */
export const placeLabel = (place: Place): string => rangeLabels(place).join(', ');
