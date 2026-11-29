// Runs inside the private ACP patch, composing the harness's native question seam.
import {
  agentQuestionConnection,
  agentQuestionResultBytes,
  requestAgentLoopback,
} from './agent-capabilities.mjs';

export const name = 'openpe-questions';
export const inject = ['userQuestions'];
export function apply(ctx) {
  const connection = agentQuestionConnection(
    process.env.OPENPE_QUESTIONS_URL,
    process.env.OPENPE_QUESTIONS_TOKEN,
  );
  ctx.on(
    'user-questions/request',
    async (request) => {
      const response = await requestAgentLoopback(
        connection.url,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-OpenPE-Agent-Token': connection.token,
          },
          body: JSON.stringify({ questions: request.questions }),
          signal: request.signal,
          redirect: 'error',
        },
        agentQuestionResultBytes,
      );
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'OpenPE question failed.');
      return {
        answers: request.questions.map((q) => {
          const values = result.answers[q.id];
          const labels = new Set((q.options || []).map((o) => o.label));
          const custom = values.filter((value) => !labels.has(value)).join('\n');
          return {
            id: q.id,
            selected: values.filter((value) => labels.has(value)),
            ...(custom ? { custom } : {}),
          };
        }),
      };
    },
    { global: true },
  );
  ctx.provide('openpeQuestions', true);
}
