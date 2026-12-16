import { useMemo, useSyncExternalStore } from 'react';
import {
  defaultModelTransparency,
  isModelTransparency,
  type ModelTransparency,
} from '@/lib/model-transparency';

const key = 'openpe.model-transparency';
const change = 'openpe:model-transparency';

function subscribe(notify: () => void) {
  window.addEventListener(change, notify);
  window.addEventListener('storage', notify);
  return () => {
    window.removeEventListener(change, notify);
    window.removeEventListener('storage', notify);
  };
}

function read() {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function useModelTransparency(): ModelTransparency {
  const source = useSyncExternalStore(subscribe, read, () => null);
  return useMemo(() => {
    try {
      const value: unknown = source && JSON.parse(source);
      if (isModelTransparency(value)) return value;
    } catch {
      // Preserve malformed storage until the user explicitly changes a slider.
    }
    return defaultModelTransparency;
  }, [source]);
}

export function saveModelTransparency(value: ModelTransparency) {
  if (!isModelTransparency(value)) throw new Error('Invalid highlight transparency.');
  window.localStorage.setItem(key, JSON.stringify(value));
  window.dispatchEvent(new Event(change));
}
