import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import path from 'node:path';
import { readFile } from 'node:fs/promises';
import { parseProject, serializeProject } from '../../lib/project/model';
import { ProjectCore } from '../../core/project-core';
import { partFields, displayPartValue, unitGraphics } from '../../lib/library/catalog';
import { preparePartProperties, simulationSourceProperties } from '../../lib/part-properties';
import {
  projectFromNativeFiles,
  projectNativeFiles,
  projectSchematicPages,
} from '../../lib/kicad/project';
import { child, children, quote } from '../../lib/kicad/sexpr';
import { participatesInSimulation } from '../../lib/simulation/participation';
import {
  buildSpiceDeck,
  defaultTransient,
  simulationSupportError,
  spiceCircuitForPages,
  spiceLibrary,
  type SpiceCircuit,
} from '../../plugins/spice-simulation/domain/spice';
import {
  powerCircuit,
  unpackPowerProfile,
} from '../../plugins/spice-simulation/domain/power-circuit';
import { createSimulationModelStore } from '../../server/example-models.mjs';
import { projectSimulationModels } from '../../server/project/models.mjs';
import { verifyProjectModelBytes } from '../../server/project/model-files.mjs';
import { circuitFor, deckFor, sheetFor } from '../fixtures/power-examples';
import lock from '../../resources/power-models-lock.json';
import resource from '../../plugins/spice-simulation/domain/power-spice-profiles.json';

const { readNativeProject } = createRequire(import.meta.url)('../../electron/native-project.cjs');
const { spiceModelDeclarations } = createRequire(import.meta.url)(
  '../../plugins/spice-simulation/host/spice-model-declarations.cjs',
);
const projectFor = async (stem: string) =>
  projectFromNativeFiles(
    await readNativeProject(path.resolve('examples', stem, stem + '.kicad_pro')),
  );
const primary = {
  'boost-pfc': 'V(DC bus)',
  'usb-c-buck-boost': 'V(OUT_P)',
  'bldc-inverter': 'V(Phase U–V)',
  'battery-balancer': 'V(Cell 8)',
  'llc-converter': 'V(LOAD_24V)',
  'synchronous-buck': 'V(Output)',
  'active-clamp-forward': 'V(Output)',
  'synchronous-sepic': 'V(Output)',
};
test('power-stage signature indices must name exact bundled strings', () => {
  const profile = resource.profiles['boost-pfc'];
  for (const index of [-1, 0.5, resource.signatures.length, Number.NaN]) {
    assert.throws(
      () => unpackPowerProfile({ ...profile, parts: { R1: index } }, resource.signatures),
      /Invalid bundled power-stage signature for R1/,
    );
  }
});

for (const key of Object.keys(primary) as (keyof typeof primary)[]) {
  test(
    key + ' stamps the native units once and exposes exactly its public library entries',
    async () => {
      const p = await projectFor(key),
        d = circuitFor(p);
      const c = defaultTransient(d);
      const { devices, profile } = powerCircuit(d, key);
      assert.deepEqual(profile, unpackPowerProfile(resource.profiles[key], resource.signatures));
      const model = lock.projects[key],
        source = await readFile(path.join('examples', key, model.file));
      const entries = spiceModelDeclarations(source).models;
      assert.equal(createHash('sha256').update(source).digest('hex'), model.sha256);
      assert.deepEqual(entries.map((t: { name: string }) => t.name).sort(), profile.entries);
      const deck = buildSpiceDeck(d, c);
      // Result lookup receives the same compact snapshot as Run. Root flags
      // are compacted there, while child symbols retain the native spelling.
      const roundTrip = parseProject(serializeProject(p));
      assert.deepEqual(deckFor(roundTrip), deck, 'Snapshot must compile to the same transient');
      assert.deepEqual(deck.modelIds, [model.id]);
      assert.equal(deck.traces[0].label, primary[key]);
      assert.equal(new Set(deck.traces.map((t) => t.vector)).size, deck.traces.length);
      const lines = deck.netlist.split('\n').map((l) => l.split(' '));
      assert.equal(lines.filter((row) => row[0] === '.include').length, 1);
      assert.ok(lines.some((row) => row.join(' ') === '.include example-model-0.lib'));
      for (const [ref, { part, kind, fields }] of devices) {
        const active = participatesInSimulation(part);
        const name = kind === 'SUBCKT' ? 'X' + ref : ref;
        const elements = lines.filter((row) => row[0] === name);
        assert.equal(elements.length, active ? 1 : 0, ref);
        if (!active) {
          assert.ok(!lines.some((row) => row[0] === 'X' + ref), ref);
          assert.ok(!deck.traces.some((t) => t.targets?.some((target) => target.id === part.id)));
        } else if (kind === 'SUBCKT') {
          const entry = entries.find((t: { name: string }) => t.name === fields['Sim.Name']);
          assert.ok(entry, ref);
          assert.equal(entry.pins.length, elements[0].length - 2, ref);
          assert.equal(elements[0].at(-1), entry.name);
        }
      }
      assert.equal(deck.netlist.includes(' uic\n'), key !== 'battery-balancer');
      assert.throws(() => buildSpiceDeck(d, { ...c, voltage: c.voltage + 1 }), /testbench/);
      assert.equal(buildSpiceDeck(d, { ...c, stop: c.stop * 2 }).stop, c.stop * 2);
      assert.throws(() => buildSpiceDeck(d, { ...c, step: Infinity }));
      assert.throws(() => buildSpiceDeck(d, { ...c, include: 'file' }), /settings/);
    },
  );
}

