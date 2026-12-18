import { readNativeSpiceRows } from './spice-raw.mjs';

export function measurementTrace(deck, { target, time }) {
  if (!Number.isFinite(time) || time < 0 || time > deck.stop)
    throw new Error('Choose a measurement time within the configured Duration.');
  const trace = deck.traces.find((trace) =>
    trace.targets?.some(
      ({ kind, id, pin }) => kind === target.kind && id === target.id && pin === target.pin,
    ),
  );
  if (!trace) throw new Error('Choose a schematic target with a supported SPICE trace.');
  return trace;
}

/** Use only compiler-selected vectors and preserve TSTEP, TMAX and UIC. */
export function measurementDeck(deck, traces, first, last) {
  const analysis = /^tran (\S+) (\S+) 0 (\S+)( uic)?$/m.exec(deck.netlist);
  if (!analysis) throw new Error('Unsupported transient output. Rebuild OpenPE and retry.');
  const [, step, , maxStep, uic = ''] = analysis;
  const margin = Math.max(4 * Number(maxStep), 128 * Number.EPSILON * last);
  const start = Math.max(0, first - margin);
  // ngspice seeds its first integration step with min(TSTEP, TSTOP / 100).
  const stop = Math.min(deck.stop, Math.max(last + margin, 100 * Number(step)));
  return {
    ...deck,
    stop,
    traces,
    netlist: deck.netlist
      .replace(/^\.save .+$/m, `.save ${traces.map(({ vector }) => vector).join(' ')}`)
      .replace(
        /^\.control\n[\s\S]+?^\.endc$/m,
        `.tran ${step} ${stop} ${start} ${maxStep}${uic}\n.control\nset filetype=binary\nrun waveforms.raw\nquit\n.endc`,
      ),
  };
}

/** Measure only on an exact sample or between two accepted native samples. */
export async function readSpiceMeasurements(file, deck, points, signal) {
  const ordered = points
    .map(({ time, trace }, index) => {
      const column = deck.traces.findIndex(({ vector }) => vector === trace.vector) + 1;
      if (!column) throw new Error('Missing native measurement vector.');
      return { time, trace, index, column };
    })
    .sort((a, b) => a.time - b.time);
  const results = new Array(points.length);
  let next = 0,
    before;
  const assign = ({ time, trace, index, column }, left, right) => {
    const start = left[0];
    const stop = right[0];
    const fraction = stop === start ? 0 : (time - start) / (stop - start);
    const value = (1 - fraction) * left[column] + fraction * right[column];
    if (!Number.isFinite(value)) throw new Error('Invalid SPICE measurement value.');
    const { unit, label, vector } = trace;
    results[index] = { time, value, unit, vector, label, bracket: [start, stop] };
  };
  await readNativeSpiceRows(
    file,
    deck,
    (row) => {
      while (next < ordered.length && ordered[next].time <= row[0]) {
        const point = ordered[next++];
        const left = point.time === row[0] ? row : before;
        if (!left) throw new Error('The requested time is outside the accepted SPICE samples.');
        assign(point, left, row);
      }
      before = row;
    },
    signal,
    null,
  );
  // ngspice can accept an endpoint within 100 ULPs of TSTOP.
  while (next < ordered.length) {
    const point = ordered[next++];
    if (
      !before ||
      point.time !== deck.stop ||
      point.time - before[0] > 128 * Number.EPSILON * point.time
    )
      throw new Error('The requested time is outside the accepted SPICE samples.');
    assign(point, before, before);
  }
  return results;
}

/** Reuse only sets of samples obtained together in a finite completed run. */
export function createSpiceMeasurementCache() {
  const entries = new Map();
  const pointKey = (vector, time) => JSON.stringify([vector, time]);
  return {
    get(scope, basis, points) {
      for (const [id, entry] of [...entries].reverse()) {
        if (entry.scope !== scope || entry.basis !== basis) continue;
        const found = points.map(({ trace, time }) =>
          entry.values.get(pointKey(trace.vector, time)),
        );
        if (found.some((result) => !result)) continue;
        entries.delete(id);
        entries.set(id, entry);
        return structuredClone(
          found.map((result, index) => ({
            ...result,
            label: points[index].trace.label,
          })),
        );
      }
      return null;
    },
    set(scope, basis, measurements) {
      const values = new Map(
        structuredClone(measurements).map((result) => [
          pointKey(result.vector, result.time),
          result,
        ]),
      );
      const id = JSON.stringify([scope, basis, [...values.keys()].sort()]);
      entries.delete(id);
      entries.set(id, { scope, basis, values });
      while (entries.size > 32) entries.delete(entries.keys().next().value);
    },
    clear: () => entries.clear(),
  };
}
