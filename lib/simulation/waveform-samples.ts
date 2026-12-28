/** Cursor intent is a time, so live appends and final linearization cannot move it. */
export function waveformCursorIndex(
  time: number[],
  cursor: number | null,
  start: number,
  end: number,
) {
  if (cursor === null) return end;
  let low = start,
    high = end;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (time[middle] < cursor) low = middle + 1;
    else high = middle;
  }
  return low > start && cursor - time[low - 1] < time[low] - cursor ? low - 1 : low;
}

/** Preserve each bucket's extrema in time order, including narrow switching peaks. */
export function waveformIndices(
  values: number[],
  start: number,
  end: number,
  buckets = 700,
): number[] {
  if (end < start) return [];
  const indices = new Set([start, end]);
  const width = Math.max(1, Math.ceil((end - start + 1) / buckets));
  for (let first = start; first <= end; first += width) {
    let min = first,
      max = first;
    for (let i = first + 1; i <= Math.min(end, first + width - 1); i++) {
      if (values[i] < values[min]) min = i;
      if (values[i] > values[max]) max = i;
    }
    indices.add(min);
    indices.add(max);
  }
  return [...indices].sort((a, b) => a - b);
}
