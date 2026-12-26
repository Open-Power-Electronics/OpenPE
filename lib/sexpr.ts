import { isOwnedProjectNode, recordOwnedProjectNode } from './immutable-project-ownership.mjs';
import { nativeTokens } from './sexpr-lexer';
import { MAX_NATIVE_PCB_BYTES, MAX_PROJECT_BYTES, MAX_PROJECT_NODES } from './project-size-limits';

export type SExpr = (string | SExpr)[];
const maxDepth = 100;

/** Give a native edit independent lists while retaining exact atom text. */
export function copySExpr(node: SExpr): SExpr {
  return copyList(node, 0);
}
function copyList(node: SExpr, depth: number): SExpr {
  if (depth > maxDepth || !Array.isArray(node)) throw new Error('Invalid S-expression structure.');
  const result: SExpr = new Array(node.length);
  for (let i = 0; i < node.length; i++) {
    const item = node[i];
    result[i] = typeof item === 'string' ? item : copyList(item, depth + 1);
  }
  return result;
}

// Quoted atoms retain their quotes so unknown fields can be written without loss.
export function decodeKiCadString(value: string): string {
  if (/^"[^"\\\x00-\x1f]*"$/.test(value)) return value.slice(1, -1);
  // KiCad emits literal tabs inside quoted properties and descriptions.
  const decoded: unknown = JSON.parse(
    value.includes('\t')
      ? value.replace(/\\[\s\S]|\t/g, (token) => (token === '\t' ? '\\t' : token))
      : value,
  );
  if (typeof decoded !== 'string') throw new Error('Invalid string.');
  return decoded;
}
const atom = (v: string | SExpr | undefined): string =>
  typeof v === 'string' ? (v.startsWith('"') ? decodeKiCadString(v) : v) : '';
export const quote = (v: string) => JSON.stringify(v);
// Native roots contain thousands of already frozen records. Walk their
// immediate children without allocating a callback on each field lookup.
export function children(n: SExpr, name: string): SExpr[] {
  if (!Array.isArray(n)) throw new TypeError('Expected an S-expression list.');
  const result: SExpr[] = [];
  for (let i = 0; i < n.length; i++) {
    const node = n[i];
    if (Array.isArray(node) && node[0] === name) result.push(node);
  }
  return result;
}
export function child(n: SExpr, name: string): SExpr | undefined {
  if (!Array.isArray(n)) throw new TypeError('Expected an S-expression list.');
  for (let i = 0; i < n.length; i++) {
    const node = n[i];
    if (Array.isArray(node) && node[0] === name) return node;
  }
}
export const val = (n: SExpr | undefined, i = 1) => (n ? atom(n[i]) : '');
export const num = (n: SExpr | undefined, i = 1) => Number(val(n, i) || 0);
export function parseSExpr(
  source: string,
  maxLength = MAX_PROJECT_BYTES,
  maxNodes?: number,
): SExpr {
  return parseSExprValue(source, maxLength, false, maxNodes);
}
/** Private derived syntax: every array is freshly allocated from primitive text.
 * Certify only those arrays while constructing them, without copying them a
 * second time. This establishes immutability, never semantic acceptance. */
export function parseOwnedSExpr(
  source: string,
  maxLength = MAX_PROJECT_BYTES,
  maxNodes = MAX_PROJECT_NODES,
): SExpr {
  if (typeof source !== 'string') throw new Error('Expected primitive S-expression text.');
  return parseSExprValue(source, maxLength, true, maxNodes);
}
function scriptTokens(source: string) {
  const tokens = source.match(/"(?:\\.|[^"\\])*"|[()]|[^\s()]+/g) || [];
  let index = 0;
  return () => tokens[index++];
}

