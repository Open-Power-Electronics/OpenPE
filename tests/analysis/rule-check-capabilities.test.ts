import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createCapabilityHost } from '../../api/capabilities';
import { ProjectCore } from '../../core/project-core';
import { registerProjectCapabilities } from '../../core/register-project';
import { createPart, emptyCircuit, uid } from '../../lib/circuit';
import type { ComponentRule, ComponentRuleState } from '../../lib/component-rules';
import type { PadPlacementRule, PadPlacementRuleState } from '../../lib/pad-placement-rules';
import { createProject } from '../../lib/project/model';
import { projectFromNativeFiles } from '../../lib/kicad/project';
import {
  pcbDRCRuleContext,
  pcbFillRuleContext,
  readPCBDesignRuleSources,
} from '../../lib/pcb/clearance-sources';
import { createEmptyPCB } from '../../lib/pcb/layout';
import { checkPCBGeometry } from '../../lib/pcb/checks/rule-check';
import {
  defaultPCBDesignRules,
  type PCBDesignRuleConfig,
  type RuleCheckResult,
  type RuleSeveritySettings,
} from '../../lib/design-rule-checks';
import {
  registerModelCheckCapabilities,
  registerWorkbenchRuleCapabilities,
} from '../../lib/workbench-rule-capabilities';
import {
  applyAssemblyRuleSeverities,
  modelCheckObservation,
  type ModelCheckReport,
} from '../../components/assembly/model-checks';

function fixture() {
  const circuit = emptyCircuit();
  circuit.wires.push({ id: uid(), a: { x: 0, y: 0 }, b: { x: 5.08, y: 0 } });
  const project = createProject(circuit);
  project.pcb = createEmptyPCB();
  project.pcb.nets = [{ id: uid(), name: 'TEST' }];
  project.pcb.tracks.push({
    id: uid(),
    netId: project.pcb.nets[0].id,
    layer: 'F.Cu',
    width: 0.1,
    start: { x: 5, y: 5 },
    end: { x: 10, y: 5 },
  });
  return new ProjectCore(project);
}

test('mounted Rule settings are shared by human and Agent checks without changing native files', async () => {
  const core = fixture();
  const before = core.getSnapshot();
  const native = core.getNativeFiles();
  const host = createCapabilityHost({ revision: () => String(core.getSnapshot().revision) });
  let severities: RuleSeveritySettings = { erc: {}, drc: {}, arc: {} };
  let retainedDraft = false;
  const disposeCore = registerProjectCapabilities(host, core, { ruleSeverities: () => severities });
  const disposeSettings = registerWorkbenchRuleCapabilities(host, {
    get: () => severities,
    available: (write) =>
      core.getSnapshot().editingBlocked ??
      (write && core.getSnapshot().sourceDraft !== null
        ? 'Apply Source edits first.'
        : write && retainedDraft
          ? 'Finish the retained Rule settings draft first.'
          : true),
    configure: (changes) => (severities = { ...severities, ...changes }),
  });
  const erc = { schematicId: before.project!.schematic.id };
  const drc = { boardId: before.project!.pcb!.id };
  try {
    const configured = {
      erc: { 'erc.wire-dangling': 'error' },
      drc: { 'pcb.track-width': 'ignore' },
      arc: { 'model-unassigned': 'error' },
    };
    assert.deepEqual(
      await host.execute('workbench.rules.configure', configured, { actor: 'agent' }),
      configured,
    );
    assert.deepEqual(await host.query('workbench.rules.get'), configured);
    const human = (await host.query('schematic.erc', erc)) as RuleCheckResult;
    assert.deepEqual(await host.query('schematic.erc', erc, { actor: 'agent' }), human);
    assert.equal(
      human.issues.find((issue) => issue.ruleId === 'erc.wire-dangling')?.severity,
      'error',
    );
    const ignored = (await host.query('layout.drc', drc, { actor: 'agent' })) as RuleCheckResult;
    assert.equal(ignored.complete, false);
    assert.ok(!ignored.checkedRules.includes('pcb.track-width'));
    const explicit = { ...drc, settings: { severities: {} } };
    const defaults = (await host.query('layout.drc', explicit, {
      actor: 'agent',
    })) as RuleCheckResult;
    assert.equal(
      defaults.issues.find((issue) => issue.ruleId === 'pcb.track-width')?.severity,
      'error',
    );
    assert.deepEqual(await host.query('workbench.rules.get'), configured);

    const pending = assert.rejects(
      host.query('schematic.erc', erc, { actor: 'agent' }),
      /severities changed/,
    );
    await host.execute('workbench.rules.configure', { erc: {} });
    await pending;
    assert.deepEqual(await host.query('workbench.rules.get'), { ...configured, erc: {} });
    assert.equal(core.getSnapshot(), before);
    assert.deepEqual(core.getNativeFiles(), native);

    await assert.rejects(host.execute('workbench.rules.configure', {}), /Invalid input/);
    await assert.rejects(
      host.execute('workbench.rules.configure', { drc: { 'erc.wire-dangling': 'ignore' } }),
      /Invalid input/,
    );
    await assert.rejects(
      host.execute('workbench.rules.configure', { arc: { 'model-load': 'ignore' } }),
      /Invalid input/,
    );
    retainedDraft = true;
    await assert.rejects(host.execute('workbench.rules.configure', { drc: {} }), /retained Rule/);
    retainedDraft = false;
    core.updateSource('{pending');
    await assert.rejects(host.execute('workbench.rules.configure', { drc: {} }), /Apply Source/);
    core.discardSource();
    core.setEditingBlocked('This project is closing.');
    await assert.rejects(host.execute('workbench.rules.configure', { drc: {} }), /closing/);
  } finally {
    disposeSettings();
    disposeCore();
    host.dispose();
  }
});

