import { createInterface } from 'node:readline';
import { turnAccess } from './agent-turn.mjs';
import { pathToFileURL } from 'node:url';
import {
  agentCapabilityConnection,
  agentCapabilityTools,
  agentCapabilityLimits,
  agentQuestionConnection,
  agentQuestionTool,
  requestAgentQuestion,
  requestAgentCapability,
} from './agent-capabilities.mjs';

/** The helper can contact only its one ephemeral loopback capability endpoint.
 * @param {Record<string,string|undefined>} env
 */
export function agentMCPConnection(env = process.env) {
  return agentCapabilityConnection(env.OPENPE_AGENT_BRIDGE_URL, env.OPENPE_AGENT_BRIDGE_TOKEN);
}

/** @param {{input?:import('node:stream').Readable, output?:import('node:stream').Writable, env?:Record<string,string|undefined>, request?:typeof fetch}} options */
export function startAgentMCP({
  input = process.stdin,
  output = process.stdout,
  env = process.env,
  request,
} = {}) {
  const liveQuestions = turnAccess(env, 'questions');
  const liveTools = turnAccess(env, 'tools');
  const questions =
    liveQuestions ??
    (env.OPENPE_MCP_QUESTIONS === '1'
      ? agentQuestionConnection(env.OPENPE_QUESTIONS_URL, env.OPENPE_QUESTIONS_TOKEN)
      : undefined);
  const connection =
    liveTools ??
    (!questions ||
    env.OPENPE_AGENT_BRIDGE_URL !== undefined ||
    env.OPENPE_AGENT_BRIDGE_TOKEN !== undefined
      ? agentMCPConnection(env)
      : undefined);
  const { name, description, parameters: inputSchema } = agentQuestionTool;
  const tools = [
    ...(connection ? agentCapabilityTools : []),
    ...(questions ? [{ name, description, inputSchema }] : []),
  ];
  const lines = createInterface({ input, crlfDelay: Infinity });
  const controls = new Set();
  const send = (message) => output.write(JSON.stringify(message) + '\n');
  let pending = 0;
  lines.on('line', async (line) => {
    if (Buffer.byteLength(line) > agentCapabilityLimits.inputBytes) {
      send({
        jsonrpc: '2.0',
        id: null,
        error: { code: -32600, message: 'MCP request is too large.' },
      });
      return;
    }
    let message;
    try {
      message = JSON.parse(line);
    } catch {
      send({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Invalid JSON.' } });
      return;
    }
    if (message.id === undefined) return;
    const reply = (result) => send({ jsonrpc: '2.0', id: message.id, result });
    if (message.method === 'initialize')
      return reply({
        protocolVersion: '2024-11-05',
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: 'openpe', version: '1.0.0' },
      });
    if (message.method === 'ping') return reply({});
    if (message.method === 'tools/list') return reply({ tools });
    if (message.method !== 'tools/call')
      return send({
        jsonrpc: '2.0',
        id: message.id,
        error: { code: -32601, message: 'This OpenPE adapter exposes only capability tools.' },
      });
    let control;
    try {
      const { name, arguments: args = {} } = message.params || {};
      if (pending >= agentCapabilityLimits.pending)
        throw new Error('Too many pending capability requests.');
      control = new AbortController();
      controls.add(control);
      pending++;
      if (!tools.some((tool) => tool.name === name))
        throw new Error('Unknown OpenPE capability tool.');
      const content =
        questions && name === agentQuestionTool.name
          ? await requestAgentQuestion(
              liveQuestions ? liveQuestions() : questions,
              args,
              control.signal,
            )
          : await requestAgentCapability(liveTools ? liveTools() : connection, name, args, {
              signal: control.signal,
              request,
            });
      reply({
        content: [
          {
            type: 'text',
            text: content.text,
          },
          ...(content.image ? [{ type: 'image', mimeType: 'image/png', data: content.image }] : []),
        ],
      });
    } catch (error) {
      reply({
        isError: true,
        content: [{ type: 'text', text: String(error.message).slice(0, 4000) }],
      });
    } finally {
      if (control) {
        pending--;
        controls.delete(control);
      }
    }
  });
  lines.on('close', () => {
    for (const control of controls) control.abort();
  });
  return lines;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    startAgentMCP();
  } catch (error) {
    process.stderr.write(error.message + '\n');
    process.exitCode = 1;
  }
}
