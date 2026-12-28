import { readExampleProject } from '../../scripts/read-example-project';
import { circuitFor, deckFor } from '../fixtures/power-examples';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { parseCircuit } from '../../lib/circuit';
import { projectFromNativeFiles, projectNativeFiles } from '../../lib/project/model';
import models from '../../resources/power-models-lock.json';
import { createSimulationModelStore } from '../../server/example-models.mjs';
import { projectSimulationModels } from '../../server/project/models.mjs';
import {
  prepareProjectModelFiles,
  readProjectModelFile,
} from '../../server/project/model-files.mjs';
import {
  buildSpiceDeck,
  defaultTransient,
  simulationSupportError,
  simulationSpiceNets,
} from '../../plugins/spice-simulation/domain/spice';
import profile from '../../lib/emc-flyback-simulation.json';
import { prepareEmcFlybackValues } from '../../scripts/examples/emc-flyback/values';
import { prepareEmcFlybackModelBindings } from '../../scripts/examples/emc-flyback/model-bindings';
import { prepareEmcFlybackTestbench } from '../../scripts/examples/emc-flyback/testbench';

const model = models.projects['emc-flyback'];
const source = readFileSync(
  'resources/example-catalog/sources/emc-flyback/design/emc_flyback.kicad_sch',
  'utf8',
);
const fixture = () => {
  const circuit = parseCircuit(source);
  prepareEmcFlybackValues(circuit);
  prepareEmcFlybackModelBindings(circuit);
  prepareEmcFlybackTestbench(circuit);
  return circuit;
};
test('the actual KiCad 10 Home template compiles every declared dissipative terminal vector', () => {
  const project = readExampleProject('emc-flyback-demo');
  const before = JSON.stringify(project),
    deck = deckFor(project);
  assert.equal(simulationSupportError(circuitFor(project)), '');
  const paths = deck.traces.filter((trace) => trace.dissipation);
  assert.equal(paths.length, 26);
  for (const trace of paths)
    for (const node of [trace.dissipation!.positiveNode, trace.dissipation!.negativeNode])
      assert.ok(
        node === '0' ||
          deck.traces.some((voltage) => voltage.unit === 'V' && voltage.vector === `v(${node})`),
      );
  assert.equal(JSON.stringify(project), before);
});
test('EMC Flyback model signatures and behavioural library bind the pinned source bytes', () => {
  assert.equal(createHash('sha256').update(source).digest('hex'), profile.sourceSha256);
  const control = readFileSync(
    'resources/example-catalog/sources/emc-flyback/simulation/EMC_flyback_control.lib',
  );
  assert.equal(createHash('sha256').update(control).digest('hex'), profile.controlSha256);
  const d = fixture(),
    before = JSON.stringify(d),
    config = defaultTransient(d),
    deck = buildSpiceDeck(d, config);
  assert.equal(simulationSupportError(d), '');
  assert.equal(config.stop, 0.01);
  assert.equal(config.step, 5e-9);
  assert.deepEqual(deck.modelIds, [model.id]);
  assert.deepEqual(deck.netlist.match(/^\.include .+$/gm), ['.include example-model-0.lib']);
  const library = readFileSync(path.join('examples/emc-flyback', model.file));
  assert.equal(createHash('sha256').update(library).digest('hex'), model.sha256);
  assert.deepEqual(library.subarray(0, control.length), control);
  assert.match(deck.netlist, /MQ1 \w+ \w+ emc_source EMC_IRF520N/);
  assert.match(deck.netlist, /^R22 \w+ n\d+ 100$/m);
  assert.match(deck.netlist, /^I1 emc_load n\d+ PULSE\(/m);
  const pulse = /^I1 emc_load n\d+ PULSE\(([^)]+)\)$/m
    .exec(deck.netlist)![1]
    .split(' ')
    .map(Number);
  for (const [index, expected] of [0.5, 0, 0.002, 0.00001, 0.00001, 0.002, 1].entries())
    assert.ok(Math.abs(pulse[index] - expected) < 1e-18);
  assert.doesNotMatch(deck.netlist, /^\.(?:model|subckt)\b/im);
  const q = d.parts.find((p) => p.ref === 'Q1')!,
    net = simulationSpiceNets(d);
  assert.equal(
    net.node(
      d.parts.find((p) => p.ref === 'U1')!,
      '5',
    ),
    '0',
  );
  assert.notEqual(
    net.node(
      d.parts.find((p) => p.ref === 'U3')!,
      '3',
    ),
    '0',
  );
  assert.deepEqual(
    deck.traces.find((t) =>
      t.targets?.some((target) => target.kind === 'current' && target.id === q.id),
    )?.dissipation,
    {
      positivePin: '2',
      negativePin: '3',
      positiveNode: deck.traces
        .find((t) =>
          t.targets?.some(
            (target) => target.kind === 'voltage' && target.id === q.id && target.pin === 1,
          ),
        )!
        .vector.slice(2, -1),
      negativeNode: 'emc_source',
      method: 'mosfet',
    },
  );
  assert.match(deck.traces[0].label, /VOUT/);
  assert.equal(JSON.stringify(d), before);
});

