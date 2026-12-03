import {
  buildSpiceDeck,
  defaultTransient,
} from '../plugins/spice-simulation/host/spice-format.mjs';

// The LM5001 vendor oscillator has an 83 ns timing element. At 2 us the
// solver can complete the transient with no switching. Match the qualified
// desktop ceiling for every bound instance, including mixed schematics.
export function headlessTransientDeck(circuit, stop, requestedStep) {
  const config = { ...defaultTransient(circuit), stop, step: requestedStep };
  let deck = buildSpiceDeck(circuit, config);
  if (
    (deck.modelId === 'reference-lm5001' || deck.modelIds?.includes('reference-lm5001')) &&
    config.step > 1e-8
  ) {
    config.step = 1e-8;
    deck = buildSpiceDeck(circuit, config);
  }
  return { config, deck };
}
