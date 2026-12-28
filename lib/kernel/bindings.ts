type Signatures = Record<string, readonly string[]>;
type NumericArguments<Names extends readonly string[]> = { [K in keyof Names]: number };

export type KernelExports<T extends Signatures> = { readonly memory: WebAssembly.Memory } & {
  [K in keyof T]: (...args: NumericArguments<T[K]>) => number;
};

// The host parser can instantiate the same module as the renderer and
// workers without pulling in the geometry adapters.
export function instantiateKernel(module: WebAssembly.Module) {
  if (WebAssembly.Module.imports(module).length) throw new Error('Invalid OpenPE kernel imports.');
  return new WebAssembly.Instance(module).exports;
}

// Keep each adapter's parameter list in one place. WebAssembly function
// lengths count parameters, including those unused by a particular call.
// The adapter still owns numeric ranges and validation of returned buffers.
export function bindKernel<T extends Signatures>(
  exports: WebAssembly.Exports,
  signatures: T,
): KernelExports<T> {
  if (!(exports.memory instanceof WebAssembly.Memory)) throw new Error('Invalid OpenPE kernel.');
  for (const [name, parameters] of Object.entries(signatures)) {
    const fn = exports[name];
    if (typeof fn !== 'function' || fn.length !== parameters.length)
      throw new Error('Invalid OpenPE kernel export ' + name + '.');
  }
  return exports as KernelExports<T>;
}
