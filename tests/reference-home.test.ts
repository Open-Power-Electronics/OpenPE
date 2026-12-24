import { createReferenceExample, referenceExamples } from '../lib/reference-examples';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import SchematicThumbnail from '../components/SchematicThumbnail';
import { createHomeExample, previewHomeExample } from '../lib/create-home-example';
import { homeExampleCatalog, homeExamples, homeReferences } from '../lib/home-examples';
import { validExampleKey } from '../lib/workspace-example';
import { parseProject, serializeProject } from '../lib/project';
import {
  projectComponentTags,
  projectSchematicPages,
  projectSchematicSymbols,
} from '../lib/kicad-project';
import { children, val } from '../lib/sexpr';
import { createSession } from '../lib/chat-sessions';
import { defaultAgentPreferences, restoreWorkspace } from '../lib/workspace-state';
import { restoreWorkspace as restoreServiceWorkspace } from '../server/workspace-format.mjs';

test('Home features six power designs and retains the load with nine controller reference circuits', () => {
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
    homeReferences.map((entry) => entry.id),
    [...referenceExamples.map((entry) => entry.id), 'dc-electronic-load'],
    'Examples retain all original Reference entries and their order.',
  );
  assert.deepEqual(
    homeExamples.map((entry) => entry.id),
    [
      'emc-flyback-demo',
      'pfc-boost-stm32',
      'usb-c-buck-boost',
      'bldc-inverter',
      'battery-balancer',
      'llc-converter',
    ],
  );
  assert.equal(new Set(homeExampleCatalog.map((entry) => entry.id)).size, 16);
  assert.deepEqual(homeExampleCatalog, [...homeExamples, ...homeReferences]);
  const groups: Record<string, string[]> = {
    'emc-flyback-demo': ['Primary loop', 'Gate charge', 'Secondary loop', 'RCD clamp'],
    'pfc-boost-stm32': ['Boost commutation', 'Gate drive', 'Rectifier and inrush'],
    'usb-c-buck-boost': ['PD input', 'Four-switch bridge', 'Output monitor'],
    'bldc-inverter': ['Phase U', 'Phase V', 'Phase W'],
    'battery-balancer': ['Cell inputs', 'Auxiliary converter', 'Isolated communication'],
    'llc-converter': ['Input and precharge', 'Resonant half bridge', 'Synchronous rectifier'],
    'dc-electronic-load': ['Load 1', 'Load 2', 'Control supply'],
  };
  // Consecutive parts must share a board net in the opened copy, including across sheets.
  // These are inspection paths, not a simultaneous conduction state or a copper check.
  const paths: Record<string, string[]> = {
    'Rectifier and inrush': ['J1 D16 K1 R1 C19 D16', 'K1 K2 C19'],
    'PD input': ['J1 R8 C1 U1 R4 Q1 J1'],
    'Four-switch bridge': ['C27 Q2 Q3 R25 C27', 'C32 Q5 Q4 R25 C32', 'Q2 L2 Q5'],
    'Output monitor': ['U7 R22 R27 R23 U7', 'U7 R28 Q6 J2 C38'],
    'Phase U': ['C19 Q1 Q2 R3 C20 Q1'],
    'Phase V': ['C24 Q3 Q4 R6 C25 Q3'],
    'Phase W': ['C29 Q5 Q6 R9 C30 Q5'],
    'Cell inputs': ['J401 F401 R307 U201 R316 F402 J401', 'R313 C305 R320', 'F417 R357 U201'],
    'Auxiliary converter': ['C603 U601 L601 C601 C603', 'L601 F601 D601'],
    'Isolated communication': ['J501 T501 R501 U201 R504 T502 J502', 'T501 R503 U201 R506 T502'],
    'Input and precharge': ['J1 F1 C1 Q4 R6 J1', 'C1 Q3 J1'],
    'Resonant half bridge': ['C1 Q11 T1 C36 C1', 'C1 Q10 T1 C34 C1', 'Q10 R56 U11 R58 Q11'],
    'Synchronous rectifier': ['T1 Q8 C20 T1 Q9 C24 T1', 'T1 L2 C11 J5 F3 L2'],
  };
  for (const { id, title } of homeExampleCatalog) {
    const project = createHomeExample(id);
    assert.equal(project.name, title);
    for (const { circuit, name } of projectSchematicPages(project)) {
      assert.ok(circuit.original);
      for (const note of children(circuit.original, 'text')) {
        const text = val(note).trim().toUpperCase();
        assert.ok(
          !['SYSTEM OVERVIEW', title.toUpperCase()].includes(text),
          id + ' / ' + name + ' repeats the project heading.',
        );
      }
      for (const { a, b } of circuit.wires) {
        assert.notEqual(
          a.x === b.x,
          a.y === b.y,
          id + ' / ' + name + ' needs a nonzero orthogonal segment.',
        );
      }
    }
    const parts = projectSchematicSymbols(project).parts;
    assert.ok(parts.length > 0, id);
    const tags = projectComponentTags(project.nativeFiles);
    assert.deepEqual(
      tags.map((tag) => tag.name),
      groups[id] ?? [],
      id,
    );
    assert.ok(project.pcb && project.pcb.footprints.length > 0, id);
    assert.ok(project.pcb.tracks.length > 0, id);
    const refs = new Map(parts.map((part) => [part.id, part.ref]));
    for (const tag of tags) {
      const members = new Map<string, Set<string>>();
      for (const fp of project.pcb.footprints) {
        if (!fp.symbolId || !tag.componentIds.includes(fp.symbolId)) continue;
        const ref = refs.get(fp.symbolId);
        assert.ok(ref, tag.name);
        members.set(ref, new Set(fp.pads.flatMap((pad) => (pad.netId ? [pad.netId] : []))));
      }
      assert.equal(members.size, tag.componentIds.length, id + ' ' + tag.name);
      for (const path of paths[tag.name] ?? []) {
        const chain = path.split(' ');
        for (const [i, ref] of chain.slice(1).entries()) {
          const previous = chain[i];
          assert.ok(
            [...(members.get(ref) ?? [])].some((net) => members.get(previous)?.has(net)),
            tag.name + ' missing link ' + previous + ' to ' + ref,
          );
        }
      }
    }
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
