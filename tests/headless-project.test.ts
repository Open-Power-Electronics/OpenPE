import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import nativeProject from '../electron/native-project.cjs';
import { projectFromNativeFiles, type KiCadProjectFiles } from '../lib/kicad-project';
import { partFields } from '../lib/library';
import { child, children, val } from '../lib/sexpr';
import { simulationModelDefinitions } from '../lib/simulation-models';
import { createHeadlessNativeIO, createHeadlessProject } from '../scripts/headless-project.mjs';

const resistor = (ref: string, x: number, nets: Record<string, string | null>) => ({
  ref,
  template: 'R',
  x,
  y: 25.4,
  nets,
});

test('one headless edit materializes pin networks, NC markers and hidden MPN through native I/O', async (t) => {
  const directory = await mkdtemp(path.join(tmpdir(), 'openpe-headless-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const io = await createHeadlessNativeIO({ directory, filename: 'design.kicad_pro' });
  const session = createHeadlessProject({ templates: [{ kind: 'R' }, { kind: 'GND' }], io });
  const first = session.applyDesign([
    { ...resistor('R1', 25.4, { '1': 'INPUT', '2': 'GND' }), fields: { MPN: 'R-10000' } },
    resistor('R2', 50.8, { '1': 'INPUT', '2': null }),
    { ref: '#PWR01', template: 'GND', x: 76.2, y: 25.4, nets: { '1': 'GND' } },
  ]);
  assert.equal(first.revision, '1');
  assert.ok(Object.isFrozen(session.project()));
  assert.ok(Object.isFrozen(session.project()!.schematic.parts));
  assert.equal((await session.erc()).revision, '1');
  assert.deepEqual(await session.save(), { revision: '1' });
  assert.match(await readFile(path.join(directory, 'design.kicad_sch'), 'utf8'), /\(no_connect\b/);
  const reopened = await session.reopen();
  assert.equal(reopened.inspect().revision, '0');
  assert.deepEqual(reopened.inspect().pins, first.pins);
  const part = reopened.project()!.schematic.parts.find(({ ref }) => ref === 'R1')!;
  assert.equal(partFields(part).MPN, 'R-10000');
  const mpn = children(part.raw!, 'property').find((property) => val(property) === 'MPN')!;
  assert.equal(val(child(mpn, 'hide')), 'yes');
  assert.equal(
    first.pins.find(({ ref, number }) => ref === 'R2' && number === '2')?.noConnect,
    true,
  );
  assert.equal(
    first.pins.find(({ ref, number }) => ref === '#PWR01' && number === '1')?.net,
    'GND',
  );

  const second = session.applyDesign([resistor('R3', 25.4, { '1': 'OUTPUT', '2': null })]);
  assert.equal(second.revision, '2');
  assert.deepEqual(new Set(second.pins.map(({ ref }) => ref)), new Set(['R3']));
  assert.deepEqual(reopened.inspect().pins, first.pins);
});

test('reviewed model references survive save and reopen and invalid replacements leave the revision intact', async () => {
  let saved: KiCadProjectFiles | undefined;
  const session = createHeadlessProject({
    io: {
      read() {
        assert.ok(saved);
        return saved;
      },
      write(bundle) {
        saved = bundle;
      },
    },
  });
  const model = { ...simulationModelDefinitions[0] };
  assert.deepEqual(session.setSimulationModels([model]), { revision: '1' });
  assert.throws(
    () => session.setSimulationModels([{ ...model, sha256: '0'.repeat(64) }]),
    /invalid simulation model/,
  );
  assert.equal(session.inspect().revision, '1');
  await session.save();
  const reopened = await session.reopen();
  assert.deepEqual(reopened.project().simulationModels, [model]);
  reopened.setSimulationModels([]);
  await reopened.save();
  assert.equal((await reopened.reopen()).project().simulationModels, undefined);
});

test('invalid pin assignments and coincident anchors leave the accepted project untouched', async () => {
  const session = createHeadlessProject({ templates: [{ kind: 'R' }, { kind: 'GND' }] });
  const first = resistor('R1', 25.4, { '1': 'INPUT', '2': 'GND' });
  session.applyDesign([first]);
  const accepted = session.project();
  assert.throws(
    () => session.applyDesign([first, { ...first, ref: 'R2' }]),
    /Conflicting pin anchors/,
  );
  assert.throws(() => session.applyDesign([first, { ...first, ref: 'r1', x: 50.8 }]), /distinct/);
  assert.throws(
    () => session.applyDesign([{ ...first, nets: { '1': 'INPUT' } }]),
    /Assign a network/,
  );
  assert.throws(
    () => session.applyDesign([{ ...first, nets: { ...first.nets, '3': 'OUT' } }]),
    /Unknown physical pin/,
  );
  assert.throws(
    () => session.applyDesign([{ ...first, fields: { 'Sim.Pins': '1=+ 2=-' } }]),
    /protected/,
  );
  assert.throws(
    () =>
      session.applyDesign([
        { ref: '#PWR01', template: 'GND', x: 76.2, y: 25.4, nets: { '1': 'VIN' } },
      ]),
    /native power network GND/,
  );
  assert.equal(session.project(), accepted);
  await assert.rejects(session.save(), /host has not granted/);
});

test('one trusted source symbol retains native pin mapping and can set a new DC value', async () => {
  const original = new URL(
    '../examples/lm2596-to220-5-buck/lm2596-to220-5-buck.kicad_pro',
    import.meta.url,
  );
  const { schematic } = projectFromNativeFiles(
    await nativeProject.readNativeProject(fileURLToPath(original)),
  );
  const part = schematic.parts.find(({ ref }) => ref === 'V1')!;
  let saved: KiCadProjectFiles | undefined;
  const session = createHeadlessProject({
    templates: [{ id: 'source', part, library: schematic.libraries[part.libId] }],
    io: {
      read() {
        assert.ok(saved);
        return saved;
      },
      write(bundle) {
        saved = bundle;
      },
    },
  });
  const result = session.applyDesign([
    {
      ref: 'V9',
      template: 'source',
      x: 25.4,
      y: 25.4,
      value: '11.8',
      nets: { '1': 'VIN', '2': 'GND' },
    },
  ]);
  await session.save();
  const { schematic: reopened } = (await session.reopen()).project();
  const source = reopened.parts[0];
  assert.equal(source.ref, 'V9');
  assert.equal(source.value, '${SIM.PARAMS}');
  assert.equal(partFields(source)['Sim.Pins'], '1=+ 2=-');
  assert.equal(partFields(source)['Sim.Params'], 'dc=11.8');
  assert.deepEqual(result.pins.map(({ number, net }) => [number, net]).sort(), [
    ['1', 'VIN'],
    ['2', 'GND'],
  ]);
  assert.equal(reopened.parts.length, 1);
  assert.doesNotMatch(JSON.stringify(result), /Sim\.Pins|Sim\.Params|11\.8/);
});
