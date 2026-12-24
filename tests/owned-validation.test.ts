import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { build } from 'esbuild';
import { ownProject, ownProjectData } from '../lib/immutable-project';
import { validateEditor, validateDocument } from '../lib/project-validator.mjs';
import { wasValidatedOwned } from '../lib/immutable-project-ownership.mjs';
import { ownedValidatorSource } from '../scripts/owned-validator-source.mjs';
import { createHomeExample } from '../lib/create-home-example';
import { homeExampleCatalog } from '../lib/home-examples';
import { child, children, parseSExpr, writeSExpr } from '../lib/sexpr';
import { firstExampleComponent, moveExampleComponent } from './home-schematic-fixture';
import { toProjectDocument } from '../lib/project-document';
import { parseProject, serializeProject, validateProject } from '../lib/project';
import { validateProject as validateServiceProject } from '../server/project-format.mjs';

test('cloned drafts keep only exact owned prefixes, array lengths and property order', () => {
  const prior = ownProjectData({ head: {}, rows: [{ x: 1 }, { x: 2 }], tail: 0 });
  const draft = structuredClone(prior);
  assert.equal(ownProjectData(draft, prior), prior);
  draft.rows[1].x = 3;
  const next = ownProjectData(draft, prior);
  assert.deepEqual(next, draft);
  assert.equal(next.head, prior.head);
  assert.equal(next.rows[0], prior.rows[0]);
  assert.notEqual(next.rows[1], prior.rows[1]);
  draft.rows[1].x = 4;
  assert.equal(next.rows[1].x, 3);
  assert.ok(Object.isFrozen(next.rows[1]));
  const reordered = ownProjectData({ head: {}, tail: 0, rows: prior.rows }, prior);
  assert.deepEqual(Object.keys(reordered), ['head', 'tail', 'rows']);
  assert.equal(reordered.rows, prior.rows);
  assert.notEqual(ownProjectData({ ...prior, tail: -0 }, prior), prior);
  assert.equal(ownProjectData(new Array(2), ownProjectData(new Array(1))).length, 2);
  assert.equal(Object.getPrototypeOf(ownProjectData(Object.create(null), prior.head)), null);
  assert.throws(() => ownProjectData({ ...draft, tail: Infinity }, prior), /finite/);
  assert.throws(() => ownProjectData(draft, prior, 3), /object count/);
  assert.throws(() => ownProjectData(JSON.parse('{"__proto__":{}}'), prior), /reserved key/);
});

test('generated validator reuse requires internal ownership, keeps errors fresh and never accepts invalid roots', () => {
  const project = ownProject(createHomeExample('reference-lm2596-to220-5-buck', (id) => id));
  assert.equal(validateEditor(project), true);
  assert.equal(wasValidatedOwned(validateEditor, project), true);
  const document = ownProjectData(toProjectDocument(project));
  assert.equal(validateDocument(document), true);
  assert.equal(wasValidatedOwned(validateDocument, document), true);
  assert.equal(validateEditor(document), false);
  assert.equal(validateDocument(project), false);
  assert.equal(wasValidatedOwned(validateEditor, document), false);
  assert.equal(wasValidatedOwned(validateDocument, project), false);
  assert.equal(validateEditor(project), true);
  assert.ok(validateDocument.errors?.length, 'Each root owns its own diagnostics.');
  const foreign = Object.freeze(structuredClone(project));
  assert.equal(validateEditor(foreign), true);
  assert.equal(wasValidatedOwned(validateEditor, foreign), false);
  foreign.pcb!.tracks[0].width = -1;
  assert.equal(validateEditor(foreign), false);
  assert.ok(validateEditor.errors?.length);
  assert.equal(validateEditor(project), true);
  assert.equal(validateEditor.errors, null);
  const invalid = ownProject({ ...project, id: 'bad UUID' }, project);
  for (let index = 0; index < 3; index++) {
    assert.equal(validateEditor(invalid), false);
    assert.equal(wasValidatedOwned(validateEditor, invalid), false);
    assert.notEqual(validateEditor.errors, null);
    assert.throws(() => validateProject(invalid), /Invalid OpenPE project/);
  }
  const brokenDocument = ownProjectData({ ...document, units: 'inch' });
  assert.equal(validateDocument(brokenDocument), false);
  assert.equal(validateDocument(document), true);
  assert.equal(validateDocument.errors, null);
});