test('Model checks expose bounded codes and current footprint targets without preview internals', async () => {
  const board = createEmptyPCB();
  const boardId = board.id;
  const footprintId = uid();
  const report: ModelCheckReport = {
    board,
    issues: Array.from({ length: 257 }, () => ({
      code: 'model-load',
      message: 'Private model parser output and path',
      footprintId,
      severity: 'error',
    })),
    state: 'ready',
    complete: true,
    canLocate: true,
    canRecheck: true,
  };
  const host = createCapabilityHost();
  let current: ModelCheckReport | null = null;
  const unregister = registerModelCheckCapabilities(host, {
    available: () => true,
    read: (id) => {
      if (id !== boardId) throw new Error('This board is no longer current.');
      return modelCheckObservation(boardId, current);
    },
    locate: async (id, target) =>
      id === boardId && !!current?.issues.some((issue) => issue.footprintId === target),
  });
  const query = () => host.query('workbench.rules.model', { boardId }, { actor: 'agent' });
  const locate = (target: string) =>
    host.execute(
      'workbench.rules.locateModel',
      {
        boardId,
        footprintId: target,
      },
      { actor: 'agent' },
    );
  try {
    assert.deepEqual(await query(), {
      boardId,
      state: 'unopened',
      complete: false,
      errorCount: null,
      warningCount: null,
      truncated: false,
      issues: [],
    });
    await assert.rejects(locate(footprintId), /current, selectable footprint/);
    current = report;
    const result = (await query()) as ReturnType<typeof modelCheckObservation>;
    assert.equal(result.state, 'ready');
    assert.equal(result.truncated, true);
    assert.equal(result.errorCount, 257);
    assert.equal(result.warningCount, 0);
    assert.equal(result.issues.length, 256);
    assert.deepEqual(result.issues[0], { code: 'model-load', severity: 'error', footprintId });
    assert.ok(!JSON.stringify(result).includes('Private'));
    assert.deepEqual(await locate(footprintId), { boardId, footprintId });
    await assert.rejects(locate(uid()), /current, selectable footprint/);
    await assert.rejects(
      host.query('workbench.rules.model', { boardId: uid() }),
      /no longer current/,
    );
    const mixed: ModelCheckReport = {
      ...report,
      issues: [
        { code: 'model-unassigned', message: 'MH1: No model', severity: 'warning' },
        report.issues[0],
      ],
    };
    current = applyAssemblyRuleSeverities(mixed, { 'model-unassigned': 'error' });
    const promoted = (await query()) as ReturnType<typeof modelCheckObservation>;
    assert.equal(promoted.errorCount, 2);
    current = applyAssemblyRuleSeverities(mixed, { 'model-unassigned': 'ignore' });
    const ignored = (await query()) as ReturnType<typeof modelCheckObservation>;
    assert.equal(ignored.errorCount, 1);
    assert.equal(ignored.warningCount, 0);
    assert.equal(ignored.complete, false);
    assert.deepEqual(
      ignored.issues.map(({ code }) => code),
      ['model-load'],
    );
    assert.equal(mixed.issues[0].severity, 'warning');
  } finally {
    unregister();
    host.dispose();
  }
});

test('human and Agent rule queries return the same read-only report for their explicit sheet/board', async () => {
  const core = fixture();
  const snapshot = core.getSnapshot();
  const host = createCapabilityHost({ revision: () => String(core.getSnapshot().revision) });
  const dispose = registerProjectCapabilities(host, core);
  const events: unknown[] = [];
  const unsubscribe = core.subscribe((event) => events.push(event));
  try {
    const schematicId = snapshot.project!.schematic.id;
    const direct = (await core.query('schematic.erc', { schematicId })) as RuleCheckResult;
    const agent = await host.query('schematic.erc', { schematicId }, { actor: 'agent' });
    assert.deepEqual(agent, direct);
    assert.equal((agent as Record<string, unknown>).revision, String(snapshot.revision));
    assert.equal((agent as Record<string, unknown>).schematicId, schematicId);
    assert.ok(direct.issues.some((issue) => issue.ruleId === 'erc.wire-dangling'));
    const severityArgs = {
      schematicId,
      settings: { severities: { 'erc.wire-dangling': 'error' } },
    };
    const overridden = (await host.query('schematic.erc', severityArgs, {
      actor: 'agent',
    })) as RuleCheckResult;
    assert.deepEqual(overridden, await core.query('schematic.erc', severityArgs));
    assert.deepEqual(
      overridden.issues,
      direct.issues.map((issue) =>
        issue.ruleId === 'erc.wire-dangling' ? { ...issue, severity: 'error' } : issue,
      ),
    );
    const ignored = (await host.query('schematic.erc', {
      schematicId,
      settings: { severities: { 'erc.wire-dangling': 'ignore' } },
    })) as RuleCheckResult;
    assert.ok(!ignored.issues.some((issue) => issue.ruleId === 'erc.wire-dangling'));
    assert.ok(!ignored.checkedRules.includes('erc.wire-dangling'));
    assert.equal(ignored.complete, false);
    await assert.rejects(host.query('schematic.erc', { schematicId: uid() }), /no longer/);
    const boardId = snapshot.project!.pcb!.id;
    const drc = (await host.query('layout.drc', { boardId })) as RuleCheckResult;
    assert.equal((drc as unknown as Record<string, unknown>).boardId, boardId);
    assert.ok(drc.issues.some((issue) => issue.ruleId === 'pcb.track-width'));
    const changed = (await host.query('layout.drc', {
      boardId,
      settings: { minTrackWidth: 0, scopes: ['dimensions'], useZoneClearance: true },
    })) as RuleCheckResult;
    assert.ok(!changed.issues.some((issue) => issue.ruleId === 'pcb.track-width'));
    assert.ok(changed.checkedRules.includes('pcb.via-diameter'));
    assert.ok(!changed.checkedRules.includes('pcb.copper-edge'));
    assert.equal(changed.complete, false);
    assert.deepEqual(
      changed,
      await core.query('layout.drc', {
        boardId,
        settings: { minTrackWidth: 0, scopes: ['dimensions'], useZoneClearance: true },
      }),
    );
    assert.equal(core.getSnapshot(), snapshot);
    assert.deepEqual(events, []);
    assert.equal(snapshot.undoDepth, 0);
    assert.deepEqual(
      host
        .catalog()
        .filter((entry) => ['schematic.erc', 'layout.drc'].includes(entry.id))
        .map((entry) => entry.id)
        .sort(),
      ['layout.drc', 'schematic.erc'],
    );
    assert.ok(
      host
        .catalog()
        .filter((entry) => ['schematic.erc', 'layout.drc'].includes(entry.id))
        .every((entry) => entry.kind === 'query' && entry.owner === 'core' && !entry.mutation),
    );
  } finally {
    unsubscribe();
    dispose();
    host.dispose();
  }
});

