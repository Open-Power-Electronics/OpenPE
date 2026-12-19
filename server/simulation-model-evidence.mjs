import { controllerModelSources } from './reference-model-format.mjs';
import catalogModels from '../resources/catalog-models-lock.json' with { type: 'json' };

// Bound to the verified source used by both the fixed and adjustable variants.
// The switching-waveform checks do not qualify the input-power loss mechanisms.
const limits = [
  ['LM2596', 'lm2596-5', '3 A', 7],
  ['LM2598', 'reference-lm2598-adj', '1 A', 6],
].map(([family, modelId, load, page]) =>
  Object.freeze({
    family,
    modelId,
    sha256: controllerModelSources.find((m) => m.id === modelId).modelSha256,
    metric: 'efficiency',
    code: 'UNQUALIFIED_INPUT_POWER',
    reason: `At 25 °C this transient model underestimates the TI typical operating current and ${load} switch drop. Input-power efficiency is diagnostic.`,
    reference: `https://www.ti.com/lit/ds/symlink/${family.toLowerCase()}.pdf#page=${page}`,
  }),
);
const fixedBuck = catalogModels.find((m) => m.id === 'catalog-lm2596-5');
const buckLimit = limits.find((l) => l.modelId === 'lm2596-5');
if (fixedBuck?.modelSha256 !== buckLimit.sha256)
  throw new Error('Expected the same TI 5 V library in the fixed and reference bindings.');
limits.push(Object.freeze({ ...buckLimit, modelId: fixedBuck.id, family: fixedBuck.family }));
const mc = catalogModels.find((m) => m.id === 'catalog-mc33063a');
limits.push(
  Object.freeze({
    family: mc.family,
    modelId: mc.id,
    sha256: mc.modelSha256,
    metric: 'efficiency',
    code: 'UNQUALIFIED_INPUT_POWER',
    reason:
      'TI SLLM444 models switching and current limiting. Its vendor notes exclude quiescent current and temperature effects.',
    reference: mc.source,
  }),
);

export function familyMeasurementEvidence(family) {
  const limit = limits.find((l) => l.family === family);
  return {
    ...(limit && { measurementLimits: [limit] }),
    ...(family === 'LM5001' && { maximumTransientStepSeconds: 1e-8 }),
  };
}

export function measurementLimitsForModels(models) {
  return limits.filter((l) => models.some((m) => m.id === l.modelId && m.sha256 === l.sha256));
}
