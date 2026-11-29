import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { createPart, emptyCircuit, circuitFingerprint } from '../lib/circuit';
import { createProject, projectFromNativeFiles, serializeProject } from '../lib/project';
import { projectNetGroups } from '../lib/project-net-groups';
import { agentPromptContext } from '../context/agent-prompt-context';
import { agentSource } from '../context/agent-workspace-context';
import { makePrompt, runAgent } from '../server/agents.mjs';
import {
  agentCapabilityTools,
  agentExecutionGuidance,
  agentDiscoveryGuidance,
  agentSimulationGuidance,
} from '../server/agent-capabilities.mjs';

const promptContext = (text: string) =>
  JSON.parse(text.split('<circuit>\n')[1].split('\n</circuit>')[0]);
const draftingGuidance = (text: string) =>
  text.split('<schematic-drafting-guidance>\n')[1].split('\n</schematic-drafting-guidance>')[0];

test('live schematic drafting guidance works without the optional PCB guide and preserves edit scope', () => {
  const request = {
    prompt: 'Redraw the feedback circuit with readable connections.',
    context: { title: 'Feedback circuit' },
    capabilities: true,
  };
  const text = makePrompt(request);
  const guidance = draftingGuidance(text);
  assert.doesNotMatch(text, /<bundled-pcb-design-guidance>/);
  assert.match(guidance, /short orthogonal wires for local connections/);
  assert.match(guidance, /Reserve labels for power, interfaces or distant nets/);
  assert.match(guidance, /schematic\.drafting/);
  assert.match(guidance, /canonical field IDs for schematic\.text\.position/);
  assert.match(guidance, /schematic\.wires/);
  assert.doesNotMatch(guidance, /schematic\.(position|connections|arrange|batch)/);
  assert.match(guidance, /explicit polylines/);
  assert.match(guidance, /OpenPE does not autoroute them/);
  assert.match(guidance, /retaining exact existing anchors/);
  assert.match(guidance, /Preserve the drawing for value, model or simulation tuning/);
  assert.match(guidance, /Prefer targeted commands to whole-project replacement/);
  assert.match(guidance, /schematic\.erc separately/);
  assert.equal(
    draftingGuidance(makePrompt(request, 'Optional PCB engineering methodology')),
    guidance,
    'Optional PCB guidance must not gate or alter the fixed schematic workflow.',
  );
});

test('context-only drafting guidance keeps unsupported wiring outside the proposal transport', () => {
  const text = makePrompt({
    prompt: 'Redraw the feedback circuit.',
    context: { title: 'Feedback circuit' },
  });
  assert.match(text, /Live workbench tools are unavailable/);
  assert.match(text, /"type":"setValue".*"type":"addPart".*"type":"removePart"/);
  assert.match(text, /Review requires Apply and Auto can apply after successful completion/);
  assert.match(draftingGuidance(text), /proposal format cannot wire, label or redraw/);
  assert.doesNotMatch(text, /openpe_(query|execute|observe)|schematic\.(drafting|wire|wires|erc)/);
});

test('live prompts and command discovery use current-state execution without revision preconditions', () => {
  const text = makePrompt({ prompt: 'Redraw the circuit.', context: {}, capabilities: true });
  assert.equal(text.split(agentExecutionGuidance).length, 2);
  assert.match(agentExecutionGuidance, /Commands and review Apply use current project state/);
  assert.match(agentExecutionGuidance, /Omit expectedRevision/);
  assert.match(agentExecutionGuidance, /await each project-changing command/);
  assert.match(agentExecutionGuidance, /Treat review-required as pending/);
  assert.match(agentExecutionGuidance, /pending Source with a separate source.apply/);
  assert.equal(
    'expectedRevision' in
      agentCapabilityTools.find((tool) => tool.name === 'openpe_execute')!.inputSchema.properties,
    false,
  );
});

test('live Agent instructions reuse discovery within a turn and inspect simulation state on demand', () => {
  const prompt = makePrompt({ prompt: 'Run the transient.', context: {}, capabilities: true });
  assert.equal(prompt.split(agentDiscoveryGuidance).length, 2);
  assert.equal(prompt.split(agentSimulationGuidance).length, 2);
  assert.match(agentDiscoveryGuidance, /includeSchema:false/);
  assert.match(agentDiscoveryGuidance, /Fetch full schemas in one request/);
  assert.match(agentDiscoveryGuidance, /Reuse definitions within the turn/);
  assert.match(agentDiscoveryGuidance, /Refresh only for new IDs/);
  assert.match(agentDiscoveryGuidance, /rechecks availability on every call/);
  assert.match(agentSimulationGuidance, /Await simulation\.run and reuse its result/);
  assert.match(agentSimulationGuidance, /simulation\.status for needed progress/);
  assert.match(agentSimulationGuidance, /Avoid duplicate runs, tight polling and discovery/);
  assert.doesNotMatch(prompt, /Use \w+ for clarification/, 'No question tool without a bridge.');
});

