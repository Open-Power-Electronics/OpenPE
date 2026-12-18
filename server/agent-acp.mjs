import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { lstat, mkdtemp, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { StringDecoder } from 'node:string_decoder';
import { performance } from 'node:perf_hooks';
import {
  agentName,
  validAgentModelId,
  validDeepSeekReasoningEffort,
  validDeepSeekReasoningOverride,
} from './agent-provider-format.mjs';
import {
  agentCapabilityConnection,
  agentCapabilityLimits,
  registeredAgentTools,
} from './agent-capabilities.mjs';
import { assertCanonicalParent, assertContainedPath, canonicalDirectory } from './host-path.cjs';
import { stopOwnedProcess } from './owned-process.mjs';
import { verifyAntigravity } from './agent-provider-runtime.mjs';
import {
  antigravityServers,
  antigravityToolGate,
  antigravityThinking,
  prepareAntigravity,
} from './agent-antigravity.mjs';

const bridgeEnvironment = new Set([
  'OPENPE_AGENT_BRIDGE_URL',
  'OPENPE_AGENT_BRIDGE_TOKEN',
  'OPENPE_AGENT_TOOL_REGISTRY',
  'OPENPE_QUESTIONS_URL',
  'OPENPE_QUESTIONS_TOKEN',
  'OPENPE_DSH_COMPACTION_PROOF',
  'OPENPE_MCP_QUESTIONS',
]);
const acpRecordLimit = 32_000_000;
// A native tool update can JSON-escape the bounded result again and include
// its native image projection. These echoes never enter the OpenPE chat stream.
const acpToolEchoLimit = 2 * agentCapabilityLimits.resultBytes + 16 * 1024 * 1024;
const acpPhase = new Map([
  ['initialize', 'startup'],
  ['session/new', 'ACP session creation'],
  ['session/resume', 'ACP session resumption'],
  ['session/set_config_option', 'model selection'],
  ['session/prompt', 'the model turn'],
  ['session/close', 'ACP session closure'],
]);
const acpSessions = new WeakSet();
const acpSessionError = 'DeepSeek Harness could not verify the private OpenPE session.';

async function verifyACPWorkspace(directory, questions) {
  const root = { logical: directory, canonical: directory };
  try {
    await assertCanonicalParent(directory, directory, acpSessionError);
    await Promise.all([
      assertContainedPath(root, path.join(directory, 'sessions'), {
        kind: 'directory',
        message: acpSessionError,
      }),
      ...[
        'openpe.patch.yml',
        'boundary.mjs',
        'agent-capabilities.mjs',
        ...(questions ? ['questions.mjs'] : []),
      ].map((file) =>
        assertContainedPath(root, path.join(directory, file), {
          kind: 'file',
          message: acpSessionError,
        }),
      ),
    ]);
  } catch {
    throw new Error(acpSessionError);
  }
}

async function hasACPCompactionProof(directory, proofFile, sessionId) {
  const target = path.join(directory, proofFile);
  try {
    const contained = await assertContainedPath(
      { logical: directory, canonical: directory },
      target,
      {
        kind: 'file',
        message: acpSessionError,
      },
    );
    const info = await lstat(contained);
    if (info.nlink !== 1 || info.size > 128) return false;
    return (await readFile(contained, 'utf8')) === sessionId;
  } catch {
    return false;
  } finally {
    await rm(target, { force: true }).catch(() => {});
  }
}

function acpFailure(provider, phase, error, exitCode) {
  const detail = [error?.message, error?.data, error?.data?.message]
    .filter((value) => typeof value === 'string')
    .map((value) => value.slice(0, 12000))
    .join('\n');
  // The native error can contain a URL, credential reference or provider body.
  // Give the phase and actionable diagnosis without forwarding that detail.
  if (provider === 'antigravity') {
    if (
      error?.code === -32000 ||
      /authentication required|not logged in|not signed in/i.test(detail)
    )
      return new Error('Sign in with agy login, then use Detect agents in Settings.');
    return new Error(
      `Antigravity CLI failed during ${phase}. Check agy login --status and your CLI version.`,
    );
  }
  if (
    error?.code === -32000 ||
    /\b(?:HTTP[_ ](?:401|403)|authentication[_ ](?:error|required|failed)|unauthorized|no API key|missing[_ ]credential|invalid API key)\b/i.test(
      detail,
    )
  )
    return new Error(
      `DeepSeek Harness authentication failed during ${phase}. Check authentication in DeepSeek Harness and retry.`,
    );
  if (
    /\b(?:HTTP[_ ]402|insufficient[_ ](?:quota|balance|credits?)|quota[_ ]exceeded)\b/i.test(detail)
  )
    return new Error(`The DeepSeek provider quota was exhausted during ${phase}.`);
  if (/\b(?:HTTP[_ ]429|rate[_ -]limit(?:ed|[_ ]error)?)\b/i.test(detail))
    return new Error(`The DeepSeek provider rate limit was reached during ${phase}. Retry later.`);
  if (
    /\b(?:fetch failed|connection error|ECONNREFUSED|ECONNRESET|ENOTFOUND|EAI_AGAIN|ENETUNREACH|EHOSTUNREACH|ETIMEDOUT|UND_ERR_CONNECT_TIMEOUT|CERT_HAS_EXPIRED|SELF_SIGNED_CERT_IN_CHAIN|UNABLE_TO_VERIFY_LEAF_SIGNATURE)\b/i.test(
      detail,
    )
  )
    return new Error(
      `DeepSeek Harness could not connect during ${phase}. Check the provider endpoint and network access in DeepSeek Harness.`,
    );
  if (
    /\b(?:cannot enforce the OpenPE tool boundary|cannot register scoped OpenPE tools safely)\b/i.test(
      detail,
    )
  )
    return new Error(
      `DeepSeek Harness could not enforce OpenPE's scoped tools during ${phase}. Update DeepSeek Harness and detect it again.`,
    );
  if (exitCode !== undefined)
    return new Error(`DeepSeek Harness stopped (${exitCode ?? 'signal'}) during ${phase}.`);
  return new Error(
    `DeepSeek Harness failed during ${phase}. Check the Harness configuration and retry.`,
  );
}

// All paths/configuration here are service-owned, temporary and never renderer
// inputs. The installed CLI retains responsibility for its own authentication.
export async function prepareACPWorkspace(provider, questions = undefined) {
  if (provider !== 'deepseek' && provider !== 'antigravity') throw new Error('Unknown ACP agent.');
  const created = await mkdtemp(path.join(tmpdir(), 'openpe-agent-'));
  try {
    const { canonical: directory } = await canonicalDirectory(created, {
      message: 'The ACP workspace must be a real directory.',
    });
    if (provider === 'antigravity') return await prepareAntigravity(directory);
    await writeFile(
      path.join(directory, 'boundary.mjs'),
      await readFile(new URL('./deepseek-tool-boundary.mjs', import.meta.url)),
    );
    await writeFile(
      path.join(directory, 'agent-capabilities.mjs'),
      await readFile(new URL('./agent-capabilities.mjs', import.meta.url)),
    );
    if (questions)
      await writeFile(
        path.join(directory, 'questions.mjs'),
        await readFile(new URL('./deepseek-questions.mjs', import.meta.url)),
      );
    const patch = [
      {
        id: 'acp',
        inject: ['acpAppStartup', 'openpeToolBoundary', ...(questions ? ['openpeQuestions'] : [])],
      },
      { id: 'agent-loop', config: { agents: [] } },
      { id: 'agent-instructions', disabled: true },
      { id: 'skill-filesystem', disabled: true },
      { id: 'session-log-deepseek', disabled: true },
      { id: 'session-persistence-jsonl', config: { root: path.join(directory, 'sessions') } },
      { id: 'attachment-local', config: { dshHome: directory } },
      { insert: [{ id: 'openpe-tool-boundary', name: './boundary.mjs' }] },
      ...(questions
        ? [
            {
              insert: [
                {
                  id: 'tool-ask-user',
                  name: '@deepseek-ai/dsh-tool-ask-user',
                  inject: ['tools', 'userQuestions', 'openpeQuestions'],
                  config: { mode: 'legacy' },
                },
                { id: 'openpe-questions', name: './questions.mjs' },
              ],
            },
          ]
        : []),
    ];
    const patchFile = path.join(directory, 'openpe.patch.yml');
    // JSON is a YAML subset, avoiding interpolation of paths or config text.
    await writeFile(patchFile, JSON.stringify(patch));
    return { directory, args: ['--profile', 'acp', '--patch', patchFile] };
  } catch (error) {
    await rm(created, { recursive: true, force: true });
    throw error;
  }
}

function reasoningCatalog(session) {
  const controls = session.configOptions?.filter((option) => option.id === 'reasoning_effort');
  if (!controls?.length) return null;
  const [{ category, type, options, currentValue }] = controls;
  const invalid = () => new Error('DeepSeek Harness returned invalid reasoning effort metadata.');
  if (
    controls.length !== 1 ||
    category !== 'thought_level' ||
    type !== 'select' ||
    !validDeepSeekReasoningEffort(currentValue) ||
    !Array.isArray(options) ||
    !options.length ||
    options.length > 64
  ) {
    throw invalid();
  }
  const values = new Set();
  const choices = options.map((option) => {
    if (
      !option ||
      !validDeepSeekReasoningEffort(option.value) ||
      values.has(option.value) ||
      typeof option.name !== 'string' ||
      !option.name.trim() ||
      (option.description !== undefined && typeof option.description !== 'string')
    ) {
      throw invalid();
    }
    values.add(option.value);
    return {
      value: option.value,
      label: option.name.trim().slice(0, 100),
      ...(option.description !== undefined && { description: option.description.slice(0, 300) }),
    };
  });
  if (!values.has(currentValue)) throw invalid();
  return { options: choices, currentValue };
}

function modelCatalog(provider, session) {
  const options = session.configOptions?.find((option) => option.id === 'model');
  function flatten(entries) {
    if (entries === undefined) return [];
    if (!Array.isArray(entries)) throw new Error('Agent returned an invalid model catalog.');
    const result = [],
      queue = entries.map((entry) => ({ entry, depth: 0 }));
    let inspected = 0;
    while (queue.length) {
      const { entry, depth } = queue.shift();
      if (++inspected > 1000 || depth > 16 || !entry || typeof entry !== 'object')
        throw new Error('Agent model catalog exceeds its supported bounds.');
      if (entry.options !== undefined) {
        if (!Array.isArray(entry.options))
          throw new Error('Agent returned an invalid model group.');
        queue.push(...entry.options.map((entry) => ({ entry, depth: depth + 1 })));
      } else result.push(entry);
    }
    return result;
  }
  const models = new Map();
  for (const { value, name, description } of flatten(options?.options)) {
    if (!validAgentModelId(provider, value) || models.has(value)) continue;
    models.set(value, {
      id: value,
      label: typeof name === 'string' && name.trim() ? name.slice(0, 100) : value,
      ...(typeof description === 'string' && { description: description.slice(0, 300) }),
    });
  }
  const defaultModel = validAgentModelId(provider, options?.currentValue)
    ? options.currentValue
    : undefined;
  if (provider === 'antigravity') {
    if (!models.has(defaultModel) || options.type !== 'select')
      throw new Error('Antigravity CLI returned no valid current model. Check agy login --status.');
    const { efforts } = antigravityThinking(session);
    models.set(defaultModel, { ...models.get(defaultModel), efforts });
  } else if (models.has(defaultModel))
    models.set(defaultModel, {
      ...models.get(defaultModel),
      deepseekReasoning: reasoningCatalog(session),
    });
  return { models: [...models.values()], defaultModel };
}

function currentReasoning({ models, defaultModel }) {
  return models.find(({ id }) => id === defaultModel)?.deepseekReasoning ?? null;
}

async function selectModel(provider, call, sessionId, session, requested) {
  const catalog = modelCatalog(provider, session);
  if (requested === undefined) return { catalog, session };
  if (!catalog.models.some(({ id }) => id === requested))
    throw new Error('The selected model is not advertised by this Agent.');
  if (catalog.defaultModel === requested) return { catalog, session };
  const updated = await call('session/set_config_option', {
    sessionId,
    configId: 'model',
    value: requested,
  });
  const configured = modelCatalog(provider, updated ?? {});
  if (
    configured.defaultModel !== requested ||
    !configured.models.some(({ id }) => id === requested)
  )
    throw new Error('The Agent did not apply the selected model.');
  return { catalog: configured, session: updated };
}

async function withACPSession(provider, signal, options, task) {
  if (signal.aborted) throw new Error('Agent request cancelled.');
  const antigravity = provider === 'antigravity';
  if (antigravity)
    await verifyAntigravity(options.launch, { signal, timeoutMs: options.timeoutMs });
  const capabilities = options.capabilities
    ? agentCapabilityConnection(options.capabilities.url, options.capabilities.token)
    : undefined;
  const registry = options.capabilities?.registry;
  const registryScope = JSON.stringify(registry ?? null);
  const projectToolNames = new Set(registeredAgentTools(registry).map(({ name }) => name));
  const rawRecordLimit = capabilities ? acpToolEchoLimit : acpRecordLimit;
  const mcpServers = antigravity ? antigravityServers(capabilities, options.questions) : [];
  const toolGate = mcpServers.length
    ? antigravityToolGate(mcpServers[0], capabilities, options.questions)
    : undefined;
  const native = antigravity ? undefined : options.nativeSession;
  const saved = native?.continuing ? native.session : undefined;
  if (native?.continuing && (!acpSessions.has(saved) || saved.registryScope !== registryScope))
    throw new Error(acpSessionError);
  const workspace = saved?.workspace ?? (await prepareACPWorkspace(provider, options.questions));
  const proofFile = native && `openpe-compaction-${randomUUID()}`;
  const closeWorkspace = async () => {
    try {
      await rm(workspace.directory, {
        recursive: true,
        force: true,
        maxRetries: 10,
        retryDelay: 100,
      });
    } catch {
      throw new Error(`${agentName(provider)} could not remove its private OpenPE session.`);
    }
  };
  let retained = false;
  let proc;
  try {
    if (saved) await verifyACPWorkspace(workspace.directory, options.questions);
    if (signal.aborted) throw new Error('Agent request cancelled.');
    proc = spawn(options.launch.file, [...options.launch.args, ...workspace.args], {
      cwd: workspace.directory,
      env: {
        ...Object.fromEntries(
          Object.entries(options.launch.env ?? {}).filter(
            ([name]) => !bridgeEnvironment.has(name.toUpperCase()),
          ),
        ),
        ...(!antigravity && {
          DSH_TELEMETRY_DISABLED: '1',
          OPENPE_AGENT_BRIDGE_URL: capabilities?.url,
          OPENPE_AGENT_BRIDGE_TOKEN: capabilities?.token,
          OPENPE_AGENT_TOOL_REGISTRY: registry ? JSON.stringify(registry) : undefined,
          OPENPE_QUESTIONS_URL: options.questions?.url,
          OPENPE_QUESTIONS_TOKEN: options.questions?.token,
          OPENPE_DSH_COMPACTION_PROOF: proofFile,
        }),
      },
      shell: false,
      windowsHide: true,
      detached: process.platform !== 'win32',
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    const pending = new Map();
    let nextId = 0,
      fragments = [],
      fragmentLength = 0,
      stderr = '',
      closed = false,
      stopping = false;
    const decoder = new StringDecoder('utf8');
    let notify = () => {};
    function send(message) {
      if (!proc.stdin.destroyed) proc.stdin.write(JSON.stringify(message) + '\n');
    }
    function rejectAll(error) {
      for (const waiter of pending.values()) {
        clearTimeout(waiter.timer);
        waiter.reject(error);
      }
      pending.clear();
    }
    function kill() {
      if (closed || stopping) return;
      stopping = true;
      stopOwnedProcess(proc, {
        closed: () => closed,
        signal: 'SIGTERM',
        timeoutMs: 3000,
      });
    }
    function abort() {
      rejectAll(new Error('Agent request cancelled.'));
      kill();
    }
    function rejectProtocol(message) {
      rejectAll(new Error(message));
      kill();
    }
    signal.addEventListener('abort', abort, { once: true });
    const pendingPhase = () => pending.values().next().value?.phase ?? 'startup';
    proc.stdin.on('error', (error) => rejectAll(acpFailure(provider, pendingPhase(), error)));
    proc.on('error', (error) => rejectAll(acpFailure(provider, pendingPhase(), error)));
    const exited = new Promise((resolve) =>
      proc.on('close', (code) => {
        closed = true;
        rejectAll(acpFailure(provider, pendingPhase(), { message: stderr }, code));
        resolve();
      }),
    );
    proc.stderr.on('data', (chunk) => {
      stderr = (stderr + chunk.toString()).slice(-12000);
    });
    proc.stdout.on('data', (chunk) => {
      if (signal.aborted || stopping) return;
      const decoded = decoder.write(chunk);
      let start = 0;
      while (start < decoded.length) {
        if (signal.aborted || stopping) return;
        const newline = decoded.indexOf('\n', start);
        const part = decoded.slice(start, newline < 0 ? undefined : newline);
        fragmentLength += part.length;
        if (fragmentLength > rawRecordLimit)
          return rejectProtocol('Agent protocol response is too large.');
        if (newline < 0) {
          fragments.push(part);
          return;
        }
        const line = fragments.length ? fragments.join('') + part : part;
        fragments = [];
        fragmentLength = 0;
        start = newline + 1;
        if (!line.trim()) continue;
        let message;
        try {
          message = JSON.parse(line);
        } catch {
          return rejectProtocol('Agent returned an invalid ACP response.');
        }
        if (!message || typeof message !== 'object' || Array.isArray(message))
          return rejectProtocol('Agent returned an invalid ACP response.');
        if (line.length > acpRecordLimit) {
          const update = message.params?.update;
          if (
            capabilities &&
            sessionId &&
            message.id === undefined &&
            message.method === 'session/update' &&
            message.params?.sessionId === sessionId &&
            typeof update?.toolCallId === 'string' &&
            ((update.sessionUpdate === 'tool_call' && projectToolNames.has(update.title)) ||
              (update.sessionUpdate === 'tool_call_update' &&
                (update.status === 'completed' || update.status === 'failed') &&
                Array.isArray(update.content)))
          )
            continue;
          return rejectProtocol('Agent protocol response is too large.');
        }
        if (message.method && message.id !== undefined) {
          if (message.method === 'session/request_permission') {
            const outcome =
              sessionId &&
              message.params?.sessionId === sessionId &&
              pending.values().next().value?.method === 'session/prompt' &&
              toolGate?.(message.params);
            send({
              jsonrpc: '2.0',
              id: message.id,
              result: { outcome: outcome || { outcome: 'cancelled' } },
            });
          } else
            send({
              jsonrpc: '2.0',
              id: message.id,
              error: {
                code: -32601,
                message: 'OpenPE does not grant filesystem, terminal or other client tools.',
              },
            });
        } else if (message.method) {
          try {
            notify(message);
          } catch (error) {
            rejectAll(error);
            kill();
          }
        } else {
          const waiter = pending.get(message.id);
          if (!waiter) continue;
          pending.delete(message.id);
          clearTimeout(waiter.timer);
          if (message.error) waiter.reject(acpFailure(provider, waiter.phase, message.error));
          else waiter.resolve(message.result);
        }
      }
    });
    function call(method, params, timeoutMs = options.timeoutMs || 30000) {
      if (closed || signal.aborted) return Promise.reject(new Error('Agent connection is closed.'));
      return new Promise((resolve, reject) => {
        const id = ++nextId;
        const phase =
          method === 'session/set_config_option' &&
          ['reasoning_effort', 'thought_level'].includes(params.configId)
            ? 'reasoning effort selection'
            : (acpPhase.get(method) ?? 'an ACP request');
        const timer = timeoutMs
          ? setTimeout(() => {
              pending.delete(id);
              reject(new Error(`${agentName(provider)} did not answer ${method}.`));
              kill();
            }, timeoutMs)
          : undefined;
        pending.set(id, { method, phase, resolve, reject, timer });
        send({ jsonrpc: '2.0', id, method, params });
      });
    }
    let sessionId,
      automaticCompaction = false,
      closedSession = false,
      result;
    try {
      const initialized = await call('initialize', {
        protocolVersion: 1,
        clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
        clientInfo: { name: 'openpe', version: '0.1.0' },
      });
      if (initialized?.protocolVersion !== 1)
        throw new Error('This Agent does not support ACP version 1.');
      const resume = initialized.agentCapabilities?.sessionCapabilities?.resume;
      const canResume = Boolean(resume && typeof resume === 'object' && !Array.isArray(resume));
      if (saved && !canResume) throw new Error(acpSessionError);
      const params = {
        cwd: workspace.directory,
        mcpServers,
        ...(toolGate && { _meta: { antigravity: { eagerMcpServers: [mcpServers[0].name] } } }),
      };
      const session = saved
        ? await call('session/resume', { ...params, sessionId: saved.id })
        : await call('session/new', params);
      sessionId = saved?.id ?? session?.sessionId;
      if (typeof sessionId !== 'string' || !sessionId || sessionId.length > 128)
        throw new Error('Agent did not create an ACP session.');
      if (proofFile && canResume)
        automaticCompaction = await hasACPCompactionProof(
          workspace.directory,
          proofFile,
          sessionId,
        );
      if (saved && !automaticCompaction)
        throw new Error('DeepSeek Harness could not verify automatic compaction for this session.');
      result = await task({
        call,
        session,
        sessionId,
        initialized,
        listen: (handler) => {
          notify = handler;
        },
      });
    } finally {
      if (sessionId && !closed && !signal.aborted && !stopping) {
        closedSession = await call('session/close', { sessionId }, 5000).then(
          () => true,
          () => false,
        );
      }
      signal.removeEventListener('abort', abort);
      if (!proc.stdin.destroyed) proc.stdin.end();
      kill();
      let exitTimer;
      await Promise.race([
        exited,
        new Promise((resolve) => {
          exitTimer = setTimeout(resolve, 5000);
        }),
      ]);
      clearTimeout(exitTimer);
      rejectAll(new Error('Agent connection closed.'));
    }
    if (closedSession && closed && !signal.aborted && automaticCompaction) {
      if (!saved) {
        const session = Object.freeze({
          workspace,
          id: sessionId,
          registryScope,
          close: closeWorkspace,
        });
        acpSessions.add(session);
        native.session = session;
      }
      retained = true;
    } else if (saved && !signal.aborted) {
      throw new Error('DeepSeek Harness could not close its private session.');
    }
    return result;
  } finally {
    // workspace.directory is an exact mkdtemp result, never a user/renderer path.
    if (!saved && !retained) await closeWorkspace();
  }
}

export async function listACPModels(provider, signal, options) {
  return withACPSession(provider, signal, options, async ({ call, session, sessionId }) => {
    const catalog = modelCatalog(provider, session);
    if (options.model === undefined || options.model === catalog.defaultModel) return catalog;
    const { catalog: configured } = await selectModel(
      provider,
      call,
      sessionId,
      session,
      options.model,
    );
    const selected = configured.models.find(({ id }) => id === options.model);
    return {
      ...catalog,
      models: catalog.models.map((model) => (model.id === options.model ? selected : model)),
    };
  });
}

export async function runACPAgent(provider, request, emit, signal, options) {
  const started = performance.now();
  try {
    return await withACPSession(
      provider,
      signal,
      options,
      async ({ call, session, sessionId, initialized, listen }) => {
        if (provider !== 'antigravity' && request.effort !== undefined)
          throw new Error(`${agentName(provider)} uses its configured reasoning effort.`);
        const effort = request.deepseekReasoningEffort;
        if (!validDeepSeekReasoningOverride(provider, request.model, effort)) {
          throw new Error('DeepSeek reasoning effort requires a valid model and effort value.');
        }
        const { catalog, session: active } = await selectModel(
          provider,
          call,
          sessionId,
          session,
          request.model,
        );
        const model = catalog.defaultModel;
        let reasoning = currentReasoning(catalog);
        if (provider === 'antigravity') {
          reasoning = antigravityThinking(active);
          if (request.effort !== undefined) {
            if (!reasoning.efforts.includes(request.effort))
              throw new Error(
                'The selected thinking level is not available for this Antigravity model.',
              );
            if (request.effort !== reasoning.currentValue) {
              const updated = await call('session/set_config_option', {
                sessionId,
                configId: 'thought_level',
                value: request.effort,
              });
              if (
                modelCatalog(provider, updated ?? {}).defaultModel !== model ||
                antigravityThinking(updated).currentValue !== request.effort
              )
                throw new Error('Antigravity CLI did not apply the selected thinking level.');
              reasoning = antigravityThinking(updated);
            }
          }
        } else if (effort !== undefined) {
          if (!reasoning?.options.some(({ value }) => value === effort))
            throw new Error(
              'The selected reasoning effort is not advertised for this DeepSeek model.',
            );
          if (reasoning.currentValue !== effort) {
            const configured = modelCatalog(
              provider,
              (await call('session/set_config_option', {
                sessionId,
                configId: 'reasoning_effort',
                value: effort,
              })) ?? {},
            );
            reasoning = currentReasoning(configured);
            if (configured.defaultModel !== model || reasoning?.currentValue !== effort)
              throw new Error('DeepSeek Harness did not apply the selected reasoning effort.');
          }
        }
        if (model !== undefined)
          emit({
            type: 'agent-info',
            model,
            ...(reasoning?.currentValue !== undefined && { reasoningEffort: reasoning.currentValue }),
          });
        const images =
          options.images ??
          (request.annotations || []).map((annotation) => ({
            data: annotation.image.dataUrl.split(',')[1],
          }));
        if (images.length && !initialized.agentCapabilities?.promptCapabilities?.image)
          throw new Error(
            `${agentName(provider)} does not advertise image support. Remove the attachments or choose another Agent.`,
          );
        let hasText = false;
        listen((message) => {
          if (signal.aborted) return;
          if (message.method !== 'session/update' || message.params?.sessionId !== sessionId)
            return;
          const update = message.params.update;
          if (
            update?.sessionUpdate === 'agent_thought_chunk' &&
            update.content?.type === 'text' &&
            typeof update.content.text === 'string'
          )
            emit({
              type: 'process',
              id: `${provider}-thought`,
              text: update.content.text,
              append: true,
            });
          if (
            update?.sessionUpdate === 'agent_message_chunk' &&
            update.content?.type === 'text' &&
            typeof update.content.text === 'string'
          ) {
            if (update.content.text.trim()) hasText = true;
            emit({ type: 'text-delta', delta: update.content.text });
          }
          // Only the private tool registration can call the OpenPE bridge.
        });
        emit({
          type: 'status',
          stage: 'responding',
          text: `${agentName(provider)} is responding…`,
        });
        const prompt = [
          { type: 'text', text: request.prompt },
          ...images.map((image) => ({
            type: 'image',
            mimeType: 'image/png',
            data: image.data,
          })),
        ];
        const result = await call('session/prompt', { sessionId, prompt }, 0);
        if (result?.stopReason !== 'end_turn')
          throw new Error(
            `${agentName(provider)} stopped before completing the response (${result?.stopReason || 'unknown'}).`,
          );
        if (!hasText) throw new Error('The Agent returned no response content.');
        return { outcome: 'completed' };
      },
    );
  } catch (error) {
    if (signal.aborted) return { outcome: 'cancelled' };
    throw error;
  } finally {
    emit({ type: 'timing', timings: { completedMs: Math.round(performance.now() - started) } });
  }
}
