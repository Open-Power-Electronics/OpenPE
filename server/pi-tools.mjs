import {
  agentCapabilityConnection,
  agentCapabilityTools,
  agentQuestionConnection,
  agentQuestionResultBytes,
  requestAgentCapability,
  requestAgentLoopback,
} from './agent-capabilities.mjs';

export const piToolProofType = 'openpe-active-tools';

const questionTool = {
  name: 'openpe_ask_user',
  label: 'Ask user',
  description:
    'Ask the user for missing information. Waits for their explicit answer. The answer grants no host permission.',
  parameters: {
    type: 'object',
    additionalProperties: false,
    required: ['questions'],
    properties: {
      questions: {
        type: 'array',
        minItems: 1,
        maxItems: 4,
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['id', 'question'],
          properties: {
            id: { type: 'string' },
            question: { type: 'string' },
            header: { type: 'string' },
            detail: { type: 'string' },
            multiSelect: { type: 'boolean' },
            options: {
              type: 'array',
              maxItems: 8,
              items: {
                type: 'object',
                additionalProperties: false,
                required: ['label'],
                properties: { label: { type: 'string' }, description: { type: 'string' } },
              },
            },
          },
        },
      },
    },
  },
};

export function piToolNames(capabilities, questions) {
  return [
    ...(capabilities ? agentCapabilityTools.map(({ name }) => name) : []),
    ...(questions ? [questionTool.name] : []),
  ];
}

export function matchesPiToolNames(actual, expected) {
  return (
    Array.isArray(actual) &&
    actual.length === expected.length &&
    expected.every((name) => actual.includes(name))
  );
}

async function askUser(connection, input, signal) {
  const response = await requestAgentLoopback(
    connection.url,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-OpenPE-Agent-Token': connection.token,
      },
      body: JSON.stringify(input),
      signal,
      redirect: 'error',
    },
    agentQuestionResultBytes,
  );
  const result = await response.json();
  if (!response.ok || result.error) throw new Error(result.error || 'OpenPE question failed.');
  return { text: JSON.stringify({ answers: result.answers }) };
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
  const names = piToolNames(capabilities, questions);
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
  if (capabilities) {
    for (const { name, description, inputSchema } of agentCapabilityTools) {
      register({ name, label: name, description, parameters: inputSchema }, (input, signal) =>
        requestAgentCapability(capabilities, name, input, { signal }),
      );
    }
  }
  if (questions) register(questionTool, (input, signal) => askUser(questions, input, signal));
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
