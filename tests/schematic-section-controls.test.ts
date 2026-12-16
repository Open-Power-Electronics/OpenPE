import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import PartProperties from '../components/PartProperties';
import { createPart, emptyCircuit } from '../lib/circuit';
test('component Properties omit the section picker for both Real and Virtual parts', () => {
  const circuit = emptyCircuit();
  for (const footprint of ['', 'Resistor_SMD:R_0805_2012Metric']) {
    const part = createPart(circuit, 'R', 0, 0);
    if (footprint) part.fields = { Footprint: footprint };
    const markup = renderToStaticMarkup(
      createElement(PartProperties, { circuit, part, onSave: () => true }),
    );
    assert.match(markup, /aria-label="Component reference"/);
    assert.doesNotMatch(markup, /aria-label="Schematic section"/);
  }
});
