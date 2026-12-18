import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { createPart, emptyCircuit, circuitFingerprint, uid } from '../lib/circuit';
import { createProject, projectFromNativeFiles, serializeProject } from '../lib/project';
import { projectNetGroups } from '../lib/project-net-groups';
import { agentPromptContext } from '../context/agent-prompt-context';
import { captureAgentPadPlacementRules } from '../context/agent-pad-placement-context';
import {
  agentSource,
  validateAgentWorkspaceContext,
  type AgentWorkspaceContext,
} from '../context/agent-workspace-context';
import { validateAgentWorkspaceContext as validateNativeContext } from '../server/agent-context-format.mjs';
import { createEmptyPCB } from '../lib/pcb-layout';
import type { Footprint, Pad } from '../lib/pcb';
import type { OwnedPadPlacementRule } from '../lib/pad-placement-rules';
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
  assert.match(guidance, /align the switch output, inductor and output tap/);
  assert.match(guidance, /2–4 schematic grid steps \(2\.54–5\.08 mm\).*short local connection/);
  assert.match(guidance, /Widen a gap where a larger symbol, longer text, a wire crossing/);
  assert.match(guidance, /straight runs between aligned pins, a short orthogonal bend/);
  assert.match(guidance, /references and values upright outside the bodies/);
  assert.match(guidance, /Reserve labels for power, interfaces or distant nets/);
  assert.match(guidance, /schematic\.drafting/);
  assert.match(guidance, /canonical field IDs for schematic\.text\.position/);
  assert.match(guidance, /schematic\.wires/);
  assert.match(guidance, /schematic\.organize, submit the connected group moves as one arrangement for that sheet/);
  assert.doesNotMatch(guidance, /schematic\.(position|connections|arrange|batch)/);
  assert.match(guidance, /explicit polylines/);
  assert.match(guidance, /wire command creates the junction/);
  assert.match(guidance, /library\.search with kind:"symbols"/);
  assert.match(guidance, /exact id into schematic\.place as libraryId/);
  assert.match(guidance, /library\.detail with that same kind and id/);
  assert.match(guidance, /OpenPE does not autoroute them/);
  assert.match(guidance, /retaining exact existing anchors/);
  assert.match(guidance, /Preserve the drawing for value, model or simulation tuning/);
  assert.match(guidance, /Prefer targeted commands to whole-project replacement/);
  assert.match(guidance, /schematic\.erc separately/);
  assert.match(
    guidance,
    /Before routing, use the current schematic\.drafting report[\s\S]*schematic\.wires for explicit polylines[\s\S]*After wiring, query schematic\.drafting again/,
  );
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
  assert.match(agentDiscoveryGuidance, /ids arrays only from exact IDs returned by discovery/);
  assert.match(agentDiscoveryGuidance, /Fetch full schemas in one request/);
  assert.match(agentDiscoveryGuidance, /Reuse definitions within the turn/);
  assert.match(agentDiscoveryGuidance, /Refresh only for new IDs/);
  assert.match(agentDiscoveryGuidance, /rechecks availability on every call/);
  assert.match(agentSimulationGuidance, /simulation\.measure for one voltage or current/);
  assert.match(agentSimulationGuidance, /simulation\.measureBatch for several probe\/time pairs/);
  assert.match(agentSimulationGuidance, /simulation\.settle/);
  assert.match(agentSimulationGuidance, /simulation\.checkpoint and simulation\.resume/);
  assert.match(agentSimulationGuidance, /simulation\.run when full waveforms are needed/);
  assert.match(agentSimulationGuidance, /Await the command and reuse its result/);
  assert.match(agentSimulationGuidance, /simulation\.status for available probes/);
  assert.match(agentSimulationGuidance, /Avoid duplicate runs, tight polling and discovery/);
  assert.doesNotMatch(prompt, /Use \w+ for clarification/, 'No question tool without a bridge.');
});