test('an admitted board with unsupported copper returns a DRC report and runs independent checks', async () => {
  const name = 'Press fit.kicad_pcb';
  const source = `(kicad_pcb (version 20260206) (generator pcbnew)
    (layers (0 "F.Cu" signal) (2 "B.Cu" signal) (25 "Edge.Cuts" user))
    (gr_rect (start 0 0) (end 20 20) (stroke (width 0.05) (type default)) (fill no) (layer "Edge.Cuts"))
    (footprint "Connector" (layer "F.Cu") (at 10 10)
      (pad "1" thru_hole circle (at 0 0) (size 2 2) (drill 1)
        (layers "*.Cu" "*.Mask") (property pad_prop_pressfit)))
    (segment (start 2 2) (end 4 2) (width 0.1) (layer "F.Cu") (net "Signal")))`;
  const core = new ProjectCore(projectFromNativeFiles({ entry: name, files: [{ name, source }] }));
  const snapshot = core.getSnapshot();
  const board = snapshot.project!.pcb!;
  const host = createCapabilityHost({ revision: () => String(core.getSnapshot().revision) });
  const dispose = registerProjectCapabilities(host, core);
  try {
    const report = (await host.query('layout.drc', { boardId: board.id })) as RuleCheckResult;
    assert.equal(report.complete, false);
    assert.equal(report.truncated, false);
    assert.ok(report.checkedRules.includes('pcb.outline'));
    assert.ok(report.checkedRules.includes('pcb.courtyard-overlap'));
    assert.ok(!report.checkedRules.includes('pcb.short'));
    assert.ok(!report.checkedRules.includes('pcb.copper-edge'));
    assert.ok(!report.checkedRules.includes('pcb.unrouted'));
    assert.match(
      report.issues.find(({ ruleId }) => ruleId === 'pcb.coverage')?.message ?? '',
      /pad machining or press-fit/,
    );
    assert.deepEqual(report.issues.find(({ ruleId }) => ruleId === 'pcb.track-width')?.objectIds, [
      board.tracks[0].id,
    ]);
    const outline = (await host.query('layout.drc', {
      boardId: board.id,
      settings: { scopes: ['edge'], severities: { 'pcb.copper-edge': 'ignore' } },
    })) as RuleCheckResult;
    assert.deepEqual(outline.checkedRules, ['pcb.outline']);
    assert.deepEqual(outline.issues, []);
    assert.equal(core.getSnapshot(), snapshot);
    assert.equal(
      core.getNativeFiles().files.find(({ name: file }) => file === name)?.source,
      source,
    );
  } finally {
    dispose();
    host.dispose();
  }
});

