import { turnAccess } from './agent-turn.mjs';
import {
  agentCapabilityConnection,
  agentCapabilityTools,
  agentQuestionConnection,
  agentQuestionTool,
  requestAgentCapability,
  requestAgentQuestion,
} from './agent-capabilities.mjs';

export const piToolProofType = 'openpe-active-tools';

export function piToolNames(capabilities, questions) {
  return [
    ...(capabilities ? agentCapabilityTools.map(({ name }) => name) : []),
    ...(questions ? [agentQuestionTool.name] : []),
  ];
}

export function matchesPiToolNames(actual, expected) {
  return (
    Array.isArray(actual) &&
    actual.length === expected.length &&
    expected.every((name) => actual.includes(name))
  );
}

// The only explicitly loaded OpenPE extension. All destinations come from the
// service-owned run environment, while tool arguments use the normal host gates.
export default function install(pi) {
  const {
    OPENPE_AGENT_BRIDGE_URL: capabilityUrl,
    OPENPE_AGENT_BRIDGE_TOKEN: capabilityToken,
    OPENPE_QUESTIONS_URL: questionUrl,
    OPENPE_QUESTIONS_TOKEN: questionToken,
  } = process.env;
  const capabilities =
    capabilityUrl !== undefined || capabilityToken !== undefined
      ? agentCapabilityConnection(capabilityUrl, capabilityToken)
      : null;
  const questions =
    questionUrl !== undefined || questionToken !== undefined
      ? agentQuestionConnection(questionUrl, questionToken)
      : null;
  const liveTools = turnAccess(process.env, 'tools');
  const liveQuestions = turnAccess(process.env, 'questions');
  const names = piToolNames(liveTools || capabilities, liveQuestions || questions);
  let ready = false;
  const register = (tool, execute) => {
    pi.registerTool({
      ...tool,
      async execute(_id, input, signal) {
        if (!ready) throw new Error('The OpenPE tools are not active.');
        const { text, image } = await execute(input, signal);
        return {
          content: [
            { type: 'text', text },
            ...(image ? [{ type: 'image', mimeType: 'image/png', data: image }] : []),
          ],
          details: {},
        };
      },
    });
  };
  if (liveTools || capabilities) {
    for (const { name, description, inputSchema } of agentCapabilityTools) {
      register({ name, label: name, description, parameters: inputSchema }, (input, signal) =>
        requestAgentCapability(liveTools ? liveTools() : capabilities, name, input, { signal }),
      );
    }
  }
  if (liveQuestions || questions)
    register(agentQuestionTool, (input, signal) =>
      requestAgentQuestion(liveQuestions ? liveQuestions() : questions, input, signal),
    );
  pi.on('session_start', () => {
    ready = false;
    pi.setActiveTools([...names]);
    const active = pi.getActiveTools();
    if (!matchesPiToolNames(active, names))
      throw new Error('Pi did not activate exactly the scoped OpenPE tools.');
    // RPC reports custom entries without including them in the model context.
    pi.appendEntry(piToolProofType, [...active]);
    ready = true;
  });
  pi.on('tool_call', (event) =>
    ready && names.includes(event.toolName)
      ? undefined
      : { block: true, reason: 'Only scoped OpenPE tools are available in this session.' },
  );
}
