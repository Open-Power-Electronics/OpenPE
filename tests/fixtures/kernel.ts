import { readFileSync } from 'node:fs';

// Compile once per isolated test file. Installing the module is explicit so
// that the same test can first exercise the TypeScript implementation.
export function readKernelBytes() {
  return readFileSync('public/openpe-kernel.wasm');
}

export const kernel = new WebAssembly.Module(Uint8Array.from(readKernelBytes()));
