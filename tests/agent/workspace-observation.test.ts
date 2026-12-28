import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import ts from 'typescript';
import { ProjectCore } from '../../core/project-core';
import { createProject, findSchematic } from '../../lib/project/model';
import { projectSchematicFingerprint } from '../../lib/kicad/project';
import { defaultSchematicLayers, type SchematicLayers } from '../../lib/schematic/layers';
import { agentProject } from '../../lib/agent/project-access';
import { agentSource } from '../../context/agent-workspace-context';

// Exercise the production closure without mounting a browser or replacing its
// asynchronous capture logic with a test implementation.
const source = await readFile(new URL('../../components/Workbench.tsx', import.meta.url), 'utf8');
const file = ts.createSourceFile(
  'Workbench.tsx',
  source,
  ts.ScriptTarget.Latest,
  true,
  ts.ScriptKind.TSX,
);
function find(node: ts.Node): ts.FunctionDeclaration | undefined {
  if (ts.isFunctionDeclaration(node) && node.name?.text === 'readWorkspaceContext') return node;
  return ts.forEachChild(node, find);
}
const declaration = find(file);
assert.ok(declaration, 'The current Workbench owns its Agent workspace observation.');
const compiled = ts.transpileModule(`(${declaration.getText(file)})`, {
  compilerOptions: { target: ts.ScriptTarget.ES2022 },
}).outputText;

function fixture(active: boolean, folder?: { name: string }) {
  const core = new ProjectCore(createProject());
  const schematicId = core.getSnapshot().project!.schematic.id;
  let ready!: () => void;
  const datasheet = new Promise<null>((resolve) => {
    ready = () => resolve(null);
  });
  let captures = 0;
  const resultReads: boolean[] = [];
  const contextActive = { current: active };
  const presentation = { text: 'Origin project controls', controls: [], drawings: [] };
  const read = new vm.Script(compiled, {
    filename: 'Workbench.readWorkspaceContext.js',
  }).runInNewContext({
    core,
    findSchematic,
    current: { current: core.getSnapshot().project!.schematic },
    agentProject,
    agentSource,
    active,
    contextActive,
    readProjectDatasheet: () => datasheet,
    prepareChatProject: () => agentProject(core.query('project.get')),
    spiceAvailable: true,
    simulationOpened: true,
    simulationAgentContext: {
      current: (includeResult: boolean) => {
        resultReads.push(includeResult);
        return {
          status: 'completed',
          circuitId: schematicId,
          basis: projectSchematicFingerprint(core.getSnapshot().project!),
          result: includeResult ? { sampleCount: 20 } : null,
        };
      },
    },
    thermalAvailable: true,
    thermalAgentContext: {
      current: (includeResult: boolean) => {
        resultReads.push(includeResult);
        return { status: 'completed', result: includeResult ? { hottest: 45 } : null };
      },
    },
    sourceFileFrom: (files: { name: string }[]) => files[0],
    datasheetReader: null,
    screen: 'workspace',
    view: 'canvas',
    tool: 'select',
    selection: [],
    inspectedPartId: null,
    filename: 'project.kicad_pro',
    diskObservationSelected: false,
    citation: null,
    cleanSourceRef: { current: core.getSnapshot().source },
    filenameRef: { current: 'project.kicad_pro' },
    nativeProjectDirty: () => false,
    displayLayers: defaultSchematicLayers,
    selectionFilters: {},
    grid: true,
    gridSpacing: 1.27,
    layoutGridSpacing: 0.25,
    modelGridSpacing: 1,
    schematicViewport: { current: null },
    pcb3DView: { current: null },
    layoutAgentContext: { current: null },
    modal: null,
    getProjects: () => [],
    captureAgentPresentation: () => {
      captures++;
      return presentation;
    },
    projectSchematicFingerprint,
    projectFolder: { scope: folder },
  }) as (
    signal?: AbortSignal,
    purpose?: 'query' | 'submission' | 'progressive',
  ) => Promise<{
    ui: {
      active: boolean;
      layers?: SchematicLayers;
      presentation?: { text: string };
    };
    simulation: { status: string; result: { sampleCount: number } | null };
    thermal: { status: string; result: { hottest: number } | null };
    projectFolder?: string;
  }>;
  return { core, read, ready, contextActive, captures: () => captures, presentation, resultReads };
}

for (const active of [true, false]) {
  test(`workspace observation rejects a project switch while references load (initial active=${active})`, async () => {
    const state = fixture(active);
    const revision = state.core.getSnapshot().revision;
    const pending = state.read();
    // Switching projects changes presentation ownership without editing the
    // originating project.
    state.contextActive.current = !active;
    state.presentation.text = 'Other project private controls';
    state.ready();
    await assert.rejects(pending, /project changed/);
    assert.equal(state.core.getSnapshot().revision, revision);
    assert.equal(state.captures(), 0, 'Never inspect controls belonging to the other project.');
  });
}

test('stable active and inactive observations retain their presentation boundary', async () => {
  for (const active of [true, false]) {
    const state = fixture(active);
    const pending = state.read();
    state.ready();
    const context = await pending;
    assert.equal(context.ui.active, active);
    assert.deepEqual(context.ui.layers, defaultSchematicLayers);
    assert.equal(state.captures(), active ? 1 : 0);
    assert.equal(context.ui.presentation?.text, active ? state.presentation.text : '');
  }
});

test('bridged Send leaves detailed presentation and solver reads to explicit observations', async () => {
  const state = fixture(true);
  const overview = await state.read(undefined, 'progressive');
  assert.equal(overview.ui.active, true);
  assert.equal(overview.ui.presentation, undefined);
  assert.equal(overview.ui.layers, undefined);
  assert.equal(state.captures(), 0);
  assert.equal(overview.simulation.status, 'completed');
  assert.equal(overview.thermal.status, 'completed');
  assert.equal(overview.simulation.result, null);
  assert.equal(overview.thermal.result, null);
  assert.deepEqual(state.resultReads, [false, false]);
  const submission = await state.read(undefined, 'submission');
  const query = state.read();
  state.ready();
  for (const context of [submission, await query]) {
    assert.equal(context.ui.presentation?.text, state.presentation.text);
    assert.equal(context.simulation.result?.sampleCount, 20);
    assert.equal(context.thermal.result?.hottest, 45);
  }
  assert.equal(state.captures(), 2);
  assert.deepEqual(state.resultReads, [false, false, true, true, true, true]);
});

test('only a bridged Send names the chosen project folder', async () => {
  const state = fixture(true, { name: 'modem-tracker' });
  assert.equal((await state.read(undefined, 'progressive')).projectFolder, 'modem-tracker');
  assert.equal('projectFolder' in (await state.read(undefined, 'submission')), false);
  assert.equal('projectFolder' in (await fixture(true).read(undefined, 'progressive')), false);
});

test('workspace observation rejects a Source draft change while references load', async () => {
  const state = fixture(true);
  const pending = state.read();
  state.core.updateSource('private invalid draft');
  state.ready();
  await assert.rejects(pending, /project changed/);
  assert.equal(state.captures(), 0);
});

test('explicit workspace observation contains only Source metadata for an invalid draft', async () => {
  const state = fixture(true);
  state.core.updateSource('private invalid model text');
  const pending = state.read();
  state.ready();
  const context = await pending;
  assert.doesNotMatch(JSON.stringify(context), /private invalid model text|nativeFiles/);
  assert.deepEqual(JSON.parse(JSON.stringify((context as any).source)), {
    pending: true,
    draft: null,
    error: '',
    draftCharacters: 'private invalid model text'.length,
  });
});
