import assert from 'node:assert/strict';
import test from 'node:test';
import { readdirSync, readFileSync } from 'node:fs';
import { emptyCircuit, type Part } from '../../lib/circuit';
import { projectFromNativeFiles, projectSchematicPages } from '../../lib/kicad/project';
import type { Footprint } from '../../lib/pcb/board';
import {
  defaultPartsList,
  rememberPartsList,
  isPartsLists,
  partsColumnChoices,
  partsColumns,
  type PartsColumn,
} from '../../lib/parts-list-preferences';
import {
  movePartsColumn,
  partsLocationBlock,
  partsRows,
  partsTableLayout,
  visibleParts,
  visiblePartsColumns,
  type PartsFilters,
} from '../../components/schematic/parts-list';

function part(ref: string, value: string, fields: Record<string, string> = {}): Part {
  return { id: ref, ref, libId: 'Device:R', value, fields, x: 0, y: 0, rotation: 0 };
}

function root(parts: Part[]) {
  return { name: 'Root', circuit: { ...emptyCircuit(), id: 'root', parts } };
}

test('List includes every nested sheet and resolves the owning instance of a match', () => {
  const directory = new URL('../fixtures/schematic-hierarchy/', import.meta.url);
  const entry = 'hierarchy.kicad_pro';
  const files = readdirSync(directory)
    .filter((name) => name === entry || name.endsWith('.kicad_sch'))
    .map((name) => ({ name, source: readFileSync(new URL(name, directory), 'utf8') }));
  const project = projectFromNativeFiles({ entry, files });
  const pages = projectSchematicPages(project);
  const rows = partsRows(pages);
  assert.deepEqual(
    rows.map(({ cells }) => [cells.ref, cells.sheet]),
    [
      ['R1', 'Input Filter'],
      ['C1', 'Input Filter'],
      ['R2', 'Load Stage'],
      ['R3', 'Load Stage › Sense Divider'],
      ['R4', 'Load Stage › Sense Divider'],
    ],
  );
  const columns = visiblePartsColumns(defaultPartsList.columns, true);
  const matches = visibleParts(rows, columns, 'R3', { sheet: 'sense' }, null);
  assert.equal(matches.length, 1);
  const { target } = matches[0];
  const child = pages.find((page) => page.name === 'Sense Divider')!;
  assert.equal(target.sheetId, child.circuit.id);
  assert.equal(child.circuit.parts.find(({ id }) => id === target.id)?.ref, 'R3');
  const sorted = visibleParts(rows, columns, '', {}, { id: 'sheet', direction: 'descending' });
  assert.equal(sorted[0].cells.ref, 'R3');
  assert.equal(visibleParts(rows, columns, 'Load Stage', {}, null).length, 3);
  assert.equal(visiblePartsColumns([], false).length, 1);
  assert.equal(partsColumnChoices.length, 10);
});

test('List direct and popup navigation respect active editor and footprint availability', () => {
  const [row] = partsRows([root([part('R1', '1k')])]);
  const blocked = 'Finish the Assembly draft before highlighting a component.';
  assert.equal(partsLocationBlock(row, 'canvas', blocked), '');
  assert.equal(partsLocationBlock(row, 'source', ''), '');
  assert.equal(partsLocationBlock(row, 'source', blocked), blocked);
  for (const mode of ['layout', '3d'] as const) {
    assert.match(partsLocationBlock(row, mode, ''), /no linked PCB footprint/);
    assert.equal(partsLocationBlock(row, mode, blocked), blocked);
    assert.equal(partsLocationBlock({ ...row, boardBlock: '' }, mode, ''), '');
  }
});

