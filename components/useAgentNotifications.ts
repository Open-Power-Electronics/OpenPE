import { createContext, useContext, useEffect, useLayoutEffect, useRef } from 'react';
import { shouldNotifyAgentTurn, type AgentTurnNotice } from '@/lib/agent-notifications';
import type { AgentNotificationStatus } from '@/lib/bridge';
import { agentNotificationsEnabled } from './AgentSettings';

export const PrepareAgentNotification = createContext<
  ((sessionId: string, turn: string) => Promise<boolean>) | null
>(null);

export async function agentNotificationStatus(): Promise<AgentNotificationStatus> {
  if (!window.openpe) return 'unsupported';
  if (window.Notification?.permission === 'denied') return 'denied';
  if (!(await agentNotificationsEnabled())) return 'unknown';
  return window.openpe.agentNotificationStatus();
}

export function useAgentNotifications(
  sessionId: string,
  enabled: boolean,
  presented: boolean,
  turn: string | undefined,
  status: AgentTurnNotice | undefined,
) {
  const prepare = useContext(PrepareAgentNotification);
  const current = useRef<{ turn: string; status?: AgentTurnNotice; sent: boolean } | null>(null);
  const generation = useRef(0);
  useLayoutEffect(() => {
    // Disable, unmount and returning to this conversation revoke pending work,
    // even if the user leaves again before the native call can run.
    const revoke = () => {
      generation.current++;
    };
    if (!enabled) revoke();
    const bridge = window.openpe;
    if (!enabled || !presented || !bridge) return;
    if (document.hasFocus()) revoke();
    window.addEventListener('focus', revoke);
    void bridge.setPresentedAgentSession(sessionId).catch(() => {});
    return () => {
      window.removeEventListener('focus', revoke);
      void bridge.setPresentedAgentSession(null).catch(() => {});
    };
  }, [enabled, presented, sessionId]);
  useLayoutEffect(
    () => () => {
      generation.current++;
    },
    [],
  );

  useEffect(() => {
    if (!turn) return;
    if (current.current?.turn !== turn) current.current = { turn, sent: false };
    const entry = current.current;
    if (entry.sent || entry.status === status) return;
    // Record the transition even while disabled or visible. Changing settings
    // or hiding the conversation must not replay an old outcome.
    entry.status = status;
    const bridge = window.openpe;
    const origin = generation.current;
    const eligible = () =>
      origin === generation.current &&
      !entry.sent &&
      entry.status === status &&
      shouldNotifyAgentTurn(status, enabled, document.hasFocus(), presented);
    if (!bridge || !prepare || !status || !eligible()) return;

    const deliver = async () => {
      // Workbench publishes the session and its title in the parent effect.
      // Queue this snapshot in the same tick. A separate status round trip
      // could let the next reply finish before Electron sees this one.
      await Promise.resolve();
      if (!eligible() || window.Notification?.permission === 'denied') return;
      if (!(await prepare(sessionId, turn)) || !eligible()) return;
      entry.sent = true;
      await bridge.notifyAgentTurn(sessionId, status);
    };
    // A notification failure must never change the turn or a queued follow-up.
    void deliver().catch(() => {});
  }, [turn, status, enabled, presented, prepare, sessionId]);
}
