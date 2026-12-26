import { readExampleProject } from '../scripts/read-example-project';
import { referenceExamples } from '../lib/reference-catalog';
import { toProjectDocument } from '../lib/project-document';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import vm from 'node:vm';
import Ajv from 'ajv';
import standalone from 'ajv/dist/standalone/index.js';
import { build } from 'esbuild';
import { validateDocument } from '../lib/project-validator.mjs';
import { ownedValidatorSource } from '../scripts/owned-validator-source.mjs';
import { optimizeStaticMaxLength } from '../scripts/ajv-length-guard.mjs';

type Validator = ((data: unknown) => boolean) & { errors: unknown };
async function load(source: string) {
  const result = await build({
    stdin: { contents: source, resolveDir: path.resolve('lib'), loader: 'js' },
    bundle: true,
    write: false,
    platform: 'browser',
    format: 'iife',
    globalName: 'validator',
    minify: true,
  });
  const context = vm.createContext({}, { codeGeneration: { strings: false, wasm: false } });
  new vm.Script(result.outputFiles[0].text).runInContext(context);
  // Native layer enums contain arrays; fast-deep-equal compares their realm's
  // constructors, so fixtures enter the same realm as the static schema.
  const parse = new vm.Script('JSON.parse').runInContext(context) as typeof JSON.parse;
  const compiled = context.validator.default as Validator;
  const validate = ((data: unknown) => compiled(parse(JSON.stringify(data)))) as Validator;
  Object.defineProperty(validate, 'errors', { get: () => compiled.errors });
  return {
    validate,
    bytes: result.outputFiles[0].contents.length,
  };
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
  const pruned = await load(ownedValidatorSource(source));
  assert.ok(reference.bytes - pruned.bytes > 40_000, 'Unobserved schema branches are omitted.');
  for (const id of ['emc-flyback-demo', ...referenceExamples.map((entry) => entry.id)]) {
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
