import { controllerModelSources } from './reference-model-format.mjs';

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

export function familyMeasurementEvidence(family) {
  const limit = limits.find((l) => l.family === family);
  return limit ? { measurementLimits: [limit] } : {};
}

export function measurementLimitsForModels(models) {
  return limits.filter((l) => models.some((m) => m.id === l.modelId && m.sha256 === l.sha256));
}
