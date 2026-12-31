import { agentProviderIds, isAgentProvider } from './providers';

export type Agent = {
  id: string;
  available: boolean;
  installed?: boolean;
  version?: string;
  error?: string;
  path?: string;
  custom?: boolean;
  auth?: 'unknown';
  supportsEffort?: boolean;
  supportsCapabilities?: boolean;
};

const invalidDetection = () => new Error('Invalid Agent detection response. Detect agents again.');
const fields = new Set([
  'id',
  'available',
  'installed',
  'version',
  'error',
  'path',
  'custom',
  'auth',
  'supportsEffort',
  'supportsCapabilities',
]);

// Each streamed row is a whole, independently usable probe. A truncated
// response must never manufacture "not installed" rows for missing Agents.
export async function readAgentDetection(
  response: Response,
  signal: AbortSignal,
  onProgress: (agents: Agent[]) => void,
): Promise<Agent[]> {
  const agents = new Map<string, Agent>();
  const ordered = () => agentProviderIds.flatMap((id) => agents.get(id) ?? []);
  function accept(agent: Agent) {
    if (
      !agent ||
      !isAgentProvider(agent.id) ||
      agents.has(agent.id) ||
      typeof agent.available !== 'boolean' ||
      (agent.available && agent.installed === false) ||
      (agent.auth !== undefined && agent.auth !== 'unknown') ||
      [agent.installed, agent.custom, agent.supportsEffort, agent.supportsCapabilities].some(
        (value) => value !== undefined && typeof value !== 'boolean',
      ) ||
      (agent.version !== undefined &&
        (typeof agent.version !== 'string' || agent.version.length > 400)) ||
      (agent.path !== undefined && (typeof agent.path !== 'string' || agent.path.length > 8192)) ||
      (agent.error !== undefined &&
        (typeof agent.error !== 'string' || agent.error.length > 1000)) ||
      Object.keys(agent).some((key) => !fields.has(key))
    )
      throw invalidDetection();
    agents.set(agent.id, agent);
  }
  signal.throwIfAborted();
  const type = response.headers.get('content-type')?.split(';')[0];
  if (type === 'application/json') {
    const list = await response.json();
    signal.throwIfAborted();
    if (!Array.isArray(list) || list.length > agentProviderIds.length) throw invalidDetection();
    for (const agent of list) accept(agent);
    return ordered();
  }
  if (type !== 'application/x-ndjson' || !response.body) throw invalidDetection();
  const reader = response.body
    .pipeThrough(new TextDecoderStream('utf-8', { fatal: true }), { signal })
    .getReader();
  let pending = '';
  try {
    for (;;) {
      const { done, value } = await reader.read();
      signal.throwIfAborted();
      if (done) break;
      pending += value;
      let end;
      while ((end = pending.indexOf('\n')) >= 0) {
        if (end > 65536) throw invalidDetection();
        let agent;
        try {
          agent = JSON.parse(pending.slice(0, end));
        } catch {
          throw invalidDetection();
        }
        if (
          agent?.auth !== 'unknown' ||
          typeof agent.installed !== 'boolean' ||
          typeof agent.custom !== 'boolean'
        )
          throw invalidDetection();
        accept(agent);
        pending = pending.slice(end + 1);
        onProgress(ordered());
        signal.throwIfAborted();
      }
      if (pending.length > 65536) throw invalidDetection();
    }
    if (pending || agents.size !== agentProviderIds.length) throw invalidDetection();
    return ordered();
  } finally {
    void reader.cancel().catch(() => {});
  }
}