function parseSExprValue(
  source: string,
  maxLength: number,
  owned: boolean,
  maxNodes?: number,
): SExpr {
  if (source.length > maxLength)
    throw new Error(
      maxLength === MAX_NATIVE_PCB_BYTES
        ? 'Native PCB files over 20 MB are not supported.'
        : 'Files over 8 MB are not supported in this preview.',
    );
  const next = nativeTokens(source) ?? scriptTokens(source);
  let nodes = 0;
  const bounded = (depth: number) => {
    if ((owned && depth > 80) || (maxNodes !== undefined && ++nodes > maxNodes))
      throw new Error(
        'Invalid OpenPE project: document nesting or object count exceeds the supported limit.',
      );
  };
  function read(depth: number, opening: string | undefined): SExpr {
    bounded(depth);
    if (depth > maxDepth || opening !== '(') throw new Error('Invalid S-expression structure.');
    const list: SExpr = [];
    for (;;) {
      const t = next();
      if (t === undefined) throw new Error('Unbalanced schematic parentheses.');
      if (t === ')') break;
      if (t === '(') list.push(read(depth + 1, t));
      else {
        bounded(depth + 1);
        if (t.startsWith('"')) {
          try {
            decodeKiCadString(t);
          } catch {
            throw new Error('Invalid string.');
          }
        }
        list.push(t);
      }
    }
    if (owned) {
      Object.freeze(list);
      recordOwnedProjectNode(list);
    }
    return list;
  }
  const root = read(0, next());
  if (next() !== undefined) throw new Error('Unexpected trailing file content.');
  return root;
}
const ownedSExprText = new WeakMap<SExpr, Map<number, string>>();
export function writeSExpr(n: SExpr, depth = 0): string {
  // Filled contours can contain hundreds of thousands of these leaves.
  // Keep the original atoms, including any native precision and spelling.
  if (n.length === 3 && n[0] === 'xy' && typeof n[1] === 'string' && typeof n[2] === 'string')
    return `(xy ${n[1]} ${n[2]})`;
  const owned = isOwnedProjectNode(n);
  const cached = owned ? ownedSExprText.get(n)?.get(depth) : undefined;
  if (cached !== undefined) return cached;
  if (!n.some(Array.isArray)) return `(${n.join(' ')})`;
  let s = '(';
  const prefix = '\n' + '  '.repeat(depth + 1);
  n.forEach((v, i) => {
    s += Array.isArray(v) ? prefix + writeSExpr(v, depth + 1) : `${i ? ' ' : ''}${v}`;
  });
  const source = s + ')';
  if (owned) {
    const variants = ownedSExprText.get(n) ?? new Map<number, string>();
    variants.set(depth, source);
    while (variants.size > 3) variants.delete(variants.keys().next().value!);
    ownedSExprText.set(n, variants);
  }
  return source;
}

const ownedSExprJsonPayload = new WeakMap<SExpr, Map<number, string>>();
const jsonTextPayload = (source: string) => JSON.stringify(source).slice(1, -1);

/** Private native assembly can encode the same merged syntax without scanning
 * every unchanged subtree again. Complete nodes end in ASCII parentheses, so
 * JSON string concatenation cannot split a Unicode surrogate pair. */
export function writeSExprJsonPayload(node: SExpr, depth = 0): string {
  if (isOwnedProjectNode(node)) {
    const cached = ownedSExprJsonPayload.get(node)?.get(depth);
    if (cached !== undefined) return cached;
    const payload = jsonTextPayload(writeSExpr(node, depth));
    const variants = ownedSExprJsonPayload.get(node) ?? new Map<number, string>();
    variants.set(depth, payload);
    while (variants.size > 3) variants.delete(variants.keys().next().value!);
    ownedSExprJsonPayload.set(node, variants);
    return payload;
  }
  if (!node.some(Array.isArray)) return jsonTextPayload(writeSExpr(node, depth));
  let payload = '(';
  const prefix = jsonTextPayload('\n' + '  '.repeat(depth + 1));
  node.forEach((value, index) => {
    payload += Array.isArray(value)
      ? prefix + writeSExprJsonPayload(value, depth + 1)
      : jsonTextPayload((index ? ' ' : '') + value);
  });
  return payload + ')';
}

/** Clean imports keep their original bytes. Warm only reusable child chunks,
 * never retain or associate a normalized whole-root JSON string with them. */
export function primeSExprJsonChildren(node: SExpr, depth = 0): void {
  for (const value of node)
    if (Array.isArray(value)) {
      if (isOwnedProjectNode(value)) writeSExprJsonPayload(value, depth + 1);
      else primeSExprJsonChildren(value, depth + 1);
    }
}
