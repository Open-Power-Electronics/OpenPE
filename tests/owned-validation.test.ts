import { readExampleProject } from '../scripts/read-example-project';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import Ajv from 'ajv';
import standalone from 'ajv/dist/standalone/index.js';
import { optimizeStaticMaxLength } from '../scripts/ajv-length-guard.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { build } from 'esbuild';
import { ownProject, ownProjectData } from '../lib/project/immutable';
import { validateEditor, validateDocument } from '../lib/project/validator.mjs';
import { wasValidatedOwned } from '../lib/project/ownership.mjs';
import { ownedValidatorSource } from '../scripts/owned-validator-source.mjs';
import { homeExampleCatalog, homeReferences } from '../lib/home-examples';
import { child, children, parseSExpr, writeSExpr } from '../lib/kicad/sexpr';
import { firstExampleComponent, moveExampleComponent } from './fixtures/home-schematic';
import { toProjectDocument } from '../lib/project/document';
import { parseProject, serializeProject, validateProject } from '../lib/project/model';
import { validateProject as validateServiceProject } from '../server/generated/project-format.mjs';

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
  const project = ownProject(readExampleProject('reference-lm2596-to220-5-buck'));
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
    const original = readExampleProject(entry.id);
    const owned = ownProject(original);
    validateProject(owned);
    // The first reuse can keep the number of non-board IDs while changing
    // their membership. A case-only difference cannot hide a board collision.
    const collision = ownProject({ ...owned, id: owned.pcb!.tracks[0].id.toUpperCase() }, owned);
    assert.equal(collision.pcb, owned.pcb);
    assert.throws(() => validateProject(collision), /duplicate UUID/, entry.id);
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
  const fixture = readExampleProject('reference-lm2596-to220-5-buck');
  const { context } = await browserBundle(`
    import { ownProject } from './immutable';
    import { validateEditor } from './validator.mjs';
    import { wasValidatedOwned } from './ownership.mjs';
    const owned=ownProject(${JSON.stringify(fixture)});
    globalThis.probe={accepted:validateEditor(owned),reused:wasValidatedOwned(validateEditor,owned)};
    const invalid=ownProject({...owned,id:'bad'});
    globalThis.probe.invalid=validateEditor(invalid);
    globalThis.probe.failedReused=wasValidatedOwned(validateEditor,invalid);
  `);
  assert.deepEqual(JSON.parse(JSON.stringify(context.probe)), {
    accepted: true,
    reused: true,
    invalid: false,
    failedReused: false,
  });
});

