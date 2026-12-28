// This dedicated worker compiles only the bundled, import-free OpenPE kernel.
// It accepts no messages, project data or caller-selected URLs.
async function compileOpenPEKernel() {
  const response = await fetch('/openpe-kernel.wasm', { redirect: 'error', mode: 'same-origin' });
  if (!response.ok || response.headers.get('content-type')?.split(';')[0] !== 'application/wasm')
    throw new Error('The bundled OpenPE kernel is missing.');
  const module = await WebAssembly.compileStreaming(response);
  if (WebAssembly.Module.imports(module).length)
    throw new Error('Unexpected OpenPE kernel imports.');
  self.postMessage(module);
}

compileOpenPEKernel().catch(() => self.postMessage(null));
