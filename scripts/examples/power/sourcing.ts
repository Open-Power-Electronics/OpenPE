import assert from 'node:assert/strict';
import { nativeIdentity } from '../../../lib/kicad/project-identity';
import { child, children, copySExpr, quote, type SExpr, val } from '../../../lib/kicad/sexpr';
import catalog from '../../../resources/example-catalog/power-sourcing.json';
import { relaySheet } from '../pfc-boost-stm32/layout';
import { field, ref, uuid } from '../shared/kicad';
import type { Page } from './drawings';

type Part = { manufacturer: string; mpn: string; package: string; provider?: string };
const parts: Record<string, Part> = catalog.parts;
const projects: Record<string, Record<string, string[]>> = catalog.projects;

// Eliminate competing ordering identities on both halves of a native link.
// Circuit notes, ratings, variant choices, simulator and assembly flags survive.
const retired = new Set([
  'LCSC',
  'MPN',
  'JLCPCB Part #',
  'Manufacturer_Part_Number',
  'MPN_alt',
  'digikey_pn',
  'digikey_pn_alt',
  'digikey_url',
  'Product page',
  'Link',
  'Mouser Part Number',
  'Mouser Price/Stock',
  'Manufacturer_Name',
  'Source',
  'Qty Order',
  'Specs:',
]);

export function setProperty(owner: SExpr, key: string, value: string) {
  const previous = field(owner, key);
  if (previous) {
    previous[2] = quote(value);
    return;
  }
  const property: SExpr = ['property', quote(key), quote(value)];
  if (owner[0] === 'footprint') {
    const back = val(child(owner, 'layer')) === 'B.Cu';
    property.push(
      ['at', '0', '0', '0'],
      ['layer', quote(back ? 'B.Fab' : 'F.Fab')],
      ['uuid', quote(nativeIdentity('power-field:' + uuid(owner) + ':' + key))],
    );
  } else property.push(copySExpr(child(owner, 'at')!));
  property.push(['hide', 'yes'], ['effects', ['font', ['size', '1', '1']]]);
  owner.splice(owner.indexOf(children(owner, 'property').at(-1)!) + 1, 0, property);
}

const llcValues: Record<string, string> = {
  J5: 'XT60-F',
  'J5.1': 'XT60-M',
  M1: '12 V fan',
  U9: 'ACPL-217-560E',
  C_start1: '40F 3.8V',
  'T1.1': 'N97 · ungapped',
  'T1.2': 'N27 · 1.00 mm gap',
  'T1.3': '1800 mm 120 × 0.10 mm (primary)',
  'T1.4': '165 mm 600 × 0.071 mm (inner secondary)',
  'T1.5': '185 mm 600 × 0.071 mm (outer secondary)',
  D11: 'VS-E7FX0212HM3/I',
  D12: 'VS-E7FX0212HM3/I',
};

function updateFields(stem: string, node: SExpr, sku: string) {
  const id = ref(node);
  for (const item of children(node, 'property'))
    if (retired.has(val(item))) node.splice(node.indexOf(item), 1);
  const set = (name: string, value: string) => setProperty(node, name, value);
  const sheet = val(field(node, 'Datasheet'), 2);
  if (
    /^(?:https?:\/\/)?(?:www\.|eu\.)?(?:mouser|amazon|ebay)\./i.test(sheet) ||
    (/(lcsc\.com|jlcpcb\.com)/i.test(sheet) && !sheet.includes(sku + '.'))
  )
    set('Datasheet', '');
  if (sku) {
    const spec = parts[sku];
    set('Manufacturer', spec.manufacturer);
    set('Manufacturer Part Number', spec.mpn);
    set('LCSC Part #', sku);
  }
  if (stem === 'llc-converter') {
    if (llcValues[id]) set('Value', llcValues[id]);
    if (id === 'J5' || id === 'J5.1')
      set(
        'Description',
        id === 'J5' ? 'AMASS XT60-F board connector' : 'AMASS XT60-M cable connector',
      );
    if (id === 'M1') {
      set('Description', 'External 60 × 60 × 25 mm fan, 12 V, 0.17 A');
      set('Footprint', '');
    }
    if (id === 'JP1')
      set('comment', 'For the 12 V fan bridge pads 1 and 2 only. Leave the 3.7 V rail isolated.');
    if (id === 'C_start1') {
      set(
        'Description',
        '3.8 V lithium-ion capacitor. Recheck charge time and pulse current before use.',
      );
      set(
        'Datasheet',
        'https://www.ymin.com/uploads/files/20230506/c214df47b1e0cf42ef6b85c0d31cf0c5.pdf',
      );
    }
    if (id === 'T1') {
      set(
        'Description',
        'Custom ETD39 transformer, 29:2:2 turns. See docs/T1-WINDING.md and T1.1–T1.5.',
      );
      set('comment', 'Use the corrected 29-turn primary. See the upstream v9-4 build notes.');
    }
    if (id === 'T1.1' || id === 'T1.2') {
      const core = 'TDK ETD39/20/13 · ' + llcValues[id];
      set('Description', core);
      set('comment', core);
    }
    if (/^T1\.[345]$/.test(id)) set('Description', 'Insulated winding stock for T1');
  }
  if (stem === 'boost-pfc') {
    if (id === 'K1' || id === 'K2') {
      set('Value', 'SRD-12V');
      set('Description', 'Songle SRD-12VDC-SL-C, SPDT');
      set('Specifications', '12 V DC coil');
      set('Datasheet', relaySheet);
    }
    if (id === 'L1') {
      set('Description', 'Murata 1422514C, radial bobbin inductor, 2.2 mH, 1.4 A');
      set(
        'Datasheet',
        'https://datasheet.lcsc.com/datasheet/pdf/9204d76bba5b19f50d8e5951ed752992.pdf?productCode=C5475637',
      );
    }
    if (id === 'R1') set('Specifications', '330 Ω, 5 W');
    if (id === 'C11' || id === 'C12')
      set('Description', 'Panasonic ECWFA2J105J, 1 µF, 630 V DC, P22.5 mm');
  }
}

