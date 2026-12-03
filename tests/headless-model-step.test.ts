import assert from 'node:assert/strict';
import test from 'node:test';
import { createReferenceExample } from '../lib/reference-examples';
import { headlessTransientDeck } from '../scripts/headless-transient-deck.mjs';

test('a bound LM5001 limits the actual transient integration step', () => {
  const circuit = createReferenceExample('reference-lm5001-soic8-boost').schematic;
  for (const [requested, expected] of [
    [2e-6, 1e-8],
    [5e-9, 5e-9],
  ]) {
    const { config, deck } = headlessTransientDeck(circuit, 0.01, requested);
    assert.equal(config.step, expected);
    assert.equal(Number(deck.netlist.match(/^tran \S+ \S+ 0 (\S+)/m)?.[1]), expected);
  }
});