test('cached and uncached validation agree for every Home project and changed input', () => {
  for (const entry of homeExampleCatalog) {
    const original = createHomeExample(entry.id, (id) => id);
    const owned = ownProject(original);
    validateProject(owned);
    for (const variant of [
      owned,
      ownProject({ ...owned, name: 'Changed project name' }, owned),
      ownProject(moveExampleComponent(owned), owned),
    ]) {
      const mutable = structuredClone(variant);
      assert.equal(validateEditor(variant), validateEditor(mutable), entry.id);
      assert.equal(serializeProject(variant), serializeProject(mutable), entry.id);
      validateServiceProject(mutable);
      const text = serializeProject(variant);
      assert.equal(serializeProject(parseProject(text)), text, entry.id);
    }
    const { page } = firstExampleComponent(owned);
    const corruptChild = (value: typeof original, field: 'position' | 'library') => {
      const file = value.nativeFiles!.files.find((item) => item.name === page.fileName)!;
      const root = parseSExpr(file.source);
      if (field === 'position') child(children(root, 'symbol')[0], 'at')![1] = 'NaN';
      else children(child(root, 'lib_symbols')!, 'symbol')[0][0] = 'invalid_symbol';
      file.source = writeSExpr(root);
    };
    for (const mutate of [
      (value: typeof original) => {
        value.id = 'invalid';
      },
      (value: typeof original) => {
        value.pcb!.tracks[0].width = -1;
      },
      (value: typeof original) => {
        if (page.parentId) corruptChild(value, 'position');
        else value.schematic.parts[0].x = Number.NaN;
      },
      (value: typeof original) => {
        if (page.parentId) corruptChild(value, 'library');
        else value.schematic.libraries[value.schematic.parts[0].libId][0] = 'not a symbol';
      },
    ]) {
      const mutable = structuredClone(original);
      mutate(mutable);
      let accepted = true;
      let acceptedOwned = true;
      try {
        validateProject(mutable);
      } catch {
        accepted = false;
      }
      try {
        validateProject(ownProject(mutable));
      } catch {
        acceptedOwned = false;
      }
      assert.equal(acceptedOwned, accepted, entry.id);
      assert.equal(accepted, false, entry.id);
    }
  }
});

test('browser bundles share the ownership registry without runtime code generation', async () => {
  const fixture = createHomeExample('reference-lm2596-to220-5-buck', (id) => id);
  const result = await build({
    stdin: {
      contents: `
    import { ownProject } from './lib/immutable-project';
    import { validateEditor } from './lib/project-validator.mjs';
    import { wasValidatedOwned } from './lib/immutable-project-ownership.mjs';
    const owned=ownProject(${JSON.stringify(fixture)});
    globalThis.probe={accepted:validateEditor(owned),reused:wasValidatedOwned(validateEditor,owned)};
    const invalid=ownProject({...owned,id:'bad'});
    globalThis.probe.invalid=validateEditor(invalid);
    globalThis.probe.failedReused=wasValidatedOwned(validateEditor,invalid);
  `,
      resolveDir: process.cwd(),
      loader: 'ts',
    },
    bundle: true,
    write: false,
    platform: 'browser',
    format: 'iife',
  });
  const context = vm.createContext({}, { codeGeneration: { strings: false, wasm: false } });
  new vm.Script(result.outputFiles[0].text).runInContext(context);
  assert.deepEqual(JSON.parse(JSON.stringify(context.probe)), {
    accepted: true,
    reused: true,
    invalid: false,
    failedReused: false,
  });
});

test('validator generation rejects context-sensitive or unfamiliar generated validation', () => {
  assert.throws(
    () =>
      ownedValidatorSource(
        'function validate1(data){let errors=0;return rootData.allowed===data&&errors===0;}',
      ),
    /Context-sensitive/,
  );
  assert.throws(
    () => ownedValidatorSource('function validate1(data){return true;}'),
    /success return/,
  );
  assert.throws(
    () =>
      ownedValidatorSource(
        'function validate1(data){let errors=0;return this.accept(data)&&errors===0;}',
      ),
    /Context-sensitive/,
  );
});
