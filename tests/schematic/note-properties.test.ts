import assert from 'node:assert/strict';
import { test } from 'node:test';
import { emptyCircuit, parseCircuit, serializeCircuit, uid } from '../../lib/circuit';
import { prepareSchematicNoteProperties } from '../../lib/schematic/edit';
import {
  schematicOutlineBounds,
  schematicPolylines,
  schematicTextBoxes,
  schematicTexts,
} from '../../lib/schematic/text';
import { child, parseSExpr, val } from '../../lib/kicad/sexpr';

function sheetWithNotes(...notes: string[]) {
  const sheet = emptyCircuit();
  sheet.original = parseSExpr(serializeCircuit(sheet));
  sheet.original.push(...notes.map((note) => parseSExpr(note)));
  return sheet;
}

test('annotation Properties retains the UUID, imported effects and unrelated native objects', () => {
  const id = uid();
  const source = sheetWithNotes(
    `(text "Original" (at 5.90000 2.123456789 0)
      (exclude_from_sim yes)
      (effects (font (size 1.27 1.27) (thickness 0.4064) bold italic)
      (justify right bottom) (href "https://example.com/reference")) (uuid "${id}"))`,
    `(text "Unchanged" (at 15 25 0) (effects (font (size 1 1))) (uuid "${uid()}"))`,
  );
  const before = structuredClone(source);
  const [note] = schematicTexts(source.original);
  const edited = prepareSchematicNoteProperties(source, id, {
    text: 'New annotation\nGate voltage',
    x: 3.7654321,
    textSize: 1.2345678,
  });
  const reopened = parseCircuit(serializeCircuit(edited));
  assert.deepEqual(schematicTexts(reopened.original)[0], {
    ...note,
    text: 'New annotation\nGate voltage',
    x: 3.7654321,
    size: 1.2345678,
  });
  assert.equal(val(child(child(reopened.original!, 'text')!, 'exclude_from_sim')), 'yes');
  assert.equal(edited.original!.at(-1), source.original!.at(-1));
  assert.deepEqual(source, before);
  assert.equal(prepareSchematicNoteProperties(edited, id, { x: 3.7654321 }), edited);
  assert.throws(() => prepareSchematicNoteProperties(source, id, { width: 2 }), /does not support/);
  assert.throws(() => prepareSchematicNoteProperties(source, id, { text: ' ' }), /annotation text/);
});

test('rectangle Properties preserves native corner direction and untouched atom precision', () => {
  const id = uid();
  const source = sheetWithNotes(
    `(rectangle (start 15 9.080000) (end 4 3.050000)
      (stroke (width 0.150000) (type dash)) (fill (type none)) (uuid "${id}"))`,
  );
  const edit = prepareSchematicNoteProperties(source, id, {
    x: -5.125,
    width: 17.5,
    lineStyle: 'dash_dot',
  });
  const reopened = parseCircuit(serializeCircuit(edit));
  const raw = child(reopened.original!, 'rectangle')!;
  assert.deepEqual(child(raw, 'start'), ['start', '12.375', '9.080000']);
  assert.deepEqual(child(raw, 'end'), ['end', '-5.125', '3.050000']);
  assert.deepEqual(child(raw, 'stroke'), ['stroke', ['width', '0.150000'], ['type', 'dash_dot']]);
  assert.deepEqual(child(raw, 'fill'), ['fill', ['type', 'none']]);
  assert.equal(val(child(raw, 'uuid')), id);
  assert.throws(
    () => prepareSchematicNoteProperties(edit, id, { width: 0 }),
    /Width must be positive/,
  );
  assert.throws(() => prepareSchematicNoteProperties(edit, id, { x: 100000 }), /Right edge/);
});

test('polyline Properties scales ordered vertices and keeps zero-span axes intact', () => {
  const id = uid();
  const line = uid();
  const source = sheetWithNotes(
    `(polyline (pts (xy 1 2) (xy 5 3) (xy 9 6) (xy 1 2))
      (stroke (width 0) (type dot)) (fill (type none)) (uuid "${id}"))`,
    `(polyline (pts (xy 2 1) (xy 2 6)) (stroke (width 0) (type dash)) (uuid "${line}"))`,
  );
  const resized = prepareSchematicNoteProperties(source, id, {
    x: 20,
    y: -2,
    width: 16,
    height: 8,
    lineWidth: 0.1234567,
  });
  const [outline] = schematicPolylines(resized.original);
  assert.deepEqual(outline.points, [
    { x: 20, y: -2 },
    { x: 28, y: 0 },
    { x: 36, y: 6 },
    { x: 20, y: -2 },
  ]);
  assert.deepEqual(schematicOutlineBounds(outline.points), { x: 20, y: -2, width: 16, height: 8 });
  assert.equal(outline.width, 0.1234567);
  const shifted = prepareSchematicNoteProperties(resized, line, { x: 5.125, width: 0 });
  assert.deepEqual(schematicPolylines(shifted.original)[1].points, [
    { x: 5.125, y: 1 },
    { x: 5.125, y: 6 },
  ]);
  assert.throws(() => prepareSchematicNoteProperties(shifted, line, { width: 3 }), /zero-span/);
});

test('text box Properties validates native margins after edits without changing their records', () => {
  const id = uid();
  const source = sheetWithNotes(
    `(text_box "Caption" (at 20 25 0) (size 35 12) (margins 1 2 3 4)
      (stroke (width 0.15) (type dash)) (fill (type none))
      (effects (font (size 1.27 1.27)) (justify left top)) (uuid "${id}"))`,
  );
  const [box] = schematicTextBoxes(source.original);
  const edited = prepareSchematicNoteProperties(source, id, {
    text: '',
    x: 25.5,
    width: 32.125,
    height: 9.875,
    lineWidth: 0.35,
    textSize: 1.5,
  });
  const reopened = parseCircuit(serializeCircuit(edited));
  assert.deepEqual(schematicTextBoxes(reopened.original)[0], {
    ...box,
    text: '',
    x: 25.5,
    width: 32.125,
    height: 9.875,
    lineWidth: 0.35,
    size: 1.5,
  });
  const original = structuredClone(edited.original);
  assert.throws(
    () => prepareSchematicNoteProperties(edited, id, { width: 4, text: 'Rejected' }),
    /Unsupported schematic text box/,
  );
  assert.deepEqual(edited.original, original);
});
