import { isDeepStrictEqual } from 'node:util';
import { shareCatalogRead } from './online-fetch.mjs';

// A scan can validate more than a page while the user inspects one part.
// Both maps point at the same private records. A selection does not renew
// their lifetime. Adapters only publish clones of the validated drawings.
export function createDrawingCache(lifetime) {
  const recent = new Map();
  const viewed = new Map();

  function record(id) {
    const saved = recent.get(id) ?? viewed.get(id);
    if (!saved || saved.expires > Date.now()) return saved;
    recent.delete(id);
    viewed.delete(id);
  }

  return {
    get: (id) => record(id)?.value,
    set(id, value) {
      const saved = { value, expires: Date.now() + lifetime };
      recent.delete(id);
      recent.set(id, saved);
      if (recent.size > 16) recent.delete(recent.keys().next().value);
      if (viewed.has(id)) viewed.set(id, saved);
    },
    retain(id) {
      const saved = record(id);
      if (!saved) return;
      viewed.delete(id);
      viewed.set(id, saved);
      if (viewed.size > 4) viewed.delete(viewed.keys().next().value);
    },
    clear() {
      recent.clear();
      viewed.clear();
    },
  };
}

// Keep the checked descriptor private to its adapter. Replacing the drawing
// or the provider's separate STEP record must also replace its preview key.
export function createModelKey() {
  const keys = new WeakMap();
  return (checked, requested, source = checked) => {
    if (!checked || !isDeepStrictEqual(checked, requested)) return;
    let saved = keys.get(checked);
    if (!saved || saved.source !== source) {
      saved = { source, key: Symbol() };
      keys.set(checked, saved);
    }
    return saved.key;
  };
}

export function createModelPreviewCache() {
  const pending = new Map();
  const responses = new Map();
  return {
    async read(currentKey, signal, render, onProgress) {
      signal.throwIfAborted();
      const key = currentKey();
      if (!key) return render(signal, onProgress);
      const saved = responses.get(key);
      if (saved) {
        responses.delete(key);
        responses.set(key, saved);
        return Buffer.from(saved);
      }
      const joined = pending.has(key);
      const body = await shareCatalogRead(pending, key, signal, render, onProgress);
      signal.throwIfAborted();
      // Avoid copying a large, uncacheable worker response for a single caller.
      if (body.byteLength > 4 * 1024 * 1024 || currentKey() !== key)
        return joined ? Buffer.from(body) : body;
      responses.set(key, body);
      if (responses.size > 4) responses.delete(responses.keys().next().value);
      return Buffer.from(body);
    },
    clear() {
      responses.clear();
    },
  };
}
