import {
  registerPcbDesignCapability,
  pcbDesignDocuments,
} from '../../plugins/pe-layout-skill/renderer/capabilities';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createCapabilityHost } from '../../api/capabilities';
import { createEmptyPCB } from '../../lib/pcb/layout';
import { createProject, findSchematic, type Project } from '../../lib/project/model';
import { schematicSheetBlocks } from '../../lib/schematic/hierarchy';
import { emptyCircuit, uid } from '../../lib/circuit';
import {
  LAYOUT_PARASITICS_PLUGIN_ID,
  SPICE_PLUGIN_ID,
  PCB_DESIGN_PLUGIN_ID,
} from '../../plugins/catalog.mjs';
import { registerLayoutParasiticsCapability } from '../../plugins/layout-parasitics/renderer/capabilities';
import type { ParasiticsTerminalResult } from '../../plugins/layout-parasitics/domain/measurement';
import {
  registerWorkbenchPluginCapabilities,
  workbenchPluginAvailability,
  workbenchPluginLifecycle,
} from '../../lib/workbench-plugins';

test('workbench plugin UI/Agent operations share refresh, lifecycle confirmation and fixed IDs', async () => {
  const previousWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const previousFetch = globalThis.fetch;
  const catalog = {
    controlsVersion: 1,
    browse: true,
    actions: ['install', 'uninstall', 'enable', 'disable'],
    warning: '',
    updatedAt: Date.now(),
    plugins: [
      {
        id: SPICE_PLUGIN_ID,
        name: 'SPICE',
        scope: 'application',
        marketplace: 'OpenPE Marketplace',
        description: 'Bundled transient simulation.',
        version: '1',
        installed: true,
        enabled: true,
        origin: 'openpe',
        managed: false,
      },
      {
        id: LAYOUT_PARASITICS_PLUGIN_ID,
        name: 'Layout Parasitics',
        scope: 'application',
        marketplace: 'OpenPE Marketplace',
        description: 'Bundled copper network extraction.',
        version: '1',
        installed: true,
        enabled: true,
        origin: 'openpe',
        managed: false,
      },
      {
        id: PCB_DESIGN_PLUGIN_ID,
        name: 'PE Layout Skill',
        scope: 'application',
        marketplace: 'OpenPE Marketplace',
        description: 'Bundled design guidance.',
        version: '1',
        installed: true,
        enabled: true,
        origin: 'openpe',
        managed: false,
      },
    ],
  };
  let reads = 0;
  let writes = 0;
  const documents: string[] = [];
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: { openpe: { connection: async () => ({ base: 'http://localhost', token: 'test' }) } },
  });
  globalThis.fetch = async (_input, options) => {
    const url = new URL(String(_input));
    if (url.pathname === '/api/pcb-design/guide') {
      documents.push(url.searchParams.get('document')!);
      return Response.json({ text: 'verified fixture guidance' });
    }
    if (options?.method === 'POST') {
      writes++;
      const { action, id } = JSON.parse(String(options.body));
      const row = catalog.plugins.find((row) => row.id === id)!;
      assert.ok(row);
      row.installed = action !== 'uninstall';
      row.enabled = action === 'install' || action === 'enable';
      return Response.json({ ok: true });
    }
    reads++;
    return Response.json({ ...catalog, updatedAt: Date.now() });
  };
  try {
    const host = createCapabilityHost();
    const removePlatform = registerWorkbenchPluginCapabilities(host);
    const removeGuide = registerPcbDesignCapability(host);
    const remove = () => {
      removeGuide();
      removePlatform();
    };
    await host.query('workbench.plugins.list');
    assert.equal(reads, 1);
    await host.query('workbench.plugins.list', { refresh: false });
    assert.equal(reads, 1);
    await host.query('workbench.plugins.list', { refresh: true });
    assert.equal(reads, 2);
    assert.equal(workbenchPluginAvailability(SPICE_PLUGIN_ID), true);
    const guide = host.catalog().find((entry) => entry.id === 'pcbDesign.guide')!;
    assert.equal(guide.plugin, PCB_DESIGN_PLUGIN_ID);
    assert.equal(guide.owner, 'plugin');
    assert.equal(guide.mutation, false);
    await host.query('pcbDesign.guide');
    await host.query('pcbDesign.guide', { document: pcbDesignDocuments.at(-1) });
    assert.deepEqual(documents, ['workflow', 'topologies']);
    for (const input of [
      { document: '../SKILL.md' },
      { path: 'SKILL.md' },
      { document: 'workflow', command: 'run' },
    ])
      await assert.rejects(host.query('pcbDesign.guide', input), /Invalid input/);
    assert.equal(documents.length, 2);
    const spice = workbenchPluginLifecycle(SPICE_PLUGIN_ID);
    const availability: boolean[] = [];
    const unsubscribe = spice.subscribe(() => availability.push(spice.available() === true));
    try {
      await host.execute(
        'workbench.plugins.change',
        { id: SPICE_PLUGIN_ID, action: 'disable' },
        { actor: 'agent' },
      );
    } finally {
      unsubscribe();
    }
    assert.equal(writes, 1);
    assert.deepEqual(availability, [true, false], 'Only a confirmed refresh changes availability');
    assert.equal(reads, 3);
    assert.match(String(workbenchPluginAvailability(SPICE_PLUGIN_ID)), /Install and enable/);
    assert.equal(
      host.observe().events.some((event) => event.type === 'workbench.plugins.changed'),
      true,
    );
    await assert.rejects(
      host.execute('workbench.plugins.change', { id: 'external@untrusted', action: 'install' }),
      /Unknown|Invalid input/,
    );
    assert.equal(writes, 1);
    await host.execute(
      'workbench.plugins.change',
      { id: SPICE_PLUGIN_ID, action: 'enable' },
      { actor: 'human' },
    );
    assert.equal(workbenchPluginAvailability(SPICE_PLUGIN_ID), true);
    assert.deepEqual(availability, [true, false], 'Disposed observers must stop receiving events');
    await host.execute('workbench.plugins.change', { id: PCB_DESIGN_PLUGIN_ID, action: 'disable' });
    await assert.rejects(host.query('pcbDesign.guide'), /Install and enable PE Layout Skill/);
    assert.equal(documents.length, 2);
    assert.equal(host.catalog().find((entry) => entry.id === 'pcbDesign.guide')?.available, false);
    await host.execute('workbench.plugins.change', { id: PCB_DESIGN_PLUGIN_ID, action: 'enable' });
    await host.query('pcbDesign.guide');
    assert.equal(documents.length, 3);
    const pcb = createEmptyPCB();
    const netId = uid();
    pcb.nets.push({ id: netId, name: 'Signal' });
    const terminalIds = [uid(), uid()];
    pcb.footprints = terminalIds.map((id, index) => ({
      id: uid(),
      libraryId: 'Test:Pad',
      symbolId: null,
      reference: `J${index + 1}`,
      value: 'Terminal',
      x: index * 10,
      y: 0,
      rotation: 0,
      side: 'front',
      graphics: [],
      pads: [
        {
          id,
          number: '1',
          x: 0,
          y: 0,
          netId,
          layers: ['F.Cu'],
          size: { x: 0.7, y: 0.7 },
          type: 'smd',
          shape: 'circle',
          rotation: 0,
        },
      ],
    }));
    pcb.tracks.push({
      id: uid(),
      start: { x: 0, y: 0 },
      end: { x: 10, y: 0 },
      width: 0.5,
      layer: 'F.Cu',
      netId,
    });
    const state = {
      project: { ...createProject(emptyCircuit()), pcb } as Project,
      revision: 5,
      sourceDraft: null as string | null,
      editingBlocked: null as string | null,
    };
    const basis = structuredClone(state);
    let imports = 0;
    const removeParasitics = registerLayoutParasiticsCapability(
      host,
      () => state,
      (project) => {
        imports++;
        state.project = project;
        state.revision++;
        return true;
      },
    );
    const entries = host.catalog().filter((entry) => entry.plugin === LAYOUT_PARASITICS_PLUGIN_ID);
    assert.deepEqual(
      entries.map(({ id, kind, mutation }) => ({ id, kind, mutation })),
      [
        { id: 'parasitics.extractNetwork', kind: 'query', mutation: false },
        { id: 'parasitics.measure', kind: 'query', mutation: false },
        { id: 'parasitics.importSchematic', kind: 'command', mutation: 'document' },
      ],
    );
    const extractionInput = { boardId: pcb.id, netId };
    const network = (await host.query('parasitics.extractNetwork', extractionInput, {
      expectedRevision: '5',
    })) as {
      frequencyHz: number;
      branches: { resistanceOhm: number; selfPartialInductanceNh: number }[];
    };
    assert.equal(network.frequencyHz, 0);
    assert.deepEqual(
      await host.query('parasitics.extractNetwork', extractionInput, { actor: 'agent' }),
      network,
    );
    assert.deepEqual(state, basis);
    const measureInput = { boardId: pcb.id, startId: terminalIds[0], endId: terminalIds[1] };
    const measured = (await host.query('parasitics.measure', measureInput, {
      expectedRevision: '5',
    })) as ParasiticsTerminalResult & { revision: number };
    assert.equal(measured.revision, 5);
    // The projected contacts fall between the circular tips and the
    // intersection of the 0.5 mm trace edges with the 0.7 mm pads.
    assert.ok(measured.shortestLengthMm >= 10 - 0.7);
    assert.ok(measured.shortestLengthMm <= 10 - 2 * Math.sqrt(0.35 ** 2 - 0.25 ** 2));
    assert.ok(measured.equivalentResistanceOhm > 0);
    assert.ok(measured.equivalentInductanceNh > 0);
    const pitch = 0.2;
    const manual = (await host.query('parasitics.measure', {
      ...measureInput,
      meshPitchMm: pitch,
    })) as ParasiticsTerminalResult;
    assert.equal(manual.meshPitchMm, pitch);
    const custom = (await host.query('parasitics.extractNetwork', {
      ...extractionInput,
      meshPitchMm: pitch,
    })) as { meshLayers: { pitchMm: number }[] };
    assert.equal(custom.meshLayers[0].pitchMm, pitch);
    for (const meshPitchMm of [0, 0.001, 11]) {
      await assert.rejects(
        host.query('parasitics.measure', { ...measureInput, meshPitchMm }),
        /Invalid input/,
      );
      await assert.rejects(
        host.execute('parasitics.importSchematic', { ...extractionInput, meshPitchMm }),
        /Invalid input/,
      );
    }
    assert.deepEqual(
      await host.query('parasitics.measure', measureInput, { actor: 'agent' }),
      measured,
    );
    const frequencyHz = 100_000_000;
    const acInput = { ...extractionInput, frequencyHz };
    const acTerminalInput = { ...measureInput, frequencyHz };
    const acNetwork = (await host.query('parasitics.extractNetwork', acInput)) as typeof network;
    const acMeasured = (await host.query('parasitics.measure', acTerminalInput)) as typeof measured;
    assert.equal(acNetwork.frequencyHz, frequencyHz);
    assert.equal(acMeasured.frequencyHz, frequencyHz);
    assert.ok(acMeasured.equivalentResistanceOhm > measured.equivalentResistanceOhm);
    assert.ok(acNetwork.branches.length > 1);
    assert.equal(acMeasured.shortestLengthMm, measured.shortestLengthMm);
    assert.ok(acMeasured.routeSelfInductanceNh > 0);
    assert.ok(acMeasured.equivalentResistanceOhm <= acMeasured.shortestResistanceOhm);
    assert.ok(acMeasured.spice.includes(`* R/L values evaluated at ${frequencyHz} Hz\n`));
    assert.ok(acMeasured.spice.includes('* p1 = J1.1\n* p2 = J2.1\n'));
    assert.ok(acMeasured.spice.includes(`R1 p1 rl1 ${acMeasured.shortestResistanceOhm}\n`));
    assert.ok(acMeasured.spice.includes(`L1 rl1 p2 ${acMeasured.routeSelfInductanceNh * 1e-9}\n`));
    assert.deepEqual(state, basis);
    await assert.rejects(
      host.query('parasitics.measure', { ...measureInput, netId }),
      /Invalid input/,
    );
    for (const input of [acInput, acTerminalInput]) {
      for (const actor of ['human', 'agent'] as const) {
        const result = (await host.execute('parasitics.importSchematic', input, {
          actor,
          ...(actor === 'human' && { expectedRevision: '5' }),
        })) as {
          blockId: string;
          branchCount: number;
          schematicId: string;
          revision: number;
          frequencyHz: number;
        };
        assert.equal(result.branchCount, 1);
        assert.equal(result.frequencyHz, frequencyHz);
        assert.equal(result.revision, 6);
        assert.notEqual(result.schematicId, basis.project.schematic.id);
        assert.equal(findSchematic(state.project, result.schematicId)?.parts.length, 2);
        assert.equal(state.project.schematic.parts.length, basis.project.schematic.parts.length);
        assert.ok(
          schematicSheetBlocks(state.project.schematic).some(({ id }) => id === result.blockId),
        );
        assert.equal(state.project.pcb, pcb);
        Object.assign(state, basis, { project: { ...basis.project, pcb } });
      }
    }
    assert.equal(imports, 4);
    for (const invalid of [
      { ...extractionInput, startId: uid() },
      { ...extractionInput, path: 'board.kicad_pcb' },
      { ...extractionInput, copperThicknessMm: 0 },
      { ...extractionInput, frequencyHz: -1 },
      { ...extractionInput, frequencyHz: 1_000_000_001 },
    ]) {
      await assert.rejects(host.query('parasitics.extractNetwork', invalid), /Invalid input/);
      await assert.rejects(host.execute('parasitics.importSchematic', invalid), /Invalid input/);
    }
    for (const invalid of [
      { ...acTerminalInput, netId },
      { boardId: pcb.id, startId: terminalIds[0] },
      { ...acTerminalInput, shortestResistanceOhm: 0.01 },
    ])
      await assert.rejects(host.execute('parasitics.importSchematic', invalid), /Invalid input/);
    await assert.rejects(
      host.execute('parasitics.importSchematic', { ...acTerminalInput, endId: terminalIds[0] }),
      /Choose two distinct terminals/,
    );
    await assert.rejects(
      host.query('parasitics.measure', { ...measureInput, frequencyHz: '100 MHz' }),
      /Invalid input/,
    );
    await assert.rejects(
      host.query('parasitics.extractNetwork', { ...extractionInput, boardId: 'different-board' }),
      /no longer in the project/,
    );
    const cancelled = new AbortController();
    cancelled.abort();
    await assert.rejects(
      host.query('parasitics.extractNetwork', extractionInput, { signal: cancelled.signal }),
    );
    state.revision++;
    await assert.rejects(
      host.query('parasitics.extractNetwork', extractionInput, { expectedRevision: '5' }),
      /project changed/,
    );
    await assert.rejects(
      host.query('parasitics.measure', measureInput, { expectedRevision: '5' }),
      /project changed/,
    );
    await assert.rejects(
      host.execute('parasitics.importSchematic', extractionInput, { expectedRevision: '5' }),
      /project changed/,
    );
    await assert.rejects(
      host.execute('parasitics.importSchematic', acTerminalInput, { expectedRevision: '5' }),
      /project changed/,
    );
    state.sourceDraft = 'pending';
    await assert.rejects(
      host.query('parasitics.extractNetwork', extractionInput),
      /Apply the Source/,
    );
    await assert.rejects(host.query('parasitics.measure', measureInput), /Apply the Source/);
    await assert.rejects(
      host.execute('parasitics.importSchematic', extractionInput),
      /Apply the Source/,
    );
    state.sourceDraft = null;
    state.editingBlocked = 'This project is closing.';
    await assert.rejects(
      host.query('parasitics.extractNetwork', extractionInput),
      /project is closing/,
    );
    await assert.rejects(host.query('parasitics.measure', measureInput), /project is closing/);
    await assert.rejects(
      host.execute('parasitics.importSchematic', extractionInput),
      /project is closing/,
    );
    state.editingBlocked = null;
    await host.execute('workbench.plugins.change', {
      id: LAYOUT_PARASITICS_PLUGIN_ID,
      action: 'uninstall',
    });
    await assert.rejects(
      host.query('parasitics.extractNetwork', extractionInput),
      /Install and enable Layout Parasitics/,
    );
    await assert.rejects(
      host.query('parasitics.measure', measureInput),
      /Install and enable Layout Parasitics/,
    );
    await assert.rejects(
      host.execute('parasitics.importSchematic', extractionInput),
      /Install and enable Layout Parasitics/,
    );
    assert.equal(imports, 4, 'Rejected imports cannot publish a native sheet.');
    await host.execute('workbench.plugins.change', {
      id: LAYOUT_PARASITICS_PLUGIN_ID,
      action: 'install',
    });
    assert.equal(
      host.catalog().find((entry) => entry.id === 'parasitics.extractNetwork')?.available,
      true,
    );
    removeParasitics();
    await assert.rejects(host.query('parasitics.extractNetwork', extractionInput), /Unknown query/);
    await assert.rejects(host.query('parasitics.measure', measureInput), /Unknown query/);
    remove();
    await assert.rejects(host.query('workbench.plugins.list'), /Unknown query/);
    await assert.rejects(host.query('pcbDesign.guide'), /Unknown query/);
  } finally {
    globalThis.fetch = previousFetch;
    if (previousWindow) Object.defineProperty(globalThis, 'window', previousWindow);
    else Reflect.deleteProperty(globalThis, 'window');
  }
});
