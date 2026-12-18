import { installPCBGeometry } from '../lib/pcb-geometry-kernel';

let prepared: Promise<void> | undefined;
let compiled: WebAssembly.Module | undefined;

// The renderer never fetches executable bytes or compiles a module. Only
// this fixed worker can compile the bundled asset. It receives no project.
export function preparePCBGeometry(): Promise<void> {
  if (typeof Worker !== 'function' || typeof WebAssembly === 'undefined' || !import.meta.url)
    return Promise.resolve();
  return (prepared ??= new Promise<void>((resolve) => {
    let compiler: Worker | undefined;
    let done = false;
    const finish = (module?: WebAssembly.Module) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      compiler?.terminate();
      if (module instanceof WebAssembly.Module) {
        try {
          installPCBGeometry(module);
          compiled = module;
        } catch {
          // A malformed module cannot replace the domain implementation.
        }
      }
      if (!compiled) console.warn('PCB geometry initialization failed. Using TypeScript geometry.');
      resolve();
    };
    const timer = setTimeout(() => finish(), 3000);
    try {
      compiler = new Worker('/pcb-geometry-worker.js', { name: 'OpenPE PCB geometry' });
      compiler.onmessage = ({ data }) => finish(data);
      compiler.onerror = (e) => {
        e.preventDefault();
        finish();
      };
      compiler.onmessageerror = () => finish();
    } catch {
      finish();
    }
  }));
}

// Closing or superseding an edit cancels only its wait. Module preparation
// has no project data and may still serve other mounted Workbenches.
export async function awaitPCBGeometry(signal: AbortSignal) {
  signal.throwIfAborted();
  if (compiled) return;
  const ready = preparePCBGeometry();
  const cancelled = Promise.withResolvers<never>();
  const abort = () => cancelled.reject(signal.reason);
  signal.addEventListener('abort', abort, { once: true });
  try {
    await Promise.race([ready, cancelled.promise]);
  } finally {
    signal.removeEventListener('abort', abort);
  }
}

// Message order guarantees installation before the first basis or plan.
// Each worker instantiates private linear memory from the compiled code.
export function configurePCBGeometry(worker: Worker) {
  try {
    if (compiled) worker.postMessage(compiled);
    return worker;
  } catch (error) {
    worker.terminate();
    throw error;
  }
}
