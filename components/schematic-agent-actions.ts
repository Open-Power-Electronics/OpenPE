import { LayoutGrid, Tags, type LucideIcon } from 'lucide-react';
import {
  schematicOrganizationInputSchema,
  schematicTagAssignmentInputSchema,
} from '@/core/project-core';
import { api } from '@/lib/bridge';
import {
  readChatEvents,
  type AgentCapabilityRequest,
  type ReasoningEffort,
} from '@/lib/chat-stream';
import type { AgentWorkspaceContext } from '@/context/agent-workspace-context';
import type { Circuit, Part } from '@/lib/circuit';
import type { ComponentTag } from '@/lib/component-tags';
import { schematicOrganizationGeometry, schematicTagContext } from '@/lib/schematic-drafting';

type ActionContext = { sheet: Circuit; parts: Part[]; tags: ComponentTag[] };

export type SchematicAgentAction = {
  command: string;
  label: string;
  icon: LucideIcon;
  running: string;
  complete: string;
  unchanged: string;
  queries: readonly string[];
  prompt: (context: ActionContext) => string[];
};

export const schematicAgentActions: SchematicAgentAction[] = [
  {
    command: 'schematic.organize',
    label: 'Organize schematic',
    icon: LayoutGrid,
    running: 'Organizing schematic…',
    complete: 'Schematic organized',
    unchanged: 'No arrangement proposed',
    queries: ['schematic.drafting', 'schematic.get'],
    prompt: ({ sheet }) => [
      `Organize schematic ${sheet.id} in one edit without questions. Align related symbols and clean up wiring while preserving electrical connections.`,
      'Use the supplied geometry and exact command schema directly. Query schematic.drafting for this sheet only if a relevant collection was truncated. Submit a single openpe_execute for schematic.organize when a change is needed. Finish without a command if it is already clear.',
      'Coordinates and deltas are in mm. Symbols: [id,ref,x,y,body bounds or null,pins]. Pins and ports: [name or pin number,x,y]. Blocks: [id,name,x,y,width,height,pins]. Wires: [ax,ay,bx,by]. Labels: [text,x,y]. Junctions: [x,y].',
      'schematic.organize input schema: ' + JSON.stringify(schematicOrganizationInputSchema),
      'Sheet geometry: ' + JSON.stringify(schematicOrganizationGeometry(sheet)),
    ],
  },
  {
    command: 'schematic.tags.assign',
    label: 'Assign tags',
    icon: Tags,
    running: 'Assigning tags…',
    complete: 'Tags assigned',
    unchanged: 'No new tags assigned',
    queries: ['schematic.drafting', 'part.tags.get'],
    prompt: ({ sheet, parts, tags }) => [
      `Assign component tags on schematic ${sheet.id} in one edit without questions. By default, group components by function or current loop using values and shared nets. Skip uncertain groups and power markers.`,
      'Use one openpe_execute for schematic.tags.assign with one row per tag and exact part IDs from this sheet. Preserve existing memberships. Reuse matching tags by tagId only. For new tags supply a unique tagId, a unique concise name other than Default and one #RRGGBB color. Finish without a command if no additions are justified.',
      'Components: [partId,ref,value,library,nets,tagIds]. Numeric nets are sheet-local node IDs. Tags: [tagId,name,color]. If truncated, query schematic.drafting for this sheet or part.tags.get for a component on it.',
      'schematic.tags.assign input schema: ' + JSON.stringify(schematicTagAssignmentInputSchema),
      'Sheet components: ' + JSON.stringify(schematicTagContext(sheet, parts, tags)),
    ],
  },
];

export async function requestSchematicAction({
  action,
  instructions,
  sheet,
  parts,
  tags,
  basis,
  workspace,
  provider,
  model,
  effort,
  signal,
  query,
  apply,
}: ActionContext & {
  action: SchematicAgentAction;
  instructions: string;
  basis: string;
  workspace: AgentWorkspaceContext;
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
  const schematicId = sheet.id;
  const prompt = action.prompt({ sheet, parts, tags });
  if (instructions.trim()) prompt.splice(1, 0, 'User instructions: ' + instructions.trim());
  const response = await api('chat', {
    method: 'POST',
    body: JSON.stringify({
      sessionId,
      provider,
      model,
      effort,
      capabilities: true,
      history: [],
      prompt: prompt.join('\n'),
      context: { id: schematicId, title: sheet.title, basis, workspace },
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
    const payload: {
      sessionId: string;
      requestId: string;
      runId: string;
      token: string;
      result?: unknown;
      error?: string;
    } = { sessionId, requestId, runId, token };
    const target = args.input as { schematicId?: unknown; partId?: unknown } | null | undefined;
    try {
      if (event.tool === 'openpe_query' && args.name === 'capabilities.list') {
        payload.result = await query('capabilities.list', {
          ids: [action.command, ...action.queries],
        });
      } else if (
        event.tool === 'openpe_query' &&
        args.name === 'part.tags.get' &&
        action.queries.includes(args.name)
      ) {
        if (!sheet.parts.some((part) => part.id === target?.partId))
          throw new Error('Choose a component on the current schematic sheet.');
        payload.result = await query(args.name, { partId: target?.partId });
      } else if (target?.schematicId !== schematicId) {
        throw new Error('Use the schematic sheet where the action started.');
      } else if (event.tool === 'openpe_query' && args.name && action.queries.includes(args.name)) {
        payload.result = await query(args.name, { schematicId });
      } else if (event.tool === 'openpe_execute' && args.name === action.command && !applied) {
        try {
          payload.result = apply(args.input);
        } catch (failure) {
          planError = (failure as Error).message;
          throw failure;
        }
        applied = true;
      } else {
        throw new Error(`This action accepts only one ${action.command} command.`);
      }
    } catch (failure) {
      payload.error = (failure as Error).message.slice(0, 4000);
    }
    try {
      await api('chat/tool-result', {
        method: 'POST',
        body: JSON.stringify(payload),
        signal: runSignal,
      });
    } finally {
      if (applied) finished.abort();
    }
  }
  try {
    await readChatEvents(
      response.body,
      (event) => {
        if (
          event.type === 'capability-request' &&
          event.sessionId === sessionId &&
          !handled.has(event.requestId)
        ) {
          handled.add(event.requestId);
          pending = pending
            .then(() => respond(event))
            .catch((failure) => {
              error = failure;
              finished.abort();
            });
        } else if (event.type === 'error') {
          throw new Error(event.text);
        } else if (event.type === 'question-request') {
          throw new Error(
            'The Agent needs more information. Add details to the prompt and try again.',
          );
        } else if (event.type === 'done') {
          completed = !event.outcome || event.outcome === 'completed';
        }
      },
      runSignal,
    );
    await pending;
  } catch (failure) {
    if (!applied) throw error ?? failure;
  } finally {
    finished.abort();
  }
  if (!applied && !completed) throw new Error('The Agent did not finish the schematic action.');
  if (!applied && planError) throw new Error(planError);
  return applied;
}
