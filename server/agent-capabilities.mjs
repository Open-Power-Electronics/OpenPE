import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { Agent, request as httpRequest } from 'node:http';

const namePattern = /^[a-zA-Z][a-zA-Z0-9_.:-]{0,127}$/;
export const agentDiscoveryGuidance =
  'Discover available IDs via capabilities.list with includeSchema:false and optional prefix/kind. Build ids arrays only from exact IDs returned by discovery. Reuse exact definitions supplied with the request. Fetch full schemas in one request for needed IDs without a supplied definition. For an unregistered capability, discover its domain with prefix and choose a returned ID. Reuse definitions within the turn. Refresh only for new IDs, capability or plugin changes, or a host error about availability. The host rechecks availability on every call.';
export const agentSimulationGuidance =
  'Use simulation.measure for one voltage or current, and simulation.measureBatch for several probe/time pairs in one transient. Use simulation.settle for explicitly bounded periodic settling. On the ideal Buck, use simulation.checkpoint and simulation.resume for later reads in the same transient. Use simulation.run when full waveforms are needed. Await the command and reuse its result. Use simulation.status for available probes, checkpoint metadata and needed progress, errors or waveform details. Avoid duplicate runs, tight polling and discovery as a progress check.';
export const agentExecutionGuidance =
  'Commands and review Apply use current project state. Omit expectedRevision. Query current targets as needed and await each project-changing command before preparing the next. In Review, reads and review:none commands run directly. Treat review-required as pending. Apply pending Source with a separate source.apply before navigation that requires it.';
export const agentCapabilityLimits = Object.freeze({
  inputBytes: 32 * 1024 * 1024 - 4096,
  resultBytes: 32 * 1024 * 1024 - 4096,
  requests: 256,
  pending: 4,
  timeoutMs: 60000,
});
// A batch can contain four questions with up to nine 16,000-character answers
// each. The JSON budget includes escaped characters and the response envelope.
export const agentQuestionResultBytes = 4 * 1024 * 1024;

export const agentQuestionTool = {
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

export const agentCapabilityTools = [
  {
    name: 'openpe_query',
    description:
      'Read a current OpenPE query. Discover with capabilities.list and use exact IDs from its results.',
    inputSchema: {
      type: 'object',
      properties: { name: { type: 'string' }, input: {} },
      required: ['name'],
      additionalProperties: false,
    },
  },
  {
    name: 'openpe_execute',
    description:
      'Invoke a command using its exact ID and schema returned by capabilities.list. The result can require review.',
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string' },
        input: {},
      },
      required: ['name'],
      additionalProperties: false,
    },
  },
  {
    name: 'openpe_observe',
    description: 'Read current OpenPE events since an optional cursor, with truncation status.',
    inputSchema: {
      type: 'object',
      properties: { after: { type: 'integer', minimum: 0 } },
      additionalProperties: false,
    },
  },
];

/** Optional function declarations supplied by a trusted headless tool host. The
 * desktop bridge keeps its fixed vocabulary when no registry is supplied.
 * @param {unknown} value
 * @returns {Array<{name:string, description:string, inputSchema:object, kind:string, image?:boolean}> | undefined}
 */
export function hostToolRegistry(value) {
  if (value === undefined) return undefined;
  const entries = JSON.parse(boundedAgentJSON(value, 64 * 1024));
  if (!Array.isArray(entries) || !entries.length || entries.length > 64)
    throw new Error('Invalid scoped function registry.');
  const names = new Set([
    'openpe_query',
    'openpe_execute',
    'openpe_observe',
    'ask_user_question',
    'request_user_input',
    'openpe_ask_user',
    'AskUserQuestion',
  ]);
  for (const entry of entries) {
    if (
      !entry ||
      typeof entry.name !== 'string' ||
      !/^[a-z][a-z0-9_]{0,63}$/.test(entry.name) ||
      names.has(entry.name) ||
      typeof entry.description !== 'string' ||
      !entry.description.trim() ||
      entry.inputSchema?.type !== 'object' ||
      !['command', 'query'].includes(entry.kind) ||
      (entry.image !== undefined && (entry.image !== true || entry.kind !== 'query')) ||
      Object.keys(entry).some(
        (k) => !['name', 'description', 'inputSchema', 'kind', 'image'].includes(k),
      )
    )
      throw new Error('Invalid or duplicate scoped function declaration.');
    names.add(entry.name);
  }
  return entries;
}

