import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { homeExampleCatalog } from '../lib/home-examples';
import { installPCBGeometry } from '../lib/pcb-geometry-kernel';
import { MAX_NATIVE_PCB_BYTES, MAX_NATIVE_PCB_NODES } from '../lib/project-size-limits';
import { parseOwnedSExpr, parseSExpr } from '../lib/sexpr';
import { nativeTokens } from '../lib/sexpr-lexer';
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
    '('.repeat(81) + 'x' + ')'.repeat(81),
    '('.repeat(102) + ')'.repeat(102),
  ].map((text) => ' '.repeat(4096) + text);
  for (const atom of ['\\\\"', '\\" )"', '🔌"', '\\\r"', '\\', '\\q"']) {
    cases.push('("' + 'x'.repeat(32765) + atom + ')');
  }
  cases.push('(' + 'x'.repeat(65538) + ')', ' '.repeat(98304) + '(ok)');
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

test('streamed Rust lexer preserves native spelling, tree ownership and parser errors', () => {
  const cases = inputs();
  const sources = corpus();
  assert.equal(sources.length, 246);
  assert.equal(nativeTokens(cases[0]), undefined);
  const expected = cases.map(outcomes);
  const trees = sources.map((text) => treeDigest(text, false));

  installPCBGeometry(
    new WebAssembly.Module(Uint8Array.from(readFileSync('public/pcb-geometry.wasm'))),
  );
  assert.equal(nativeTokens('(small)'), undefined);
  assert.equal(typeof nativeTokens(cases[0]), 'function');
  assert.throws(() => parseSExpr(cases[0], 1024), /Files over 8 MB/);
  assert.deepEqual(cases.map(outcomes), expected);
  for (const owned of [false, true]) {
    assert.deepEqual(
      sources.map((text) => treeDigest(text, owned)),
      trees,
    );
  }
});
