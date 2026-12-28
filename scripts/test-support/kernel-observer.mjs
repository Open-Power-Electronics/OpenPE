// Install only in isolated test realms before the application instantiates
// its module. Count completed kernel calls, including calls inside a worker.
// No project data, coordinates or module bytes leave the observed realm.
export function observeOpenPEKernel(entries) {
  const calls = Object.create(null);
  const completed = (name, result) => {
    if (name.startsWith('layout_check_outline')) return result !== 0;
    if (name === 'layout_triangulate' || name === 'assembly_surface') return result > 0;
    return result >= 0;
  };
  const proto = WebAssembly.Instance.prototype;
  const descriptor = Object.getOwnPropertyDescriptor(proto, 'exports');
  Object.defineProperty(proto, 'exports', {
    ...descriptor,
    get() {
      const original = descriptor.get.call(this);
      if (typeof original.layout_footprint_leads !== 'function') return original;
      const seen = { ...original };
      for (const name of entries ?? [
        'layout_airwire_tree',
        'layout_footprint_leads',
        'layout_prepare_outline',
        'layout_check_outline',
        'layout_check_outline_region',
        'layout_filter_copper',
        'layout_join_contour',
        'layout_sweep_crossings',
        'layout_triangulate',
        'layout_prepare_clip_ring',
        'layout_clip_point',
        'layout_segment_distance',
        'kicad_sexpr_parse',
        'schematic_contacts',
        'assembly_tree',
        'assembly_surface',
      ]) {
        const compute = original[name];
        if (typeof compute !== 'function') continue;
        seen[name] = (...args) => {
          const result = compute(...args);
          if (completed(name, result)) calls[name] = (calls[name] ?? 0) + 1;
          return result;
        };
        // Wrapping a function in a rest parameter would hide its Wasm arity.
        Object.defineProperty(seen[name], 'length', { value: compute.length });
      }
      return seen;
    },
  });
  globalThis.__openpeKernelCalls = calls;
  if (typeof document === 'undefined' && globalThis.self?.name === 'OpenPE copper transaction') {
    const send = self.postMessage.bind(self);
    self.postMessage = (data, ...args) => send({ ...data, observedKernel: { ...calls } }, ...args);
    send('OpenPE test observer ready');
  }
}
