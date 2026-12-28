import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  designTargets,
  resolveDesignTargets,
  type ReferenceContext,
} from '../../context/agent-reference-context';
import {
  agentPromptContext,
  agentSource,
  validateAgentWorkspaceContext,
  type AgentWorkspaceContext,
} from '../../context/agent-workspace-context';
import { validateAgentWorkspaceContext as validateServiceContext } from '../../server/generated/agent-context-format.mjs';
import { restoreWorkspace as restoreServiceWorkspace } from '../../server/generated/workspace-format.mjs';
import { makePrompt } from '../../server/agent/service.mjs';
import { ProjectCore } from '../../core/project-core';
import { createProject, projectSchematicPages, serializeProject } from '../../lib/project/model';
import {
  editReferences,
  maxAgentReferences,
  submittedReferences,
  type DraftReference,
} from '../../lib/agent/references';
import {
  chatRequestHistory,
  createSession,
  sameChatHistory,
  type Message,
} from '../../lib/agent/chat-sessions';
import { defaultAgentPreferences, restoreWorkspace } from '../../lib/workspace-state';
import { switchingStageFixture } from '../fixtures/switching-stage';

const binding: DraftReference = {
  kind: 'component',
  label: 'Q1',
  sheetId: 'sheet',
  id: 'symbol',
  start: 0,
};

test('Composer keeps selected occurrences through edits, trims offsets and never binds matching plain text', () => {
  const second = { ...binding, start: 4, id: 'another' };
  const refs = [binding, second];
  assert.deepEqual(editReferences(refs, '@Q1 @Q1', '@Q1', 0), [{ ...second, start: 0 }]);
  assert.deepEqual(editReferences(refs, '@Q1 @Q1', '@Q1', 3), [binding]);
  assert.deepEqual(editReferences(refs, '@Q1 @Q1', '@R1 @Q1', 2), [second]);
  assert.deepEqual(editReferences(refs, '@Q1 @Q1', '@Q1 @Q1 @Q1', 4), [
    { ...binding, start: 4 },
    { ...second, start: 8 },
  ]);
  const draft = '  Check @Q1 @Q1  ';
  assert.deepEqual(editReferences([binding], '@Q1', '@Q10', 4), []);
  const edited = editReferences(refs, '@Q1 @Q1', draft.trimEnd(), 8);
  assert.deepEqual(submittedReferences(draft, edited), [
    { ...binding, start: 6 },
    { ...second, start: 10 },
  ]);
  assert.throws(() => submittedReferences('Other text', [binding]), /Invalid design references/);
});

test('Replacing a selection clears only the bindings it covers, even for identical text', () => {
  const sheet: DraftReference = {
    kind: 'sheet',
    label: 'Feedback',
    sheetId: 'fb1',
    id: 'fb1',
    start: 0,
  };
  const before = '@Feedback check fb1';
  const after = '@Feedback check fb2';
  assert.deepEqual(
    editReferences([sheet], before, after, after.length, { start: 0, end: before.length }),
    [],
  );
  const text = '@Q1 @Feedback @Q1';
  const last = { ...binding, start: 14 };
  const refs = [binding, { ...sheet, start: 4 }, last];
  assert.deepEqual(editReferences(refs, text, text, 13, { start: 4, end: 13 }), [binding, last]);
  assert.deepEqual(editReferences(refs, text, text, 7, { start: 6, end: 7 }), [binding, last]);
  assert.deepEqual(
    editReferences(refs, text, '@Q1 @Feedback check @Q1', 19, { start: 4, end: 13 }),
    [binding, { ...last, start: 20 }],
  );
});

test('Extending a net name drops its old identity, while sentence punctuation keeps it', () => {
  const net: DraftReference = { ...binding, kind: 'net', label: 'SW' };
  for (const suffix of ['-', '-OUT', '+', '/OUT', '.OUT', '[0]', 'Ω']) {
    const text = '@SW' + suffix;
    assert.deepEqual(editReferences([net], '@SW', text, text.length), [], suffix);
    assert.throws(() => submittedReferences(text, [net]), /Invalid design references/);
  }
  for (const suffix of [
    '.',
    '…',
    '… please',
    '—please explain',
    '– check',
    ', then',
    '?',
    '!',
    '。',
    '，',
    ')',
  ]) {
    const text = '@SW' + suffix;
    assert.deepEqual(editReferences([net], '@SW', text, text.length), [net], suffix);
    assert.deepEqual(submittedReferences(text, [net]), [net], suffix);
  }
});

