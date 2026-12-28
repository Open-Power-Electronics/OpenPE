import { readExampleProject } from '../../scripts/read-example-project';
import { homeReferences } from '../../lib/home-examples';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { createPart, emptyCircuit, parseCircuit, serializeCircuit } from '../../lib/circuit';
import {
  createProject,
  exportKiCad,
  importDocument,
  parseProject,
  projectNativeFiles,
  serializeProject,
} from '../../lib/project/model';
import { child, parseSExpr, writeSExpr } from '../../lib/kicad/sexpr';
import { parseProject as parseServiceProject } from '../../server/generated/project-format.mjs';

test('infinite-canvas schematics retain off-page coordinates without paper in projects or exports', () => {
  const circuit = emptyCircuit();
  circuit.parts.push(createPart(circuit, 'R', -508, 762));
  const project = createProject(circuit);
  const canonical = serializeProject(project);
  const roundtrip = parseProject(canonical);
  assert.deepEqual([roundtrip.schematic.parts[0].x, roundtrip.schematic.parts[0].y], [-508, 762]);
  assert.equal(child(parseSExpr(exportKiCad(project, 'schematic')), 'paper'), undefined);
  assert.equal(child(parseSExpr(serializeCircuit(emptyCircuit())), 'paper'), undefined);
  assert.ok(!(JSON.parse(canonical).schematic.kicad || []).some((n: string[]) => n[0] === 'paper'));
});

test('native import removes standard and custom paper settings while retaining every design object', () => {
  const circuit = emptyCircuit();
  circuit.parts.push(createPart(circuit, 'R', 381, -254));
  const source = serializeCircuit(circuit);
  const baseline = parseCircuit(source);
  for (const paper of [
    ['paper', '"A3"'],
    ['paper', '"A4"', 'portrait'],
    ['paper', '"User"', '800', '600'],
  ]) {
    const root = parseSExpr(source);
    root.push(paper);
    const imported = parseCircuit(writeSExpr(root));
    assert.deepEqual(imported, baseline);
    const project = importDocument(writeSExpr(root));
    assert.equal(child(project.schematic.original!, 'paper'), undefined);
    assert.equal(child(parseSExpr(exportKiCad(project, 'schematic')), 'paper'), undefined);
    assert.deepEqual(
      parseProject(serializeProject(project)).schematic.parts,
      parseProject(serializeProject(importDocument(source))).schematic.parts,
    );
  }
});

test('canonical schematic paper metadata is rejected by renderer and service', () => {
  const document = JSON.parse(serializeProject(createProject()));
  document.schematic.kicad = [...(document.schematic.kicad || []), ['paper', '"A4"']];
  const source = JSON.stringify(document);
  assert.throws(() => parseProject(source), /Invalid OpenPE project/);
  assert.throws(() => parseServiceProject(source), /Invalid OpenPE project/);
  const circuit = parseCircuit(serializeCircuit(emptyCircuit()));
  circuit.original!.push(['paper', '"A3"']);
  assert.throws(() => serializeProject(createProject(circuit)), /infinite canvas/);
});

test('all editable examples are paper-free and native exports agree', () => {
  const visit = (directory: string) => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const file = path.join(directory, entry.name);
      assert.ok(!entry.name.endsWith('.openpe.json'), file + ' must use native KiCad files.');
      if (entry.isDirectory()) visit(file);
      else if (entry.name.endsWith('.kicad_sch'))
        assert.equal(child(parseSExpr(readFileSync(file, 'utf8')), 'paper'), undefined, file);
    }
  };
  visit('examples');
  assert.equal(homeReferences.length, 9);
  for (const { id, root, directory, file: stem } of homeReferences) {
    const project = readExampleProject(id);
    const native = projectNativeFiles(project, stem + '.kicad_pro');
    assert.equal(
      native.files.find((item) => item.name === stem + '.kicad_sch')?.source,
      readFileSync(path.join(root, directory, stem + '.kicad_sch'), 'utf8'),
      id,
    );
  }
});
