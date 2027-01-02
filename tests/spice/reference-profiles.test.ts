import assert from 'node:assert/strict';
import test from 'node:test';
import { child, quote } from '../../lib/kicad/sexpr';
import { partFields, unitPins } from '../../lib/library/catalog';
import { ownProjectData } from '../../lib/project/immutable';
import resource from '../../lib/reference-simulation.json';
import { exampleSimulationProfile } from '../../plugins/spice-simulation/domain/spice-examples';
import manifest from '../../resources/example-catalog/manifest.json';
import { referenceProfile } from '../../scripts/examples/references/simulation';
import { readExampleProject } from '../../scripts/read-example-project';

test('shared reference definitions reproduce each original instance in sheet order', () => {
  const originals = manifest.examples.map(({ id, title, modelId }) =>
    referenceProfile(readExampleProject(id).schematic, id, title, modelId),
  );
  const profiles = resource.profiles.map((profile) => ({
    ...profile,
    parts: profile.parts.map(({ ref, definition, value }) => ({
      ref,
      ...resource.definitions[definition],
      value,
    })),
  }));
  assert.equal(JSON.stringify(profiles), JSON.stringify(originals));
});

test('controller recognition respects the first binding and the current physical pins', () => {
  const id = 'reference-lm2596-to220-5-buck';
  const sheet = readExampleProject(id).schematic;
  const controller = sheet.parts.find((part) => part.ref === 'U1')!;
  const binding = partFields(controller)['Sim.Library'];
  assert.ok(binding);
  const owned = ownProjectData(sheet);
  assert.equal(exampleSimulationProfile(owned)?.id, id);
  const first = exampleSimulationProfile(owned)!;
  const expected = structuredClone(first);
  const selected = first.parts.find((part) => part.kind === 'X')!;
  selected.sim['Sim.Library'] = 'caller change';
  selected.pinOrder.reverse();
  selected.terminals.length = 0;
  first.directives.push('caller change');
  first.options.changed = 'true';
  if (first.input) first.input.minimum = -1;
  assert.deepEqual(exampleSimulationProfile(owned), expected);
  const invalid = {
    ...sheet.parts.find((part) => part.ref === 'R1')!,
    fields: { 'Sim.Library': binding },
  };
  assert.equal(exampleSimulationProfile({ ...owned, parts: [invalid, controller] }), undefined);
  const library = sheet.libraries[controller.libId];
  const pin = child(unitPins(library)[0], 'number')!;
  // Caller-owned arrays can be shallow-frozen while nested pin data changes.
  Object.freeze(library);
  assert.equal(exampleSimulationProfile(sheet)?.id, id);
  pin[1] = quote('changed');
  assert.equal(exampleSimulationProfile(sheet), undefined);
  const changed = ownProjectData(sheet, owned);
  assert.equal(exampleSimulationProfile(changed), undefined);
  assert.equal(exampleSimulationProfile(owned)?.id, id);
});
