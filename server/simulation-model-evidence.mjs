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

// Report only what the reviewed signal fixtures establish. Bind each notice
// to a specific portable file, including different packages of a family.
function catalogLimit(families, metric, code, reason) {
  for (const item of catalogModels.filter((m) => families.includes(m.family))) {
    limits.push(
      Object.freeze({
        family: item.family,
        modelId: item.id,
        sha256: item.modelSha256,
        metric,
        code,
        reason,
        reference: item.source,
      }),
    );
  }
}
catalogLimit(
  ['AMC1300', 'AMC1311', 'UCC21520', 'UCC21521', 'UCC5320', 'UCC23513'],
  'dielectric_strength',
  'SIGNAL_TRANSFER_ONLY',
  'The transient model checks signal transfer between domains. It cannot establish isolation withstand voltage, insulation distances or safety certification.',
);
catalogLimit(
  [
    'LM358',
    'LM2904',
    'LM258',
    ...new Set(catalogModels.filter((m) => m.recipe === 'ti-array-v1').map((m) => m.family)),
  ],
  'channel_interaction',
  'SEPARATE_CHANNEL_MODELS',
  'The channels use separate manufacturer instances on shared supply pins. Package crosstalk, self-heating and total supply current are unqualified.',
);
catalogLimit(
  ['LM4040-N A 2.5 V', 'LM4040-N C 2.5 V', 'LM4040-N C 5 V'],
  'package',
  'UNMODELED_THIRD_PAD',
  'The model checks the two active terminals. SOT-23 pin 3 is outside the model. Simulation cannot verify its datasheet wiring restriction.',
);
catalogLimit(
  ['INA148', 'AMC1300', 'AMC1311'],
  'accuracy',
  'COMMON_MODE_SENSITIVITY',
  'At high common-mode voltage the solver shunts can shift the measured output. Transfer and polarity checks do not qualify absolute accuracy.',
);
catalogLimit(
  ['TPD1E10B06', 'TPD2E001', 'TPD2E2U06'],
  'surge',
  'STATIC_CLAMP_ONLY',
  'Only the low-current clamp response has been checked. The model does not establish ESD or surge survival.',
);
catalogLimit(
  ['BZX55C5V1', 'BZX55C18', 'BZM55C2V4', 'ZMY7V5'],
  'temperature',
  'NOMINAL_CLAMP_ONLY',
  'Forward and reverse responses have been checked at 25 °C. This does not establish temperature drift or pulse capacity.',
);
catalogLimit(
  ['TLC555'],
  'startup',
  'RAMP_DEPENDENT_STARTUP',
  'The astable test used a 5 µs supply rise. Applying the final supply at time zero failed to converge.',
);
catalogLimit(
  ['INA180A1', 'INA181A1'],
  'convergence',
  'ZERO_CROSSING_SENSITIVITY',
  'A return-to-zero shunt test at 12 V common mode failed to converge at a 200 ns maximum step. At 50 ns the same test completed.',
);
catalogLimit(
  ['TPS25940A', 'TPS25940L'],
  'fault_response',
  'CURRENT_LIMIT_ONLY',
  'Load current, current limiting and monitor output have been checked. Thermal shutdown, latch and retry timing are unqualified.',
);
catalogLimit(
  ['TPS54360'],
  'efficiency',
  'UNQUALIFIED_INPUT_POWER',
  'Switching and output regulation have been checked. The input power and losses are unqualified.',
);

catalogLimit(
  catalogModels.filter((m) => m.rule || m.nominalLogic).map((m) => m.family),
  'nominal_transfer',
  'CATALOG_PARAMETER_APPROXIMATION',
  'A frozen first-order model uses selected nominal catalog or datasheet values and shared family assumptions. It checks signal transfer only. Temperature, noise, production spread, protection, SOA and precise switching loss are unqualified.',
);
catalogLimit(
  catalogModels.filter((m) => m.rule || m.nominalLogic).map((m) => m.family),
  'efficiency',
  'UNQUALIFIED_INPUT_POWER',
  'This catalog-parameter approximation is not calibrated for input-power efficiency.',
);

export function familyMeasurementEvidence(family, modelId) {
  const measurementLimits = limits.filter(
    (l) => l.family === family && (!modelId || l.modelId === modelId),
  );
  return {
    ...(measurementLimits.length && { measurementLimits }),
    ...(family === 'LM5001' && { maximumTransientStepSeconds: 1e-8 }),
  };
}

export function measurementLimitsForModels(models) {
  return limits.filter((l) => models.some((m) => m.id === l.modelId && m.sha256 === l.sha256));
}
