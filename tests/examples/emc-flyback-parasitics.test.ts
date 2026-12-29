import { passiveValue } from '../../lib/passive-value';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { createCapabilityHost } from '../../api/capabilities';
import { ProjectCore } from '../../core/project-core';
import { PCBProjectSync } from '../../lib/pcb/project-sync';
import { pcbPinKey, schematicPCBNets } from '../../lib/pcb/sync';
import { findSchematic, projectFromNativeFiles } from '../../lib/project/model';
import { schematicSheetBlocks } from '../../lib/schematic/hierarchy';
import { child, val } from '../../lib/kicad/sexpr';
import { registerWorkbenchPluginCapabilities } from '../../lib/workbench-plugins';
import { reduceCopperNetwork } from '../../plugins/layout-parasitics/domain/connection-simplification';
import type { ParasiticsTerminalResult } from '../../plugins/layout-parasitics/domain/measurement';
import type { LayoutParasiticsNetwork } from '../../plugins/layout-parasitics/domain/network';
import type { prepareParasiticsSchematicImport } from '../../plugins/layout-parasitics/domain/schematic-import';
import { registerLayoutParasiticsCapability } from '../../plugins/layout-parasitics/renderer/capabilities';
import { bundledWorkbenchCatalog } from '../../server/plugins/workbench.mjs';
import { assertTaggedSheetImport } from '../../scripts/test-support/child-sheet.mjs';

type NativeFiles = Parameters<typeof projectFromNativeFiles>[0];
type ImportResult = Omit<ReturnType<typeof prepareParasiticsSchematicImport>, 'project'> & {
  revision: number;
};
type BranchValues = { resistanceOhm: number; inductanceNh: number };

const { readNativeProject } = createRequire(import.meta.url)(
  '../../electron/native-project.cjs',
) as {
  readNativeProject: (entry: string) => Promise<NativeFiles>;
};
const nativeEntry = fileURLToPath(
  new URL('../../examples/emc-flyback/emc-flyback.kicad_pro', import.meta.url),
);
const sourceFiles = (bundle: NativeFiles) => new Map(bundle.files.map((file) => [file.name, file]));
const padLabelPart = (text: string) => text.replace(/[^A-Za-z0-9.-]+/g, '_').slice(0, 12) || 'pad';

function assertCopperModel(network: LayoutParasiticsNetwork) {
  const model = reduceCopperNetwork(network);
  const nodes = new Map(network.nodes.map((node) => [node.id, node]));
  let junctionNumber = 1;
  for (const [id, junction] of model.junctions) {
    const node = nodes.get(id);
    assert.ok(node && !node.pad);
    const { name, ...geometry } = junction;
    assert.equal(name, `n${junctionNumber++}`);
    assert.deepEqual(geometry, node.junction);
  }
  const pairs = new Set<string>();
  for (const { from, to, resistanceOhm, inductanceNh } of model.branches) {
    const start = nodes.get(from);
    const end = nodes.get(to);
    assert.ok(start?.pad || model.junctions.has(from), `${from} must be a pad or copper junction`);
    assert.ok(end?.pad || model.junctions.has(to), `${to} must be a pad or copper junction`);
    assert.ok(start && end);
    assert.notEqual(from, to);
    assert.notEqual(start.island, null);
    assert.equal(start.island, end.island);
    const key = [from, to].sort().join(':');
    assert.ok(!pairs.has(key), `Duplicate branch ${key}`);
    pairs.add(key);
    assert.ok(Number.isFinite(resistanceOhm) && resistanceOhm > 0);
    assert.ok(Number.isFinite(inductanceNh) && inductanceNh > 0);
  }
  const ports = new Set<string>();
  for (const island of network.islands) {
    const pads = island.ports.filter((id) => nodes.get(id)?.pad);
    if (pads.length < 2) continue;
    for (const id of pads) ports.add(id);
    const edges = model.byIsland.get(island.id);
    assert.ok(edges, `Missing reduced island ${island.id}`);
    const junctions = [...model.junctions.keys()].filter(
      (id) => nodes.get(id)?.island === island.id,
    );
    const endpoints = new Set([...pads, ...junctions]);
    assert.deepEqual(new Set(edges.keys()), endpoints);
    const visited = new Set([pads[0]]);
    for (const id of visited) {
      for (const neighbor of edges.get(id)!.keys()) visited.add(neighbor);
    }
    assert.deepEqual(
      visited,
      endpoints,
      'Reduction preserves connectivity between pads and retained copper junctions',
    );
  }
  assert.deepEqual(new Set(model.ports), ports);
  const aliases = new Set(network.islands.flatMap((island) => island.ports.slice(1)));
  const node = (name: string) => (aliases.has(name) ? 'p' + name : name);
  const lines = new Set(network.spice.split('\n'));
  for (const { id, from, to, resistanceOhm } of network.branches)
    assert.ok(lines.has(`R${id} ${node(from)} ${node(to)} ${resistanceOhm}`));
  for (const { ports, peec } of network.islands) {
    for (let i = 0; i < ports.length - 1; i++) {
      const row = peec.inductanceNh[i],
        port = ports[i + 1];
      assert.ok(lines.has(`L${i + 1} ${port} p${port} ${row[i] * 1e-9}`));
      for (let j = 0; j < i; j++) {
        const k = row[j] / Math.sqrt(row[i] * peec.inductanceNh[j][j]);
        assert.ok(Math.abs(k) <= 1);
        if (k !== 0) assert.ok(lines.has(`K${i + 1}_${j + 1} L${i + 1} L${j + 1} ${k}`));
      }
    }
  }
  return { model, nodes, network };
}