test('rule queries reject pending Source, closed documents, wrong targets and malformed thresholds', async () => {
  const core = fixture();
  const project = core.getSnapshot().project!;
  const host = createCapabilityHost();
  const dispose = registerProjectCapabilities(host, core);
  try {
    await assert.rejects(host.query('schematic.erc', { schematicId: uid() }), /no longer/);
    await assert.rejects(host.query('layout.drc', { boardId: uid() }), /no longer/);
    for (const settings of [
      { severities: { 'erc.wire-dangling': 'info' } },
      { severities: { 'pcb.track-width': 'warning' } },
      { clearance: 0 },
    ])
      await assert.rejects(
        host.query('schematic.erc', { schematicId: project.schematic.id, settings }),
      );
    for (const settings of [
      { clearance: -1 },
      { extra: 1 },
      { minThroughHole: '0.3' },
      { clearance: 1001 },
      { scopes: [] },
      { scopes: ['dimensions', 'dimensions'] },
      { scopes: ['solder-mask'] },
      { useZoneClearance: 'yes' },
      { useKiCadClearance: 'yes' },
      { severities: { 'pcb.track-width': 'info' } },
      { severities: { 'pcb.unknown': 'warning' } },
      { clearanceOverrides: [{ key: 'zone:a', clearance: 0.2, enabled: 'false' }] },
      { clearanceOverrides: [{ key: 'zone:a', clearance: -1 }] },
      {
        clearanceOverrides: [
          { key: 'zone:a', clearance: 0 },
          { key: 'zone:a', clearance: 1 },
        ],
      },
    ])
      await assert.rejects(host.query('layout.drc', { boardId: project.pcb!.id, settings }));
    core.updateSource('{pending');
    await assert.rejects(
      host.query('schematic.erc', { schematicId: project.schematic.id }),
      /Apply the Source/,
    );
    await assert.rejects(
      core.query('layout.drc', { boardId: project.pcb!.id }) as Promise<unknown>,
      /Apply the Source/,
    );
    core.discardSource();
    core.setEditingBlocked('The project is closing.');
    await assert.rejects(host.query('layout.drc', { boardId: project.pcb!.id }), /closing/);
    core.setEditingBlocked(null);
    assert.equal(
      (
        (await host.query('schematic.erc', {
          schematicId: project.schematic.id,
        })) as RuleCheckResult
      ).kind,
      'erc',
    );
  } finally {
    dispose();
    host.dispose();
  }
});

test('project DRC minima round-trip through native Save as, Source and undo', async () => {
  const core = fixture();
  const boardId = core.getSnapshot().project!.pcb!.id;
  const before = core.getNativeFiles();
  const host = createCapabilityHost({ revision: () => String(core.getSnapshot().revision) });
  const unregister = registerProjectCapabilities(host, core);
  try {
    const current = () =>
      host.query('layout.drc', { boardId: core.getSnapshot().project!.pcb!.id }) as Promise<
        RuleCheckResult & { settings: PCBDesignRuleConfig }
      >;
    const baseline = await current();
    const thresholds = { clearance: 0.32, minTrackWidth: 0.07, minThroughHole: 0.28 };
    const args = { boardId, thresholds };
    await host.execute('layout.drc.settings', args, { actor: 'agent' });
    const edited = core.getNativeFiles();
    const pro = edited.files.find((file) => file.name === edited.entry)!;
    const data = JSON.parse(pro.source);
    assert.deepEqual(data.board.design_settings.rules, {
      min_clearance: 0.32,
      min_track_width: 0.07,
      min_through_hole_diameter: 0.28,
    });
    assert.deepEqual(
      edited.files.filter((file) => file.name !== edited.entry),
      before.files.filter((file) => file.name !== before.entry),
    );
    assert.equal(core.getSnapshot().undoDepth, 1);
    const after = await current();
    assert.equal(after.settings.minThroughHole, 0.28);
    assert.equal(after.settings.useKiCadClearance, true);
    assert.ok(!after.issues.some((issue) => issue.ruleId === 'pcb.track-width'));
    const revision = core.getSnapshot().revision;
    await host.execute('layout.drc.settings', args);
    assert.equal(core.getSnapshot().revision, revision);
    core.setNativeEntryName('Saved.kicad_pro');
    const reopened = new ProjectCore(projectFromNativeFiles(core.getNativeFiles()));
    const reopenedReport = (await reopened.query('layout.drc', {
      boardId: reopened.getSnapshot().project!.pcb!.id,
    })) as typeof after;
    assert.deepEqual(reopenedReport.settings, after.settings);
    core.setNativeEntryName(before.entry);
    assert.ok(core.undo());
    assert.deepEqual(core.getNativeFiles(), before);
    assert.deepEqual((await current()).settings, baseline.settings);
    assert.ok(core.redo());
    assert.deepEqual(core.getNativeFiles(), edited);
    data.board.design_settings.rules.min_clearance = 0.42;
    core.updateNativeSource(edited.entry, JSON.stringify(data));
    await assert.rejects(host.execute('layout.drc.settings', args), /Apply the Source/);
    assert.ok(core.applySource());
    assert.equal((await current()).settings.clearance, 0.42);
  } finally {
    unregister();
    host.dispose();
  }
});

