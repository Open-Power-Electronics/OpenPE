import { readNativeSpiceRows } from '../../spice-simulation/host/spice-raw.mjs';
import { createSpiceSettleMonitor } from '../../spice-simulation/host/spice-settle.mjs';
import limits from '../resources/dc-limits.json' with { type: 'json' };

const windowCount = 4;
const relativeDrift = 0.01;
const voltageDriftFloor = 0.001;
const currentDriftFloor = 0.000001;

export class SpiceSteadyInputError extends Error {}

/** Time-weighted DC values from a resolved interval of verified native rows.
 * Check four successive interval means to reject visible drift while allowing ripple.
 * @param {string} file
 * @param {import('../../spice-simulation/domain/spice').SpiceDeck} deck
 * @param {import('../domain/spice-import').SpiceImportSelection} selection
 * @param {AbortSignal} [signal]
 * @param {import('node:fs').Stats} [expectedRaw]
 * @returns {Promise<import('../domain/spice-import').SpiceImportedInputs>}
 */
export async function readSteadySpiceInputs(file, deck, selection, signal, expectedRaw) {
  signal?.throwIfAborted();
  const { startS, endS, loads } = selection;
  if (
    !Number.isFinite(startS) ||
    !Number.isFinite(endS) ||
    startS < 0 ||
    endS <= startS ||
    endS > deck.stop
  )
    throw new SpiceSteadyInputError('Choose a steady interval inside the completed SPICE run.');
  const period = (endS - startS) / windowCount;
  let boundary = startS;
  for (let quarter = 1; quarter <= windowCount; quarter++) {
    const next = startS + period * quarter;
    if (!Number.isFinite(next) || next <= boundary)
      throw new SpiceSteadyInputError('Choose a wider steady interval.');
    boundary = next;
  }
  if (!Array.isArray(loads) || loads.length < 1 || loads.length > limits.loads)
    throw new SpiceSteadyInputError(`Select between 1 and ${limits.loads} SPICE load currents.`);

  const column = (vector, unit) => {
    const index = deck.traces.findIndex((trace) => trace.vector === vector && trace.unit === unit);
    if (index < 0)
      throw new SpiceSteadyInputError(
        'Select voltage and current traces from the completed SPICE run.',
      );
    return index + 1;
  };
  const positive = column(selection.positive, 'V');
  const negative = selection.negative === null ? 0 : column(selection.negative, 'V');
  if (positive === negative)
    throw new SpiceSteadyInputError('Select different positive and negative voltage probes.');
  const currentColumns = loads.map(({ vector }) => column(vector, 'A'));
  const monitors = [positive, ...currentColumns].map(() =>
    createSpiceSettleMonitor({
      startTime: startS,
      period,
      cycles: windowCount,
      // Retrieve native interval statistics, then check mean drift against its relative limit.
      meanTolerance: Number.MAX_VALUE,
      rippleLimit: Number.MAX_VALUE,
    }),
  );
  let previous;
  let started = false;
  const observe = (row) => {
    const time = row[0];
    try {
      monitors[0].accept([time, row[positive] - (negative ? row[negative] : 0)]);
      for (let load = 0; load < loads.length; load++) {
        const current = row[currentColumns[load]];
        monitors[load + 1].accept([time, loads[load].reverse ? -current : current]);
      }
    } catch (error) {
      throw new SpiceSteadyInputError('The selected SPICE interval could not be resolved.', {
        cause: error,
      });
    }
  };
  await readNativeSpiceRows(
    file,
    deck,
    (row) => {
      const time = row[0];
      if (!previous && time > startS)
        throw new SpiceSteadyInputError(
          'The selected interval starts before the first SPICE sample.',
        );
      if (previous && time > startS && previous[0] < endS) {
        if (!started) {
          observe(previous);
          started = true;
        }
        observe(row);
      }
      previous = row;
    },
    signal,
    null,
    expectedRaw,
  );
  if (!previous || previous[0] < endS)
    throw new SpiceSteadyInputError('The selected interval ends after the final SPICE sample.');

  const settledMean = (index, floor, label) => {
    const { settled, start, end, mean, meanDrift } = monitors[index].result;
    if (!settled || start !== startS || Math.abs(end - endS) > 8 * Number.EPSILON * endS)
      throw new SpiceSteadyInputError(
        'SPICE samples are too far apart in the selected interval. Choose a wider settled interval.',
      );
    if (meanDrift > Math.max(floor, relativeDrift * Math.abs(mean)))
      throw new SpiceSteadyInputError(`${label} is still changing. Choose a settled interval.`);
    return mean;
  };
  const sourceVoltageV = settledMean(0, voltageDriftFloor, 'Source voltage');
  if (sourceVoltageV < limits.voltage.min || sourceVoltageV > limits.voltage.max)
    throw new SpiceSteadyInputError(
      `Source voltage must be between ${limits.voltage.min} and ${limits.voltage.max} V. Check the probe polarity.`,
    );
  return {
    sourceVoltageV,
    loads: loads.map(({ index }, load) => {
      const label = `Load ${index + 1} current`;
      const currentA = settledMean(load + 1, currentDriftFloor, label);
      if (currentA < limits.current.min || currentA > limits.current.max)
        throw new SpiceSteadyInputError(
          `${label} must be between ${limits.current.min} and ${limits.current.max} A. Check the current direction.`,
        );
      return { index, currentA };
    }),
  };
}
