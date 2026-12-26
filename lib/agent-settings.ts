export type FollowUpMode = 'queue' | 'steer';
export type AgentSettings = {
  followUpMode: FollowUpMode;
  turnNotifications?: true;
  conversationListPinned?: true;
};
export const defaultAgentSettings: AgentSettings = { followUpMode: 'queue' };
export const agentSettingsKey = 'openpe.agent-settings.v1';

export function validateAgentSettings(value: unknown): AgentSettings {
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    Object.entries(value).some(
      ([key, flag]) =>
        key !== 'followUpMode' &&
        !(['turnNotifications', 'conversationListPinned'].includes(key) && flag === true),
    ) ||
    !Object.hasOwn(value, 'followUpMode') ||
    !['queue', 'steer'].includes((value as AgentSettings).followUpMode)
  )
    throw new Error('Invalid Agent settings.');
  const { followUpMode, turnNotifications, conversationListPinned } = value as AgentSettings;
  return {
    followUpMode,
    ...(turnNotifications && { turnNotifications }),
    ...(conversationListPinned && { conversationListPinned }),
  };
}