test('component rules share GUI and Agent validation, native bytes and one undo edit', async () => {
  const schematic = emptyCircuit();
  const libraryId = 'Test:Resistor';
  for (const x of [0, 5.08, 10.16]) {
    const part = createPart(schematic, 'R', x, 0);
    part.fields = { Footprint: libraryId };
    schematic.parts.push(part);
  }
  const project = createProject(schematic);
  const board = createEmptyPCB();
  board.footprints = schematic.parts.map((part) => ({
    id: uid(),
    symbolId: part.id,
    libraryId,
    x: part.x,
    y: part.y,
    rotation: 0,
    side: 'front',
    pads: [
      {
        id: uid(),
        number: '1',
        type: 'smd',
        shape: 'rect',
        rotation: 0,
        x: 0,
        y: 0,
        size: { x: 1, y: 1 },
        layers: ['F.Cu'],
        netId: null,
      },
    ],
    graphics: [
      {
        id: uid(),
        kind: 'polygon',
        layer: 'F.CrtYd',
        start: { x: -1, y: -1 },
        points: [
          { x: 1, y: -1 },
          { x: 1, y: 1 },
        ],
        end: { x: -1, y: 1 },
        width: 0.05,
      },
    ],
  }));
  project.pcb = board;
  const gui = new ProjectCore(project);
  const agent = new ProjectCore(project);
  const host = createCapabilityHost({ revision: () => String(agent.getSnapshot().revision) });
  const unregister = registerProjectCapabilities(host, agent);
  const input = { fileId: schematic.id, partId: schematic.parts[0].id };
  const read = () =>
    host.query('part.rules.get', input, { actor: 'agent' }) as Promise<ComponentRuleState>;
  const rules: ComponentRule[] = [
    { targetId: schematic.parts[1].id, minimumMm: 6, maximumRoutedMm: 1 },
    { targetId: schematic.parts[2].id, minimumRoutedMm: null, maximumMm: null },
    {
      targetId: board.footprints[1].pads[0].id,
      targetKind: 'pad',
      minimumMm: 1,
      maximumRoutedMm: null,
    },
  ];
  const edit = () => host.execute('part.rules', { ...input, rules }, { actor: 'agent' });
  const parent = {
    boardId: board.id,
    thresholds: { minTrackWidth: 0.3 },
    componentRuleBounds: { clearanceMm: 2 },
  };
  try {
    const before = await read();
    assert.equal(before.editable, true);
    assert.deepEqual(before.rules, []);
    assert.deepEqual(before.bounds, { clearanceMm: 0 });
    assert.deepEqual(
      before.targets.filter(({ kind }) => kind === 'pad'),
      board.footprints.slice(1).map(({ pads }, index) => ({
        id: pads[0].id,
        kind: 'pad',
        reference: `${schematic.parts[index + 1].ref} pad 1`,
        parent: { id: schematic.parts[index + 1].id, reference: schematic.parts[index + 1].ref },
        number: '1',
      })),
    );
    assert.deepEqual(
      new Set(before.targets.filter(({ kind }) => kind !== 'pad').map(({ id }) => id)),
      new Set(schematic.parts.slice(1).map(({ id }) => id)),
    );
    const expectedPads = before.targets.filter(({ kind }) => kind === 'pad');
    const unplaced = new ProjectCore({
      ...project,
      pcb: { ...board, footprints: board.footprints.slice(1) },
    });
    const readPads = (core: ProjectCore) =>
      (core.query('part.rules.get', input) as ComponentRuleState).targets.filter(
        ({ kind }) => kind === 'pad',
      );
    assert.deepEqual(readPads(unplaced), expectedPads);
    const [ownerFootprint, otherFootprint, lastFootprint] = board.footprints;
    const boardOnlyFootprint = {
      ...otherFootprint,
      symbolId: null,
      reference: 'Test Pad',
      value: 'Probe',
      pads: [{ ...otherFootprint.pads[0], number: '' }],
    };
    const boardOnly = new ProjectCore({
      ...project,
      pcb: { ...board, footprints: [ownerFootprint, boardOnlyFootprint, lastFootprint] },
    });
    assert.deepEqual(
      readPads(boardOnly).find(({ id }) => id === boardOnlyFootprint.pads[0].id),
      {
        id: boardOnlyFootprint.pads[0].id,
        kind: 'pad',
        reference: 'Test Pad unnumbered pad',
        parent: { id: boardOnlyFootprint.id, reference: 'Test Pad' },
        number: '',
      },
    );
    unplaced.execute('part.rules', { ...input, rules: [rules[2]] });
    assert.deepEqual((unplaced.query('part.rules.get', input) as ComponentRuleState).rules, [
      rules[2],
    ]);
    const reportWhileUnplaced = (await unplaced.query('layout.drc', {
      boardId: board.id,
    })) as RuleCheckResult;
    assert.ok(
      reportWhileUnplaced.issues.some(
        ({ ruleId, message }) =>
          ruleId === 'pcb.coverage' && /requires a uniquely placed footprint/.test(message),
      ),
    );
    const schematicOnly = new ProjectCore({ ...project, pcb: null });
    assert.deepEqual(readPads(schematicOnly), []);
    assert.throws(
      () => schematicOnly.execute('part.rules', { ...input, rules: [rules[2]] }),
      /pad on another footprint/i,
    );
    const registration = host.catalog().find(({ id }) => id === 'part.rules');
    assert.equal(registration?.review, 'optional');
    assert.equal(registration?.mutation, 'document');
    const defaultRevision = agent.getSnapshot().revision;
    await host.execute(
      'layout.drc.settings',
      {
        boardId: board.id,
        thresholds: {},
        componentRuleBounds: { clearanceMm: 0 },
      },
      { actor: 'agent' },
    );
    assert.equal(agent.getSnapshot().revision, defaultRevision);

    gui.execute('layout.drc.settings', parent);
    await host.execute('layout.drc.settings', parent, { actor: 'agent' });
    const nativeBeforeRules = agent.getNativeFiles();
    const ownPadId = board.footprints[0].pads[0].id;
    assert.throws(
      () =>
        gui.execute('part.rules', {
          ...input,
          rules: [{ targetId: ownPadId, targetKind: 'pad', minimumMm: null }],
        }),
      /pad on another footprint/i,
    );
    assert.throws(
      () =>
        gui.execute('part.rules', {
          ...input,
          rules: [{ targetId: rules[2].targetId, targetKind: 'pad' }],
        }),
      /Invalid part\.rules input/,
    );
    await assert.rejects(
      host.execute(
        'part.rules',
        { ...input, rules: [{ ...rules[0], minimumMm: 1 }] },
        { actor: 'agent' },
      ),
      /project clearance/i,
    );
    await assert.rejects(
      host.execute(
        'part.rules',
        {
          ...input,
          rules: [{ targetId: rules[0].targetId, maximumMm: 1 }],
        },
        { actor: 'agent' },
      ),
      /project clearance/i,
    );
    assert.throws(
      () =>
        gui.execute('part.rules', {
          ...input,
          rules: [{ ...rules[0], minimumRoutedMm: null }],
        }),
      /Invalid part\.rules input/,
    );
    assert.equal(agent.getSnapshot().undoDepth, 1);

    gui.execute('part.rules', { ...input, rules });
    await edit();
    const saved = agent.getNativeFiles();
    await assert.rejects(
      host.execute(
        'layout.drc.settings',
        {
          ...parent,
          componentRuleBounds: { clearanceMm: 7 },
        },
        { actor: 'agent' },
      ),
      /project clearance/i,
    );
    assert.deepEqual(agent.getNativeFiles(), saved);
    const current = await read();
    assert.deepEqual(current, gui.query('part.rules.get', input));
    assert.deepEqual(current.bounds, parent.componentRuleBounds);
    assert.deepEqual(
      new Map(current.rules.map((rule) => [rule.targetId, rule])),
      new Map(rules.map((rule) => [rule.targetId, rule])),
    );
    assert.deepEqual(saved, gui.getNativeFiles());
    assert.deepEqual(
      saved.files.filter(({ name }) => name !== saved.entry),
      nativeBeforeRules.files.filter(({ name }) => name !== saved.entry),
    );
    assert.equal(agent.getSnapshot().undoDepth, 2);
    const editedRevision = agent.getSnapshot().revision;
    await edit();
    assert.equal(agent.getSnapshot().revision, editedRevision);
    await assert.rejects(
      host.execute(
        'part.rules',
        {
          fileId: schematic.id,
          partId: rules[0].targetId,
          rules: [{ targetId: input.partId, minimumRoutedMm: 3 }],
        },
        { actor: 'agent' },
      ),
      /distances for a component pair conflict/,
    );
    assert.deepEqual(agent.getNativeFiles(), saved);

    const report = (await host.query(
      'layout.drc',
      { boardId: board.id },
      { actor: 'agent' },
    )) as RuleCheckResult;
    assert.ok(
      report.issues.some(
        ({ ruleId, objectIds }) =>
          ruleId === 'pcb.component-distance' &&
          objectIds.includes(board.footprints[0].id) &&
          objectIds.includes(board.footprints[1].id),
      ),
    );
    const reopened = new ProjectCore(projectFromNativeFiles(saved));
    assert.deepEqual(reopened.query('part.rules.get', input), current);
    assert.deepEqual(reopened.getNativeFiles(), saved);
    const settings = JSON.parse(saved.files.find(({ name }) => name === saved.entry)!.source);
    const componentRules = JSON.parse(settings.text_variables.OPENPE_COMPONENT_RULES);
    assert.deepEqual(
      componentRules.rules,
      rules.map((rule) => ({ ...rule, componentId: input.partId })),
    );
    settings.text_variables.OPENPE_COMPONENT_RULES = JSON.stringify({
      ...componentRules,
      rules: [{ ...componentRules.rules[0], minimumRoutedMm: null }],
    });
    reopened.updateNativeSource(saved.entry, JSON.stringify(settings));
    assert.equal(reopened.applySource(), null);
    assert.match(reopened.getSnapshot().sourceError, /one distance type/);
    reopened.discardSource();
    const missingPad = {
      componentId: input.partId,
      targetId: uid(),
      targetKind: 'pad',
      minimumMm: null,
    };
    componentRules.rules.push(missingPad);
    settings.text_variables.OPENPE_COMPONENT_RULES = JSON.stringify(componentRules);
    reopened.updateNativeSource(saved.entry, JSON.stringify(settings));
    assert.ok(reopened.applySource());
    const { componentId: _owner, ...missingRule } = missingPad;
    reopened.execute('layout.delete', {
      boardId: reopened.getSnapshot().project!.pcb!.id,
      selection: [{ kind: 'footprint', id: board.footprints[1].id }],
    });
    assert.deepEqual((reopened.query('part.rules.get', input) as ComponentRuleState).rules, [
      rules[0],
      rules[1],
      missingRule,
    ]);

    agent.updateSource('{invalid');
    assert.equal((await read()).editable, false);
    await assert.rejects(edit(), /Source/);
    agent.discardSource();
    agent.setEditingBlocked('Project closing.');
    assert.equal((await read()).editable, false);
    await assert.rejects(edit(), /Project closing/);
    agent.setEditingBlocked(null);

    await host.execute(
      'layout.delete',
      { boardId: board.id, selection: [{ kind: 'footprint', id: board.footprints[1].id }] },
      { actor: 'agent' },
    );
    assert.deepEqual((await read()).rules, rules.slice(0, 2));
    assert.equal(agent.getSnapshot().undoDepth, 3);
    assert.ok(agent.undo());
    assert.deepEqual(agent.getNativeFiles(), saved);

    await host.execute(
      'schematic.delete',
      { schematicId: schematic.id, ids: [rules[0].targetId] },
      { actor: 'agent' },
    );
    assert.deepEqual((await read()).rules, [rules[1]]);
    assert.equal(agent.getSnapshot().undoDepth, 3);
    assert.ok(agent.undo());
    assert.deepEqual(agent.getNativeFiles(), saved);
    assert.ok(agent.undo());
    assert.deepEqual(agent.getNativeFiles(), nativeBeforeRules);
    assert.deepEqual((await read()).rules, []);
  } finally {
    unregister();
    host.dispose();
  }
});

