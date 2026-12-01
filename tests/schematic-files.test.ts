import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  createProject,
  exportKiCad,
  parseProject,
  projectFromNativeFiles,
  projectNativeFiles,
  replaceSchematic,
  serializeProject,
} from '../lib/project';
import { emptyCircuit, parseCircuit } from '../lib/circuit';
import { exampleProject } from '../lib/project-example';

test('native admission rejects a second schematic and leaves the native packet untouched', () => {
  const files = projectNativeFiles(exampleProject());
  const second = exportKiCad(createProject(), 'schematic');
  files.files.push({ name: 'Other.kicad_sch', source: second });
  const before = structuredClone(files);
  assert.throws(() => projectFromNativeFiles(files), /supports one schematic file/);
  assert.deepEqual(files, before);
  files.files.pop();
  assert.doesNotThrow(() => projectFromNativeFiles(files));
});

test('private snapshots reject additional schematic data', () => {
  const snapshot = JSON.parse(serializeProject(exampleProject()));
  snapshot.additionalSchematics = [{ schematic: snapshot.schematic }];
  assert.throws(() => parseProject(JSON.stringify(snapshot)), /additionalSchematics/);
});

test('schematic edits and native exports address the current identity', () => {
  const original = exampleProject();
  const [part, ...remaining] = original.schematic.parts;
  const schematic = { ...original.schematic, parts: [{ ...part, value: '22k' }, ...remaining] };
  const edited = replaceSchematic(original, schematic);
  const restored = parseProject(serializeProject(edited));
  const exported = parseCircuit(exportKiCad(restored, 'schematic', schematic.id));
  assert.equal(exported.id, schematic.id);
  assert.equal(exported.parts[0].value, '22k');
  assert.equal(edited.pcb, original.pcb);
  assert.match(exportKiCad(restored, 'pcb'), /\(property "Value" "22k"/);
  assert.throws(() => exportKiCad(restored, 'schematic', crypto.randomUUID()), /no longer/);
  assert.throws(() => replaceSchematic(restored, emptyCircuit()), /no longer/);
});
