import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { placeExampleField } from '../../../lib/example-layout';
import annotations from './schematic-fields.json';
import {
  child,
  children,
  copySExpr,
  parseSExpr,
  quote,
  type SExpr,
  val,
  writeSExpr,
} from '../../../lib/kicad/sexpr';

export const field = (n: SExpr, name: string) =>
  children(n, 'property').find((p) => val(p) === name)!;
export const ref = (n: SExpr) => val(field(n, 'Reference'), 2);
export const uuid = (n: SExpr) => val(child(n, 'uuid'));
export const omit = (n: SExpr, names: string[]) =>
  n.filter((x) => !Array.isArray(x) || !names.includes(String(x[0])));
export const print = (n: SExpr) => writeSExpr(n) + '\n';

type Positions = Record<string, Record<string, Record<string, Record<string, number[]>>>>;

/** Measured on the real SVG. Only the listed instance fields move. */
export function placePowerAnnotations(sheet: SExpr, stem: string, page: string) {
  const layout = (annotations as Positions)[stem]?.[page];
  if (!layout) return;
  const symbols = children(sheet, 'symbol');
  for (const [key, positions] of Object.entries(layout)) {
    // A dotted reference such as T1.3 may itself name a single accessory.
    const [reference, unit] = symbols.some((part) => ref(part) === key) ? [key] : key.split('.');
    const targets = symbols.filter(
      (part) => ref(part) === reference && (!unit || val(child(part, 'unit')) === unit),
    );
    assert.equal(targets.length, 1, page + ' ' + key);
    const [symbol] = targets;
    const automatic = child(symbol, 'fields_autoplaced');
    if (automatic) symbol.splice(symbol.indexOf(automatic), 1);
    for (const [name, [x, y]] of Object.entries(positions)) {
      assert.ok(name === 'Reference' || name === 'Value');
      placeExampleField(field(symbol, name), [x, y], Number(val(child(symbol, 'at'), 3)));
    }
  }
}

export function packageFromInstance(fp: SExpr) {
  const name = val(fp).split(':')[1],
    angle = Number(val(child(fp, 'at'), 3));
  const pkg = omit(copySExpr(fp), ['uuid', 'at', 'path', 'sheetname', 'sheetfile', 'group']);
  pkg[1] = quote(name);
  pkg.splice(2, 0, ['version', '20260206'], ['generator', quote('openpe')]);
  for (const item of pkg.filter(Array.isArray)) {
    const at = child(item, 'at');
    // A KiCad anchor point has world coordinates and no angle field.
    if (at && item[0] === 'point') {
      const origin = child(fp, 'at')!;
      const x = Number(at[1]) - Number(origin[1]),
        y = Number(at[2]) - Number(origin[2]);
      const theta = (angle * Math.PI) / 180;
      at[1] = String(+(x * Math.cos(theta) - y * Math.sin(theta)).toFixed(6));
      at[2] = String(+(x * Math.sin(theta) + y * Math.cos(theta)).toFixed(6));
    } else if (at) at[3] = String(Number(val(at, 3)) - angle);
    // The antenna keepout uses board coordinates on the instance.
    if (item[0] === 'zone') {
      const theta = (angle * Math.PI) / 180;
      const origin = child(fp, 'at')!;
      for (const polygon of children(item, 'polygon'))
        for (const point of children(child(polygon, 'pts')!, 'xy')) {
          const x = Number(point[1]) - Number(origin[1]);
          const y = Number(point[2]) - Number(origin[2]);
          point[1] = String(+(x * Math.cos(theta) - y * Math.sin(theta)).toFixed(6));
          point[2] = String(+(x * Math.sin(theta) + y * Math.cos(theta)).toFixed(6));
        }
    }
    if (item[0] === 'pad')
      item.splice(0, item.length, ...omit(item, ['net', 'pinfunction', 'pintype']));
    for (const id of children(item, 'uuid')) item.splice(item.indexOf(id), 1);
  }
  field(pkg, 'Reference')[2] = quote('REF**');
  field(pkg, 'Value')[2] = quote(name);
  return pkg;
}

export function customPackage(data: Map<string, string>, stem: string, fp: SExpr) {
  const pkg = packageFromInstance(fp);
  const name = val(pkg);
  data.set('footprints/' + stem + '.pretty/' + name + '.kicad_mod', print(pkg));
}

// Isolate all generation and native reports from the user’s KiCad configuration.
export function exampleKiCad(scratch: string) {
  async function stage(data: Map<string, string>) {
    for (const [name, text] of data) {
      await mkdir(path.dirname(path.join(scratch, name)), { recursive: true });
      await writeFile(path.join(scratch, name), text);
    }
  }
  function cli(...args: string[]) {
    const result = spawnSync(process.env.KICAD_CLI || 'kicad-cli', args, {
      windowsHide: true,
      encoding: 'utf8',
      cwd: scratch,
      env: { ...process.env, KICAD_CONFIG_HOME: path.join(scratch, 'config') },
    });
    if (result.error || result.status !== 0)
      throw new Error(
        args.join(' ') + '\n' + (result.error?.message || result.stdout || result.stderr),
      );
    return result.stdout.trim();
  }
  async function configure(data: Map<string, string>, board: string) {
    assert.match(cli('version'), /^10\./);
    // Use isolated build-only tables for the pinned standard libraries.
    const config = path.join(scratch, 'config', '10.0');
    await mkdir(config, { recursive: true });
    for (const kind of ['sym', 'fp']) {
      const isSymbol = kind === 'sym';
      const names = new Set<string>();
      const table = data.get(kind + '-lib-table');
      const local = table && children(parseSExpr(table), 'lib').map((l) => val(child(l, 'name')));
      for (const [name, text] of data)
        if (isSymbol ? name.endsWith('.kicad_sch') : name === board) {
          const tree = parseSExpr(text);
          for (const n of children(
            isSymbol ? child(tree, 'lib_symbols')! : tree,
            isSymbol ? 'symbol' : 'footprint',
          )) {
            const lib = val(n).split(':')[0];
            if (!local?.includes(lib)) names.add(lib);
          }
        }
      const libraries = Array.from(names, (lib) => {
        const location = path.resolve(
          'resources/kicad/10.0.0',
          isSymbol ? 'symbols' : 'footprints',
          lib + (isSymbol ? '.kicad_symdir' : '.pretty'),
        );
        return [
          'lib',
          ['name', quote(lib)],
          ['type', quote('KiCad')],
          ['uri', quote(location.replaceAll('\\', '/'))],
          ['options', '""'],
          ['descr', '""'],
        ];
      });
      await writeFile(
        path.join(config, kind + '-lib-table'),
        print([kind + '_lib_table', ['version', '7'], ...libraries]),
      );
    }
  }
  async function partitions(file: string, output: string, omitRef?: string) {
    cli('sch', 'export', 'netlist', '--format', 'kicadsexpr', '-o', output, file);
    const netlist = parseSExpr(await readFile(path.join(scratch, output), 'utf8'));
    const nets = children(child(netlist, 'nets')!, 'net');
    assert.ok(nets.length > 0);
    return nets
      .map((net) =>
        children(net, 'node')
          .flatMap((node) => {
            const ref = val(child(node, 'ref'));
            return ref === omitRef || ref.startsWith('#')
              ? []
              : [ref + '.' + val(child(node, 'pin'))];
          })
          .sort()
          .join(','),
      )
      .filter(Boolean)
      .sort();
  }
  return { cli, stage, configure, partitions };
}