test('standalone converters keep load sensing and isolation on the intended terminals', async () => {
  for (const key of ['synchronous-buck', 'active-clamp-forward', 'synchronous-sepic'] as const) {
    const project = await projectFor(key);
    const deck = deckFor(project);
    const lines = new Map(
      deck.netlist.split('\n').map((line) => {
        const [key, ...nodes] = line.split(' ');
        return [key, nodes];
      }),
    );
    const [load, ground] = lines.get('R902')!;
    assert.notEqual(load, ground);
    const isolated = key === 'active-clamp-forward';
    if (isolated) {
      assert.notEqual(ground, '0');
      assert.deepEqual(lines.get('Riso'), [ground, '0', '100meg']);
      assert.deepEqual(lines.get('Ediff0'), ['diff0', '0', load, ground, '1']);
    } else assert.equal(ground, '0');
    assert.equal(deck.traces[0].vector, isolated ? 'v(diff0)' : 'v(' + load + ')');
  }
});

test('curated transients reject changed child wiring, pin definitions, participation and bindings before any stamps', async () => {
  const p = await projectFor('usb-c-buck-boost');
  const original = circuitFor(p);
  const c = defaultTransient(original);
  const reject = (mutate: (d: SpiceCircuit) => void, reason: RegExp) => {
    const pages = structuredClone(projectSchematicPages(p));
    const d = spiceCircuitForPages(pages);
    mutate(d);
    assert.match(simulationSupportError(d), reason);
    assert.throws(() => buildSpiceDeck(d, c), reason);
  };
  const controller = (d: SpiceCircuit) => d.parts.find((p) => p.ref === 'U5')!;
  const set = (name: string, value: string) => (d: SpiceCircuit) => {
    const part = controller(d);
    part.fields = { ...partFields(part), [name]: value };
  };
  reject((d) => {
    controller(d).excludeFromSimulation = true;
  }, /U5/);
  reject(set('Sim.Pins', '1=2 2=1'), /U5/);
  reject((d) => {
    const source = d.parts.find((t) => t.ref === 'I1')!;
    child(source.raw!, 'on_board')![1] = 'yes';
  }, /I1/);
  reject((d) => {
    controller(d).raw!.push(['dnp', 'no']);
  }, /U5/);
  reject(set('Sim.Name', 'PE_LM5176\n.include stolen.lib'), /U5/);
  reject(set('Sim.Library', lock.projects['llc-converter'].file), /restore/i);
  reject(set('Sim.Params', 'gain=1000'), /U5/);
  reject(set('Sim.Unknown', '12'), /U5/);
  reject((d) => {
    const part = controller(d);
    child(part.raw!, 'dnp')![1] = 'yes';
  }, /U5/);
  reject((d) => {
    const p = controller(d);
    const lib = spiceLibrary(d, p);
    const pin =
      children(unitGraphics(lib, p.unit || 1)[0], 'pin')[0] ??
      unitGraphics(lib, p.unit || 1).flatMap((u) => children(u, 'pin'))[0];
    child(pin, 'name')![1] = quote('ALTERED');
  }, /symbol pins/);
  reject((d) => {
    const p = controller(d);
    spiceLibrary(d, p).push(['property', quote('Sim.Device'), quote('V')]);
  }, /symbol pins/);
  reject((d) => {
    const part = d.parts.find((t) => t.ref === 'V1')!;
    part.fields = { ...partFields(part), 'Sim.Params': 'dc=24\n.end' };
  }, /parameter|numeric|source/i);
  reject((d) => {
    d.parts.find((t) => t.ref === 'R902')!.value = '100\n.end';
  }, /invalid|supported|value|resistan/i);
  reject((d) => {
    const page = d.pages!.find((p) => p.circuit.parts.some((t) => t.ref === 'I1'))!;
    page.circuit.wires.splice(0);
  }, /wiring|connected/i);
  reject((d) => {
    const page = d.pages!.find((p) => p.circuit.noConnects?.length)!;
    page.circuit.noConnects!.pop();
  }, /open power-stage/);
  reject((d) => {
    const ref = d.parts.find((t) => t.ref.startsWith('#'))!;
    ref.ref += '_ADDED';
  }, /restore/i);
  assert.match(simulationSupportError(sheetFor(p, 'U5')), /restore the reviewed/i);
  assert.equal(simulationSupportError(original), '');
});

