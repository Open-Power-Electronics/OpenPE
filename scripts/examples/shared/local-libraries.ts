import assert from 'node:assert/strict';
import {
  child,
  children,
  copySExpr,
  num,
  parseSExpr,
  quote,
  type SExpr,
  val,
} from '../../../lib/kicad/sexpr';
import { field, omit, packageFromInstance, print, ref } from '../shared/kicad';
import { projectLibrary } from '../power/design';

// The release embeds packages on both sides. A KiCad library always stores
// the front view. The model transform is already footprint-local on both sides.
function frontView(pkg: SExpr) {
  function visit(n: SExpr) {
    if (n[0] === 'model') return;
    if (['start', 'mid', 'end', 'center', 'xy', 'at'].includes(String(n[0]))) {
      n[2] = String(-num(n, 2));
      if (n[0] === 'at' && n.length === 4) n[3] = String(-num(n, 3));
    }
    if (n[0] === 'layer' || n[0] === 'layers')
      for (let i = 1; i < n.length; i++) {
        const key = val(n, i);
        if (/^[FB]\./.test(key)) n[i] = quote((key[0] === 'B' ? 'F' : 'B') + key.slice(1));
      }
    if (n[0] === 'effects') {
      const justify = child(n, 'justify');
      if (justify?.includes('mirror')) {
        justify.splice(justify.indexOf('mirror'), 1);
        if (justify.length === 1) n.splice(n.indexOf(justify), 1);
      }
    }
    for (const node of n) if (Array.isArray(node)) visit(node);
  }
  visit(pkg);
}

// Group by actual fitted geometry, including distinct thermal connections,
// DNP sites and courtyard variants. Preserve every instance field on the PCB.
export function localPackages(
  stemId: string,
  libraryId: string,
  bareSite: (fp: SExpr) => boolean,
  pcb: SExpr,
  sheets: SExpr[],
  data: Map<string, string>,
) {
  const variants = new Map<string, Map<string, string>>();
  const symbols = sheets.flatMap((s) => children(s, 'symbol'));
  const footprints = children(pcb, 'footprint').sort((a, b) =>
    ref(a).localeCompare(ref(b), 'en', { numeric: true }),
  );
  for (const fp of footprints) {
    const base = val(fp)
      .split(':')
      .at(-1)!
      .replace(/[^a-zA-Z0-9+_.-]+/g, '_')
      .replace(/_+$/, '');
    const dnp = child(fp, 'attr')!.includes('dnp');
    const stem = base + (dnp ? '_DNP' : '');
    fp[1] = quote(libraryId + ':' + stem);
    const pkg = omit(packageFromInstance(fp), ['locked']);
    for (const property of children(pkg, 'property')) {
      if (!['Reference', 'Value'].includes(val(property))) pkg.splice(pkg.indexOf(property), 1);
    }
    // These are intentionally empty package variants, including the two
    // copper-only net ties. Mounting holes must still have linked hardware.
    const bare = dnp || bareSite(fp);
    if (bare) {
      assert.equal(children(pkg, 'model').length, 0);
      pkg.push([
        'property',
        quote('OPENPE_ASSEMBLY'),
        quote('bare'),
        ['at', '0', '0', '0'],
        ['layer', quote('F.Fab')],
        ['hide', 'yes'],
        ['effects', ['font', ['size', '1', '1'], ['thickness', '0.15']]],
      ]);
    }
    if (val(child(pkg, 'layer')) === 'B.Cu') frontView(pkg);
    for (const item of pkg.filter(Array.isArray)) {
      const at = child(item, 'at');
      if (at && at.length === 4) at[3] = String(((num(at, 3) % 360) + 360) % 360);
    }
    const group = variants.get(stem) ?? new Map<string, string>();
    variants.set(stem, group);
    // KiCad serializes primitives in instance UUID order. Ignore that order
    // when matching packages, while preserving it in the emitted footprint.
    const shape = omit(pkg, ['property', 'fp_text', 'tags', 'descr'])
      .filter(Array.isArray)
      .map(print)
      .sort()
      .join('');
    const name = group.get(shape) ?? (group.size ? stem + '_' + ref(fp) : stem);
    if (!group.has(shape)) {
      group.set(shape, name);
      pkg[1] = quote(name);
      field(pkg, 'Value')[2] = quote(name);
      const file = 'footprints/' + stemId + '.pretty/' + name + '.kicad_mod';
      assert.ok(!data.has(file), file);
      data.set(file, print(pkg));
    }
    fp[1] = quote(libraryId + ':' + name);
    for (const symbol of symbols.filter((n) => ref(n) === ref(fp)))
      field(symbol, 'Footprint')[2] = fp[1];
  }
  data.set('fp-lib-table', projectLibrary('fp', libraryId, stemId));
}

