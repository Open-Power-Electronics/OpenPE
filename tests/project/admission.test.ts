import test from 'node:test';
import assert from 'node:assert/strict';
import { createProjectAdmissions } from '../../lib/project/admission';
import { createPart, emptyCircuit } from '../../lib/circuit';
import {
  createProject,
  importDocument,
  importDocumentForAdmission,
  projectNativeFiles,
  serializeProject,
} from '../../lib/project/model';
import { isOwnedProject, isOwnedProjectNode } from '../../lib/project/immutable';
import { readExampleFiles } from '../../scripts/read-example-project';
import { serializeNativeProject } from '../../lib/kicad/project';
import { ProjectCore } from '../../core/project-core';

function fixture() {
  const circuit = emptyCircuit();
  circuit.parts.push(createPart(circuit, 'R', 0, 0));
  return createProject(circuit);
}

test('initial project admission detaches and validates input, binds exact Source and survives repeated mount reads', () => {
  const admissions = createProjectAdmissions();
  const input = fixture();
  Object.freeze(input);
  const source = admissions.stage('first', input);
  const project = admissions.get('first', source)!;
  assert.ok(isOwnedProject(project));
  assert.notEqual(project, input);
  assert.equal(admissions.get('first', source), project);
  assert.equal(admissions.get('other', source), undefined);
  assert.equal(admissions.get('first', `${source}\n`), undefined);
  input.schematic.parts[0].x = 99;
  assert.equal(project.schematic.parts[0].x, 0);
  assert.throws(() => (project.schematic.parts[0].x = 99), TypeError);
  for (let index = 0; index < 2; index++) {
    const core = new ProjectCore(admissions.get('first', source)!);
    assert.equal(core.getSnapshot().project, project);
    assert.equal(core.getSnapshot().source, source);
    assert.equal(core.getSnapshot().undoDepth, 0);
  }
  admissions.release('first');
  assert.equal(admissions.get('first', source), undefined);
  assert.equal(serializeProject(project), source);
});

test('admission rejects malformed frozen data without replacing accepted entries', () => {
  const admissions = createProjectAdmissions();
  const source = admissions.stage('first', fixture());
  const invalid = fixture();
  invalid.schematic.parts[0].id = invalid.schematic.id;
  Object.freeze(invalid);
  assert.throws(() => admissions.stage('first', invalid), /duplicate UUID/i);
  assert.ok(admissions.get('first', source));
  invalid.schematic.parts[0].x = NaN;
  assert.throws(() => admissions.stage('other', invalid), /finite/i);
  assert.equal(admissions.size, 1);
});

test('snapshot admission binds the privately owned parse, preserves bytes and still validates native content', () => {
  const source = serializeNativeProject(readExampleFiles('emc-flyback-demo'));
  const project = importDocumentForAdmission(source);
  const editable = importDocument(source);
  assert.deepEqual(project, editable);
  assert.ok(isOwnedProject(project));
  assert.ok(!isOwnedProject(editable));
  const admissions = createProjectAdmissions();
  assert.equal(admissions.stage('opened', project), source);
  assert.equal(admissions.get('opened', source), project);
  const board = project.pcb!;
  for (const item of [board, board.footprints[0], board.zones, project.nativeFiles!.files[0]]) {
    assert.ok(Object.isFrozen(item));
    assert.ok(isOwnedProjectNode(item));
  }
  const files = projectNativeFiles(project);
  editable.nativeFiles!.files[0].source += '\n';
  editable.pcb!.footprints[0].x += 2;
  assert.deepEqual(projectNativeFiles(project), files);
  const invalid = JSON.parse(source);
  invalid.nativeFiles.files.find((file: { name: string }) =>
    file.name.endsWith('.kicad_pcb'),
  ).source += ')';
  for (const read of [importDocument, importDocumentForAdmission]) {
    assert.throws(() => read(JSON.stringify(invalid)), /trailing file content/i);
    assert.throws(() => read(source.replace('{', '{"__proto__":{},')), /reserved key/);
  }
  assert.equal(admissions.get('opened', source), project);
});

test('recovery retains an exact one-project handoff without normalizing drafts or accepting failed reads', () => {
  const admissions = createProjectAdmissions();
  const canonical = serializeProject(fixture());
  const source = '\n' + canonical;
  const recovered = admissions.restore('restored', source);
  assert.ok(isOwnedProject(recovered));
  assert.equal(admissions.get('restored', source), recovered);
  assert.equal(admissions.get('other', source), undefined);
  assert.equal(admissions.get('restored', canonical), undefined);
  assert.throws(() => admissions.restore('restored', '{'));
  assert.equal(admissions.get('restored', source), recovered);
  const core = new ProjectCore(recovered, { draft: 'unchanged invalid draft' });
  assert.equal(core.getSnapshot().project, recovered);
  assert.equal(core.getSnapshot().source, canonical);
  assert.equal(core.getSnapshot().sourceDraft, 'unchanged invalid draft');
  admissions.release('restored');
  assert.equal(admissions.size, 0);
});

test('close and recovery cleanup removes only unretained project handoffs', () => {
  const admissions = createProjectAdmissions();
  const project = fixture();
  const first = admissions.stage('first', project);
  const second = admissions.stage('second', project);
  const removed = admissions.stage('removed', project);
  admissions.retain(new Set(['first', 'second']));
  assert.equal(admissions.size, 2);
  assert.ok(admissions.get('first', first));
  assert.ok(admissions.get('second', second));
  assert.equal(admissions.get('removed', removed), undefined);
  admissions.release('first');
  admissions.stage('replacement', project);
  assert.equal(admissions.size, 2);
  admissions.retain(new Set());
  assert.equal(admissions.size, 0);
});