test('pad placement rules preserve exact native pad and footprint targets for GUI, Agent and undo', async () => {
  const project = createProject(emptyCircuit());
  const board = createEmptyPCB();
  board.footprints = [0, 10].map((x, index) => ({
    id: uid(),
    symbolId: null,
    libraryId: 'Test:Probe',
    reference: `TP${index + 1}`,
    value: 'Probe',
    side: 'front',
    x,
    y: 0,
    rotation: 0,
    graphics: [],
    pads: [
      {
        id: uid(),
        number: '1',
        type: 'smd',
        shape: 'rect',
        rotation: 0,
        x: 0,
        y: 0,
        size: { x: 1, y: 1 },
        layers: ['F.Cu'],
        netId: null,
      },
    ],
  }));
  const [owner, target] = board.footprints;
  const duplicatePad = { ...owner.pads[0], id: uid(), x: 2 };
  owner.pads.push(duplicatePad);
  project.pcb = board;
  const gui = new ProjectCore(project);
  const agent = new ProjectCore(project);
  const host = createCapabilityHost({ revision: () => String(agent.getSnapshot().revision) });
  const unregister = registerProjectCapabilities(host, agent);
  const padId = owner.pads[0].id;
  const targetPad = target.pads[0].id;
  const input = { padId };
  const rules: PadPlacementRule[] = [
    { targetId: targetPad, targetKind: 'pad', minimumMm: 4, maximumRoutedMm: 2 },
    { targetId: target.id, targetKind: 'footprint', minimumRoutedMm: null },
    { targetId: owner.id, targetKind: 'footprint', maximumMm: null },
  ];
  const savedInput = { ...input, rules };
  const edit = (args: { padId: string; rules: PadPlacementRule[] } = savedInput) =>
    host.execute('pad.rules', args, { actor: 'agent' });
  const read = () =>
    host.query('pad.rules.get', input, { actor: 'agent' }) as Promise<PadPlacementRuleState>;
  const list = (args?: { offset?: number; limit?: number }) =>
    host.query('pad.rules.list', args, { actor: 'agent' });
  try {
    const original = agent.getNativeFiles();
    assert.deepEqual((await read()).targets, [
      { id: owner.id, kind: 'footprint', reference: 'TP1', value: 'Probe' },
      {
        id: duplicatePad.id,
        kind: 'pad',
        reference: 'TP1 pad 1',
        parent: { id: owner.id, reference: 'TP1' },
        number: '1',
        value: `2, 0 mm · ${duplicatePad.id.slice(0, 8)}`,
      },
      { id: target.id, kind: 'footprint', reference: 'TP2', value: 'Probe' },
      {
        id: targetPad,
        kind: 'pad',
        reference: 'TP2 pad 1',
        parent: { id: target.id, reference: 'TP2' },
        number: '1',
      },
    ]);
    assert.ok(host.catalog().some(({ id }) => id === 'pad.rules.list'));
    const registration = host.catalog().find(({ id }) => id === 'pad.rules');
    assert.equal(registration?.mutation, 'document');
    assert.equal(registration?.review, 'optional');
    await assert.rejects(
      edit({ padId, rules: [{ targetId: target.id, targetKind: 'pad', maximumMm: null }] }),
      /target on the current PCB/,
    );
    await assert.rejects(
      edit({ padId, rules: [{ targetId: padId, targetKind: 'pad', minimumMm: null }] }),
      /different object/,
    );
    await assert.rejects(
      edit({ padId, rules: [{ ...rules[0], maximumMm: null }] }),
      /forbidden shape/,
    );
    const expectedRevision = String(gui.getSnapshot().revision);
    gui.execute('pad.rules', savedInput, { expectedRevision });
    await edit();
    const current = await read();
    assert.deepEqual(current.rules, rules);
    assert.deepEqual(current, gui.query('pad.rules.get', input));
    assert.equal(agent.getSnapshot().undoDepth, 1);
    const saved = agent.getNativeFiles();
    assert.deepEqual(saved, gui.getNativeFiles());
    assert.deepEqual(
      saved.files.filter(({ name }) => name !== saved.entry),
      original.files.filter(({ name }) => name !== original.entry),
    );
    const data = JSON.parse(saved.files.find(({ name }) => name === saved.entry)!.source);
    assert.deepEqual(JSON.parse(data.text_variables.OPENPE_PAD_PLACEMENT_RULES), {
      version: 1,
      rules: rules.map((rule) => ({ ...rule, padId })),
    });
    assert.deepEqual(await list({ limit: 1 }), {
      boardId: board.id,
      total: 3,
      offset: 0,
      rules: [{ ...rules[0], padId, padReference: 'TP1 pad 1', targetReference: 'TP2 pad 1' }],
      nextOffset: 1,
    });
    assert.deepEqual(await list({ offset: 2 }), {
      boardId: board.id,
      total: 3,
      offset: 2,
      rules: [{ ...rules[2], padId, padReference: 'TP1 pad 1', targetReference: 'TP1' }],
    });
    const editedRevision = agent.getSnapshot().revision;
    await edit();
    assert.equal(agent.getSnapshot().revision, editedRevision);
    await assert.rejects(
      edit({ padId: targetPad, rules: [{ targetId: padId, targetKind: 'pad', maximumMm: 3 }] }),
      /distances for a pad placement pair conflict/,
    );
    await assert.rejects(
      edit({
        padId: targetPad,
        rules: [{ targetId: padId, targetKind: 'pad', minimumRoutedMm: 3 }],
      }),
      /distances for a pad placement pair conflict/,
    );
    assert.deepEqual(agent.getNativeFiles(), saved);
    assert.throws(
      () => gui.execute('pad.rules', savedInput, { expectedRevision }),
      /project changed/,
    );

    agent.setNativeEntryName('Renamed.kicad_pro');
    const reopened = new ProjectCore(projectFromNativeFiles(agent.getNativeFiles()));
    assert.deepEqual(reopened.query('pad.rules.get', input), current);
    agent.setNativeEntryName(original.entry);

    data.text_variables.OPENPE_PAD_PLACEMENT_RULES = '{invalid';
    agent.updateNativeSource(saved.entry, JSON.stringify(data));
    assert.equal((await read()).editable, false);
    assert.deepEqual((await read()).rules, rules);
    await assert.rejects(edit(), /Source/);
    assert.equal(agent.applySource(), null);
    assert.match(agent.getSnapshot().sourceError, /pad placement rules are invalid JSON/);
    agent.discardSource();
    agent.setEditingBlocked('Project closing.');
    assert.equal((await read()).editable, false);
    await assert.rejects(edit(), /Project closing/);
    agent.setEditingBlocked(null);

    await host.execute(
      'layout.delete',
      { boardId: board.id, selection: [{ kind: 'footprint', id: target.id }] },
      { actor: 'agent' },
    );
    assert.deepEqual((await read()).rules, [rules[2]]);
    assert.equal(agent.getSnapshot().undoDepth, 2);
    assert.ok(agent.undo());
    assert.deepEqual(agent.getNativeFiles(), saved);
    assert.ok(agent.undo());
    assert.deepEqual(agent.getNativeFiles(), original);
  } finally {
    unregister();
    host.dispose();
  }
});