test('the native EMC Flyback prompt fits provider input while preserving electrical and observed state', async () => {
  const names = ['emc-flyback.kicad_pro', 'emc-flyback.kicad_sch', 'emc-flyback.kicad_pcb'];
  const project = projectFromNativeFiles({
    entry: names[0],
    files: await Promise.all(
      names.map(async (name) => ({
        name,
        source: await readFile(`examples/project/emc-flyback/${name}`, 'utf8'),
      })),
    ),
  });
  const native = serializeProject(project);
  const document = JSON.parse(native);
  const circuit = project.schematic;
  const context = {
    title: circuit.title,
    id: circuit.id,
    basis: circuitFingerprint(circuit),
    parts: circuit.parts.map(({ raw: _raw, ...part }) => part),
    wires: circuit.wires,
    labels: circuit.labels,
    junctions: circuit.junctions,
    workspace: {
      version: 1,
      capturedAt: new Date().toISOString(),
      project: document,
      source: agentSource(null, ''),
      ui: { activeSchematicId: circuit.id, view: 'canvas', revision: '12' },
      simulation: { status: 'not-opened' },
    },
  };
  const original = JSON.stringify(context);
  assert.ok(
    original.length > 1_048_576,
    'The actual native project reproduces the oversized input.',
  );
  const text = makePrompt({ prompt: '这个电路中的功率管是哪个', context });
  const overview = makePrompt({ prompt: 'hello', context, capabilities: true });
  assert.ok(
    overview.length < text.length / 2,
    'The same large project starts with a compact overview.',
  );
  const summary = promptContext(overview).workspace.project.schematics[0];
  assert.equal(summary.counts.components, circuit.parts.length);
  assert.equal(summary.components, undefined);
  assert.equal(summary.connections, undefined);
  assert.equal(summary.symbolPins, undefined);
  assert.ok(text.length < 70_000, 'Send semantic context with ample headroom for a conversation.');
  const sent = promptContext(text);
  const observed = sent.workspace.project;
  const sheet = observed.schematics[0];
  const q1 = sheet.components.items.find((part: any) => part.ref === 'Q1');
  assert.equal(q1.value, 'IRF520NPBF');
  assert.equal(q1.simulation['Sim.Pins'], '2=D 1=G 3=S');
  assert.equal(
    q1.footprint,
    document.schematic.components.find((part: any) => part.reference === 'Q1').fields.Footprint,
  );
  assert.deepEqual(sent.workspace.source, { pending: false, error: '', draftCharacters: 0 });
  assert.deepEqual(sent.workspace.ui, context.workspace.ui);
  assert.deepEqual(sent.workspace.simulation, context.workspace.simulation);
  assert.deepEqual(observed.nativeFileNames, names);
  assert.equal(observed.nativeFiles, undefined);
  assert.equal(sheet.kicad, undefined);
  assert.equal(sent.parts, undefined, 'Do not duplicate the active sheet at the top level.');
  assert.equal(sent.wires, undefined);
  assert.equal(observed.extensions, undefined);
  assert.equal(observed.pcb.tracks, undefined);
  assert.equal(observed.pcb.footprints, undefined, 'Defer PCB placement details outside Layout.');
  assert.deepEqual(
    sheet.components.items.map(({ id, ref, value }: any) => ({
      id,
      ref,
      value,
    })),
    circuit.parts.map(({ id, ref, value }) => ({
      id,
      ref,
      value,
    })),
  );
  const byId = new Map(circuit.parts.map((part) => [part.id, part.ref]));
  assert.deepEqual(
    sheet.connections.items,
    projectNetGroups(circuit).map((group) => ({
      labels: [...new Set(group.labels.map((index) => circuit.labels[index].text))],
      pins: group.pins
        .filter((key) => !key.startsWith('physical:'))
        .map((key) => {
          const [id, pin] = JSON.parse(key);
          return [byId.get(id), pin];
        }),
    })),
  );
  assert.deepEqual(
    sheet.symbolPins[q1.libId].items.map(({ number, name }: any) => [number, name]),
    [
      ['1', 'G'],
      ['2', 'D'],
      ['3', 'S'],
    ],
  );
  assert.equal(observed.pcb.counts.tracks, project.pcb!.tracks.length);
  assert.equal(
    JSON.stringify(context),
    original,
    'Projection must not mutate the captured workspace.',
  );
  assert.equal(serializeProject(project), native, 'Native source and design stay unchanged.');
});