export function registeredAgentTools(registry) {
  return (
    registry?.map(({ name, description, inputSchema }) => ({ name, description, inputSchema })) ??
    agentCapabilityTools
  );
}

export function agentRegistryFromEnv(env) {
  const encoded = env.OPENPE_AGENT_TOOL_REGISTRY;
  if (!encoded) return undefined;
  if (Buffer.byteLength(encoded) > 64 * 1024)
    throw new Error('Oversized scoped function registry.');
  return hostToolRegistry(JSON.parse(encoded));
}

/** Reject oversized/non-JSON data rather than silently truncate a command or result. */
export function boundedAgentJSON(value, maxBytes) {
  let nodes = 0;
  const seen = new Set();
  const check = (item, depth = 0) => {
    if (++nodes > 1000000 || depth > 64) throw new Error('Capability data is too complex.');
    if (item === null || typeof item === 'string' || typeof item === 'boolean') return;
    if (typeof item === 'number' && Number.isFinite(item)) return;
    if (!item || typeof item !== 'object' || seen.has(item))
      throw new Error('Capability data must be finite JSON.');
    if (!Array.isArray(item) && Object.getPrototypeOf(item) !== Object.prototype)
      throw new Error('Capability data must be plain JSON.');
    seen.add(item);
    for (const entry of Object.values(item)) check(entry, depth + 1);
    seen.delete(item);
  };
  check(value);
  const json = JSON.stringify(value);
  if (Buffer.byteLength(json) > maxBytes)
    throw new Error('Capability data exceeds the response budget. Use a narrower query or page.');
  return json;
}

const imageQueries = new Set([
  'project.datasheet.page',
  'library.datasheet.page',
  'schematic.preview',
]);

/** Only explicit image queries may attach host-rendered images to tools.
 * @param {string} tool @param {any} args @param {any} result @param {ReturnType<typeof hostToolRegistry>} [registry]
 */
export function agentCapabilityContent(tool, args, result, registry = undefined) {
  const json = boundedAgentJSON(result, agentCapabilityLimits.resultBytes);
  if (!result?.image) return { text: json };
  if (registry) {
    if (!registry.some((entry) => entry.name === tool && entry.image === true))
      throw new Error('This scoped function cannot return an image.');
  } else if (tool !== 'openpe_query' || !imageQueries.has(args?.name)) return { text: json };
  const { image, ...metadata } = result;
  if (
    image.mimeType !== 'image/png' ||
    typeof image.data !== 'string' ||
    image.data.length > 12 * 1024 * 1024 ||
    !/^[A-Za-z0-9+/]+={0,2}$/.test(image.data) ||
    !Buffer.from(image.data, 'base64')
      .subarray(0, 8)
      .equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) ||
    !Number.isInteger(image.width) ||
    image.width < 1 ||
    image.width > 2400 ||
    !Number.isInteger(image.height) ||
    image.height < 1 ||
    image.height > 2400
  )
    throw new Error('Invalid datasheet page image.');
  return {
    text: boundedAgentJSON(
      {
        ...metadata,
        ...(registry && { imageDelivery: 'image' }),
        image: { mimeType: image.mimeType, width: image.width, height: image.height },
      },
      agentCapabilityLimits.resultBytes,
    ),
    image: image.data,
  };
}

/** @param {unknown} tool @param {any} args @param {ReturnType<typeof hostToolRegistry>} [registry] */
export function validateAgentCapabilityCall(tool, args, registry = undefined) {
  if (!(registry ?? agentCapabilityTools).some((entry) => entry.name === tool))
    throw new Error('Unknown OpenPE capability tool.');
  boundedAgentJSON(args, agentCapabilityLimits.inputBytes);
  if (!args || Array.isArray(args) || typeof args !== 'object')
    throw new Error('Capability arguments must be an object.');
  if (registry) return args; // The bound host owns the business schema and charged error receipt.
  const keys = tool === 'openpe_observe' ? ['after'] : ['name', 'input'];
  if (Object.keys(args).some((key) => !keys.includes(key)))
    throw new Error('Unsupported capability argument.');
  if (tool === 'openpe_observe') {
    if (args.after !== undefined && (!Number.isSafeInteger(args.after) || args.after < 0))
      throw new Error('Invalid event cursor.');
  } else if (typeof args.name !== 'string' || !namePattern.test(args.name)) {
    throw new Error('Invalid capability name.');
  }
  return args;
}