test('List preserves resized widths by column across visibility and window changes', () => {
  const visible = visiblePartsColumns(defaultPartsList.columns, true);
  const initial = partsTableLayout(visible, {}, 1200);
  assert.equal(initial.total, 1200);
  const widths = { ref: 96, sheet: 270, model: 245 };
  const custom = partsTableLayout(visible, widths, 640);
  assert.ok(custom.total > 640);
  assert.equal(
    custom.total,
    custom.sizes.reduce((sum, size) => sum + size.width, 0),
  );
  assert.deepEqual(
    custom.sizes.map((column) => column.width),
    [96, 270, 140, 220, 245],
  );
  const compact = partsTableLayout(visiblePartsColumns(['model'], false), widths, 1200);
  assert.deepEqual(
    compact.sizes.map((column) => column.width),
    [96, 245],
  );
  const wide = partsTableLayout(visible, widths, 1800);
  assert.equal(wide.sizes.at(-1)?.width, 245);
  assert.equal(wide.sizes[1].width, 270);
  const clamped = partsTableLayout(visible, { ref: 10, value: -80 }, 480);
  assert.equal(clamped.sizes[0].width, 72);
  assert.equal(clamped.sizes[2].width, 72);
});

test('List moves any heading and retains widths and hidden columns independently by project', () => {
  const order = movePartsColumn(defaultPartsList.order, 'model', 'ref', false);
  const preferences = { ...defaultPartsList, order, widths: { model: 320 } };
  const a = 'recent:' + 'a'.repeat(64);
  const b = 'recent:' + 'b'.repeat(64);
  const saved = rememberPartsList(rememberPartsList(undefined, a, preferences), b, {
    ...preferences,
    order: movePartsColumn(order, 'ref', 'footprint', true),
  });
  const restored = JSON.parse(JSON.stringify(saved));
  assert.ok(isPartsLists(restored));
  const visible = (key: string) =>
    visiblePartsColumns(restored[key].columns, false, restored[key].order);
  assert.deepEqual(
    visible(a).map(({ id }) => id),
    ['model', 'ref', 'value', 'footprint'],
  );
  assert.deepEqual(
    visible(b).map(({ id }) => id),
    ['model', 'value', 'footprint', 'ref'],
  );
  assert.equal(partsTableLayout(visible(a), restored[a].widths, 1000).sizes[0].width, 320);
  assert.equal(
    visiblePartsColumns(['source'], true, order)
      .map(({ id }) => id)
      .join(','),
    'ref,sheet,source',
  );
  assert.deepEqual(rememberPartsList(restored, a, defaultPartsList), { [b]: saved[b] });
  assert.equal(isPartsLists({ [a]: { ...preferences, order: [...order.slice(1), 'ref'] } }), false);
  assert.equal(isPartsLists({ [a]: { ...preferences, widths: { model: 4097 } } }), false);
  assert.equal(isPartsLists({ [a]: { ...preferences, columns: ['sheet'] } }), false);
  assert.equal(isPartsLists({ [a]: { ...preferences, extra: true } }), false);
});

test('List keeps the root and separate instances of a shared drawing with equal references', () => {
  const home = root([part('R1', '1k')]);
  const children = ['Left', 'Right'].map((name) => ({
    name,
    fileName: 'shared.kicad_sch',
    parentId: home.circuit.id,
    nativeIds: new Map([[name, 'symbol']]),
    circuit: { ...emptyCircuit(), id: name + '-sheet', parts: [{ ...part('R1', '1k'), id: name }] },
  }));
  const rows = partsRows([home, ...children]);
  assert.deepEqual(
    rows.map(({ cells }) => cells.sheet),
    ['Home', 'Left', 'Right'],
  );
  const [match] = visibleParts(rows, partsColumns, 'R1', { sheet: '=Right' }, null);
  assert.deepEqual(match.target, { sheetId: 'Right-sheet', id: 'Right' });
});