test('async engine loading rejects superseded revisions and cancellation without publishing data', async () => {
  const core = fixture();
  const project = core.getSnapshot().project!;
  const pending = core.query('schematic.erc', {
    schematicId: project.schematic.id,
  }) as Promise<unknown>;
  core.updateSource('{new draft');
  await assert.rejects(pending, /changed during rule checks/);
  core.discardSource();
  const before = core.getSnapshot();
  const controller = new AbortController();
  const cancelled = core.query(
    'layout.drc',
    { boardId: project.pcb!.id },
    { signal: controller.signal },
  ) as Promise<unknown>;
  controller.abort();
  await assert.rejects(cancelled, { name: 'AbortError' });
  assert.equal(core.getSnapshot(), before);
});

test('DRC workers keep the implicit Default class without changing fill invalidation', () => {
  const { pcb } = fixture().getSnapshot().project!;
  const standalone = { pcb, nativeFiles: undefined };
  const settings = { name: 'Board.kicad_pro', source: '{"meta":{"filename":"Board.kicad_pro"}}' };
  const project = { pcb, nativeFiles: { entry: settings.name, files: [settings] } };
  assert.deepEqual(pcbFillRuleContext(project), pcbFillRuleContext(standalone));
  assert.equal(pcbDRCRuleContext(project).projectSource, '{}');
  assert.equal(pcbDRCRuleContext(standalone).projectSource, undefined);
  for (const source of [standalone, project]) {
    const result = checkPCBGeometry(
      structuredClone({
        board: pcb!,
        settings: defaultPCBDesignRules,
        schematic: { parts: [] },
        clearance: pcbDRCRuleContext(source),
      }),
    );
    assert.deepEqual(result.clearanceSources?.netClasses, [
      ...readPCBDesignRuleSources(source).classes.values(),
    ]);
  }
});

