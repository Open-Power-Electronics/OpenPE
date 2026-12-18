// This dedicated worker compiles only the bundled, import-free PCB module.
// It accepts no messages, board data or caller-selected URLs.
async function compilePCBGeometry() {
  const response = await fetch('/pcb-geometry.wasm', { redirect: 'error', mode: 'same-origin' });
  if (!response.ok || response.headers.get('content-type')?.split(';')[0] !== 'application/wasm')
    throw new Error('The bundled PCB geometry module is missing.');
  const module = await WebAssembly.compileStreaming(response);
  if (WebAssembly.Module.imports(module).length)
    throw new Error('Unexpected PCB geometry imports.');
  self.postMessage(module);
}

compilePCBGeometry().catch(() => self.postMessage(null));
