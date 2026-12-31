/** Supported Agent identities, independent of local installation and authentication. */
export const agentProviders = [
  {
    id: 'codex',
    name: 'Codex',
    settingsName: 'Codex CLI',
  },
  {
    id: 'claude',
    name: 'Claude Code',
    settingsName: 'Claude Code',
  },
  {
    id: 'deepseek',
    name: 'DeepSeek Harness',
    settingsName: 'DeepSeek Harness',
  },
  {
    id: 'pi',
    name: 'Pi',
    settingsName: 'Pi',
  },
  {
    id: 'antigravity',
    name: 'Antigravity',
    settingsName: 'Antigravity CLI',
  },
] as const;

type AgentProviderId = (typeof agentProviders)[number]['id'];
export const agentProviderIds = agentProviders.map(({ id }) => id);
export const agentModelLimit = 4096;
export const pluginProviders = agentProviders.filter((provider) => provider.id !== 'antigravity');
export const pluginProviderIds = pluginProviders.map(({ id }) => id);
export function isPluginProvider(value: unknown): value is (typeof pluginProviderIds)[number] {
  return pluginProviderIds.some((id) => id === value);
}
export const mutablePluginProviders = ['codex', 'claude'] as const;

export function canManageProviderPlugins(
  provider: unknown,
): provider is (typeof mutablePluginProviders)[number] {
  return mutablePluginProviders.some((id) => id === provider);
}

/** Native protocol values; providers do not share an off/none alias. */
export const reasoningEfforts = [
  'none',
  'off',
  'minimal',
  'low',
  'medium',
  'high',
  'xhigh',
  'max',
  'ultra',
] as const;
export type ReasoningEffort = (typeof reasoningEfforts)[number];

export function defaultReasoningEffort(provider: string): ReasoningEffort {
  return provider === 'pi' ? 'high' : 'medium';
}

export const providerReasoningEfforts: Record<AgentProviderId, readonly ReasoningEffort[]> = {
  codex: ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra'],
  claude: ['low', 'medium', 'high', 'xhigh', 'max'],
  deepseek: [],
  pi: ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'],
  antigravity: ['none', 'low', 'medium', 'high', 'xhigh', 'max'],
};

export function isReasoningEffort(value: unknown): value is ReasoningEffort {
  return typeof value === 'string' && reasoningEfforts.some((effort) => effort === value);
}

export function isProviderReasoningEffort(
  provider: unknown,
  value: unknown,
): value is ReasoningEffort {
  return (
    isAgentProvider(provider) &&
    isReasoningEffort(value) &&
    providerReasoningEfforts[provider].includes(value)
  );
}

export function isAgentProvider(value: unknown): value is AgentProviderId {
  return agentProviders.some(({ id }) => id === value);
}

export function validModelId(value: unknown): value is string {
  return typeof value === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9._:/@\[\]-]{0,199}$/.test(value);
}

export function validAgentModelId(provider: string, value: unknown): value is string {
  // ACP select values are opaque and travel only in JSON, never CLI arguments.
  if (provider === 'deepseek' || provider === 'antigravity')
    return (
      typeof value === 'string' &&
      value.length <= 512 &&
      Boolean(value.trim()) &&
      !/[\u0000-\u001f\u007f-\u009f]/.test(value)
    );
  // Pi prefixes the upstream ID with the configured provider. Upstream
  // namespaces can start with @ and include slashes, tags and '+' suffixes.
  if (provider === 'pi' && typeof value === 'string' && value.includes('/')) {
    const slash = value.indexOf('/');
    return (
      value.length <= 512 &&
      validModelId(value.slice(0, slash)) &&
      /^[a-zA-Z0-9@][a-zA-Z0-9._:/@+\[\]-]*$/.test(value.slice(slash + 1))
    );
  }
  return validModelId(value);
}

export function validModelDiscovery(provider: string, model: unknown, preferredModel: unknown) {
  if (model === undefined && preferredModel === undefined) return true;
  return (
    (provider === 'deepseek' || provider === 'antigravity') &&
    (model === undefined || preferredModel === undefined) &&
    validAgentModelId(provider, model === undefined ? preferredModel : model)
  );
}

export function validDeepSeekReasoningEffort(value: unknown): value is string {
  // ACP uses the empty string for an explicitly selected provider default.
  return (
    typeof value === 'string' && value.length <= 128 && !/[\u0000-\u001f\u007f-\u009f]/.test(value)
  );
}

export function validDeepSeekReasoningOverride(provider: unknown, model: unknown, value: unknown) {
  return (
    value === undefined ||
    (provider === 'deepseek' &&
      validAgentModelId(provider, model) &&
      validDeepSeekReasoningEffort(value))
  );
}

export function agentName(value: string): string {
  return agentProviders.find(({ id }) => id === value)?.name ?? 'Agent';
}
