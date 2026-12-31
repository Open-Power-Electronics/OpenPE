import { createTurnAccess } from './agent-turn.mjs';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { StringDecoder } from 'node:string_decoder';
import { includeModel, modelLines, optionalModelWaitMs } from './catalog.mjs';
import { performance } from 'node:perf_hooks';
import { piIsolationFlags, piToolAllowlistFlag } from './provider-runtime.mjs';
import { stopOwnedProcess } from '../owned-process.mjs';
import { createEventNormalizer } from './events.mjs';
import {
  agentModelLimit,
  providerReasoningEfforts,
  validAgentModelId,
  validModelId,
} from '../generated/agent-provider-format.mjs';
import { agentCapabilityConnection, agentCapabilityLimits } from './agent-capabilities.mjs';
import { matchesPiToolNames, piToolNames, piToolProofType } from './pi-tools.mjs';
import { lstat, mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  assertCanonicalParent,
  assertContainedPath,
  canonicalDirectory,
  samePath,
} from '../host-path.cjs';

const piEventLimit = 2_000_000;
// A transcript echo can include both capability arguments and textual results
// encoded again as JSON strings. Allow that escaping and the ordinary envelope.
const piEchoLimit =
  2 * (agentCapabilityLimits.inputBytes + agentCapabilityLimits.resultBytes) + piEventLimit;