test('A net binding survives a new leading label but cannot follow the name after its member is deleted', () => {
  const doc = switchingStageFixture();
  const core = new ProjectCore(createProject(doc));
  const pages = () => projectSchematicPages(core.getSnapshot().project!);
  const original = designTargets(pages()).targets.find(
    ({ reference }) => reference.label === 'GND',
  )!.reference;
  const workspace = (): AgentWorkspaceContext => ({
    version: 1,
    capturedAt: new Date().toISOString(),
    project: JSON.parse(serializeProject(core.getSnapshot().project!)),
    source: agentSource(null, ''),
    ui: { activeSchematicId: doc.id, view: 'canvas' },
    simulation: { status: 'not-opened' },
    references: [original],
  });
  core.execute('schematic.label', {
    schematicId: doc.id,
    text: 'GND',
    position: { x: 40.64, y: 96.52 },
  });
  const current = designTargets(pages()).targets.find(
    ({ reference }) => reference.label === 'GND',
  )!;
  assert.notEqual(current.reference.id, original.id);
  const [resolved] = resolveDesignTargets(pages(), [original]);
  assert.deepEqual(resolved.reference, original);
  assert.deepEqual(resolved.objectIds, current.objectIds);
  for (const validate of [validateAgentWorkspaceContext, validateServiceContext])
    assert.ok(validate(workspace(), doc.id));

  core.execute('schematic.wire', {
    schematicId: doc.id,
    points: [
      { x: 40.64, y: 96.52 },
      { x: 25.4, y: 96.52 },
    ],
  });
  const [extended] = resolveDesignTargets(pages(), [original]);
  assert.deepEqual(extended.reference, { ...original, wireCount: 8 });
  for (const validate of [validateAgentWorkspaceContext, validateServiceContext]) {
    assert.throws(() => validate(workspace(), doc.id), /Invalid design reference context/);
    assert.ok(validate({ ...workspace(), references: [extended.reference] }, doc.id));
  }

  core.execute('schematic.delete', { schematicId: doc.id, ids: [original.id] });
  assert.ok(resolveDesignTargets(pages(), [current.reference]));
  assert.throws(() => resolveDesignTargets(pages(), [original]), /@GND is no longer available/);
  for (const validate of [validateAgentWorkspaceContext, validateServiceContext])
    assert.throws(() => validate(workspace(), doc.id), /@GND is no longer available/);
});

test('A new label that changes the displayed net name invalidates the original reference', () => {
  const doc = switchingStageFixture();
  const core = new ProjectCore(createProject(doc));
  const pages = () => projectSchematicPages(core.getSnapshot().project!);
  const sw = designTargets(pages()).targets.find(({ reference }) => reference.label === 'SW')!;
  core.execute('schematic.label', {
    schematicId: doc.id,
    text: 'OUT',
    position: { x: 88.9, y: 55.88 },
  });
  const out = designTargets(pages()).targets.find(({ reference }) => reference.label === 'OUT')!;
  assert.ok(out.memberIds?.includes(sw.reference.id));
  assert.throws(() => resolveDesignTargets(pages(), [sw.reference]), /@SW is no longer available/);
});

test('Agent references use the accepted objects and geometry, including across a net index change', () => {
  const doc = switchingStageFixture();
  const pages = projectSchematicPages(createProject(doc));
  const { targets } = designTargets(pages);
  const component = targets.find(({ reference }) => reference.label === 'Q1')!.reference;
  const net = targets.find(({ reference }) => reference.label === 'SW')!.reference;
  const sheet = targets.find(({ reference }) => reference.kind === 'sheet')!.reference;
  assert.equal(component.id, doc.parts.find((part) => part.ref === 'Q1')!.id);
  assert.equal(net.id, doc.labels[0].id);
  assert.equal(sheet.id, doc.id);
  doc.parts.reverse();
  doc.parts.find((part) => part.ref === 'Q1')!.value = 'updated';
  const [changed, sameNet] = resolveDesignTargets(pages, [component, net]);
  assert.deepEqual(changed.reference, { ...component, value: 'updated' });
  assert.ok(sameNet.objectIds.includes(doc.labels[0].id));
  assert.ok(sameNet.objectIds.some((id) => doc.wires.some((wire) => wire.id === id)));
  doc.parts.find((part) => part.ref === 'Q1')!.id = crypto.randomUUID();
  doc.labels[0].id = crypto.randomUUID();
  for (const ref of [component, net, { ...sheet, sheetId: 'missing', id: 'missing' }])
    assert.throws(() => resolveDesignTargets(pages, [ref]), /no longer available/);
});

