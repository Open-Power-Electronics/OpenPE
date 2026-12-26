import { isOwnedProjectNode, recordOwnedProjectNode } from './immutable-project-ownership.mjs';
import { parseNativeSExpr, syntaxErrors } from './sexpr-wasm';
import { MAX_NATIVE_PCB_BYTES, MAX_PROJECT_BYTES, MAX_PROJECT_NODES } from './project-size-limits';

export type SExpr = (string | SExpr)[];
const maxDepth = 100;

/** Give a native edit independent lists while retaining exact atom text. */
export function copySExpr(node: SExpr): SExpr {
  return copyList(node, 0);
}
function copyList(node: SExpr, depth: number): SExpr {
  if (depth > maxDepth || !Array.isArray(node)) throw new Error(syntaxErrors.structure);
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
  if (typeof decoded !== 'string') throw new Error(syntaxErrors.string);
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
function sealList(list: SExpr) {
  Object.freeze(list);
  recordOwnedProjectNode(list);
}

const leftParen = 40;
const rightParen = 41;
const doubleQuote = 34;
const backslash = 92;

function separator(code: number): boolean {
  return (
    code === 32 ||
    (code >= 9 && code <= 13) ||
    (code >= 0xa0 && /\s/.test(String.fromCharCode(code)))
  );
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
  const parsed = parseNativeSExpr(source, maxNodes, owned ? sealList : undefined);
  if (parsed) return parsed;
  // Read only the next atom. Repeated regex alternatives can exhaust the
  // engine's stack on a single quoted value within the native PCB limit.
  let cursor = 0;
  function next(): string | undefined {
    let pos = cursor;
    while (pos < source.length && separator(source.charCodeAt(pos))) pos++;
    if (pos >= source.length) return;
    const start = pos;
    const first = source.charCodeAt(pos++);
    if (first === doubleQuote) {
      // Check escapes in read() after charging this atom to the node budget.
      while (pos < source.length) {
        const code = source.charCodeAt(pos++);
        if (code === doubleQuote) break;
        if (code === backslash) pos++;
      }
    } else if (first !== leftParen && first !== rightParen) {
      while (pos < source.length) {
        const code = source.charCodeAt(pos);
        if (code === leftParen || code === rightParen || separator(code)) break;
        pos++;
      }
    }
    cursor = pos;
    return source.slice(start, pos);
  }
  let nodes = 0;
  const bounded = (depth: number) => {
    if ((owned && depth > 80) || (maxNodes !== undefined && ++nodes > maxNodes))
      throw new Error(syntaxErrors.limit);
  };
  function read(depth: number, opening: string | undefined): SExpr {
    bounded(depth);
    if (depth > maxDepth || opening !== '(') throw new Error(syntaxErrors.structure);
    const list: SExpr = [];
    for (;;) {
      const t = next();
      if (t === undefined) throw new Error(syntaxErrors.unbalanced);
      if (t === ')') break;
      if (t === '(') list.push(read(depth + 1, t));
      else {
        bounded(depth + 1);
        if (t.startsWith('"')) {
          try {
            decodeKiCadString(t);
          } catch {
            throw new Error(syntaxErrors.string);
          }
        }
        list.push(t);
      }
    }
    if (owned) sealList(list);
    return list;
  }
  const root = read(0, next());
  if (next() !== undefined) throw new Error(syntaxErrors.trailing);
  return root;
}

type Rendered = { depth: number; source: string; payload?: string };
const ownedText = new WeakMap<SExpr, Rendered[]>();

// Stop caching at the first owned record in each branch. The enclosing
// string already contains the output of its nested lists.
function rendered(node: SExpr, depth: number): Rendered {
  const variants = ownedText.get(node);
  const cached = variants?.find((item) => item.depth === depth);
  if (cached) return cached;
  const entry = { depth, source: formatSExpr(node, depth, false) };
  if (variants) {
    if (variants.length === 3) variants.shift();
    variants.push(entry);
  } else ownedText.set(node, [entry]);
  return entry;
}

export function writeSExpr(n: SExpr, depth = 0): string {
  return formatSExpr(n, depth, true);
}

function formatSExpr(n: SExpr, depth: number, reusable: boolean): string {
  // Filled contours can contain hundreds of thousands of these leaves.
  // Keep the original atoms, including any native precision and spelling.
  if (n.length === 3 && n[0] === 'xy' && typeof n[1] === 'string' && typeof n[2] === 'string')
    return `(xy ${n[1]} ${n[2]})`;
  if (reusable && isOwnedProjectNode(n)) return rendered(n, depth).source;
  let s = '(';
  let prefix = '';
  for (let i = 0; i < n.length; i++) {
    const v = n[i];
    if (Array.isArray(v)) {
      prefix ||= '\n' + '  '.repeat(depth + 1);
      s += prefix + formatSExpr(v, depth + 1, reusable);
    } else s += i ? ' ' + v : v;
  }
  return s + ')';
}

const jsonTextPayload = (source: string) => JSON.stringify(source).slice(1, -1);

/** Private native assembly can encode the same merged syntax without scanning
 * every unchanged subtree again. Complete nodes end in ASCII parentheses, so
 * JSON string concatenation cannot split a Unicode surrogate pair. */
export function writeSExprJsonPayload(node: SExpr, depth = 0): string {
  if (isOwnedProjectNode(node)) {
    const entry = rendered(node, depth);
    return (entry.payload ??= jsonTextPayload(entry.source));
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
