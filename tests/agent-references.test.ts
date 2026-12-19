import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  designTargets,
  resolveDesignTargets,
  type ReferenceContext,
} from '../context/agent-reference-context';
import {
  agentPromptContext,
  agentSource,
  validateAgentWorkspaceContext,
  type AgentWorkspaceContext,
} from '../context/agent-workspace-context';
import { validateAgentWorkspaceContext as validateServiceContext } from '../server/agent-context-format.mjs';
import { restoreWorkspace as restoreServiceWorkspace } from '../server/workspace-format.mjs';
import { makePrompt } from '../server/agents.mjs';
import { createProject, projectSchematicPages, serializeProject } from '../lib/project';
import {
  editReferences,
  maxAgentReferences,
  submittedReferences,
  type DraftReference,
} from '../lib/agent-references';
import { chatRequestHistory, createSession } from '../lib/chat-sessions';
import { defaultAgentPreferences, restoreWorkspace } from '../lib/workspace-state';
import { switchingStageFixture } from './fixtures/switching-stage';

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

test('Agent references use the accepted objects and geometry, including across a net index change', () => {
  const doc = switchingStageFixture();
  const pages = projectSchematicPages(createProject(doc));
  const targets = designTargets(pages);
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
    .map((target) => target.reference)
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
  const [target] = designTargets([{ circuit: long, name: 'a'.repeat(500) }]);
  const { sheetName, value } = target.reference as ReferenceContext & { value: string };
  assert.equal(value.length, 256);
  assert.equal(sheetName.length, 256);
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
