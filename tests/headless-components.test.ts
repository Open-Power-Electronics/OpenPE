import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveHeadlessComponent } from '../scripts/headless-components.mjs';
import { createHeadlessProject } from '../scripts/headless-project.mjs';

test('a resolved identity supplies values and pin metadata to one atomic transaction', async () => {
  const id = 'NextPCB:8475_TEST';
  const product = {
    id,
    mpn: 'TEST',
    manufacturer: 'Yageo',
    description: 'RES 4.02K OHM 1% 1/8W 0805',
    package: '0805',
  };
  const part = await resolveHeadlessComponent(
    product,
    async () => {
      throw Error('Unexpected CAD read');
    },
    new AbortController().signal,
  );
  assert.equal(part.value, '4020');
  const session = createHeadlessProject({});
  const instance = {
    ref: 'R1',
    template: id,
    value: part.value,
    x: 25.4,
    y: 25.4,
    nets: { 1: 'A', 2: 'B' },
  };
  const accepted = session.applyDesign([instance], [part.template]);
  assert.throws(() => session.applyDesign([instance]), /Unknown part template/);
  assert.equal(session.inspect().revision, accepted.revision);
});
test('a matching MPN from another manufacturer cannot inherit a reviewed controller binding', async () => {
  const product = {
    id: 'NextPCB:9190_LM2596T-ADJ',
    mpn: 'LM2596T-ADJ',
    manufacturer: 'HGSEMI',
    description: 'DC-DC converter',
    package: 'TO220-5',
  };
  await assert.rejects(
    resolveHeadlessComponent(
      product,
      async () => {
        throw Error('This component has no native KiCad symbol.');
      },
      new AbortController().signal,
    ),
    { code: 'COMPONENT_SYMBOL_UNAVAILABLE' },
  );
});
