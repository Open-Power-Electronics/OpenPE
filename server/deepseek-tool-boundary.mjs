import { writeFile } from 'node:fs/promises';
import {
  agentCapabilityConnection,
  registeredAgentTools,
  agentRegistryFromEnv,
  requestAgentCapability,
} from './agent-capabilities.mjs';

// Loaded only by OpenPE's private per-turn DeepSeek ACP patch. The installed
// harness supplies the tool registry and any native image attachment storage.
export const name = 'openpe-tool-boundary';
export const inject = ['tools'];

const denial = 'OpenPE permits only its scoped engineering and user-question tools.';
const unsupported = 'This DeepSeek Harness version cannot enforce the OpenPE tool boundary.';

async function attachImage(ctx, text, image, { agent, signal }, directName) {
  try {
    const attachments = ctx.get('attachments');
    const llm = ctx.get('llm');
    const route = agent?.session?.requestHeader()?.config;
    const provider = route?.provider ?? agent?.options?.provider;
    const model = route?.model ?? agent?.options?.model;
    const info = provider && model && (await llm?.resolveModelInfo(provider, model, signal));
    signal.throwIfAborted();
    if (info?.inputModalities?.includes('image') && attachments) {
      const [attachment] = await attachments.saveImages([
        { data: Buffer.from(image, 'base64'), mediaType: 'image/png' },
      ]);
      signal.throwIfAborted();
      if (attachment) return { text, attachment };
    }
  } catch {
    signal.throwIfAborted();
  }
  if (directName) {
    const metadata = JSON.parse(text);
    metadata.imageDelivery =
      directName === 'read_datasheet'
        ? 'text-only; read the returned page text'
        : 'text-only; use view_schematic geometry';
    return { text: JSON.stringify(metadata) };
  }
  return { text: text + '\n[The current DeepSeek model route could not receive the PNG result.]' };
}

export function apply(ctx) {
  const tools = ctx.tools;
  if (typeof tools?.guard !== 'function' || typeof tools.restrict !== 'function')
    throw new Error(unsupported);
  const { OPENPE_AGENT_BRIDGE_URL: url, OPENPE_AGENT_BRIDGE_TOKEN: token } = process.env;
  const connection =
    url === undefined && token === undefined
      ? undefined
      : { ...agentCapabilityConnection(url, token), registry: agentRegistryFromEnv(process.env) };
  if (
    connection &&
    (typeof tools.register !== 'function' ||
      typeof tools.executable !== 'function' ||
      typeof tools.checkGuards !== 'function')
  )
    throw new Error('This DeepSeek Harness version cannot register scoped OpenPE tools safely.');

  const allowQuestions = Boolean(process.env.OPENPE_QUESTIONS_URL);
  const owned = new Map();
  tools.guard((call) => {
    if (allowQuestions && call?.name === 'ask_user_question') return undefined;
    const definition = owned.get(call?.name);
    if (definition && tools.executable(call.name, call.agent, call.toolSet) === definition)
      return undefined;
    return denial;
  });
  if (connection) {
    if (tools.checkGuards({ name: 'openpe_boundary_probe' })?.reason !== denial)
      throw new Error(unsupported);
    for (const { name, description, inputSchema } of registeredAgentTools(connection.registry)) {
      const definition = {
        name,
        description,
        parameters: inputSchema,
        output: {
          schema: {
            type: 'object',
            properties: { text: { type: 'string' }, attachment: { type: 'object' } },
            required: ['text'],
            additionalProperties: false,
          },
          render(_args, { text, attachment }) {
            return [{ type: 'text', text }, ...(attachment ? [{ type: 'image', attachment }] : [])];
          },
        },
        async execute(args, execution) {
          const { text, image } = await requestAgentCapability(connection, name, args, {
            signal: execution.signal,
          });
          return image
            ? attachImage(ctx, text, image, execution, connection.registry && name)
            : { text };
        },
      };
      tools.register(definition);
      if (tools.executable(name) !== definition)
        throw new Error('DeepSeek Harness did not register the expected OpenPE tool.');
      owned.set(name, definition);
    }
  }
  const allow = [...owned.keys(), ...(allowQuestions ? ['ask_user_question'] : [])];
  const proofFile = process.env.OPENPE_DSH_COMPACTION_PROOF;
  // The native creation event is awaited before ACP can submit a prompt.
  ctx.on('agent/created', ({ agent }) => {
    const sessionTools = agent?.ctx?.tools;
    if (typeof sessionTools?.restrict !== 'function') throw new Error(unsupported);
    sessionTools.restrict({ allow });
    if (!proofFile || !/^openpe-compaction-[\da-f-]{36}$/.test(proofFile)) return;
    // Native basic compaction enables its pressure and overflow listeners only
    // when the resolved auto flag is true. Inspect the live Agent's service.
    const compaction = agent.ctx.get?.('compaction');
    const sessionId = agent.session?.id;
    if (
      compaction?.config?.auto === true &&
      typeof compaction.compactIfNeeded === 'function' &&
      typeof sessionId === 'string' &&
      sessionId.length &&
      sessionId.length <= 128
    )
      return writeFile(proofFile, sessionId, { flag: 'wx', mode: 0o600 }).catch(() => {});
  });
  // ACP explicitly depends on this service, so no session can precede the boundary.
  ctx.provide('openpeToolBoundary', true);
}