const piTranscriptEcho =
  /^(?:\{"type":"(?:agent_end|turn_end)"|\{"type":"message_(?:start|end)","message":\{"role":"user")[,}]/;
const piToolEcho =
  /^(?:\{"type":"tool_execution_(?:start|update|end)"|\{"type":"message_(?:start|end)","message":\{"role":"toolResult"),"toolCallId":"(?:\\.|[^"\\])*","toolName":"([a-z_]+)"[,}]/;

const piSessions = new WeakMap();
const piSessionError = 'Pi could not verify the private OpenPE session.';
class PiNativeSessionUnavailable extends Error {}

async function createPiSession() {
  let created;
  const close = async () => {
    try {
      await rm(created, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    } catch {
      throw new Error('Pi could not remove its private OpenPE session.');
    }
  };
  try {
    created = await mkdtemp(path.join(tmpdir(), 'openpe-pi-session-'));
    const directory = await canonicalDirectory(created, { message: piSessionError });
    return { directory, id: randomUUID(), close };
  } catch {
    if (created) await close();
    throw new Error(piSessionError);
  }
}

function piReportedSession(session, state) {
  const file = state.sessionFile;
  if (
    state.sessionId !== session.id ||
    typeof file !== 'string' ||
    !path.isAbsolute(file) ||
    !samePath(path.dirname(file), session.directory.canonical) ||
    !path.basename(file).endsWith(`_${session.id}.jsonl`) ||
    (session.file && !samePath(file, session.file))
  )
    throw new Error(piSessionError);
  return file;
}

async function verifyPiSessionFile(session, file) {
  try {
    const { directory } = session;
    await assertCanonicalParent(directory.canonical, directory.canonical, piSessionError);
    const contained = await assertContainedPath(directory, file, {
      message: piSessionError,
      kind: 'file',
    });
    if ((await lstat(contained)).nlink !== 1) throw new Error(piSessionError);
  } catch {
    throw new Error(piSessionError);
  }
}

function piNativeFailure(phase, error, exitCode) {
  // Native diagnostics may carry the endpoint, request body or credentials.
  const detail = typeof error === 'string' ? error.slice(0, 12000) : '';
  if (
    /\b(?:401|403|unauthorized|authentication[_ ](?:failed|required|error)|(?:no|invalid|missing) API key)\b/i.test(
      detail,
    )
  )
    return new Error(`Pi authentication failed during ${phase}. Check the model sign-in in Pi.`);
  if (/\b(?:402|insufficient[_ ](?:quota|balance|credits?)|quota[_ ]exceeded)\b/i.test(detail))
    return new Error(`The Pi model provider quota was exhausted during ${phase}.`);
  if (/\b(?:429|rate[_ -]limit(?:ed|[_ ]error)?)\b/i.test(detail))
    return new Error(`The Pi model provider rate limit was reached during ${phase}. Retry later.`);
  if (
    /\b(?:fetch failed|connection error|connection (?:reset|refused|still unavailable)|ECONNRESET|ECONNREFUSED|ENOTFOUND|EAI_AGAIN|ENETUNREACH|EHOSTUNREACH|ETIMEDOUT|UND_ERR_CONNECT_TIMEOUT|CERT_HAS_EXPIRED|SELF_SIGNED_CERT_IN_CHAIN|UNABLE_TO_VERIFY_LEAF_SIGNATURE)\b/i.test(
      detail,
    )
  )
    return new Error(
      `Pi could not connect during ${phase}. Check the provider endpoint and network access in Pi.`,
    );
  if (exitCode !== undefined)
    return new Error(
      `Pi stopped during ${phase} (${exitCode === null ? 'signal' : `exit ${exitCode}`}).`,
    );
  return new Error(`Pi failed during ${phase}. Check the model and configuration in Pi.`);
}

function piModelId(model) {
  if (!validModelId(model?.provider) || typeof model.id !== 'string' || model.id.length > 512)
    return;
  const id = `${model.provider}/${model.id}`;
  if (validAgentModelId('pi', id)) return id;
}

// Pi publishes its per-model native thinking-level map through the RPC catalog.
// Unmapped ordinary levels use the provider's default mapping; xhigh/max require
// explicit support. A null mapping disables a level, including off.
function piModelEfforts(model) {
  if (!model.reasoning) return ['off'];
  const mapping = model.thinkingLevelMap || {};
  return providerReasoningEfforts.pi.filter(
    (effort) =>
      mapping[effort] !== null &&
      (!['xhigh', 'max'].includes(effort) || mapping[effort] !== undefined),
  );
}

// The Pi client sends only state/catalog queries and one prompt. The RPC bash,
// resource, session-file and extension control commands are never exposed.
async function piRPC(launch, cwd, signal, options, handlers) {
  if (options.piSession?.transport)
    return options.piSession.transport.run(signal, options, handlers);
  const toolNames = piToolNames(options.capabilities, options.questions);
  if (!toolNames.length) return piRPCSession(launch, cwd, signal, options, handlers);
  signal.throwIfAborted();
  const capabilities = options.capabilities
    ? agentCapabilityConnection(options.capabilities.url, options.capabilities.token)
    : null;
  // External Pi cannot read Electron's ASAR. Copy only the fixed extension and
  // its shared tool transport to the private directory.
  const directory =
    options.piSession?.directory.canonical ??
    (await mkdtemp(path.join(tmpdir(), 'openpe-pi-tools-')));
  try {
    await Promise.all(
      ['pi-tools.mjs', 'agent-capabilities.mjs', 'agent-turn.mjs'].map(async (file) =>
        writeFile(path.join(directory, file), await readFile(new URL(file, import.meta.url))),
      ),
    );
    return await piRPCSession(
      launch,
      cwd,
      signal,
      { ...options, capabilities, extension: path.join(directory, 'pi-tools.mjs'), toolNames },
      handlers,
    );
  } finally {
    if (!options.piSession)
      await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
}

function piRPCSession(launch, cwd, signal, options, handlers) {
  if (signal.aborted) return Promise.reject(new Error('Pi connection cancelled.'));
  const access =
    options.piSession && createTurnAccess(options.piSession.directory.canonical, options);
  const { timeoutMs, timeoutMessage, failurePhase } = options;
  const toolNames = options.toolNames ?? [];
  let toolsProven = false;
  const env = Object.fromEntries(
    Object.entries(launch.env ?? {}).filter(
      ([name]) =>
        !/^OPENPE_((AGENT_BRIDGE|QUESTIONS)_(URL|TOKEN)|TURN_(KEY|FILE|SCOPE))$/i.test(name),
    ),
  );
  const proc = spawn(
    launch.file,
    [
      ...launch.args,
      '--mode',
      'rpc',
      ...(options.piSession
        ? piIsolationFlags.filter((flag) => flag !== '--no-session')
        : piIsolationFlags),
      ...(options.piSession
        ? [
            '--session-dir',
            options.piSession.directory.canonical,
            '--session-id',
            options.piSession.id,
          ]
        : []),
      // Pi treats --no-tools alone as an empty allowlist, including extension tools.
      ...(options.extension
        ? [piToolAllowlistFlag, toolNames.join(','), '--extension', options.extension]
        : []),
      ...(options.model ? ['--model', options.model] : []),
      ...(options.effort ? ['--thinking', options.effort] : []),
    ],
    {
      cwd,
      env: {
        ...env,
        ...access?.env,
        ...(!access && options.capabilities
          ? {
              OPENPE_AGENT_BRIDGE_URL: options.capabilities.url,
              OPENPE_AGENT_BRIDGE_TOKEN: options.capabilities.token,
            }
          : {}),
        ...(!access && options.questions
          ? {
              OPENPE_QUESTIONS_URL: options.questions.url,
              OPENPE_QUESTIONS_TOKEN: options.questions.token,
            }
          : {}),
      },
      windowsHide: true,
      shell: false,
      detached: process.platform !== 'win32',
      stdio: ['pipe', 'pipe', 'pipe'],
    },
  );
  const decoder = new StringDecoder('utf8');
  let buffer = '',
    stderr = '',
    discardedEchoChars = 0,
    promptSent = false,
    settled = true,
    closed = false,
    stopping = false,
    turn,
    timer,
    deferred,
    closing;
  const exited = Promise.withResolvers();
  const kill = () => {
    if (closed || stopping) return;
    stopping = true;
    stopOwnedProcess(proc, {
      closed: () => closed,
      signal: 'SIGTERM',
      timeoutMs: 3000,
    });
  };
  const available = () =>
    settled &&
    !buffer &&
    !discardedEchoChars &&
    !closed &&
    !closing &&
    !stopping &&
    !proc.stdin.destroyed &&
    proc.exitCode === null &&
    proc.signalCode === null;
  const close = () =>
    (closing ??= (async () => {
      if (closed) return;
      proc.stdin.end();
      const stopTimer = setTimeout(kill, 500);
      let limit;
      try {
        await Promise.race([
          exited.promise,
          new Promise((_, reject) => {
            limit = setTimeout(
              () => reject(new Error('Pi could not close its private session.')),
              4500,
            );
          }),
        ]);
      } finally {
        clearTimeout(stopTimer);
        clearTimeout(limit);
      }
    })());
  const finish = (error, result) => {
    if (settled) return;
    settled = true;
    clearTimeout(timer);
    signal.removeEventListener('abort', abort);
    try {
      access?.clear();
    } catch (failure) {
      error ??= failure;
    }
    const waiter = deferred;
    turn = handlers = deferred = undefined;
    if (error) kill();
    const complete = () => (error ? waiter.reject(error) : waiter.resolve(result));
    if (error || !access) void close().then(complete, waiter.reject);
    else complete();
  };
  const abort = () => finish(new Error('Pi connection cancelled.'));
  const onTimeout = () => {
    const catalog = handlers?.catalog?.();
    if (catalog) return finish(null, catalog);
    finish(
      new Error(timeoutMessage || 'Pi connection timed out. Check the CLI connection and retry.'),
    );
  };

  const send = (record) => {
    if (settled || proc.stdin.destroyed) return;
    if (record.type === 'prompt') {
      access?.bind(turn);
      promptSent = true;
    }
    proc.stdin.write(JSON.stringify(record) + '\n');
  };
  const phase = () => (promptSent ? 'the model turn' : failurePhase || 'RPC startup');
  // Pi repeats tool arguments/results and input images on RPC stdout, including
  // aggregate events unused by OpenPE. Stream past those native JSONL echoes
  // without buffering or forwarding their content. A tool echo must prove its
  // name before the large body can be ignored.
  const isEcho = (line) => {
    const header = line.slice(0, 2048);
    if (piTranscriptEcho.test(header)) return true;
    const tool = piToolEcho.exec(header)?.[1];
    return toolsProven && toolNames.includes(tool);
  };
  const tooLarge = () => finish(new Error('Pi event exceeds the 2 MB limit.'));
  const echoTooLarge = () => finish(new Error('Pi transcript echo exceeds the adapter limit.'));
  const consume = (line) => {
    if (!line.trim()) return;
    if (settled) {
      kill();
      return;
    }
    if (line.length > piEventLimit && !options.discovery) {
      if (!isEcho(line)) tooLarge();
      else if (line.length > piEchoLimit) echoTooLarge();
      return;
    }
    let event;
    try {
      event = JSON.parse(line);
    } catch {
      return finish(new Error('Pi returned an invalid RPC event.'));
    }
    try {
      if (
        line.length > piEventLimit &&
        !(
          event?.type === 'response' &&
          event.id === 'openpe-models' &&
          event.command === 'get_available_models' &&
          event.success === true
        )
      )
        return tooLarge();
      if (event.type === 'response' && event.success === false)
        throw piNativeFailure(phase(), event.error);
      if (event.type === 'extension_error')
        throw new Error('Pi could not initialize or run the scoped OpenPE tools.');
      if (event.type === 'entry_appended' && event.entry?.customType === piToolProofType) {
        if (
          !toolNames.length ||
          toolsProven ||
          event.entry.type !== 'custom' ||
          !matchesPiToolNames(event.entry.data, toolNames)
        )
          throw new Error('Pi did not activate exactly the scoped OpenPE tools.');
        toolsProven = true;
        return;
      }
      if (
        event.type === 'response' &&
        event.id === 'openpe-state' &&
        toolNames.length &&
        !toolsProven
      )
        throw new Error('Pi did not prove the scoped OpenPE tools before prompting.');
      if (
        event.type === 'extension_ui_request' ||
        (event.type?.startsWith('tool_execution_') &&
          (!toolsProven || !toolNames.includes(event.toolName)))
      )
        throw new Error('Pi attempted a tool or interactive action in an isolated OpenPE session.');
      handlers.record(
        event,
        send,
        (value) => finish(null, value),
        () => clearTimeout(timer),
      );
    } catch (error) {
      finish(error);
    }
  };
  const receive = (text) => {
    if (settled) {
      if (text.trim()) kill();
      return;
    }
    if (discardedEchoChars) {
      const end = text.indexOf('\n');
      discardedEchoChars += end < 0 ? text.length : end;
      if (discardedEchoChars > piEchoLimit) return echoTooLarge();
      if (end < 0) return;
      text = text.slice(end + 1);
      discardedEchoChars = 0;
    }
    buffer += text;
    let end;
    while ((end = buffer.indexOf('\n')) >= 0) {
      consume(buffer.slice(0, end));
      buffer = buffer.slice(end + 1);
    }
    if (buffer.length <= piEventLimit || settled) return;
    if (!isEcho(buffer)) return tooLarge();
    if (buffer.length > piEchoLimit) return echoTooLarge();
    discardedEchoChars = buffer.length;
    buffer = '';
  };
  function run(nextSignal, next, callbacks) {
    if (!available()) throw new Error(piSessionError);
    signal = nextSignal;
    turn = next;
    handlers = callbacks;
    const waiter = (deferred = Promise.withResolvers());
    promptSent = settled = false;
    stderr = '';
    timer = setTimeout(onTimeout, timeoutMs || 30000);
    signal.addEventListener('abort', abort, { once: true });
    const start = () => {
      if (settled) return;
      try {
        signal.throwIfAborted();
        handlers.start(send);
      } catch (error) {
        finish(error);
      }
    };
    if (signal.aborted) abort();
    else if (proc.pid) start();
    else proc.once('spawn', start);
    return waiter.promise;
  }
  const catalogLines = options.discovery && modelLines(consume, finish);
  proc.stdout.on('data', (data) => {
    if (catalogLines) {
      if (!settled) catalogLines.write(data);
    } else receive(decoder.write(data));
  });
  proc.stderr.on('data', (data) => {
    stderr = (stderr + data.toString()).slice(-4000);
  });
  proc.stdin.on('error', () => finish(new Error('The Pi RPC input connection closed.')));
  proc.on('error', () => finish(new Error('Could not start the installed Pi runtime.')));
  proc.on('close', (code) => {
    closed = true;
    exited.resolve();
    if (catalogLines) {
      if (!settled) catalogLines.end();
      if (!settled && code === 0) {
        const catalog = handlers.catalog();
        if (catalog) finish(null, catalog);
      }
    } else {
      receive(decoder.end());
      if (!discardedEchoChars) consume(buffer);
    }
    if (!settled) finish(piNativeFailure(phase(), stderr, code));
  });
  if (options.piSession)
    options.piSession.transport = { run, available, close, exited: exited.promise };
  return run(signal, options, handlers);
}

function piSessionHandle(session) {
  let closing;
  return Object.freeze({
    isAvailable: () => !closing && session.transport.available(),
    close: () =>
      (closing ??= (async () => {
        await session.transport?.close();
        await session.close();
      })()),
  });
}

export async function runPiAgent(request, prompt, launch, cwd, emit, signal, options = {}) {
  const images =
    options.images ??
    (request.annotations || []).map((annotation) => ({
      mimeType: 'image/png',
      data: annotation.image.dataUrl.slice('data:image/png;base64,'.length),
    }));
  const started = performance.now();
  const timings = {};
  const mark = (key) => {
    if (timings[key] !== undefined) return;
    timings[key] = Math.round(performance.now() - started);
    emit({ type: 'timing', timings: { ...timings } });
  };
  let normalize;
  const native = options.nativeSession;
  let submitted = false,
    hasText = false,
    piSession,
    ownedSession,
    sessionFile,
    automaticCompaction = false;
  if (!native?.continuing) emit({ type: 'status', stage: 'starting', text: 'Starting Pi…' });
  try {
    if (native?.continuing) {
      piSession = piSessions.get(native.session);
      if (!piSession?.transport.available()) throw new Error(piSessionError);
      await verifyPiSessionFile(piSession, piSession.file);
    } else if (native) {
      ownedSession = piSession = await createPiSession();
    }
    const runTurn = () =>
      piRPC(
        launch,
        cwd,
        signal,
        { ...options, piSession, model: request.model, effort: request.effort },
        {
          start(send) {
            mark('spawnedMs');
            if (!native?.continuing)
              emit({ type: 'status', stage: 'initializing', text: 'Connecting to Pi…' });
            send({ id: 'openpe-state', type: 'get_state' });
          },
          record(event, send, finish, ready) {
            mark('firstEventMs');
            if (event.type === 'response' && event.id === 'openpe-state' && !submitted) {
              const state = event.data || {};
              if (state.isStreaming || state.isCompacting)
                throw new Error('Pi has not finished its previous turn.');
              const model = piModelId(state.model);
              if (request.model !== undefined && model !== request.model)
                throw new Error('Pi did not apply the selected model.');
              if (request.effort !== undefined && state.thinkingLevel !== request.effort)
                throw new Error(
                  `Pi did not apply the configured reasoning effort (${request.effort}). Choose a supported level and retry.`,
                );
              if (piSession) {
                if (
                  !native.continuing &&
                  (state.sessionId === undefined || state.sessionFile == null)
                )
                  throw new PiNativeSessionUnavailable();
                sessionFile = piReportedSession(piSession, state);
                automaticCompaction = state.autoCompactionEnabled === true;
                if (native.continuing && !automaticCompaction)
                  throw new Error('Pi automatic compaction is disabled for this session.');
              }
              normalize = createEventNormalizer('pi', state.model?.contextWindow);
              submitted = true;
              mark('readyMs');
              emit({
                type: 'agent-info',
                model,
                reasoningEffort: state.thinkingLevel,
              });
              mark('submittedMs');
              ready();
              send({
                id: 'openpe-prompt',
                type: 'prompt',
                message: prompt,
                ...(images.length
                  ? {
                      images: images.map((image) => ({
                        type: 'image',
                        mimeType: 'image/png',
                        data: image.data,
                      })),
                    }
                  : {}),
              });
              return;
            }
            if (
              event.type === 'response' &&
              event.id === 'openpe-prompt' &&
              event.data?.disposition === 'handled'
            )
              throw new Error('Pi did not start a model response for this request.');
            if (!submitted) return;
            for (const item of normalize(event)) {
              if (item.type === 'error') {
                if (event.aborted) throw new Error('Pi interrupted this response.');
                throw piNativeFailure('the model turn', item.text);
              }
              if (item.type === 'complete') {
                if (!submitted || !hasText)
                  throw new Error('No content returned. Check your Pi model and sign-in.');
                finish();
              } else {
                if (item.type === 'text-delta' && item.delta.trim()) hasText = true;
                if (item.type === 'text-replace') hasText = Boolean(item.text.trim());
                if (hasText && (item.type === 'text-delta' || item.type === 'text-replace'))
                  mark('firstTextMs');
                emit(item);
              }
            }
          },
        },
      );
    try {
      await runTurn();
    } catch (error) {
      if (!(error instanceof PiNativeSessionUnavailable)) throw error;
      piSession = undefined;
      await runTurn();
    }
    if (piSession && automaticCompaction) {
      signal.throwIfAborted();
      await verifyPiSessionFile(piSession, sessionFile);
      signal.throwIfAborted();
      if (ownedSession) {
        piSession.file = sessionFile;
        const handle = piSessionHandle(piSession);
        piSessions.set(handle, piSession);
        void piSession.transport.exited.then(handle.close).catch(() => {});
        native.session = handle;
        ownedSession = undefined;
      }
    }
    mark('completedMs');
    return { outcome: 'completed', timings };
  } catch (error) {
    mark('completedMs');
    if (signal.aborted) return { outcome: 'cancelled', timings };
    emit({ type: 'error', text: error.message });
    return { outcome: 'failed', timings };
  } finally {
    if (ownedSession) await piSessionHandle(ownedSession).close();
  }
}

export async function listPiModels(launch, cwd, signal, options = {}) {
  let models,
    stateTimer,
    defaultModel = null,
    stateReceived = false;
  // Only a validated list can stand on its own if the optional state reply
  // misses the deadline or the discovery process exits normally.
  const catalog = () => models && { models, defaultModel };
  return piRPC(
    launch,
    cwd,
    signal,
    {
      ...options,
      discovery: true,
      timeoutMs: options.timeoutMs || 15000,
      failurePhase: 'model discovery',
    },
    {
      catalog,
      start(send) {
        send({ id: 'openpe-models', type: 'get_available_models' });
        send({ id: 'openpe-state', type: 'get_state' });
      },
      record(event, _send, finish) {
        if (event.type !== 'response') return;
        if (event.id === 'openpe-models') {
          if (
            models ||
            event.command !== 'get_available_models' ||
            event.success !== true ||
            !Array.isArray(event.data?.models)
          )
            throw new Error('Pi returned an invalid model list.');
          if (event.data.models.length > agentModelLimit)
            throw new Error(
              `Pi returned more than ${agentModelLimit} models. Narrow the CLI configuration.`,
            );
          const unique = new Map();
          for (const item of event.data.models) {
            const id = piModelId(item);
            if (!id) continue;
            includeModel(unique, {
              id,
              label:
                typeof item.name === 'string' && item.name.trim()
                  ? item.name.trim().slice(0, 100)
                  : item.id,
              description: id,
              ...(Array.isArray(item.input) &&
                !item.input.includes('text') && { textInput: false }),
              efforts: piModelEfforts(item),
            });
          }
          models = [...unique.values()];
          if (!stateReceived) stateTimer = setTimeout(() => finish(catalog()), optionalModelWaitMs);
        }
        if (event.id === 'openpe-state') {
          if (stateReceived || event.command !== 'get_state' || event.success !== true)
            throw new Error('Pi returned invalid model state.');
          stateReceived = true;
          defaultModel = piModelId(event.data?.model) ?? null;
        }
        if (models && stateReceived) finish(catalog());
      },
    },
  ).finally(() => clearTimeout(stateTimer));
}
