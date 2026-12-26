import { MAX_NATIVE_PCB_BYTES } from './project-size-limits';

export type SExprLexer = {
  memory: WebAssembly.Memory;
  sexpr_input(length: number): number;
  sexpr_scan(base: number, last: number): number;
  sexpr_output(): number;
};

let lexer: SExprLexer | undefined;

export function installSExprLexer(kernel: SExprLexer) {
  lexer = kernel;
}

// A synchronous parse owns this realm's scratch space until it returns.
// Rust emits parentheses and UTF-16 ranges, never re-encoded atom text.
export function nativeTokens(source: string) {
  const wasm = lexer;
  if (!wasm || source.length < 4096 || source.length > MAX_NATIVE_PCB_BYTES) return;
  let base = 0;
  let cursor = 0;
  let words = new Int32Array(0);
  return function next(): string | undefined {
    while (cursor === words.length) {
      if (base === source.length) return;
      const length = Math.min(32_768, source.length - base);
      const address = wasm.sexpr_input(length);
      if (!address) throw new Error('Invalid KiCad lexer input.');
      const input = new Uint16Array(wasm.memory.buffer, address, length);
      for (let i = 0; i < length; i++) input[i] = source.charCodeAt(base + i);
      const count = wasm.sexpr_scan(base, Number(base + length === source.length));
      if (count < 0 || count > 2 * length + 2) throw new Error('Invalid KiCad lexer output.');
      base += length;
      const output = wasm.sexpr_output();
      words = new Int32Array(wasm.memory.buffer, output, count);
      cursor = 0;
    }
    const start = words[cursor++];
    if (start === -1) return '(';
    if (start === -2) return ')';
    const end = words[cursor++];
    if (!(start >= 0 && end > start && end <= base)) throw new Error('Invalid KiCad atom range.');
    return source.slice(start, end);
  };
}
