import {
  readExampleFiles,
  readExampleProject,
  createHomeExample,
} from '../../scripts/read-example-project';
import referenceManifest from '../../resources/example-catalog/manifest.json';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import baseline from '../fixtures/home-baseline.json';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import SchematicThumbnail from '../../components/schematic/SchematicThumbnail';
import { openBrowserExample } from '../../lib/browser-home-example';
import { previewHomeExample } from '../../components/home/HomeThumbnail';
import { homeExampleCatalog, homeExamples, homeReferences } from '../../lib/home-examples';
import { validExampleKey } from '../../lib/workspace-example';
import { parseProject, serializeProject } from '../../lib/project/model';
import { exportSchematicNetlist } from '../../lib/schematic/netlist-export';
import { buildSpiceDeck, defaultTransient } from '../../plugins/spice-simulation/domain/spice';
import { circuitFor } from '../fixtures/power-examples';
import {
  projectFromNativeExample,
  projectComponentTags,
  projectSchematicPages,
  projectSchematicSymbols,
} from '../../lib/kicad/project';
import { child, children, num, val } from '../../lib/kicad/sexpr';
import { isOwnedProject, isOwnedProjectNode } from '../../lib/project/immutable';
import { createSession } from '../../lib/agent/chat-sessions';
import { defaultAgentPreferences, restoreWorkspace } from '../../lib/workspace-state';
import { restoreWorkspace as restoreServiceWorkspace } from '../../server/generated/workspace-format.mjs';

test('featured drawings match the catalog, sheet tree and top testbench layout', () => {
  for (const { id, file, title, description } of homeExamples) {
    const pages = projectSchematicPages(readExampleProject(id));
    const heading = title.toUpperCase() + ' / ' + description.split(' · ')[0];
    for (const [index, { circuit, name }] of pages.entries()) {
      const sheet = circuit.original!;
      const notes = children(sheet, 'text');
      const headers = notes
        .filter((note) => num(child(note, 'at'), 2) === 6.35)
        .sort((a, b) => num(child(a, 'at')) - num(child(b, 'at')));
      const prefix = pages.length > 1 ? String(index + 1).padStart(2, '0') + ' / ' : '';
      assert.equal(headers.length, 2, name);
      assert.equal(num(child(headers[0], 'at')), 12.7, name);
      assert.equal(
        val(headers[0]).replace(/ +/g, ' '),
        prefix + (index ? name.toUpperCase() : heading),
      );
      if (index) assert.equal(val(headers[1]).replace(/ +/g, ' '), heading);
      else assert.match(val(headers[1]), />/);
      assert.equal(val(child(child(sheet, 'title_block')!, 'title')), index ? name : title);
      const bench = notes.filter((note) => val(note) === 'SIMULATION TESTBENCH (virtual)');
      const expected = file === 'battery-balancer' ? name === 'Testbench' : index === 0;
      assert.equal(bench.length, Number(expected), file + ' / ' + name);
      if (expected) assert.ok(num(child(bench[0], 'at'), 2) < 19.05, file);
    }
  }
});

