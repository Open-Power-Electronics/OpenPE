// Install only in isolated test realms before the application instantiates
// its module. Count completed kernel calls, including calls inside a worker.
// No project data, coordinates or module bytes leave the observed realm.
export function observePCBGeometry() {
  const calls = Object.create(null);
  const proto = WebAssembly.Instance.prototype;
  const descriptor = Object.getOwnPropertyDescriptor(proto, 'exports');
  Object.defineProperty(proto, 'exports', {
    ...descriptor,
    get() {
      const original = descriptor.get.call(this);
      if (typeof original.footprint_leads !== 'function') return original;
      const seen = { ...original };
      for (const name of [
        'airwire_tree',
        'footprint_leads',
        'prepare_outline',
        'check_outline',
        'check_outline_region',
        'filter_copper',
        'join_contour',
        'sweep_crossings',
        'segment_distance',
        'sexpr_parse',
      ]) {
        const compute = original[name];
        if (typeof compute !== 'function') continue;
        seen[name] = (...args) => {
          const result = compute(...args);
          if (name.startsWith('check_outline') ? result !== 0 : result >= 0)
            calls[name] = (calls[name] ?? 0) + 1;
          return result;
        };
      }
      return seen;
    },
  });
  globalThis.__openpeGeometryCalls = calls;
  if (typeof document === 'undefined' && self.name === 'OpenPE copper transaction') {
    const send = self.postMessage.bind(self);
    self.postMessage = (data, ...args) =>
      send({ ...data, observedGeometry: { ...calls } }, ...args);
    send('OpenPE test observer ready');
  }
}