test('Both Agent projections and service admission bound references to exact data from this submission', () => {
  const doc = switchingStageFixture();
  const project = createProject(doc);
  const references = designTargets(projectSchematicPages(project))
    .targets.map((target) => target.reference)
    .filter((ref) => ['SW', 'Q1'].includes(ref.label) || ref.kind === 'sheet');
  const workspace: AgentWorkspaceContext = {
    version: 1,
    capturedAt: new Date().toISOString(),
    project: JSON.parse(serializeProject(project)),
    source: agentSource('private Source text', ''),
    ui: { activeSchematicId: doc.id, view: 'source' },
    simulation: { status: 'not-opened' },
    references,
  };
  const context = { workspace, id: doc.id };
  for (const validate of [validateAgentWorkspaceContext, validateServiceContext]) {
    const checked = validate(workspace, doc.id);
    assert.ok(checked);
    for (const progressive of [true, false]) {
      const projection = agentPromptContext(context, progressive, checked);
      const prompt = makePrompt(
        { prompt: 'Check @Q1 and @SW', context, capabilities: progressive },
        '',
        projection,
      );
      assert.ok(prompt.includes('"references":' + JSON.stringify(references)));
      assert.doesNotMatch(prompt, /private Source text/);
    }
    const [ref] = references;
    const repeated = Array(maxAgentReferences).fill(ref);
    assert.ok(validate({ ...workspace, references: repeated }, doc.id));
    for (const invalid of [
      null,
      [null],
      [{ ...ref, id: crypto.randomUUID() }],
      [{ ...ref, sheetId: 'another' }],
      [{ ...ref, label: 'x'.repeat(257) }],
      [{ ...ref, value: 'invented' }],
      [{ ...ref, raw: 'not allowed' }],
      [...repeated, ref],
    ])
      assert.throws(
        () => validate({ ...workspace, references: invalid }, doc.id),
        /design reference|no longer available/,
      );
  }
  const long = switchingStageFixture();
  long.parts[0].value = 'V'.repeat(512);
  const [target] = designTargets([{ circuit: long, name: 'a'.repeat(500) }]).targets;
  const { sheetName, value } = target.reference as ReferenceContext & { value: string };
  assert.equal(value.length, 256);
  assert.equal(sheetName.length, 256);
});

test('Steered history distinguishes identical text linked to different sheets', () => {
  const sheet: DraftReference = {
    kind: 'sheet',
    label: 'Feedback',
    id: 'fb1',
    sheetId: 'fb1',
    start: 0,
  };
  const prompt: Message = { id: 'prompt', role: 'user', text: '@Feedback', references: [sheet] };
  const accepted: Message = { id: 'accepted', role: 'user', text: 'Check the gain.' };
  const previous = [prompt, accepted];
  const other = { ...sheet, id: 'fb2', sheetId: 'fb2' };
  assert.ok(sameChatHistory(previous, [{ ...prompt }, accepted]));
  assert.equal(sameChatHistory(previous, [{ ...prompt, references: [other] }, accepted]), false);
  assert.equal(sameChatHistory(previous, [{ ...prompt, references: undefined }, accepted]), false);
});

test('Recovery retains stale design bindings in drafts and sent text and rejects malformed spans', () => {
  const session = createSession('@Q1');
  session.references = [binding];
  session.messages.push({ id: 'message', role: 'user', text: '@Q1', references: [binding] });
  const id = crypto.randomUUID();
  const doc = {
    id,
    source: serializeProject(createProject()),
    sourceDraft: null,
    dirty: false,
    filename: 'design.kicad_pro',
    sessions: [session],
    activeSessionId: session.id,
  };
  const state = { version: 2, documents: [doc], activeDocumentId: id, ...defaultAgentPreferences };
  assert.deepEqual(chatRequestHistory(session.messages), [{ role: 'user', text: '@Q1' }]);
  for (const restore of [restoreWorkspace, restoreServiceWorkspace]) {
    assert.deepEqual(restore(structuredClone(state)).documents[0].sessions, [session]);
    for (const mark of ['…', '—', '–']) {
      const punctuated = structuredClone(state);
      const punctuatedSession = punctuated.documents[0].sessions[0];
      punctuatedSession.draft = '@Q1' + mark + ' please';
      punctuatedSession.messages[0].text = '@Q1' + mark;
      assert.deepEqual(restore(structuredClone(punctuated)).documents[0].sessions, [
        punctuatedSession,
      ]);
    }
    for (const suffix of ['-', '-OUT', '.OUT']) {
      const extended = structuredClone(state);
      extended.documents[0].sessions[0].draft = '@Q1' + suffix;
      assert.throws(() => restore(extended), /Invalid design references/);
    }
    for (const refs of [
      [binding, binding],
      [{ ...binding, start: 1 }],
      [{ ...binding, kind: 'file' }],
      [{ ...binding, label: 'Q' }],
      [{ ...binding, extra: 1 }],
      [{ ...binding, sheetId: 'x'.repeat(129) }],
    ]) {
      const invalid = structuredClone(state);
      Object.assign(invalid.documents[0].sessions[0], { references: refs });
      assert.throws(() => restore(invalid), /Invalid design references/);
    }
    const invalid = structuredClone(state);
    invalid.documents[0].sessions[0].messages[0].role = 'assistant';
    assert.throws(() => restore(invalid), /Only user messages/);
  }
});
