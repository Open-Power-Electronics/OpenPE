import { createAssemblyKernel } from './assembly';
import { instantiateKernel } from './bindings';
import { installSExprParser } from './kicad';
import { createLayoutKernel } from './layout';
import { createSchematicKernel } from './schematic';

export let schematicKernel: ReturnType<typeof createSchematicKernel> | undefined;
export let layoutKernel: ReturnType<typeof createLayoutKernel> | undefined;
export let assemblyKernel: ReturnType<typeof createAssemblyKernel> | undefined;

// Share compiled code across workers, never mutable linear memory. Validate
// every adapter before publishing a replacement in this realm.
export function installOpenPEKernel(module: WebAssembly.Module) {
  const exports = instantiateKernel(module);
  const schematic = createSchematicKernel(exports);
  const layout = createLayoutKernel(exports);
  const assembly = createAssemblyKernel(exports);
  installSExprParser(exports);
  schematicKernel = schematic;
  layoutKernel = layout;
  assemblyKernel = assembly;
}