test('validator generation rejects context-sensitive or unfamiliar generated validation', () => {
  for (const expression of [
    'inspect({nested:parentData})',
    'inspect({rootData})',
    'inspect(arguments[1])',
    'outside(data,{instancePath:"",parentData:data,parentDataProperty:"item",rootData})',
    'validate1(data,{instancePath:"",parentData:data,parentDataProperty:effect(),rootData})',
  ])
    assert.throws(
      () =>
        ownedValidatorSource(
          `function validate1(data){let errors=0;${expression};return errors===0;}`,
        ),
      /Context-sensitive/,
    );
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

type Validator = ((data: unknown) => boolean) & { errors: unknown };
async function browserBundle(source: string) {
  const result = await build({
    stdin: { contents: source, resolveDir: path.resolve('lib/project'), loader: 'js' },
    bundle: true,
    write: false,
    platform: 'browser',
    format: 'iife',
    globalName: 'validator',
    minify: true,
  });
  const context = vm.createContext({}, { codeGeneration: { strings: false, wasm: false } });
  new vm.Script(result.outputFiles[0].text).runInContext(context);
  return { context, bytes: result.outputFiles[0].contents.length };
}

async function load(source: string) {
  const { context, bytes } = await browserBundle(source);
  // Native layer enums contain arrays; fast-deep-equal compares their realm's
  // constructors, so fixtures enter the same realm as the static schema.
  const parse = new vm.Script('JSON.parse').runInContext(context) as typeof JSON.parse;
  const compiled = context.validator.default as Validator;
  const validate = ((data: unknown) => compiled(parse(JSON.stringify(data)))) as Validator;
  Object.defineProperty(validate, 'errors', { get: () => compiled.errors });
  return { validate, bytes };
}

function compare(reference: Validator, pruned: Validator, value: unknown) {
  const valid = reference(value);
  assert.equal(pruned(value), valid);
  const errors = JSON.parse(JSON.stringify(reference.errors));
  assert.deepEqual(JSON.parse(JSON.stringify(pruned.errors)), errors);
  // The combined compiler moves private schema definitions. Compare the
  // diagnostic fields that project validation exposes to callers.
  const diagnostics = (list: typeof validateDocument.errors) =>
    list?.map(({ instancePath, message, params }) => ({ instancePath, message, params }));
  assert.equal(validateDocument(value), valid);
  assert.deepEqual(diagnostics(validateDocument.errors), diagnostics(errors));
}

test('static schema pruning preserves complete native snapshot validation and errors', async () => {
  const schema = JSON.parse(
    await readFile('schemas/internal-project-snapshot.schema.json', 'utf8'),
  );
  const ajv = optimizeStaticMaxLength(
    new Ajv({
      code: { source: true, esm: true },
      inlineRefs: false,
      strict: true,
      strictTuples: false,
      multipleOfPrecision: 4,
    }),
  );
  const source = standalone(ajv, ajv.compile(schema));
  const reference = await load(source);
  const generated = ownedValidatorSource(source);
  assert.doesNotMatch(generated, /\b(?:parentData|parentDataProperty|rootData)\b/);
  const pruned = await load(generated);
  assert.ok(reference.bytes - pruned.bytes > 40_000, 'Unobserved schema branches are omitted.');
  for (const id of ['emc-flyback-demo', ...homeReferences.map((entry) => entry.id)]) {
    const fixture = toProjectDocument(readExampleProject(id));
    assert.equal(reference.validate(fixture), true);
    compare(reference.validate, pruned.validate, fixture);
    for (const path of [
      ['units'],
      ['project', 'id'],
      ['schematic', 'components', 0, 'position', 'x'],
      ['schematic', 'components', 0, 'footprints', 0, 'side'],
      ['schematic', 'components', 0, 'footprints', 0, 'pads', 0, 'shape'],
      ['schematic', 'components', 0, 'footprints', 0, 'graphics', 0, 'layer'],
      ['schematic', 'nets', 0, 'pcb', 'tracks', 0, 'order'],
      ['schematic', 'nets', 0, 'pcb', 'vias', 0, 'order'],
      ['schematic', 'nets', 0, 'pcb', 'zones', 0, 'order'],
      ['pcb', 'footprints', 0, 'pads', 0, 'shape'],
      ['pcb', 'footprints', 0, 'side'],
      ['pcb', 'graphics', 0, 'layer'],
      ['pcb', 'tracks', 0, 'width'],
      ['pcb', 'tracks', 0, 'start', 'x'],
      ['pcb', 'zones', 0, 'order'],
      ['nativeFiles', 'files', 0, 'encoding'],
    ]) {
      const changed = structuredClone(fixture);
      let parent: unknown = changed;
      for (const key of path.slice(0, -1))
        parent = parent && typeof parent === 'object' ? Reflect.get(parent, key) : undefined;
      if (!parent || typeof parent !== 'object') continue;
      Reflect.set(parent, path.at(-1)!, 'unsupported');
      assert.equal(reference.validate(changed), false);
      compare(reference.validate, pruned.validate, changed);
    }
    const component = fixture.schematic.components?.length
      ? ['schematic', 'components', 0]
      : ['pcb', 'footprints', 0];
    for (const path of [[], ['schematic'], component]) {
      const changed = structuredClone(fixture);
      let parent = changed;
      for (const key of path) parent = Reflect.get(parent, key);
      Reflect.set(parent, 'unexpected', true);
      assert.equal(reference.validate(changed), false);
      compare(reference.validate, pruned.validate, changed);
    }
    const missing = structuredClone(fixture);
    Reflect.deleteProperty(missing.project, 'id');
    compare(reference.validate, pruned.validate, missing);
  }
});

test('property membership retains all keys while enum error values retain their complete arrays', async () => {
  const source = `
    const schema1 = {"properties":{"__proto__":{},"colour":{"enum":["red","green"],"description":"unused"},"other":{"type":"string"}},"description":"unused"};
    const own = Object.prototype.hasOwnProperty;
    function validate1(data) {
      let errors = 0;
      if (!own.call(schema1.properties, data)) errors++;
      return errors === 0;
    }
    export default function validate(data) {
      return {
        keys: Object.keys(data).map(validate1),
        error: {allowedValues: schema1.properties.colour.enum}
      };
    }
  `;
  const pruned = ownedValidatorSource(source);
  assert.doesNotMatch(pruned, /unused|"type"/);
  const original = await load(source);
  const optimized = await load(pruned);
  const value = JSON.parse('{"__proto__":true,"colour":"blue","other":0,"unknown":true}');
  assert.deepEqual(
    JSON.parse(JSON.stringify(optimized.validate(value))),
    JSON.parse(JSON.stringify(original.validate(value))),
  );
});

test('local and recursive validators keep escaped property and array paths', async () => {
  const ajv = new Ajv({ code: { source: true, esm: true }, inlineRefs: false });
  const raw = standalone(
    ajv,
    ajv.compile({
      type: 'object',
      properties: { 'a/b~c': { type: 'array', items: { $ref: '#' } } },
      additionalProperties: { $ref: '#/$defs/value' },
      $defs: { value: { type: 'number', minimum: 0 } },
    }),
  );
  const generated = ownedValidatorSource(raw);
  assert.doesNotMatch(generated, /\b(?:parentData|parentDataProperty|rootData)\b/);
  const reference = await load(raw);
  const optimized = await load(generated);
  for (const value of [-1, 0, 'bad', 1]) {
    const data = { 'a/b~c': [{}, { 'a/b~c': [{ 'x~/y': value }] }] };
    assert.equal(optimized.validate(data), reference.validate(data));
    assert.deepEqual(
      JSON.parse(JSON.stringify(optimized.validate.errors)),
      JSON.parse(JSON.stringify(reference.validate.errors)),
    );
  }
});

test('exported validators keep their context when another schema calls them', async () => {
  const ajv = new Ajv({ code: { source: true, esm: true }, inlineRefs: false });
  const item = 'urn:openpe:test:item';
  const list = 'urn:openpe:test:list';
  ajv.addSchema({ $id: item, type: 'number', minimum: 0 });
  ajv.addSchema({ $id: list, type: 'array', items: { $ref: item } });
  const { context } = await browserBundle(ownedValidatorSource(standalone(ajv, { item, list })));
  const api = context.validator;
  assert.equal(api.item(-1, { instancePath: '/selected' }), false);
  assert.equal(api.item.errors[0].instancePath, '/selected');
  assert.equal(api.list([1, -1], { instancePath: '/input' }), false);
  assert.equal(api.list.errors[0].instancePath, '/input/1');
});

test('shared diagnostics keep dynamic keys, messages and temporary branch failures local', async () => {
  const ajv = new Ajv({ code: { source: true, esm: true }, inlineRefs: false });
  const raw = standalone(
    ajv,
    ajv.compile({
      type: 'object',
      properties: {
        mode: {
          anyOf: [
            { type: 'string', pattern: '^ok(/|$)' },
            { type: 'number', maximum: 2 },
          ],
        },
        kind: { enum: ['a', 'b'] },
        list: { type: 'array', items: { type: 'string' }, uniqueItems: true },
      },
      required: ['mode'],
      additionalProperties: false,
    }),
  );
  const reference = await load(raw);
  const compiled = await load(ownedValidatorSource(raw));
  for (const data of [
    {},
    { mode: 'ok', 'x~/y': 0 },
    { mode: 'invalid' },
    { mode: 2 },
    { mode: 'ok/a', list: ['a', 'b', 'a'] },
    { mode: 'ok' },
    { mode: 3 },
    { mode: 1, kind: 'other' },
  ]) {
    const valid = reference.validate(data);
    const expected = JSON.parse(JSON.stringify(reference.validate.errors));
    for (let i = 0; i < 2; i++) {
      assert.equal(compiled.validate(data), valid);
      assert.deepEqual(JSON.parse(JSON.stringify(compiled.validate.errors)), expected);
      if (valid) continue;
      for (const issue of compiled.validate.errors as { params: Record<string, unknown> }[])
        issue.params.changed = true;
    }
  }
});

test('shared numeric diagnostics preserve paths and create fresh error objects and params', async () => {
  const ajv = new Ajv({ code: { source: true, esm: true }, inlineRefs: false });
  const point = { type: 'number', minimum: -0.5, maximum: 123 };
  const raw = standalone(
    ajv,
    ajv.compile({
      type: 'object',
      properties: { x: point, y: point, 'a/b~c': point },
    }),
  );
  const reference = await load(raw);
  const compiled = await load(ownedValidatorSource(raw));
  for (const key of ['x', 'y', 'a/b~c']) {
    for (const value of [-1, 124, 'bad']) {
      const input = { [key]: value };
      assert.equal(reference.validate(input), false);
      const expected = JSON.parse(JSON.stringify(reference.validate.errors));
      for (let i = 0; i < 2; i++) {
        assert.equal(compiled.validate(input), false);
        assert.deepEqual(JSON.parse(JSON.stringify(compiled.validate.errors)), expected);
        const [issue] = compiled.validate.errors as {
          message: string;
          params: Record<string, unknown>;
        }[];
        issue.message = 'changed';
        issue.params.limit = 0;
      }
    }
  }
});

test('unfamiliar generated schema syntax and uses require review', () => {
  for (const source of [
    'const schema1 = {;',
    'let schema1 = {};',
    'const schema1 = {}; console.log(schema1);',
    'const schema1 = {}; console.log(schema1[dynamic]);',
    'const schema1 = {}; schema1.properties = {};',
    'const schema1 = {}; unknown.call(schema1.properties, key);',
    'const schema1 = {}; const error={allowedValues:schema1.properties.missing.enum};',
  ])
    assert.throws(() => ownedValidatorSource(source), /syntax errors|schema literals|Unfamiliar/);
});
