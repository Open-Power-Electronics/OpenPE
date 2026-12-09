import { api } from '@/lib/bridge';
import { readChatEvents, type AgentCapabilityRequest, type ReasoningEffort } from '@/lib/chat-stream';
import type { AgentWorkspaceContext } from '@/context/agent-workspace-context';
import type { schematicOrganizationGeometry } from '@/lib/schematic-drafting';

export async function requestSchematicOrganization({
  schematicId, title, basis, workspace, geometry, inputSchema, provider, model, effort, signal, query, apply,
}: {
  schematicId: string;
  title: string;
  basis: string;
  workspace: AgentWorkspaceContext;
  geometry: ReturnType<typeof schematicOrganizationGeometry>;
  inputSchema: object;
  provider: string;
  model?: string;
  effort?: ReasoningEffort;
  signal: AbortSignal;
  query: (name: string, input: unknown) => unknown | Promise<unknown>;
  apply: (plan: unknown) => unknown;
}) {
  const finished = new AbortController();
  const runSignal = AbortSignal.any([signal, finished.signal]);
  const sessionId = crypto.randomUUID();
  const response = await api('chat', {
    method: 'POST',
    body: JSON.stringify({
      sessionId, provider, model, effort, capabilities: true, history: [],
      prompt: [
        `Organize schematic ${schematicId} in one edit without questions. Align related symbols and clean up wiring while preserving electrical connections.`,
        'Use the supplied geometry and exact command schema directly. Query schematic.drafting for this sheet only if a relevant collection was truncated. Submit a single openpe_execute for schematic.organize when a change is needed. Finish without a command if it is already clear.',
        'Coordinates and deltas are in mm. Symbols: [id,ref,x,y,body bounds or null,pins]. Pins and ports: [name or pin number,x,y]. Blocks: [id,name,x,y,width,height,pins]. Wires: [ax,ay,bx,by]. Labels: [text,x,y]. Junctions: [x,y].',
        'schematic.organize input schema: ' + JSON.stringify(inputSchema),
        'Sheet geometry: ' + JSON.stringify(geometry),
      ].join('\n'),
      context: { id: schematicId, title, basis, workspace },
    }),
    signal: runSignal,
  });
  if (!response.body) throw new Error('The local Agent returned no response stream.');

  const handled = new Set<string>();
  let applied = false;
  let completed = false;
  let planError: string | undefined;
  let error: unknown;
  let pending = Promise.resolve();
  async function respond(event: AgentCapabilityRequest) {
    runSignal.throwIfAborted();
    const { requestId, runId, token, arguments: args } = event;
    const payload: { sessionId: string; requestId: string; runId: string; token: string; result?: unknown; error?: string } =
      { sessionId, requestId, runId, token };
    const target = args.input as { schematicId?: unknown } | null | undefined;
    try {
      if (event.tool === 'openpe_query' && args.name === 'capabilities.list') {
        payload.result = await query('capabilities.list', {
          ids: ['schematic.organize', 'schematic.drafting', 'schematic.get'],
        });
      } else if (target?.schematicId !== schematicId) {
        throw new Error('Use the schematic sheet where organization started.');
      } else if (event.tool === 'openpe_query' && (args.name === 'schematic.drafting' || args.name === 'schematic.get')) {
        payload.result = await query(args.name, { schematicId });
      } else if (event.tool === 'openpe_execute' && args.name === 'schematic.organize' && !applied) {
        try {
          payload.result = apply(args.input);
        } catch (failure) {
          planError = (failure as Error).message;
          throw failure;
        }
        applied = true;
      } else {
        throw new Error('Organization accepts one arrangement of the current schematic.');
      }
    } catch (failure) {
      payload.error = (failure as Error).message.slice(0, 4000);
    }
    try {
      await api('chat/tool-result', { method: 'POST', body: JSON.stringify(payload), signal: runSignal });
    } finally {
      if (applied) finished.abort();
    }
  }
  try {
    await readChatEvents(response.body, (event) => {
      if (event.type === 'capability-request' && event.sessionId === sessionId && !handled.has(event.requestId)) {
        handled.add(event.requestId);
        pending = pending.then(() => respond(event)).catch((failure) => {
          error = failure;
          finished.abort();
        });
      } else if (event.type === 'error') {
        throw new Error(event.text);
      } else if (event.type === 'question-request') {
        throw new Error('The Agent needs more information to organize this drawing.');
      } else if (event.type === 'done') {
        completed = !event.outcome || event.outcome === 'completed';
      }
    }, runSignal);
    await pending;
  } catch (failure) {
    if (!applied) throw error ?? failure;
  } finally {
    finished.abort();
  }
  if (!applied && !completed) throw new Error('The Agent did not finish organizing the schematic.');
  if (!applied && planError) throw new Error(planError);
  return applied;
}
