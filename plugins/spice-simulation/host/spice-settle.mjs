/**
 * @typedef {{
 *   startTime: number,
 *   period: number,
 *   cycles: number,
 *   meanTolerance: number,
 *   rippleLimit: number,
 * }} SettleWindow
 * @typedef {{start:number,end:number,mean:number,min:number,max:number}} Cycle
 * @typedef {Readonly<{
 *   settled:boolean,
 *   cycles:number,
 *   start?:number,
 *   end?:number,
 *   mean?:number,
 *   min?:number,
 *   max?:number,
 *   ripple?:number,
 *   meanDrift?:number,
 * }>} SettleObservation
 */

/** @param {SettleWindow} window */
function validateWindow({ startTime, period, cycles, meanTolerance, rippleLimit }) {
  if (!Number.isFinite(startTime) || startTime < 0)
    throw new Error('Choose a finite, nonnegative steady measurement start time.');
  if (!Number.isFinite(period) || period <= 0 || !(startTime + period > startTime))
    throw new Error('Choose a representable positive steady measurement period.');
  if (!Number.isInteger(cycles) || cycles < 2 || cycles > 64)
    throw new Error('Choose between 2 and 64 consecutive cycles.');
  if (![meanTolerance, rippleLimit].every((value) => Number.isFinite(value) && value >= 0))
    throw new Error('Choose finite, nonnegative mean drift and ripple limits.');
  if (!Number.isFinite(startTime + cycles * period))
    throw new Error('The steady measurement window is not representable.');
}

/** @param {SettleWindow} window @param {number} duration */
export function validateSpiceSettleWindow(window, duration) {
  validateWindow(window);
  const { startTime, period, cycles } = window;
  const end = startTime + cycles * period;
  if (!Number.isFinite(duration) || duration <= 0 || end - duration > boundarySlack(period, end))
    throw new Error('The steady measurement window must fit inside the configured Duration.');
  if (!(duration - period < duration))
    throw new Error(
      'The steady measurement period is too small to resolve at the configured Duration.',
    );
}

const interpolate = (first, last, fraction) =>
  first === last ? first : (1 - fraction) * first + fraction * last;
const boundarySlack = (period, time) => Math.min(period * 1e-8, 8 * Number.EPSILON * time);

/**
 * Evaluate complete, phase-aligned periods of piecewise-linear native samples.
 * The work and storage per sample are bounded by the requested cycle count.
 * @param {SettleWindow} window
 */
export function createSpiceSettleMonitor(window) {
  validateWindow(window);
  const { startTime, period, cycles, meanTolerance, rippleLimit } = window;
  const timeAt = (index) => startTime + index * period;
  /** @param {number} index @param {number} [start] @returns {Cycle} */
  const newCycle = (index, start = timeAt(index)) => {
    const end = timeAt(index + 1);
    if (!Number.isSafeInteger(index + 1) || !Number.isFinite(end) || end <= start)
      throw new Error('The steady measurement period is too small to resolve at the sample time.');
    return { start, end, mean: 0, min: Infinity, max: -Infinity };
  };
  let index = 0;
  /** @type {Cycle | undefined} */
  let current = newCycle(index);
  /** @type {Cycle[]} */
  const recent = [];
  /** @type {[number,number] | undefined} */
  let previous;
  /** @type {SettleObservation} */
  let result = Object.freeze({ settled: false, cycles: 0 });

  /** Wait for a boundary at or after the first real sample following a gap. */
  function restartAt(time) {
    index = Math.max(0, Math.floor((time - startTime) / period));
    if (timeAt(index) < time) index++;
    current = newCycle(index);
    if (current.start < time)
      throw new Error('The steady measurement period is too small to resolve at the sample time.');
    recent.length = 0;
    result = Object.freeze({ settled: false, cycles: 0 });
  }

  /** @param {Cycle} completed */
  function finishCycle(completed) {
    if (recent.length === cycles) recent.shift();
    recent.push(completed);
    if (recent.length < cycles) {
      result = Object.freeze({ settled: false, cycles: recent.length });
      return;
    }

    const start = recent[0].start;
    let mean = recent[0].mean;
    let min = Infinity;
    let max = -Infinity;
    let minMean = Infinity;
    let maxMean = -Infinity;
    for (const cycle of recent) {
      mean = interpolate(mean, cycle.mean, (cycle.end - cycle.start) / (cycle.end - start));
      min = Math.min(min, cycle.min);
      max = Math.max(max, cycle.max);
      minMean = Math.min(minMean, cycle.mean);
      maxMean = Math.max(maxMean, cycle.mean);
    }
    const ripple = max - min;
    const meanDrift = maxMean - minMean;
    if (![mean, min, max, ripple, meanDrift].every(Number.isFinite))
      throw new Error('Invalid steady waveform statistics.');
    result = Object.freeze({
      settled: ripple <= rippleLimit && meanDrift <= meanTolerance,
      start,
      end: completed.end,
      mean,
      min,
      max,
      ripple,
      meanDrift,
      cycles,
    });
  }

  return {
    get result() {
      return result;
    },
    /** @param {[number,number]} sample @returns {SettleObservation | null} */
    accept([time, value]) {
      if (result.settled) return result;
      if (
        !Number.isFinite(time) ||
        time < 0 ||
        !Number.isFinite(value) ||
        (previous && time <= previous[0])
      )
        throw new Error('Invalid or non-monotonic steady waveform sample.');

      const last = previous;
      previous = [time, value];
      current ??= newCycle(index, last?.[0]);
      if (time <= current.start) return null;
      if (!last) {
        restartAt(time);
        return null;
      }

      const [lastTime, lastValue] = last;
      const gap = time - lastTime;
      // One native segment must not stand in for several unobserved periods.
      if (gap - period > boundarySlack(period, time)) {
        restartAt(time);
        return null;
      }

      let from = Math.max(lastTime, current.start);
      while (current && from < time) {
        const to = Math.min(time, current.end);
        const first = interpolate(lastValue, value, (from - lastTime) / gap);
        const lastValueInCycle = interpolate(lastValue, value, (to - lastTime) / gap);
        const average = interpolate(first, lastValueInCycle, 0.5);
        current.mean = interpolate(current.mean, average, (to - from) / (to - current.start));
        current.min = Math.min(current.min, first, lastValueInCycle);
        current.max = Math.max(current.max, first, lastValueInCycle);
        if (current.end - to <= boundarySlack(period, current.end)) {
          current.end = to;
          finishCycle(current);
          if (result.settled) return result;
          index++;
          current = to < time ? newCycle(index, to) : undefined;
        }
        from = to;
      }
      return null;
    },
  };
}