function assertRoundedValue(actual: string, expected: number, kind: 'R' | 'L') {
  assert.ok(
    Math.abs(passiveValue(actual, kind) / Number(expected.toPrecision(2)) - 1) < 1e-12,
    `Expected ${actual} to represent ${expected} to two significant figures`,
  );
}

function portResistance(
  links: ReadonlyMap<string, ReadonlyMap<string, { resistanceOhm: number }>>,
  start: string,
  ground: string,
) {
  const ports = [start, ...[...links.keys()].filter((id) => id !== start && id !== ground)];
  const rowOf = new Map(ports.map((id, index) => [id, index]));
  const matrix = ports.map((id, row) => {
    const values = new Float64Array(ports.length);
    for (const [other, { resistanceOhm }] of links.get(id)!) {
      const conductance = 1 / resistanceOhm;
      values[row] += conductance;
      const column = rowOf.get(other);
      if (column !== undefined) values[column] -= conductance;
    }
    return values;
  });
  // Ground one pad and eliminate the floating junctions and unused pads. The
  // retained conductance is the current drawn at one volt from the other pad.
  for (let pivot = matrix.length - 1; pivot > 0; pivot--) {
    for (let row = 0; row < pivot; row++) {
      const factor = matrix[row][pivot] / matrix[pivot][pivot];
      for (let column = 0; column < pivot; column++)
        matrix[row][column] -= factor * matrix[pivot][column];
    }
  }
  return 1 / matrix[0][0];
}

function assertFlybackInputJunction({
  model,
  nodes,
  network,
}: ReturnType<typeof assertCopperModel>) {
  const junctions = [...model.junctions.entries()];
  assert.equal(junctions.length, 1, 'VIN_N has one real copper junction and one route bend');
  const [[junctionId, junction]] = junctions;
  assert.deepEqual(junction, { x: 86.469, y: 71.6, layer: 'F.Cu', name: 'n1' });
  assert.ok(network.meshLayers.some((m) => m.layer === 'F.Cu'));
  assert.equal(model.branches.length, 3);

  const connectedPads = new Set<string>();
  for (const { from, to, resistanceOhm, inductanceNh } of model.branches) {
    assert.ok(from === junctionId || to === junctionId, 'Each VIN_N branch terminates at the T');
    const padId = from === junctionId ? to : from;
    const pad = nodes.get(padId)?.pad;
    assert.ok(pad);
    const label = `${pad.reference}.${pad.number}`;
    connectedPads.add(label);
    assert.ok(resistanceOhm > 0 && inductanceNh > 0);
    // Each electrode is a true separator in the raw surface graph as well.
    const seen = new Set([padId]);
    for (const id of seen)
      for (const edge of network.branches) {
        const other = edge.from === id ? edge.to : edge.to === id ? edge.from : null;
        if (other && other !== junctionId) seen.add(other);
      }
    assert.equal(model.ports.filter((port) => seen.has(port)).length, 1);
  }
  assert.deepEqual(connectedPads, new Set(['L1.3', 'CM2.1', 'J2.1']));
  const [island] = network.islands;
  assert.deepEqual(new Set(island.ports), new Set(model.ports));
  assert.ok(!island.ports.includes(junctionId));
  assert.ok(
    network.spice.split('\n').includes(`.subckt ${island.subcircuit} ${island.ports.join(' ')}`),
  );
}