test('isolated DRC receives plain rule inputs and rejects stale or cancelled replies', async () => {
  const direct = fixture();
  const project = direct.getSnapshot().project!;
  const args = { boardId: project.pcb!.id };
  let release!: () => void;
  let observed!: AbortSignal;
  let calls = 0;
  let delay = false;
  const core = new ProjectCore(project, {
    checkPCB: async (input, signal) => {
      observed = signal;
      calls++;
      const copy = structuredClone(input);
      assert.deepEqual(Object.keys(copy.schematic), ['parts']);
      assert.ok(!('nativeFiles' in copy));
      if (delay)
        await new Promise<void>((ready) => {
          release = ready;
        });
      return checkPCBGeometry(copy);
    },
  });
  const snapshot = core.getSnapshot();
  assert.equal(calls, 0);
  assert.deepEqual(await core.query('layout.drc', args), await direct.query('layout.drc', args));
  assert.equal(calls, 1);
  assert.equal(core.getSnapshot(), snapshot);

  delay = true;
  for (const reason of ['source', 'close', 'cancel']) {
    const controller = new AbortController();
    const pending = core.query('layout.drc', args, {
      signal: controller.signal,
    }) as Promise<unknown>;
    assert.ok(!observed.aborted);
    if (reason === 'source') {
      core.updateSource('{draft');
      core.discardSource();
    } else if (reason === 'close') {
      core.setEditingBlocked('Closing');
      core.setEditingBlocked(null);
    } else controller.abort();
    assert.ok(observed.aborted);
    const before = core.getSnapshot();
    release();
    await assert.rejects(pending, /changed during rule checks|abort/i);
    assert.equal(core.getSnapshot(), before);
  }
  delay = false;
  const final = (await core.query('layout.drc', args)) as RuleCheckResult & { revision: string };
  assert.equal(final.revision, String(core.getSnapshot().revision));
  assert.equal(core.getSnapshot().undoDepth, 0);
});
