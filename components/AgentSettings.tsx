'use client';
import { useEffect, useSyncExternalStore } from 'react';
import { api } from '@/lib/bridge';
import {
  agentSettingsKey,
  defaultAgentSettings,
  validateAgentSettings,
  type AgentSettings,
} from '@/lib/agent-settings';

// Shared presentation preferences, independent of mounted projects and recovery.
const initial = { settings: defaultAgentSettings, ready: false, error: '' };
let state = initial;
let loading: Promise<void> | undefined;
let loaded = false;
let saves = Promise.resolve();
let revision = 0;
const listeners = new Set<() => void>();
function publish(next: typeof state) {
  state = next;
  for (const listener of listeners) listener();
}
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};
function load() {
  loading ??= (async () => {
    try {
      const saved = window.openpe ? null : localStorage.getItem(agentSettingsKey);
      const raw = window.openpe
        ? await (await api('agent-settings')).json()
        : saved === null
          ? defaultAgentSettings
          : JSON.parse(saved);
      const settings = validateAgentSettings(raw);
      loaded = true;
      publish({ settings, ready: true, error: '' });
    } catch {
      publish({
        ...state,
        ready: true,
        error: 'Could not load Agent settings. Queue is active for this session.',
      });
    }
  })();
  return loading;
}
function update(value: AgentSettings) {
  const next = validateAgentSettings(value);
  const current = ++revision;
  publish({ ...state, settings: next });
  saves = saves.then(async () => {
    try {
      if (window.openpe)
        await api('agent-settings', { method: 'POST', body: JSON.stringify(next) });
      else localStorage.setItem(agentSettingsKey, JSON.stringify(next));
      loaded = true;
      if (current === revision) publish({ ...state, error: '' });
    } catch {
      if (current === revision)
        publish({
          ...state,
          error: 'Agent settings changed for this session, but could not be saved. Try again.',
        });
    }
  });
}
/** Saved settings that could not be read stay in place. The pin then lasts for this
 * session instead of replacing them with defaults. */
export function pinConversationList(pinned: boolean) {
  const { conversationListPinned: _pinned, ...settings } = state.settings;
  const next: AgentSettings = { ...settings, ...(pinned && { conversationListPinned: true }) };
  if (loaded) update(next);
  else publish({ ...state, settings: next });
}
export function useAgentSettings() {
  const snapshot = useSyncExternalStore(
    subscribe,
    () => state,
    () => initial,
  );
  useEffect(() => {
    void load();
  }, []);
  return { ...snapshot, update };
}

// The Settings support check can initialize an OS permission prompt.
// Wait for the explicit opt-in to reach the host before probing.
export async function agentNotificationsEnabled() {
  await saves;
  return state.settings.turnNotifications === true && !state.error;
}