test('EMC Flyback verifies Net and Terminal parasitics for every native PCB net', async (t) => {
  const native = await readNativeProject(nativeEntry);
  const project = projectFromNativeFiles(native);
  const pcb = project.pcb!;
  const sync = new PCBProjectSync(project);
  const core = new ProjectCore(project, {
    prepare: (next, previous) => sync.prepare(next, previous)?.project ?? next,
  });
  const baseline = sourceFiles(core.getNativeFiles());
  assert.deepEqual(baseline, sourceFiles(native));
  const original = projectFromNativeFiles(core.getNativeFiles()).schematic;
  const host = createCapabilityHost({ revision: () => String(core.getSnapshot().revision) });
  const previousWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: { openpe: { connection: async () => ({ base: 'http://fixture', token: 'fixture' }) } },
  });
  t.mock.method(globalThis, 'fetch', async (url: RequestInfo | URL) => {
    assert.equal(new URL(String(url)).pathname, '/api/workbench-plugins');
    return Response.json(bundledWorkbenchCatalog());
  });
  const disposePlatform = registerWorkbenchPluginCapabilities(host);
  const disposeParasitics = registerLayoutParasiticsCapability(
    host,
    () => core.getSnapshot(),
    (next) => core.commitProject(next),
  );
  t.after(() => {
    disposeParasitics();
    disposePlatform();
    host.dispose();
    if (previousWindow) Object.defineProperty(globalThis, 'window', previousWindow);
    else Reflect.deleteProperty(globalThis, 'window');
  });
  await host.query('workbench.plugins.list', { refresh: true });

  async function verifyImport(
    input: ({ netId: string } | { startId: string; endId: string }) & { frequencyHz?: number },
    branches: readonly BranchValues[],
    portCount: number,
    net?: ReturnType<typeof assertCopperModel>,
  ) {
    const before = core.getSnapshot();
    try {
      const imported = (await host.execute(
        'parasitics.importSchematic',
        { boardId: pcb.id, ...input },
        { actor: 'human', expectedRevision: String(before.revision) },
      )) as ImportResult;
      assert.notEqual(imported.schematicId, original.id);
      assert.equal(imported.branchCount, branches.length);
      assert.equal(imported.portCount, portCount);
      const frequencyHz = input.frequencyHz ?? 0;
      assert.equal(imported.frequencyHz, frequencyHz);
      assert.match(imported.blockTitle, /^Inherited R\/L · /);
      assert.equal(
        imported.blockTitle.includes(' · Equiv.'),
        !!net?.model.approximatedIslands.size,
      );
      assert.equal(imported.blockTitle.includes(' · Terminal'), 'startId' in input);
      if (frequencyHz > 0) assert.ok(imported.blockTitle.endsWith(' · 100 kHz'));
      assert.equal(imported.revision, core.getSnapshot().revision);
      assert.equal(core.getSnapshot().project!.pcb, before.project!.pcb);
      assert.equal(core.getSnapshot().undoDepth, before.undoDepth + 1);

      const current = core.getNativeFiles();
      const currentFiles = sourceFiles(current);
      assert.deepEqual(
        [...currentFiles.keys()].sort(),
        [...baseline.keys(), 'sheets/copper-rl.kicad_sch'].sort(),
      );
      for (const [name, file] of baseline)
        if (name === 'emc-flyback.kicad_sch')
          assert.notEqual(currentFiles.get(name)?.source, file.source);
        else if (name.endsWith('.kicad_sch')) assert.deepEqual(currentFiles.get(name), file, name);

      const restored = projectFromNativeFiles(current);
      assert.deepEqual(restored.schematic.parts, original.parts);
      assert.ok(
        schematicSheetBlocks(restored.schematic).some(
          ({ id, name }) => id === imported.blockId && name === imported.blockTitle,
        ),
      );
      const schematic = findSchematic(restored, imported.schematicId)!;
      const { parts, labels, wires } = schematic;
      assertTaggedSheetImport(native, current, parts);
      assert.equal(parts.length, branches.length * 2);
      assert.equal(labels.length, branches.length * 2);
      assert.equal(wires.length, branches.length * 3);
      const endpointCount = portCount + (net?.model.junctions.size ?? 0);
      assert.equal(new Set(labels.map(({ text }) => text)).size, endpointCount);
      const nativeNets = schematicPCBNets(schematic);
      const byPin = new Map(
        nativeNets.flatMap((net) => net.pins.map((pin) => [pin, net] as const)),
      );
      const endpointLabels = new Map<string, string>();
      for (const [index, { resistanceOhm, inductanceNh }] of branches.entries()) {
        const [resistor, inductor] = parts.slice(index * 2, index * 2 + 2);
        const [start, end] = labels.slice(index * 2, index * 2 + 2);
        const [left, , right] = wires.slice(index * 3, index * 3 + 3);
        assert.equal(start.rotation, 180);
        assert.equal(end.rotation, 0);
        assert.deepEqual(left.a, { x: start.x, y: start.y });
        assert.deepEqual(right.b, { x: end.x, y: end.y });
        assert.equal(left.a.y, left.b.y);
        assert.equal(right.a.y, right.b.y);
        const leftLength = left.b.x - left.a.x;
        const rightLength = right.b.x - right.a.x;
        assert.ok(leftLength > 0 && Math.abs(leftLength - rightLength) < 1e-8);
        assert.equal(resistor.libId, 'Device:R');
        assert.equal(inductor.libId, 'Device:L');
        assertRoundedValue(resistor.value, resistanceOhm, 'R');
        assertRoundedValue(inductor.value, inductanceNh * 1e-9, 'L');
        for (const part of [resistor, inductor]) {
          assert.equal(val(child(part.raw!, 'on_board')), 'no');
          assert.equal(val(child(part.raw!, 'exclude_from_sim')), 'yes');
        }
        const rNets = ['1', '2'].map((pin) => byPin.get(pcbPinKey(resistor.ref, pin)));
        const lNets = ['1', '2'].map((pin) => byPin.get(pcbPinKey(inductor.ref, pin)));
        const series = rNets.find((net) => net && lNets.includes(net));
        assert.equal(series?.pins.length, 2);
        assert.equal(rNets.find((net) => net !== series)?.name, start.text);
        assert.equal(lNets.find((net) => net !== series)?.name, end.text);
        if (net) {
          const { from, to } = net.model.branches[index];
          for (const [endpoint, label] of [
            [from, start.text],
            [to, end.text],
          ] as const) {
            const pad = net.nodes.get(endpoint)?.pad;
            if (pad) {
              const basename = `${padLabelPart(pad.reference)}.${padLabelPart(pad.number)}`;
              assert.ok(label.startsWith(basename), `${label} must name ${basename}`);
              assert.match(label.slice(basename.length), /^(?:_\d+)?$/);
            } else {
              const junction = net.model.junctions.get(endpoint);
              assert.ok(junction);
              assert.equal(label, `${junction.name}`);
            }
            if (endpointLabels.has(endpoint)) assert.equal(label, endpointLabels.get(endpoint));
            endpointLabels.set(endpoint, label);
          }
        }
      }
      if (net) {
        assert.equal(endpointLabels.size, endpointCount);
        assert.equal(new Set(endpointLabels.values()).size, endpointCount);
        for (const junction of net.model.junctions.keys()) {
          const name = endpointLabels.get(junction);
          const nativeNet = nativeNets.find((entry) => entry.name === name);
          const degree: number = net.model.branches.filter(
            ({ from, to }) => from === junction || to === junction,
          ).length;
          assert.equal(
            nativeNet?.pins.length,
            degree,
            `Native labels must join all branches at ${name}`,
          );
        }
      }
    } finally {
      if (core.getSnapshot().undoDepth > before.undoDepth) assert.ok(core.undo());
      assert.equal(core.getSnapshot().undoDepth, before.undoDepth);
      assert.deepEqual(sourceFiles(core.getNativeFiles()), baseline);
    }
  }

  assert.equal(pcb.nets.length, 40);
  const pads = pcb.footprints.flatMap((footprint) => footprint.pads);
  const standalone = new Set(['unconnected-(T1-AUX_dot-Pad5)', 'unconnected-(T1-AUX-Pad6)']);
  for (const net of pcb.nets) {
    await t.test(net.name, async () => {
      const netInput = { boardId: pcb.id, netId: net.id };
      const netPads = pads.filter(({ netId }) => netId === net.id);
      const before = core.getSnapshot();
      const queryNet = async (frequencyHz: number) =>
        assertCopperModel(
          (await host.query('parasitics.extractNetwork', {
            ...netInput,
            frequencyHz,
          })) as LayoutParasiticsNetwork,
        );
      const dc = await queryNet(0);
      if (standalone.has(net.name)) {
        const [pad, ...others] = netPads;
        assert.ok(pad);
        assert.equal(others.length, 0);
        assert.equal(dc.network.spice, '');
        assert.deepEqual(dc.network.islands, []);
        assert.equal(dc.model.branches.length, 0);
        assert.deepEqual(
          [...dc.nodes.values()].map((node) => [node.island, node.pad?.id]),
          [[null, pad.id]],
        );
        await assert.rejects(
          host.execute('parasitics.importSchematic', netInput),
          /no copper branches/,
        );
        assert.equal(core.getSnapshot(), before);
        return;
      }

      assert.ok(dc.model.branches.length > 0, 'Expected a modeled connection for this net');
      const [from, to] = dc.model.ports;
      const terminalInput = {
        boardId: pcb.id,
        startId: dc.nodes.get(from)!.pad!.id,
        endId: dc.nodes.get(to)!.pad!.id,
      };
      const queryTerminal = async (frequencyHz: number) => {
        const measured = (await host.query('parasitics.measure', {
          ...terminalInput,
          frequencyHz,
        })) as ParasiticsTerminalResult;
        assert.equal(measured.netId, net.id);
        assert.equal(measured.frequencyHz, frequencyHz);
        assert.ok(measured.shortestLengthMm > 0);
        assert.ok(measured.equivalentResistanceOhm > 0);
        assert.ok(measured.equivalentInductanceNh > 0);
        assert.deepEqual(measured.spice.match(/^[RL]\d+ .+$/gm), [
          `R1 p1 rl1 ${measured.shortestResistanceOhm}`,
          `L1 rl1 p2 ${measured.routeSelfInductanceNh * 1e-9}`,
        ]);
        return measured;
      };
      const measured = await queryTerminal(0);
      const resistance = portResistance(
        dc.model.byIsland.get(dc.nodes.get(from)!.island!)!,
        from,
        to,
      );
      assert.ok(
        Math.abs(resistance / measured.equivalentResistanceOhm - 1) < 1e-7,
        'The reduced copper network preserves the Terminal DC resistance',
      );
      const ac = await queryNet(100_000);
      assert.equal(ac.model.branches.length, dc.model.branches.length);
      for (const result of [dc, ac]) {
        if (net.name === 'VIN_N') assertFlybackInputJunction(result);
        const connectedPads = [...result.nodes.values()].filter((node) => node.pad);
        assert.deepEqual(
          new Set(connectedPads.map((node) => node.pad!.id)),
          new Set(netPads.map(({ id }) => id)),
        );
        const islands = new Set(connectedPads.map(({ island }) => island));
        assert.equal(islands.size, 1, 'Every pad of the routed net belongs to the same island');
        assert.ok(!islands.has(null));
      }
      const measuredAC = await queryTerminal(100_000);
      assert.equal(core.getSnapshot(), before);
      const verifyTerminalImport = (result: ParasiticsTerminalResult) =>
        verifyImport(
          { ...terminalInput, frequencyHz: result.frequencyHz },
          [
            {
              resistanceOhm: result.shortestResistanceOhm,
              inductanceNh: result.routeSelfInductanceNh,
            },
          ],
          2,
        );
      await verifyImport(netInput, dc.model.branches, dc.model.ports.length, dc);
      await verifyTerminalImport(measured);
      if (net.name === 'PGND') {
        assert.ok(ac.model.approximatedIslands.size);
        await verifyImport(
          { ...netInput, frequencyHz: 100_000 },
          ac.model.branches,
          ac.model.ports.length,
          ac,
        );
        await verifyTerminalImport(measuredAC);
      }
    });
  }
  assert.deepEqual(sourceFiles(await readNativeProject(nativeEntry)), sourceFiles(native));
});