test('child-source edits and passive parameters change solver input with whole-project native undo', async () => {
  const p = await projectFor('usb-c-buck-boost');
  const core = new ProjectCore(p);
  const current = () => core.getSnapshot().project!;
  const saved = () => projectNativeFiles(current());
  const before = saved();
  const board = () => saved().files.find((f) => f.name.endsWith('.kicad_pcb'))!.source;
  const pcb = board();
  const edit = (ref: string, value: string, parameter?: string) => {
    const drawing = sheetFor(current(), ref);
    const part = drawing.parts.find((q) => q.ref === ref)!;
    const fields = Object.entries(partFields(part))
      .filter(([key]) => !parameter || key !== 'Sim.Params')
      .map(([name, value]) => ({ name, value }));
    const rows = parameter
      ? [
          ...fields,
          ...simulationSourceProperties(part)!.rows.map((q) =>
            q.sourceKey === parameter ? { ...q, value } : q,
          ),
        ]
      : fields;
    const update = preparePartProperties(
      part,
      ref,
      parameter ? displayPartValue(part) : value,
      rows,
    )!;
    core.execute('part.properties', {
      schematicId: drawing.id,
      partId: part.id,
      reference: update.ref,
      value: update.value,
      fields: Object.entries(update.fields).map(([name, value]) => ({ name, value })),
    });
  };
  edit('V1', '16', 'dc');
  edit('I1', '0.35', 'y2');
  edit('R902', '15');
  const deck = deckFor(current());
  assert.match(deck.netlist, /^V1 \w+ \w+ DC 16$/m);
  assert.match(deck.netlist, /^I1 \w+ \w+ PULSE\(0 0\.35 /m);
  assert.match(deck.netlist, /^R902 \w+ \w+ 15$/m);
  assert.equal(board(), pcb);
  assert.deepEqual(deckFor(projectFromNativeFiles(saved())), deck);
  for (let i = 0; i < 3; i++) core.undo();
  assert.deepEqual(saved(), before);
});

test('bundled power models require pinned identity, intact project bytes and cancellation checks', async () => {
  const model = lock.projects['battery-balancer'];
  const signal = new AbortController().signal;
  const fail = async () => {
    throw new Error('No network is allowed.');
  };
  const store = createSimulationModelStore('test-results/power-model-store', fail);
  const bytes = await store(model.id, signal);
  verifyProjectModelBytes(model, bytes);
  const changed = Buffer.concat([bytes, Buffer.from('* changed\n')]);
  assert.throws(() => verifyProjectModelBytes(model, changed));
  const files = {
    read: async (id: string) => {
      assert.equal(id, 'granted');
      return changed;
    },
    write: async () => assert.fail('Changed bytes cannot be saved.'),
  };
  const models = projectSimulationModels({ simulationModels: [model] }, fail, files, 'granted');
  await assert.rejects(models.store(model.id, signal), /failed its integrity check/);
  await assert.rejects(models.store('../models/untrusted', signal), /Unsupported/);
  await assert.rejects(store(model.id, AbortSignal.abort()), /abort/i);
});