// Keep the installed KiCad IDs on existing parts. New placements can use
// the same pin definitions with the project-specific footprint as default.
export function variantSymbols(stem: string, data: Map<string, string>) {
  const table = parseSExpr(data.get('fp-lib-table')!);
  const library = val(child(child(table, 'lib')!, 'name'));
  const sheets: SExpr[] = [];
  for (const file of [...data.keys()].sort()) {
    if (!file.endsWith('.kicad_sch')) continue;
    const sheet = parseSExpr(data.get(file)!);
    const parts = children(sheet, 'symbol').filter((part) =>
      val(field(part, 'Footprint'), 2).startsWith(library + ':'),
    );
    if (!parts.length) continue;
    const ids = new Set(parts.map((part) => val(child(part, 'lib_name') ?? child(part, 'lib_id'))));
    const symbols = children(child(sheet, 'lib_symbols')!, 'symbol').filter((s) => ids.has(val(s)));
    assert.equal(symbols.length, ids.size, file);
    sheets.push(['kicad_sch', ['lib_symbols', ...symbols], ...parts]);
  }
  assert.ok(sheets.length, stem);
  localSymbols(stem, library, sheets, data);
}

export function localSymbols(
  stemId: string,
  libraryId: string,
  sheets: SExpr[],
  data: Map<string, string>,
) {
  const library = new Map<string, SExpr>();
  for (const sheet of sheets) {
    for (const symbol of children(child(sheet, 'lib_symbols')!, 'symbol')) {
      const id = val(symbol);
      if (id === 'power:PWR_FLAG' || (stemId !== 'llc-converter' && id.startsWith('power:')))
        continue;
      const name = id
        .split(':')
        .at(-1)!
        .replace(/[^a-zA-Z0-9+_.-]+/g, '_')
        .replace(/_+$/, '')
        .replace(/^XT60_Male_output$/, 'XT60_pair');
      const local = libraryId + ':' + name;
      const instances = children(sheet, 'symbol').filter(
        (item) => val(child(item, 'lib_name') ?? child(item, 'lib_id')) === id,
      );
      for (const item of instances) {
        child(item, 'lib_id')![1] = quote(local);
        const custom = child(item, 'lib_name');
        if (custom) item.splice(item.indexOf(custom), 1);
      }
      for (const unit of children(symbol, 'symbol')) {
        const suffix = val(unit).match(/_\d+_\d+$/);
        assert.ok(suffix, id);
        unit[1] = quote(name + suffix[0]);
      }
      const footprint = field(symbol, 'Footprint');
      if (footprint) {
        const fitted = new Set(instances.map((n) => val(field(n, 'Footprint'), 2)).filter(Boolean));
        footprint[2] = quote(fitted.size === 1 ? [...fitted][0] : '');
      }
      const copy = copySExpr(symbol);
      symbol[1] = quote(local);
      copy[1] = quote(name);
      const existing = library.get(name);
      if (existing) assert.equal(print(copy), print(existing), id);
      else library.set(name, copy);
    }
  }
  data.set('sym-lib-table', projectLibrary('sym', libraryId, stemId));
  data.set(
    'symbols/' + stemId + '.kicad_sym',
    print([
      'kicad_symbol_lib',
      ['version', '20251024'],
      ['generator', quote('openpe')],
      ...library.values(),
    ]),
  );
}