test('prompt projection summarizes other sheets and pending Source while retaining observed results', () => {
  const primary = emptyCircuit();
  const secondary = emptyCircuit();
  primary.parts.push(createPart(primary, 'R', 25.4, 25.4));
  secondary.parts.push(createPart(secondary, 'C', 50.8, 25.4));
  primary.parts[0].fields = { InternalNote: 'unnecessary automatic context' };
  const project = createProject(primary);
  project.additionalSchematics = [secondary];
  const context = {
    workspace: {
      project: JSON.parse(serializeProject(project)),
      source: agentSource('(invalid native draft'.repeat(60_000), 'Unclosed list'),
      simulation: { status: 'disabled' },
      thermal: { status: 'disabled' },
      icDatasheet: { status: 'not-example', record: null },
      ui: { activeSchematicId: secondary.id, view: 'source' },
    },
  };
  const sent = promptContext(makePrompt({ prompt: 'Review the draft', context }));
  assert.deepEqual(sent.workspace.source, {
    pending: true,
    error: 'Source edits are invalid. Review them in Source.',
    draftCharacters: context.workspace.source.draftCharacters,
  });
  assert.equal(sent.workspace.source.draft, undefined);
  assert.equal(sent.workspace.icDatasheet.status, 'not-example');
  assert.equal(sent.workspace.icDatasheet.record, null);
  assert.deepEqual(sent.workspace.thermal, context.workspace.thermal);
  assert.deepEqual(sent.workspace.ui, context.workspace.ui);
  const sheets = sent.workspace.project.schematics;
  assert.equal(sheets[0].id, primary.id);
  assert.equal(sheets[0].counts.components, 1);
  assert.equal(sheets[0].components, undefined);
  assert.equal(sheets[1].id, secondary.id);
  assert.equal(sheets[1].components.items[0].value, secondary.parts[0].value);
  assert.ok(Object.keys(sheets[1].symbolPins).length);
  assert.doesNotMatch(JSON.stringify(sent), /invalid native draft|unnecessary automatic context/);
  assert.deepEqual(
    JSON.parse(JSON.stringify(agentPromptContext(context))),
    sent,
    'Renderer and generated host projections agree.',
  );
});

test('large sheet summaries disclose omissions and retain the current selection', () => {
  const circuit = emptyCircuit();
  for (let index = 0; index < 260; index++)
    circuit.parts.push(createPart(circuit, 'R', index * 12.7, 25.4));
  const selected = circuit.parts.at(-1)!;
  const context = {
    workspace: {
      project: JSON.parse(serializeProject(createProject(circuit))),
      source: agentSource(null, ''),
      ui: { activeSchematicId: circuit.id, selection: [selected.id] },
    },
  };
  const sheet = (agentPromptContext(context) as any).workspace.project.schematics[0];
  assert.equal(sheet.components.total, 260);
  assert.equal(sheet.components.items.length, 256);
  assert.equal(sheet.components.truncated, true);
  assert.equal(sheet.components.items[0].id, selected.id);
  assert.ok(
    sheet.connections.items.some((group: any) =>
      group.pins.some(([ref]: string[]) => ref === selected.ref),
    ),
  );
  assert.equal(sheet.selectedGeometry.pins[0].componentId, selected.id);
  assert.equal(sheet.selectedGeometry.pins[0].pins.items.length, 2);
});

test('assembled prompt limits include context, history and instructions and fail before provider launch', async () => {
  const request = {
    prompt: 'Explain Q1',
    context: { title: 'Fixture' },
    history: [] as { role: string; text: string }[],
  };
  assert.throws(
    () => makePrompt({ ...request, context: { source: 'x'.repeat(1_048_576) } }),
    /assembled Agent request exceeds/,
  );
  const history = [
    { role: 'assistant', text: 'x'.repeat(1_048_576) },
    ...Array.from({ length: 16 }, () => ({ role: 'user', text: 'Next message' })),
  ];
  assert.throws(() => makePrompt({ ...request, history }), /assembled Agent request exceeds/);
  assert.throws(
    () => makePrompt(request, 'x'.repeat(1_048_576)),
    /assembled Agent request exceeds/,
  );
  await assert.rejects(
    runAgent(
      'codex',
      { ...request, history },
      process.cwd(),
      () => {},
      new AbortController().signal,
      {
        resolve: async () => {
          throw new Error('The provider must not launch.');
        },
      },
    ),
    /assembled Agent request exceeds/,
  );
});
