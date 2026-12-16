'use client';

import { useMemo, useSyncExternalStore } from 'react';
import {
  defaultRenderSettings,
  isModelRenderSettings,
  type ModelRenderSettings,
} from '@/lib/model-render-settings';

const key = 'openpe.model-render-settings';
const change = 'openpe:model-render-settings';

function read() {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return undefined;
  }
}

function subscribe(notify: () => void) {
  window.addEventListener(change, notify);
  window.addEventListener('storage', notify);
  return () => {
    window.removeEventListener(change, notify);
    window.removeEventListener('storage', notify);
  };
}

export function useModelRenderSettings() {
  const raw = useSyncExternalStore(subscribe, read, () => null);
  return useMemo(() => {
    if (raw === null) return defaultRenderSettings;
    if (raw === undefined) return null;
    try {
      const settings: unknown = JSON.parse(raw);
      return isModelRenderSettings(settings) ? Object.freeze(settings) : null;
    } catch {
      return null;
    }
  }, [raw]);
}

export function saveModelRenderSettings(settings: ModelRenderSettings) {
  if (!isModelRenderSettings(settings)) throw new Error('Invalid Render settings.');
  const encoded = JSON.stringify(settings);
  if (encoded === read()) return;
  window.localStorage.setItem(key, encoded);
  window.dispatchEvent(new Event(change));
}
