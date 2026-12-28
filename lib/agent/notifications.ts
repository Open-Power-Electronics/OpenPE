import type { DocumentState } from '../workspace-state';

export type AgentTurnNotice = 'completed' | 'failed' | 'question' | 'review' | 'completed-review';

export function shouldNotifyAgentTurn(
  status: AgentTurnNotice | undefined,
  enabled: boolean,
  foreground: boolean,
  presented: boolean,
): boolean {
  return status !== undefined && enabled && !(foreground && presented);
}

export function notificationProjectId(
  documents: readonly { state: Pick<DocumentState, 'id' | 'sessions'> }[],
  sessionId: string,
) {
  return documents.find(({ state }) =>
    state.sessions.some((session) => session.id === sessionId && !session.archived),
  )?.state.id;
}