test('Agent placement guidance includes bounded pad preferences and numeric constraints', () => {
  const circuit = emptyCircuit();
  const project = createProject(circuit);
  const makePad = (number: number): Pad => ({
    id: uid(),
    number: String(number),
    type: 'smd',
    shape: 'rect',
    rotation: 0,
    size: { x: 1, y: 1 },
    x: number * 2,
    y: 0,
    layers: ['F.Cu'],
    netId: null,
  });
  const makeFootprint = (reference: string, y: number, pads: Pad[]): Footprint => ({
    id: uid(),
    symbolId: null,
    reference,
    value: 'Package',
    libraryId: 'Test:Package',
    side: 'front',
    x: 10,
    y,
    rotation: 0,
    graphics: [],
    pads,
  });
  const owner = makeFootprint('U1', 10, [makePad(1)]);
  const target = makeFootprint(
    'U2',
    20,
    Array.from({ length: 33 }, (_, i) => makePad(i + 1)),
  );
  const board = { ...createEmptyPCB(), footprints: [owner, target] };
  project.pcb = board;
  const rules: OwnedPadPlacementRule[] = target.pads.map(({ id }) => ({
    padId: owner.pads[0].id,
    targetId: id,
    targetKind: 'pad',
    minimumRoutedMm: null,
  }));
  rules.push({
    padId: target.pads[0].id,
    targetId: owner.id,
    targetKind: 'footprint',
    minimumMm: 2,
    maximumRoutedMm: 6,
  });
  const selected = target.pads.at(-1)!;
  const padPlacementRules = captureAgentPadPlacementRules(
    board,
    rules,
    new Set([selected.id, owner.id]),
  )!;
  assert.deepEqual(padPlacementRules.items[0], rules.at(-2));
  const workspace: AgentWorkspaceContext = {
    version: 1,
    capturedAt: new Date().toISOString(),
    project: JSON.parse(serializeProject(project)),
    source: agentSource(null, ''),
    ui: { activeSchematicId: circuit.id, view: 'layout' },
    simulation: { status: 'disabled' },
    padPlacementRules,
  };
  const context = { id: circuit.id, basis: circuitFingerprint(circuit), workspace };
  for (const validate of [validateAgentWorkspaceContext, validateNativeContext]) {
    assert.doesNotThrow(() => validate(workspace, context.id, context.basis));
    assert.throws(
      () =>
        validate(
          { ...workspace, padPlacementRules: { ...padPlacementRules, boardId: uid() } },
          context.id,
          context.basis,
        ),
      /Invalid Agent pad placement context/,
    );
  }
  const overview = makePrompt({ prompt: 'Place the two packages.', context, capabilities: true });
  assert.match(overview, /use pad\.rules\.list/);
  assert.match(
    overview,
    /minimumRoutedMm and maximumRoutedMm fields measure the shortest supported path/,
  );
  assert.match(overview, /Use routed distance by default when creating a rule/);
  const projected = promptContext(overview).workspace.project.pcb.padPlacementRules;
  assert.equal(projected.total, 34);
  assert.equal(projected.items.length, 32);
  assert.equal(projected.truncated, true);
  assert.deepEqual(projected.items[0], {
    ...rules.at(-2),
    padReference: 'U1 pad 1',
    targetReference: 'U2 pad 33',
  });

  const focused = captureAgentPadPlacementRules(board, rules, new Set([target.pads[0].id]));
  const withoutTools = makePrompt({
    prompt: 'Review placement.',
    context: { ...context, workspace: { ...workspace, padPlacementRules: focused } },
  });
  assert.match(withoutTools, /null routed bound.*qualitative Keep away or Keep close preference/);
  assert.deepEqual(promptContext(withoutTools).workspace.project.pcb.padPlacementRules.items[1], {
    ...rules.at(-1),
    padReference: 'U2 pad 1',
    targetReference: 'U1',
  });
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

test('prompt projection summarizes the schematic and pending Source while retaining observed results', () => {
  const primary = emptyCircuit();
  primary.parts.push(createPart(primary, 'R', 25.4, 25.4));
  primary.parts[0].fields = { InternalNote: 'unnecessary automatic context' };
  const project = createProject(primary);
  const context = {
    workspace: {
      project: JSON.parse(serializeProject(project)),
      source: agentSource('(invalid native draft'.repeat(60_000), 'Unclosed list'),
      simulation: { status: 'disabled' },
      thermal: { status: 'disabled' },
      icDatasheet: { status: 'not-example', record: null },
      ui: { activeSchematicId: primary.id, view: 'source' },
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
  assert.equal(sheets.length, 1);
  assert.equal(sheets[0].components.items[0].value, primary.parts[0].value);
  assert.ok(Object.keys(sheets[0].symbolPins).length);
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