test('List reads current symbol fields and only unique linked footprint models', () => {
  const first = part('R1', '${SIM.PARAMS}', {
    'Sim.Params': 'r=10k',
    Footprint: 'Test:R',
    Price: '$0.12',
    Source: 'Mouser',
    MPN: 'ABC',
  });
  first.raw = ['symbol', ['property', '"Manufacturer"', '"Example"']];
  const parts = [first, { ...part('R1', '1k'), id: 'other' }, part('#PWR01', 'GND')];
  const footprint: Footprint = {
    id: 'pcb',
    symbolId: first.id,
    libraryId: 'Test:R',
    reference: 'R1',
    side: 'back',
    pads: [],
    graphics: [],
    x: 2,
    y: 3,
    rotation: 90,
    models: ['library/resistor.step', 'library\\body.wrl'].map((path) => ({
      path,
      offset: { x: 0, y: 0, z: 0 },
      rotation: { x: 0, y: 0, z: 0 },
      scale: { x: 1, y: 1, z: 1 },
    })),
  };
  const before = structuredClone({ parts, footprint });
  const rows = partsRows([root(parts)], [footprint]);
  assert.deepEqual(
    rows.map(({ target }) => target.id),
    ['R1', 'other'],
  );
  assert.equal(rows[0].boardBlock, '');
  assert.deepEqual(rows[0].cells, {
    ref: 'R1',
    sheet: 'Home',
    value: '10k',
    footprint: 'Test:R',
    model: 'resistor.step, body.wrl',
    price: '$0.12',
    source: 'Mouser',
    manufacturer: 'Example',
    mpn: 'ABC',
    library: 'Device',
    side: 'Back',
    datasheet: '',
  });
  assert.match(rows[1].boardBlock, /no linked/);
  assert.equal(rows[1].cells.model, '');
  assert.equal(rows[1].cells.price, '');
  const ambiguous = partsRows([root(parts)], [footprint, { ...footprint, id: 'second' }])[0];
  assert.match(ambiguous.boardBlock, /more than one/);
  assert.equal(ambiguous.cells.side, '');
  assert.equal(ambiguous.cells.model, '');
  assert.deepEqual({ parts, footprint }, before);
});

test('List sorting is stable, natural for references and numeric for prices and SI values', () => {
  const rows = partsRows([
    root([
      part('R10', '470', { Price: '$0.9' }),
      part('R2', '1M'),
      part('R3', '2.2k', { Price: '$0.12' }),
      part('R1', '100', { Price: '$0.12' }),
    ]),
  ]);
  const sorted = (id: PartsColumn, direction: 'ascending' | 'descending' = 'ascending') =>
    visibleParts(rows, partsColumns, '', {}, { id, direction }).map((row) => row.target.id);
  assert.deepEqual(sorted('ref'), ['R1', 'R2', 'R3', 'R10']);
  assert.deepEqual(sorted('value'), ['R1', 'R10', 'R3', 'R2']);
  assert.deepEqual(sorted('price'), ['R3', 'R1', 'R10', 'R2']);
  assert.deepEqual(sorted('price', 'descending'), ['R10', 'R3', 'R1', 'R2']);
  assert.deepEqual(
    rows.map(({ target }) => target.id),
    ['R10', 'R2', 'R3', 'R1'],
  );
});

test('List combines visible column filters and global search without matching empty placeholders', () => {
  const rows = partsRows([
    root([
      part('C1', '2.2µF', { Source: 'Store', Price: '1.2' }),
      part('C10', '100nF', { Source: 'Store', Price: '0.55' }),
      part('C2', '10uF'),
    ]),
  ]);
  const match = (filters: PartsFilters, search = '') =>
    visibleParts(rows, partsColumns, search, filters, null).map((row) => row.target.id);
  assert.deepEqual(match({ source: 'stor', price: '<1' }, ' C1 '), ['C10']);
  assert.deepEqual(match({ value: '>=1uF' }), ['C1', 'C2']);
  assert.deepEqual(match({ ref: '=c1' }), ['C1']);
  assert.deepEqual(match({ price: '=' }), ['C2']);
  assert.deepEqual(match({}, '—'), []);
  const visible = visiblePartsColumns(defaultPartsList.columns, false);
  assert.deepEqual(visibleParts(rows, visible, 'store', {}, null), []);
  assert.deepEqual(visibleParts(rows, visible, '', { source: 'store' }, null), rows);
});
