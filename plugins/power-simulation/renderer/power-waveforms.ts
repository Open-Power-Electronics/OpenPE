import type { WaveformResult } from '@/components/analysis/SimulationWaveforms';
import type { PowerConfig, PowerPlan, PowerResult } from '../domain/power';

export function powerWaveforms(
  config: PowerConfig,
  plan: PowerPlan,
  result: PowerResult,
): WaveformResult {
  const time = result.values[0].map((_, i) => i / (config.stepsPerCycle * config.frequency));
  const traces = plan.traces.map((trace, k) => {
    if (k < config.probes.length) {
      const samples = result.values[k];
      return { ...trace, values: trace.unit === '%' ? samples.map((x) => 100 * x) : samples };
    }
    const row = result.outputs[k - config.probes.length];
    const values = time.map((_, i) =>
      i < config.sampleStep ? 0 : row[Math.floor((i - config.sampleStep) / config.stepsPerCycle)],
    );
    return { ...trace, values };
  });
  return { time, traces };
}

export function powerMeasurements(waveforms: WaveformResult, times: number[]) {
  const { time, traces } = waveforms;
  return times.map((t) => {
    if (!Number.isFinite(t) || t < 0 || t > time.at(-1)!)
      throw new Error('Time is outside the completed Pulsim run.');
    const i = Math.round((t / time.at(-1)!) * (time.length - 1));
    return {
      time: time[i],
      ...Object.fromEntries(traces.map((trace) => [trace.vector, trace.values[i]])),
    };
  });
}