function exclusion(stem: string, sym: SExpr) {
  const name = ref(sym);
  if (
    val(child(sym, 'on_board')) === 'no' &&
    val(child(sym, 'in_bom')) === 'no' &&
    /^(?:V\d+|I1|[LR]9\d\d)$/.test(name)
  )
    return 'Simulation only';
  if (stem === 'emc-flyback') {
    if (/^(?:I1|V[12]|R2[12])$/.test(name)) return 'Simulation only';
    if (/^MH[1-4]$/.test(name)) return 'Mounting hole';
  }
  if (
    stem === 'boost-pfc' &&
    val(child(sym, 'dnp')) === 'yes' &&
    val(field(sym, 'Value'), 2) === 'DNP'
  )
    return 'Unspecified DNP';
  if (stem === 'llc-converter') {
    if (name === 'T1') return 'Custom winding';
    if (/^T1\.[345]$/.test(name)) return 'Winding material';
    if (/^(?:NT[12]|TP[1-6]|JP1)$/.test(name)) return 'PCB copper';
  }
  if (stem === 'synchronous-sepic' && /^TP/.test(name)) return 'Test pad';
  if (/^H[1-4]$/.test(name) && val(child(sym, 'in_bom')) === 'no') return 'Mounting hole';
  if (stem === 'synchronous-buck' && name === 'C5') return 'OpenPE revision';
  if (['synchronous-buck', 'active-clamp-forward', 'synchronous-sepic'].includes(stem))
    return val(child(sym, 'dnp')) === 'yes' ? 'Not populated' : 'Upstream BOM';
  assert.fail('No catalog selection for ' + stem + ' ' + name);
}

function flyback(sym: SExpr, fp: SExpr) {
  const attribute = child(fp, 'attr')!;
  if (attribute.includes('exclude_from_bom')) child(sym, 'in_bom')![1] = 'no';
  if (val(child(sym, 'dnp')) === 'yes' && !attribute.includes('dnp')) attribute.push('dnp');
  for (const property of children(sym, 'property')) {
    const key = val(property);
    if (key === 'Assembly' || key.startsWith('Sim.')) setProperty(fp, key, val(property, 2));
  }
}

const cell = (value: string) => '"' + value.replaceAll('"', '""') + '"';
const inventoryColumns = [
  'Reference',
  'Sheet',
  'Value',
  'Assembly',
  'LCSC Part #',
  'Manufacturer',
  'Manufacturer Part Number',
  'Catalog package',
  'KiCad footprint',
  'Catalog',
  'Checked (UTC)',
];

export function assignPowerParts(
  stem: string,
  pages: Pick<Page, 'title' | 'drawing'>[],
  board: SExpr,
) {
  const codes = new Map<string, string>();
  for (const [sku, references] of Object.entries(projects[stem])) {
    assert.ok(/^C[1-9]\d{0,11}$/.test(sku) && parts[sku]?.manufacturer && parts[sku].mpn, sku);
    for (const name of references) {
      assert.ok(!codes.has(name), name);
      codes.set(name, sku);
    }
  }
  const footprints = new Map(
    children(board, 'footprint')
      .filter((n) => !child(n, 'attr')?.includes('board_only'))
      .map((n) => [ref(n), n]),
  );
  const rows = new Map<string, string[]>();
  for (const page of pages)
    for (const symbol of children(page.drawing, 'symbol')) {
      const name = ref(symbol);
      if (name.startsWith('#')) continue;
      const sku = codes.get(name) ?? '';
      const part = parts[sku];
      const fp = footprints.get(name);
      assert.equal(!!fp, val(child(symbol, 'on_board')) === 'yes', name);
      updateFields(stem, symbol, sku);
      if (fp) {
        if (stem === 'emc-flyback') flyback(symbol, fp);
        if (!rows.has(name)) updateFields(stem, fp, sku);
        assert.equal(val(field(symbol, 'Footprint'), 2), val(fp), name);
        for (const key of ['Value', 'LCSC Part #', 'Manufacturer Part Number', 'Manufacturer']) {
          assert.equal(val(field(symbol, key), 2), val(field(fp, key), 2), name + ' ' + key);
        }
      }
      const assembly = !sku
        ? exclusion(stem, symbol)
        : val(child(symbol, 'dnp')) === 'yes'
          ? 'DNP'
          : !fp
            ? 'Off board'
            : val(child(symbol, 'in_bom')) === 'no'
              ? 'Hardware'
              : 'Fitted';
      const row = [
        name,
        page.title,
        val(field(symbol, 'Value'), 2),
        assembly,
        sku,
        part?.manufacturer ?? '',
        part?.mpn ?? '',
        part?.package ?? '',
        fp ? val(fp) : '',
        part ? (part.provider ?? 'JLCPCB') : '',
        sku ? catalog.checked : '',
      ];
      const previous = rows.get(name);
      if (previous) assert.deepEqual(row.slice(2), previous.slice(2), name);
      else rows.set(name, row);
    }
  for (const name of [...codes.keys(), ...footprints.keys()])
    assert.ok(rows.has(name), stem + ' ' + name);
  const sort = new Intl.Collator('en', { numeric: true });
  return (
    [inventoryColumns, ...[...rows.values()].sort(([a], [b]) => sort.compare(a, b))]
      .map((row) => row.map(cell).join(','))
      .join('\n') + '\n'
  );
}
