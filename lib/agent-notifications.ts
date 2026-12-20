export type AgentTurnNotice = 'completed' | 'failed' | 'question' | 'review' | 'completed-review';

export function shouldNotifyAgentTurn(
  status: AgentTurnNotice | undefined,
  enabled: boolean,
  foreground: boolean,
  presented: boolean,
): boolean {
  return status !== undefined && enabled && !(foreground && presented);
}
