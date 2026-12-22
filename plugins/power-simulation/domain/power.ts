import type { PowerConfig } from './settings';

export * from './network';
export * from './settings';
export * from './plan';

export type PowerResult = { values: number[][]; outputs: number[][]; clipped: number[] };
export function validatePowerResult(value: unknown, c: PowerConfig): PowerResult {
  const fail = () => {
    throw new Error('Invalid or incomplete Pulsim transient.');
  };
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    Object.keys(value).sort().join(',') !== 'clipped,outputs,values'
  )
    return fail();
  const { values, outputs, clipped } = value as PowerResult;
  const samples = c.cycles * c.stepsPerCycle + 1;
  function rows(data: number[][], count: number, length: number) {
    if (!Array.isArray(data) || data.length !== count) fail();
    for (const row of data) {
      if (!Array.isArray(row) || row.length !== length) fail();
      for (const x of row) if (!Number.isFinite(x) || !Number.isFinite(x * x)) fail();
    }
  }
  rows(values, c.probes.length, samples);
  rows(outputs, c.blocks.length, c.cycles);
  if (!Array.isArray(clipped) || clipped.length !== c.blocks.length) return fail();
  for (let i = 0; i < clipped.length; i++) {
    const n = clipped[i];
    if (!Number.isInteger(n) || n < 0 || n > c.cycles || (n > 0 && c.blocks[i].kind !== 'adc'))
      return fail();
  }
  c.probes.forEach((key, i) => {
    if (key.startsWith('gate:') && values[i].some((x) => x !== 0 && x !== 1)) fail();
    if (key.startsWith('duty:') && values[i].some((x) => x < 0 || x > 1)) fail();
  });
  return { values, outputs, clipped };
}

export const percentVector = (key: string) => key.startsWith('gate:') || key.startsWith('duty:');

export function powerSummary(c: PowerConfig, result: PowerResult) {
  const count = c.cycles * c.stepsPerCycle;
  const start = c.windowCycles
    ? count - c.windowCycles * c.stepsPerCycle
    : Math.min(count - 1, Math.ceil(0.8 * count));
  const traces = c.probes.map((vector, index) => {
    const row = result.values[index],
      scale = percentVector(vector) ? 100 : 1;
    let min = Infinity,
      max = -Infinity,
      mean = 0,
      square = 0,
      peak = 0;
    for (let i = 0; i <= count; i++) {
      const x = row[i] * scale;
      peak = Math.max(peak, Math.abs(x));
      if (i < start) continue;
      min = Math.min(min, x);
      max = Math.max(max, x);
      const weight = i === start || i === count ? 0.5 : 1;
      mean += weight * x;
      square += weight * x * x;
    }
    const length = count - start;
    const rms = Math.sqrt(square / length);
    if (!Number.isFinite(rms) || !Number.isFinite(mean))
      throw new Error('Pulsim measurement overflow.');
    return {
      vector,
      mean: mean / length,
      rms,
      min,
      max,
      peak,
      peakToPeak: max - min,
      last: row[count] * scale,
    };
  });
  return {
    samples: count + 1,
    start: start / (c.frequency * c.stepsPerCycle),
    end: c.cycles / c.frequency,
    traces,
    clipping: c.blocks.flatMap((b, i) =>
      b.kind === 'adc' ? [{ id: b.id, count: result.clipped[i] }] : [],
    ),
  };
}
