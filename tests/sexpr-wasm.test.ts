import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { homeExampleCatalog } from '../lib/home-examples';
import { installPCBGeometry } from '../lib/pcb-geometry-kernel';
import { MAX_NATIVE_PCB_BYTES, MAX_NATIVE_PCB_NODES } from '../lib/project-size-limits';
import { parseOwnedSExpr, parseSExpr } from '../lib/sexpr';
import { deferSExprParser, parseNativeSExpr } from '../lib/sexpr-wasm';
import { readStandardExample } from '../scripts/standard-examples.mjs';

function corpus() {
  const sources: string[] = [];
  for (const { id } of homeExampleCatalog) {
    for (const { name, bytes } of readStandardExample(id).files) {
      // Project JSON, multi-root rules and native ZIPs have separate readers.
      if (!/\.(kicad_pro|kicad_dru|FCStd)$/.test(name)) sources.push(bytes.toString('utf8'));
    }
  }
  return sources;
}

function treeDigest(text: string, owned: boolean) {
  const parse = owned ? parseOwnedSExpr : parseSExpr;
  const tree = parse(text, MAX_NATIVE_PCB_BYTES, MAX_NATIVE_PCB_NODES);
  assert.equal(Object.isFrozen(tree), owned);
  return createHash('sha256').update(JSON.stringify(tree)).digest('hex');
}

function inputs() {
  const cases = [
    '(pts (xy -0.0 000.100) (size 1 2) (start 5 6) (end 7 8) (at 9 10))',
    '(x (xy 1 2 3) (xy 1e4 -1E-4) (xY 0 0) (xy - .) (xy 1  2) (at 50 0 90))',
    '(x (xy 1 "2") (xy 1 (xy 2 3)) (ssize 0 0) (start 1 2)',
    '('.repeat(80) + '(xy 1 2)' + ')'.repeat(80),
    '',
    '()',
    '(x)',
    ')',
    '(x',
    '(x))',
    '() (y)',
    ' (x "unterminated',
    '(x "\\q")',
    '(x "raw\nline")',
    '(x "tab\there")',
    '(x "\\\n")',
    '(x "a"b"c")',
    '("a\\\"b" "()")',
    '(a\u2028b\u00a0c\ufeffd\u0085e)',
    '("𝛀 µΩ" (\ud800 "\udfff"))',
    '(x "\\u0000" "\\u0")',
    '(x "\\u0000\\u1234\\ud800\\udfff\\n\\b\\r\\f\\t\\/")',
    '(x "\\\t")',
    '(x "\\u0α00")',
    '('.repeat(80) + 'x' + ')'.repeat(80),
    '('.repeat(81) + 'x' + ')'.repeat(81),
    '('.repeat(101) + 'x' + ')'.repeat(101),
    '('.repeat(102) + ')'.repeat(102),
  ].map((text) => ' '.repeat(4096) + text);
  for (const atom of ['\\\\"', '\\" )"', '🔌"', '\\\r"', '\\', '\\q"']) {
    cases.push('("' + 'x'.repeat(32765) + atom + ')');
  }
  for (let offset = 0; offset < 22; offset++) {
    cases.push(' '.repeat(32767 - offset) + '((start -0.012 4.52))');
  }
  for (let offset = 0; offset < 7; offset++) {
    const start = '("' + 'x'.repeat(32766 - offset);
    cases.push(start + '\\uD800")', start + '\\u77G0")');
  }
  cases.push('(' + 'x'.repeat(65538) + ')', ' '.repeat(98304) + '(ok)');
  cases.push(
    '(' + '(x)'.repeat(11000) + ')',
    '(' + 'x '.repeat(16383) + 'y)',
    '('.padEnd(32768) + ')',
  );
  return cases;
}

function outcomes(text: string) {
  return [parseSExpr, parseOwnedSExpr].flatMap((parse) =>
    [0, 1, 4, undefined].map((limit) => {
      try {
        return parse(text, MAX_NATIVE_PCB_BYTES, limit);
      } catch (error) {
        if (!(error instanceof Error)) throw error;
        return [error.name, error.message];
      }
    }),
  );
}

function checkLongString() {
  const value = '"' + 'x'.repeat(MAX_NATIVE_PCB_BYTES - 4) + '"';
  const tree = parseSExpr('(' + value + ')', MAX_NATIVE_PCB_BYTES, 2);
  assert.equal(tree.length, 1);
  assert.ok(tree[0] === value);
}

test('Rust parser matches TypeScript for native spelling, tree ownership and error precedence', () => {
  const cases = inputs();
  const sources = corpus();
  assert.equal(sources.length, 246);
  assert.equal(parseNativeSExpr(cases[0], undefined), undefined);
  checkLongString();
  const expected = cases.map(outcomes);
  const trees = sources.map((text) => treeDigest(text, false));

  const module = new WebAssembly.Module(Uint8Array.from(readFileSync('public/pcb-geometry.wasm')));
  let loads = 0;
  deferSExprParser(() => {
    loads++;
    return module;
  });
  assert.equal(parseNativeSExpr('(small)', undefined), undefined);
  assert.throws(() => parseSExpr(cases[0], 1024), /Files over 8 MB/);
  assert.equal(loads, 0);
  const spaced = ' '.repeat(4096);
  assert.deepEqual(parseNativeSExpr(spaced + '(a (x))', 4), ['a', ['x']]);
  checkLongString();
  assert.deepEqual(cases.map(outcomes), expected);
  assert.equal(loads, 1);
  installPCBGeometry(module);
  assert.throws(() => parseOwnedSExpr(spaced + '(a (x))', MAX_NATIVE_PCB_BYTES, 3), /object count/);
  assert.equal(Object.isFrozen(parseOwnedSExpr(spaced + '(a (x))')[1]), true);
  for (const owned of [false, true]) {
    assert.deepEqual(
      sources.map((text) => treeDigest(text, owned)),
      trees,
    );
  }
});
