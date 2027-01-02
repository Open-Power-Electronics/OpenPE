import { utf8ByteLength } from '../../api/utf8-byte-limit';
import { parseNativeSExpr, syntaxErrors } from '../kernel/kicad';
import { isOwnedProjectNode, recordOwnedProjectNode } from '../project/ownership.mjs';
import {
  MAX_NATIVE_PCB_BYTES,
  MAX_NATIVE_PCB_NODES,
  MAX_PROJECT_BYTES,
  MAX_PROJECT_NODES,
} from '../project/size-limits';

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

// Wide native roots are queried repeatedly by validation and projection.
// Keep small records and large, single-purpose coordinate lists unindexed.
const rootChildren = new WeakMap<SExpr, Map<string, SExpr[]>>();
function indexedRoot(n: SExpr) {
  const cached = rootChildren.get(n);
  if (cached) return cached;
  if (!isOwnedProjectNode(n) || (n[0] !== 'kicad_sch' && n[0] !== 'kicad_pcb')) return;
  const groups = new Map<string, SExpr[]>();
  for (const item of n) {
    if (!Array.isArray(item) || typeof item[0] !== 'string') continue;
    const group = groups.get(item[0]);
    if (group) group.push(item);
    else groups.set(item[0], [item]);
  }
  rootChildren.set(n, groups);
  return groups;
}

export function children(n: SExpr, name: string): SExpr[] {
  if (!Array.isArray(n)) throw new TypeError('Expected an S-expression list.');
  if (n.length >= 128) {
    const groups = indexedRoot(n);
    if (groups) return groups.get(name)?.slice() ?? [];
  }
  const result: SExpr[] = [];
  for (let i = 0; i < n.length; i++) {
    const node = n[i];
    if (Array.isArray(node) && node[0] === name) result.push(node);
  }
  return result;
}
export function child(n: SExpr, name: string): SExpr | undefined {
  if (!Array.isArray(n)) throw new TypeError('Expected an S-expression list.');
  if (n.length >= 128) {
    const groups = indexedRoot(n);
    if (groups) return groups.get(name)?.[0];
  }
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
  return parseSExprValue(source, maxLength, undefined, maxNodes);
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
  return parseSExprValue(source, maxLength, sealList, maxNodes);
}
function sealList(list: SExpr) {
  Object.freeze(list);
  recordOwnedProjectNode(list);
}

/** Generated records are reused whole unless a native metadata merge changes
 * them. Freeze every list on close, but register just the record up front. */
export function parsePCBChunk(source: string): SExpr {
  if (typeof source !== 'string') throw new Error('Expected primitive S-expression text.');
  const tree = parseSExprValue(source, MAX_NATIVE_PCB_BYTES, Object.freeze, MAX_NATIVE_PCB_NODES);
  recordOwnedProjectNode(tree);
  return tree;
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
  seal: ((list: SExpr) => void) | undefined,
  maxNodes?: number,
): SExpr {
  if (source.length > maxLength)
    throw new Error(
      maxLength === MAX_NATIVE_PCB_BYTES
        ? 'Native PCB files over 20 MB are not supported.'
        : 'Files over 8 MB are not supported in this preview.',
    );
  const parsed = parseNativeSExpr(source, maxNodes, seal);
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
    if ((seal && depth > 80) || (maxNodes !== undefined && ++nodes > maxNodes))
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
    if (seal) seal(list);
    return list;
  }
  const root = read(0, next());
  if (next() !== undefined) throw new Error(syntaxErrors.trailing);
  return root;
}

type Rendered = { depth: number; source: string; payload?: string; textBytes?: number };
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

type TextMeasure = { bytes: number; valid: boolean };
const textBytes = (text: string) => (text.includes('\0') ? undefined : utf8ByteLength(text));
function measureText(total: TextMeasure, text: string, entry?: Rendered) {
  const bytes = entry ? (entry.textBytes ??= textBytes(text)) : textBytes(text);
  if (bytes === undefined) total.valid = false;
  else total.bytes += bytes;
}

/** Measure the exact writer fragments including the final newline. ASCII
 * delimiters separate atoms and lists, so a surrogate pair cannot straddle
 * fragments. A NUL leaves the ordinary file validator to report the error. */
export function renderNativeSExpr(root: SExpr) {
  const total = { bytes: 1, valid: true };
  const body = formatSExpr(root, 0, true, total);
  return { body, textBytes: total.valid ? total.bytes : undefined };
}

function formatSExpr(n: SExpr, depth: number, reusable: boolean, total?: TextMeasure): string {
  // Filled contours can contain hundreds of thousands of these leaves.
  // Keep the original atoms, including any native precision and spelling.
  if (n.length === 3 && n[0] === 'xy' && typeof n[1] === 'string' && typeof n[2] === 'string') {
    const point = `(xy ${n[1]} ${n[2]})`;
    if (total) measureText(total, point);
    return point;
  }
  if (reusable && isOwnedProjectNode(n)) {
    const entry = rendered(n, depth);
    if (total) measureText(total, entry.source, entry);
    return entry.source;
  }
  if (total) total.bytes += 2;
  let s = '(';
  let prefix = '';
  for (let i = 0; i < n.length; i++) {
    const v = n[i];
    if (Array.isArray(v)) {
      prefix ||= '\n' + '  '.repeat(depth + 1);
      if (total) total.bytes += prefix.length;
      s += prefix + formatSExpr(v, depth + 1, reusable, total);
    } else {
      const atom = i ? ' ' + v : v;
      if (total) measureText(total, atom);
      s += atom;
    }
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
  for (const value of node) {
    if (!Array.isArray(value)) continue;
    if (isOwnedProjectNode(value)) {
      const entry = rendered(value, depth + 1);
      entry.payload ??= jsonTextPayload(entry.source);
      entry.textBytes ??= textBytes(entry.source);
    } else primeSExprJsonChildren(value, depth + 1);
  }
}