test('The EMC Flyback library survives native Save as, offline resolution and changed-byte rejection', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'openpe-emc-models-'));
  try {
    const project = readExampleProject('emc-flyback-demo');
    assert.deepEqual(project.simulationModels, [model]);
    const bundle = projectNativeFiles(project, 'copy.kicad_pro');
    const reopened = projectFromNativeFiles(bundle);
    assert.deepEqual(reopened.simulationModels, [model]);
    const destination = path.join(root, 'copy.kicad_pro');
    const store = createSimulationModelStore(root, async () => {
      throw new Error('EMC Flyback models must never use the network.');
    });
    const signal = new AbortController().signal;
    await prepareProjectModelFiles(reopened, destination, undefined, store, signal);
    const resolved = projectSimulationModels(
      reopened,
      undefined,
      {
        read: (_id: string, reference: typeof model) =>
          readProjectModelFile(destination, reference),
        write: async () => {},
      },
      'isolated-project',
    );
    const deck = deckFor(reopened);
    assert.deepEqual(deck.modelIds, [model.id]);
    const library = await resolved.store(model.id, signal);
    const expanded = deck.netlist.replace(/^\.include example-model-0\.lib$/m, () =>
      library.toString('utf8'),
    );
    assert.match(expanded, /^\.subckt UC3845B COMP FB ISENSE RTCT GN OUT VCC VREF$/m);
    assert.match(expanded, /^\.model EMC_IRF520N VDMOS\(Vto=3\.6 Kp=6 /m);
    assert.match(expanded, /^\.model EMC_ES2D D\(Is=1e-9 N=1\.8 /m);
    assert.match(expanded, /^\.model EMC_SS510C D\(Is=5e-5 N=1\.1 /m);
    const target = path.join(root, model.file);
    await writeFile(target, 'changed model');
    await assert.rejects(readProjectModelFile(destination, model), /integrity check/);
    await assert.rejects(
      prepareProjectModelFiles(reopened, destination, undefined, store, signal),
      /integrity check/,
    );
    assert.equal(await readFile(target, 'utf8'), 'changed model');
    const bundled = path.join(root, 'bundle');
    await mkdir(path.join(bundled, 'emc-flyback'), { recursive: true });
    const missing = createSimulationModelStore(
      root,
      async () => {
        throw new Error('Unexpected download');
      },
      bundled,
    );
    await assert.rejects(missing(model.id, signal), /Missing bundled/);
    await assert.rejects(store(model.id, AbortSignal.abort()), /abort/i);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
test('EMC Flyback permits supported native passive edits and only exposes timing controls', () => {
  const d = fixture(),
    r = d.parts.find((p) => p.ref === 'R15')!;
  r.value = '40k';
  const c = defaultTransient(d),
    deck = buildSpiceDeck(d, { ...c, stop: 0.007, step: 10e-9 });
  assert.match(deck.netlist, /R15 \w+ \w+ 40000/);
  assert.throws(() => buildSpiceDeck(d, { ...c, voltage: 30 }), /Electrical settings/);
  assert.throws(() => buildSpiceDeck(d, { ...c, step: 0 }), /Max. time step/);
});
test('EMC Flyback rejects changed topology, device substitution, unknown fields and unsupported assembly edits', () => {
  for (const mutate of [
    (d: ReturnType<typeof fixture>) => {
      d.parts.find((p) => p.ref === 'Q1')!.value = 'IRF540N';
    },
    (d: ReturnType<typeof fixture>) => {
      d.parts.find((p) => p.ref === 'L1')!.value = '23R';
    },
    (d: ReturnType<typeof fixture>) => {
      d.parts.find((p) => p.ref === 'R4')!.excludeFromSimulation = true;
    },
    (d: ReturnType<typeof fixture>) => {
      d.parts.find((p) => p.ref === 'R9')!.value = '4.7k\n.control';
    },
    (d: ReturnType<typeof fixture>) => {
      const p = d.parts.find((p) => p.ref === 'Q1')!;
      p.fields = { ...p.fields, 'Sim.Library': 'malicious.lib' };
    },
    (d: ReturnType<typeof fixture>) => {
      d.wires = [];
    },
  ]) {
    const d = fixture();
    mutate(d);
    assert.throws(() => buildSpiceDeck(d, defaultTransient(d)));
  }
});
