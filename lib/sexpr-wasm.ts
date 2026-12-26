import { MAX_NATIVE_PCB_BYTES } from './project-size-limits';
import type { SExpr } from './sexpr';

type Parser = {
  memory: WebAssembly.Memory;
  sexpr_input(length: number): number;
  sexpr_parse(base: number, last: number, limit: number, owned: number): number;
  sexpr_output(): number;
};

const invalid = () => new Error('Invalid KiCad parser result.');
const pairHeader = -65_536;
const pairTags = ['xy', 'size', 'start', 'end', 'at'];
let parser: Parser | undefined;
let load: (() => WebAssembly.Module) | undefined;

// Electron supplies a fixed local module. Keep disk access and compilation
// off Home startup, and share the first instance across the host services.
export function deferSExprParser(read: () => WebAssembly.Module) {
  load = read;
}

export function installSExprParser(exports: WebAssembly.Exports) {
  const wasm = exports as Parser;
  if (
    !(wasm.memory instanceof WebAssembly.Memory) ||
    typeof wasm.sexpr_input !== 'function' ||
    typeof wasm.sexpr_parse !== 'function' ||
    typeof wasm.sexpr_output !== 'function'
  )
    throw new Error('Invalid KiCad parser module.');
  parser = wasm;
  load = undefined;
}

// Negative parse statuses are distinct from the words in a successful window.
export const syntaxErrors = {
  limit: 'Invalid OpenPE project: document nesting or object count exceeds the supported limit.',
  structure: 'Invalid S-expression structure.',
  unbalanced: 'Unbalanced schematic parentheses.',
  trailing: 'Unexpected trailing file content.',
  string: 'Invalid string.',
};
const messages = [
  syntaxErrors.limit,
  syntaxErrors.structure,
  syntaxErrors.unbalanced,
  syntaxErrors.trailing,
  syntaxErrors.string,
];

/** Rust checks the grammar and quotes before an event reaches this builder.
 * Copy only addresses into the original UTF-16 text. Each caller certifies
 * its own freshly built lists in the same realm as its immutable caches. */
export function parseNativeSExpr(
  source: string,
  maxNodes: number | undefined,
  seal?: (list: SExpr) => void,
): SExpr | undefined {
  if (source.length < 4096 || source.length > MAX_NATIVE_PCB_BYTES) return;
  if (load) {
    const module = load();
    if (WebAssembly.Module.imports(module).length) throw new Error('Invalid KiCad parser imports.');
    installSExprParser(new WebAssembly.Instance(module).exports);
  }
  const wasm = parser;
  if (!wasm) return;
  const limit =
    maxNodes === undefined || Number.isNaN(maxNodes)
      ? MAX_NATIVE_PCB_BYTES
      : Math.min(MAX_NATIVE_PCB_BYTES, Math.max(0, maxNodes));
  // An outer slot receives the one root. A spanning list grows in order;
  // lists closed in this window are allocated with their final lengths.
  const root: SExpr = [];
  const parents: SExpr[] = [];
  const positions: number[] = [];
  let list = root;
  let at = 0;
  let depth = 0;
  for (let base = 0; base < source.length;) {
    const length = Math.min(32_768, source.length - base);
    const address = wasm.sexpr_input(length);
    if (!address) throw invalid();
    const input = new Uint16Array(wasm.memory.buffer, address, length);
    for (let i = 0; i < length; i++) input[i] = source.charCodeAt(base + i);
    const count = wasm.sexpr_parse(
      base,
      Number(base + length === source.length),
      limit,
      Number(!!seal),
    );
    if (count < 0) {
      const message = messages[-count - 2];
      if (!message) throw invalid();
      throw new Error(message);
    }
    if (count > 2 * length + 2) throw invalid();
    base += length;
    const words = new Int32Array(wasm.memory.buffer, wasm.sexpr_output(), count);
    for (let i = 0; i < count;) {
      const start = words[i++];
      if (start >= 0) {
        const end = words[i++];
        if (!depth || !(end > start && end <= base)) throw invalid();
        list[at++] = source.slice(start, end);
      } else if (start <= pairHeader) {
        const tag = pairTags[pairHeader - start];
        const x = words[i++];
        const middle = words[i++];
        const end = words[i++];
        if (!tag || !depth || !(x >= 0 && x < middle && middle + 1 < end && end <= base))
          throw invalid();
        const point = [tag, source.slice(x, middle), source.slice(middle + 1, end)];
        if (seal) seal(point);
        list[at++] = point;
      } else if (start === -2) {
        if (!depth || at !== list.length) throw invalid();
        if (seal) seal(list);
        list = parents[--depth];
        at = positions[depth];
      } else {
        const size = start === -1 ? 0 : -start - 3;
        if (size > length || depth > 100) throw invalid();
        const child: SExpr = size ? new Array(size) : [];
        list[at++] = child;
        parents[depth] = list;
        positions[depth++] = at;
        list = child;
        at = 0;
      }
    }
  }
  if (depth !== 0 || root.length !== 1 || !Array.isArray(root[0])) throw invalid();
  return root[0];
}
