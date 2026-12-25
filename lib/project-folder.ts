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
/** Where in a file: lines of text, pages of a PDF, or rows of one sheet. */
export type FilePlace = { unit: Unit; sheet?: string; ranges: readonly Range[] };
/** One file the Agent received in a turn, with adjoining ranges merged. */
export type FileRead = { name: string; places: readonly FilePlace[] };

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

/** Add a successful `project.folder.read` result. Anything else leaves the list alone. */
export function addFileRead(reads: readonly FileRead[], result: unknown): readonly FileRead[] {
  const { name, unit, sheet, start, end } = (result ?? {}) as Record<string, unknown>;
  if (
    typeof name !== 'string' ||
    !units.includes(unit) ||
    typeof start !== 'number' ||
    typeof end !== 'number'
  )
    return reads;
  const read = reads.find((item) => item.name === name) ?? { name, places: [] };
  const place = read.places.find((item) => item.sheet === sheet) ?? {
    unit: unit as Unit,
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
  const added = { name, places };
  return reads.includes(read)
    ? reads.map((item) => (item === read ? added : item))
    : [...reads, added];
}

/** For example `Lines 3–9, 14`, `Page 4` or `BOM, rows 2–30`. */
export function placeLabel({ unit, sheet, ranges }: FilePlace): string {
  const one = ranges.length === 1 && ranges[0][0] === ranges[0][1];
  const numbers = ranges.map(([start, end]) => (start === end ? start : `${start}–${end}`));
  const place = ranges.length ? `${unit}${one ? '' : 's'} ${numbers.join(', ')}` : 'empty';
  return sheet === undefined ? place[0].toUpperCase() + place.slice(1) : `${sheet}, ${place}`;
}