/** @param {unknown} address */
function agentLoopbackAddress(address) {
  const url = typeof address === 'string' ? URL.parse(address) : null;
  if (
    url?.protocol === 'http:' &&
    url.hostname === '127.0.0.1' &&
    url.port &&
    /^\/api\/agent-(?:tools|questions)\/[0-9a-f-]{36}$/.test(url.pathname) &&
    !url.search &&
    !url.hash &&
    !url.username &&
    !url.password
  )
    return url;
  return null;
}

/** External adapters can contact only the endpoint issued for their turn.
 * @param {unknown} address
 * @param {unknown} token
 * @param {'tools'|'questions'} kind
 */
function agentLoopbackConnection(address, token, kind) {
  const url = agentLoopbackAddress(address);
  if (
    !url?.pathname.startsWith(`/api/agent-${kind}/`) ||
    typeof token !== 'string' ||
    !/^[0-9a-f]{64}$/.test(token)
  ) {
    const label = kind === 'tools' ? 'capability' : 'question';
    throw new Error(`OpenPE ${label} connection is unavailable.`);
  }
  return { url: url.href, token };
}

/** @param {unknown} address @param {unknown} token */
export function agentCapabilityConnection(address, token) {
  return agentLoopbackConnection(address, token, 'tools');
}

/** @param {unknown} address @param {unknown} token */
export function agentQuestionConnection(address, token) {
  return agentLoopbackConnection(address, token, 'questions');
}

const directAgent = new Agent({ keepAlive: true });

/** Native Agent processes may replace global fetch with a proxy dispatcher. The
 * private bridge uses a dedicated direct HTTP agent and rejects redirects.
 * @param {string} address
 * @param {{method:'POST', headers:Record<string,string>, body:string, redirect:'error', signal?:AbortSignal}} options
 */
export async function requestAgentLoopback(
  address,
  { method, headers, body, signal },
  maxBytes = agentCapabilityLimits.resultBytes + 1024,
) {
  const url = agentLoopbackAddress(address);
  if (!url) throw new Error('OpenPE local bridge connection is unavailable.');
  /** @type {import('node:http').IncomingMessage} */
  const response = await new Promise((resolve, reject) => {
    const request = httpRequest(
      url,
      {
        method,
        agent: directAgent,
        headers: { ...headers, 'Content-Length': Buffer.byteLength(body) },
        signal,
      },
      resolve,
    );
    request.once('error', reject);
    request.end(body);
  });
  const status = response.statusCode ?? 0;
  if (status >= 300 && status < 400) {
    response.destroy();
    throw new Error('OpenPE local bridge does not accept redirects.');
  }
  const chunks = [];
  let bytes = 0;
  for await (const chunk of response) {
    if ((bytes += chunk.length) > maxBytes)
      throw new Error('OpenPE bridge result exceeds the adapter budget.');
    chunks.push(chunk);
  }
  const text = Buffer.concat(chunks, bytes).toString('utf8');
  return {
    ok: status >= 200 && status < 300,
    text: async () => text,
    json: async () => JSON.parse(text),
  };
}

