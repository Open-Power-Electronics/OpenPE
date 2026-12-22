import { createReferenceExample, referenceExamples } from '../lib/reference-examples';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import SchematicThumbnail from '../components/SchematicThumbnail';
import { createHomeExample, previewHomeExample } from '../lib/create-home-example';
import { homeExampleCatalog, homeExamples, homeRecent } from '../lib/home-examples';
import { validExampleKey } from '../lib/workspace-example';
import { parseProject, serializeProject } from '../lib/project';
import { projectComponentTags } from '../lib/kicad-project';
import { createSession } from '../lib/chat-sessions';
import { defaultAgentPreferences, restoreWorkspace } from '../lib/workspace-state';
import { restoreWorkspace as restoreServiceWorkspace } from '../server/workspace-format.mjs';

test('Home retains nine Reference examples and prepares both pinned Recent examples', () => {
  assert.equal(referenceExamples.length, 9);
  assert.equal(new Set(referenceExamples.map((entry) => entry.id)).size, 9);
  assert.equal(
    new Set(referenceExamples.map((entry) => entry.modelId)).size,
    9,
    'Home examples use nine distinct controller models.',
  );
  assert.ok(referenceExamples.some((entry) => entry.id === 'reference-lm2598-to220-7-buck'));
  assert.equal(
    referenceExamples.filter((entry) => entry.modelId === 'reference-lm2735y').length,
    1,
  );
  assert.deepEqual(
    homeExamples.map((entry) => entry.id),
    referenceExamples.map((entry) => entry.id),
    'Examples retain all original Reference entries and their order.',
  );
  assert.deepEqual(
    homeRecent.map((entry) => entry.id),
    ['emc-flyback-demo', 'pfc-boost-stm32'],
  );
  assert.equal(new Set(homeExampleCatalog.map((entry) => entry.id)).size, 11);
  assert.deepEqual(homeExampleCatalog, [...homeRecent, ...homeExamples]);
  for (const { id, title } of homeExampleCatalog) {
    const project = createHomeExample(id);
    assert.equal(project.name, title);
    assert.ok(project.schematic.parts.length > 0, id);
    const tags = projectComponentTags(project.nativeFiles);
    assert.deepEqual(
      tags.map((tag) => tag.name),
      id === 'emc-flyback-demo'
        ? ['Primary loop', 'Gate charge']
        : id === 'pfc-boost-stm32'
          ? ['Boost commutation', 'Gate drive', 'Rectifier and inrush']
          : [],
      id,
    );
    assert.ok(project.pcb && project.pcb.footprints.length > 0, id);
    assert.ok(project.pcb.tracks.length > 0, id);
    assert.ok(validExampleKey(`example:${id}`));
    const source = serializeProject(project);
    assert.equal(serializeProject(parseProject(source)), source);
  }
});

test('bundled Home thumbnails match the full projects with the same native drawing IDs', () => {
  const thumbnail = (circuit: ReturnType<typeof previewHomeExample>) =>
    renderToStaticMarkup(createElement(SchematicThumbnail, { circuit }));
  assert.throws(() => previewHomeExample('unknown'), /Unknown example/);
  for (const { id } of homeExampleCatalog) {
    const preview = previewHomeExample(id);
    const project = createHomeExample(id, (nativeId) => nativeId);
    assert.ok(Object.isFrozen(preview.parts));
    assert.equal(thumbnail(preview), thumbnail(project.schematic), id);
  }
});

test('removed catalog identities fail recovery without detaching or rewriting the project', () => {
  const removedId = 'reference-removed-template';
  const key = `example:${removedId}`;
  const project = createReferenceExample(referenceExamples[0].id);
  project.extensions['org.openpe.reference-example'] = { id: removedId };
  const source = serializeProject(project);
  assert.equal(validExampleKey(key), false);
  for (const dirty of [false, true]) {
    const session = createSession('Keep project conversation');
    session.messages.push({
      id: crypto.randomUUID(),
      role: 'user',
      text: 'Inspect this saved design.',
    });
    const id = crypto.randomUUID();
    const sourceDraft = dirty ? '{unfinished source' : null;
    const saved = {
      version: 2,
      documents: [
        {
          id,
          source,
          sourceDraft,
          dirty,
          exampleKey: key,
          filename: 'project.kicad_pro',
          localExample: true,
          sessions: [session],
          activeSessionId: session.id,
        },
      ],
      activeDocumentId: id,
      ...defaultAgentPreferences,
    };
    const before = structuredClone(saved);
    assert.throws(() => restoreWorkspace(saved), /Invalid example opening identity/);
    assert.throws(() => restoreServiceWorkspace(saved), /Invalid example opening identity/);
    assert.deepEqual(saved, before);
    assert.throws(
      () =>
        restoreWorkspace({
          ...saved,
          documents: [{ ...saved.documents[0], exampleKey: 'example:unrelated' }],
        }),
      /Invalid example opening identity/,
    );
  }
});

test('Reference recovery keeps complete boards and pending source with explicit current identity', () => {
  const entry = referenceExamples[0];
  const project = createReferenceExample(entry.id);
  const session = createSession('Keep this project conversation');
  const doc = {
    id: crypto.randomUUID(),
    source: serializeProject(project),
    sourceDraft: '{unfinished',
    dirty: false,
    filename: 'project.kicad_pro',
    exampleKey: `example:${entry.id}`,
    localExample: true,
    sessions: [session],
    activeSessionId: session.id,
  };
  const state = {
    version: 2,
    documents: [doc],
    activeDocumentId: doc.id,
    ...defaultAgentPreferences,
  };
  const recovered = restoreWorkspace(state).documents[0];
  assert.equal(recovered.exampleKey, `example:${entry.id}`);
  assert.equal(recovered.sourceDraft, doc.sourceDraft);
  assert.equal(recovered.source, doc.source);
  assert.equal(recovered.dirty, false);
  assert.deepEqual(parseProject(recovered.source).pcb, project.pcb);
  assert.equal(validExampleKey('example:unknown'), false);
});
