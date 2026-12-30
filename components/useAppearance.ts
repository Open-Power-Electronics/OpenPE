'use client';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '@/lib/bridge';
import {
  activeProfile,
  appearanceKey,
  appearanceVariables,
  defaultAppearance,
  defaultLayoutPreferences,
  layoutPreferencesKey,
  parseAppearance,
  validateLayoutPreferences,
  type Appearance,
} from '@/lib/appearance';

function useLayoutPreferences() {
  const [enabled, setEnabled] = useState<boolean>(defaultLayoutPreferences.placementSuggestions);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const raw = window.openpe
          ? await (await api('layout-preferences')).text()
          : localStorage.getItem(layoutPreferencesKey);
        if (!cancelled && raw !== null)
          setEnabled(validateLayoutPreferences(JSON.parse(raw)).placementSuggestions);
      } catch {
        if (!cancelled) setError('Could not load layout preferences.');
      } finally {
        if (!cancelled) setBusy(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);
  const update = useCallback(async (placementSuggestions: boolean) => {
    setBusy(true);
    try {
      const body = JSON.stringify({ placementSuggestions });
      if (window.openpe) await api('layout-preferences', { method: 'POST', body });
      else localStorage.setItem(layoutPreferencesKey, body);
      setEnabled(placementSuggestions);
      setError('');
    } catch {
      setError('Could not save layout preferences. Try again.');
    } finally {
      setBusy(false);
    }
  }, []);
  return useMemo(() => ({ enabled, busy, error, update }), [enabled, busy, error, update]);
}

export function useAppearance() {
  const layoutPreferences = useLayoutPreferences();
  const [appearance, setAppearance] = useState<Appearance>(defaultAppearance);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState('');
  const saves = useRef(Promise.resolve());
  const revision = useRef(0);
  const appliedVariables = useRef<string[]>([]);
  const [resolvedTheme, setResolvedTheme] = useState<'light' | 'dark'>('light');
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const raw = window.openpe
          ? await (await api('appearance')).text()
          : localStorage.getItem(appearanceKey);
        if (!cancelled) setAppearance(parseAppearance(raw));
      } catch {
        if (!cancelled)
          setError('Could not load appearance settings. Choose your preferences again.');
      } finally {
        if (!cancelled) setReady(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);
  useEffect(() => {
    if (!ready) return;
    const system = window.matchMedia('(prefers-color-scheme: dark)');
    const apply = () => {
      const root = document.documentElement;
      const mode =
        appearance.theme === 'system' ? (system.matches ? 'dark' : 'light') : appearance.theme;
      root.dataset.theme = mode;
      setResolvedTheme(mode);
      root.dataset.textSize = appearance.textSize;
      root.dataset.motion = appearance.motion;
      root.dataset.sourceWhitespace = appearance.sourceWhitespace;
      root.dataset.translucentSidebar = String(appearance.translucentSidebar);
      root.dataset.fullWidth = String(appearance.fullWidth);
      root.dataset.smartPunctuation = String(appearance.smartPunctuation);
      root.dataset.uiStyle = activeProfile(appearance, mode).uiStyle;
      for (const key of appliedVariables.current) root.style.removeProperty(key);
      const variables = appearanceVariables(appearance, mode);
      for (const [key, value] of Object.entries(variables)) root.style.setProperty(key, value);
      appliedVariables.current = Object.keys(variables);
    };
    apply();
    system.addEventListener('change', apply);
    return () => system.removeEventListener('change', apply);
  }, [appearance, ready]);
  const update = useCallback((next: Appearance) => {
    setAppearance(next);
    const currentRevision = ++revision.current;
    saves.current = saves.current.then(async () => {
      try {
        if (window.openpe) await api('appearance', { method: 'POST', body: JSON.stringify(next) });
        else localStorage.setItem(appearanceKey, JSON.stringify(next));
        if (currentRevision === revision.current) setError('');
      } catch {
        if (currentRevision === revision.current)
          setError('Appearance changed for this session, but could not be saved. Try again.');
      }
    });
  }, []);
  return useMemo(
    () => ({ appearance, update, error, ready, resolvedTheme, layoutPreferences }),
    [appearance, update, error, ready, resolvedTheme, layoutPreferences],
  );
}