export async function requestAgentQuestion(connection, input, signal) {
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

/** Share the same bounded request and result projection across external tool adapters.
 * @param {{url?:string, token?:string, registry?:any[]}} connection
 * @param {string} tool
 * @param {unknown} args
 * @param {{signal?:AbortSignal, request?:typeof fetch | typeof requestAgentLoopback}} [options]
 */
export async function requestAgentCapability(
  connection,
  tool,
  args,
  { signal, request = requestAgentLoopback } = {},
) {
  const { url, token } = agentCapabilityConnection(connection?.url, connection?.token);
  const registry = connection.registry;
  validateAgentCapabilityCall(tool, args, registry);
  let deliverySignal = signal;
  if (
    registry
      ? registry.find((entry) => entry.name === tool)?.kind !== 'command'
      : tool !== 'openpe_execute'
  ) {
    const timeout = AbortSignal.timeout(agentCapabilityLimits.timeoutMs + 5000);
    deliverySignal = signal ? AbortSignal.any([signal, timeout]) : timeout;
  }
  const response = await request(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-OpenPE-Agent-Token': token },
    body: JSON.stringify({ tool, arguments: args }),
    signal: deliverySignal,
    redirect: 'error',
  });
  const text = await response.text();
  if (Buffer.byteLength(text) > agentCapabilityLimits.resultBytes + 1024)
    throw new Error('Capability result exceeds the adapter budget.');
  const body = JSON.parse(text);
  if (!response.ok || body?.error)
    throw new Error(typeof body?.error === 'string' ? body.error : 'OpenPE rejected the request.');
  return agentCapabilityContent(tool, args, body?.result, registry);
}

function sameSecret(value, expected) {
  return (
    typeof value === 'string' &&
    /^[0-9a-f]{64}$/.test(value) &&
    value.length === expected.length &&
    timingSafeEqual(Buffer.from(value), Buffer.from(expected))
  );
}

/** One live chat owns every request and its single-use response capability.
 * @param {{sessionId:string, emit:(event:any)=>void, signal:AbortSignal, origin?:string, timeoutMs?:number}} options
 */
export function createAgentCapabilityBridge({
  sessionId,
  emit,
  signal,
  origin,
  timeoutMs = agentCapabilityLimits.timeoutMs,
}) {
  const id = randomUUID();
  const token = randomBytes(32).toString('hex');
  const pending = new Map();
  let count = 0,
    closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    signal.removeEventListener('abort', close);
    for (const entry of pending.values()) {
      clearTimeout(entry.timer);
      entry.reject(new Error('The originating Agent request was cancelled or completed.'));
    }
    pending.clear();
  };
  signal.addEventListener('abort', close, { once: true });
  if (signal.aborted) close();
  return {
    id,
    token,
    close,
    authorized(value) {
      return !closed && sameSecret(value, token);
    },
    async call(tool, args) {
      validateAgentCapabilityCall(tool, args);
      if (closed) throw new Error('The originating Agent request is no longer active.');
      if (pending.size >= agentCapabilityLimits.pending || ++count > agentCapabilityLimits.requests)
        throw new Error(
          'Agent capability request limit reached. Finish pending requests or start another turn.',
        );
      const requestId = randomUUID();
      const responseToken = randomBytes(32).toString('hex');
      return new Promise((resolve, reject) => {
        const timer =
          tool === 'openpe_execute'
            ? undefined
            : setTimeout(() => {
                pending.delete(requestId);
                reject(new Error('The workbench did not answer the capability request in time.'));
              }, timeoutMs);
        pending.set(requestId, { resolve, reject, responseToken, timer });
        try {
          emit({
            type: 'capability-request',
            runId: id,
            sessionId,
            requestId,
            token: responseToken,
            tool,
            arguments: args,
          });
        } catch (error) {
          clearTimeout(timer);
          pending.delete(requestId);
          reject(error);
        }
      });
    },
    respond(body, responseOrigin) {
      if (
        closed ||
        body?.runId !== id ||
        body?.sessionId !== sessionId ||
        responseOrigin !== origin
      )
        throw new Error('The originating Agent request is no longer active.');
      const entry = pending.get(body.requestId);
      if (!entry || !sameSecret(body.token, entry.responseToken))
        throw new Error('Unknown or already answered Agent capability request.');
      if (
        Object.keys(body).some(
          (key) => !['runId', 'sessionId', 'requestId', 'token', 'result', 'error'].includes(key),
        ) ||
        Object.hasOwn(body, 'error') === Object.hasOwn(body, 'result')
      )
        throw new Error('Invalid capability response.');
      if (body.error !== undefined) {
        if (typeof body.error !== 'string' || !body.error || body.error.length > 4000)
          throw new Error('Invalid capability error.');
      } else boundedAgentJSON(body.result, agentCapabilityLimits.resultBytes);
      pending.delete(body.requestId);
      clearTimeout(entry.timer);
      if (body.error) entry.reject(new Error(body.error));
      else entry.resolve(body.result);
    },
  };
}
