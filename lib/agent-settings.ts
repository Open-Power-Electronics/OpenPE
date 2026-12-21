export type FollowUpMode = 'queue' | 'steer';
export type AgentSettings = { followUpMode: FollowUpMode; turnNotifications?: true };
export const defaultAgentSettings: AgentSettings = { followUpMode: 'queue' };
export const agentSettingsKey = 'openpe.agent-settings.v1';

export function validateAgentSettings(value: unknown): AgentSettings {
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    Object.keys(value).some((key) => key !== 'followUpMode' && key !== 'turnNotifications') ||
    (Object.hasOwn(value, 'turnNotifications') &&
      (value as AgentSettings).turnNotifications !== true) ||
    !Object.hasOwn(value, 'followUpMode') ||
    !['queue', 'steer'].includes((value as AgentSettings).followUpMode)
  )
    throw new Error('Invalid Agent settings.');
  return {
    followUpMode: (value as AgentSettings).followUpMode,
    ...(Object.hasOwn(value, 'turnNotifications') && { turnNotifications: true }),
  };
}