test('Home features nine power designs and retains nine controller reference circuits', () => {
  assert.equal(referenceManifest.examples.length, 9);
  assert.equal(new Set(referenceManifest.examples.map((entry) => entry.id)).size, 9);
  assert.equal(
    new Set(referenceManifest.examples.map((entry) => entry.modelId)).size,
    9,
    'Home examples use nine distinct controller models.',
  );
  assert.ok(
    referenceManifest.examples.some((entry) => entry.id === 'reference-lm2598-to220-7-buck'),
  );
  assert.equal(
    referenceManifest.examples.filter((entry) => entry.modelId === 'reference-lm2735y').length,
    1,
  );
  assert.deepEqual(
    homeReferences.map(({ id, file }) => [id, file]),
    referenceManifest.examples.map(({ id, file }) => [id, file]),
    'Home keeps the controller IDs, file stems and order of the reference manifest.',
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
      'lm5116-buck',
      'adp1074-forward',
      'lt8710-sepic',
    ],
  );
  assert.equal(new Set(homeExampleCatalog.map((entry) => entry.id)).size, 18);
  assert.deepEqual(homeExampleCatalog, [...homeExamples, ...homeReferences]);
  const groups: Record<string, string[]> = {
    'lm5116-buck': ['Input protection', 'Buck commutation', 'Gate and feedback'],
    'adp1074-forward': ['Primary clamp', 'Forward rectifier', 'Isolated feedback'],
    'lt8710-sepic': ['Coupled inductor', 'Energy transfer', 'Output trim'],
    'emc-flyback-demo': ['Primary loop', 'Gate charge', 'Secondary loop', 'RCD clamp'],
    'pfc-boost-stm32': ['Boost commutation', 'Gate drive', 'Rectifier and inrush'],
    'usb-c-buck-boost': ['PD input', 'Four-switch bridge', 'Output monitor'],
    'bldc-inverter': ['Phase U', 'Phase V', 'Phase W'],
    'battery-balancer': ['Cell inputs', 'Auxiliary converter', 'Isolated communication'],
    'llc-converter': ['Input and precharge', 'Resonant half bridge', 'Synchronous rectifier'],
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

test('Home thumbnails and deferred browser copies match the original projects with the same native drawing IDs', async () => {
  await assert.rejects(previewHomeExample('unknown'), /Unknown example/);
  await assert.rejects(previewHomeExample('__proto__'), /Unknown example/);
  await assert.rejects(openBrowserExample('__proto__'), /Unknown example/);
  await assert.rejects(openBrowserExample('../emc-flyback-demo'), /Unknown example/);
  const hash = (value: string) => createHash('sha256').update(value).digest('hex');
  assert.deepEqual(
    Object.keys(baseline),
    homeExampleCatalog.map(({ id }) => id),
  );
  for (const { id, bench } of homeExampleCatalog) {
    const preview = await previewHomeExample(id);
    const project = readExampleProject(id);
    assert.equal(
      renderToStaticMarkup(preview),
      renderToStaticMarkup(createElement(SchematicThumbnail, { circuit: project.schematic })),
      id,
    );
    let completed = 0;
    let total = 0;
    let finished = false;
    const copy = await openBrowserExample(id, (nativeId) => nativeId, (progress) => {
      assert.equal(finished, false);
      if (!progress) {
        finished = true;
        return;
      }
      total ||= progress.total;
      assert.equal(progress.total, total);
      assert.ok(progress.completed > completed && progress.completed <= total);
      completed = progress.completed;
    });
    assert.ok(finished && total > 0 && completed === total, id);
    assert.ok(isOwnedProject(copy) && isOwnedProjectNode(copy.nativeFiles!), id);
    assert.equal(isOwnedProject(project), false, id);
    assert.equal(serializeProject(copy), serializeProject(project), id);
    // Independent migration baseline. FreeCAD content is the validated XML
    // document. The build separately pins the complete binary archive.
    const files = copy.nativeFiles!.files.map(({ name, source }) => [name, hash(source)]).sort();
    const metadata = { ...copy.extensions };
    delete metadata['org.openpe.model-cad'];
    const circuit = circuitFor(copy);
    const settings = bench ? defaultTransient(circuit) : undefined;
    assert.deepEqual(
      {
        files: files.length,
        contents: hash(JSON.stringify(files)),
        models: (copy.simulationModels ?? []).map(({ file }) => file),
        ...(Object.keys(metadata).length ? { provenance: hash(JSON.stringify(metadata)) } : {}),
        netlist: hash(exportSchematicNetlist(copy)),
        ...(settings
          ? {
              spice: hash(buildSpiceDeck(circuit, settings).netlist),
              settings: hash(JSON.stringify(settings)),
            }
          : {}),
      },
      baseline[id as keyof typeof baseline],
      id,
    );
  }
});

test('example provenance is detached, bounded and cannot replace native model bindings', () => {
  const files = readExampleFiles('reference-lm2596-to220-5-buck');
  const key = 'org.openpe.reference-example';
  const notes = { id: 'checked' };
  const project = projectFromNativeExample(files, { [key]: notes });
  notes.id = 'later';
  assert.deepEqual(project.extensions[key], { id: 'checked' });
  assert.deepEqual(
    project.simulationModels?.map((model) => model.file),
    ['models/LM2596-5.lib'],
  );
  for (const invalid of [
    { 'org.openpe.model-cad': {} },
    { simulationModels: [] },
    { [key]: null },
    { [key]: notes, 'org.openpe.emc-flyback-example': notes },
  ])
    assert.throws(() => projectFromNativeExample(files, invalid), /example provenance/);
  const cycle: Record<string, unknown> = {};
  cycle.self = cycle;
  assert.throws(() => projectFromNativeExample(files, { [key]: cycle }), /Invalid OpenPE project/);
});

test('removed catalog identities fail recovery without detaching or rewriting the project', () => {
  const removedId = 'reference-removed-template';
  const key = `example:${removedId}`;
  const project = createHomeExample(referenceManifest.examples[0].id);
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
  const entry = referenceManifest.examples[0];
  const project = createHomeExample(entry.id);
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
