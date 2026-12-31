import { spawn } from 'node:child_process';
import { includeModel, modelLines, optionalModelWaitMs } from './catalog.mjs';
import { resolveAgent } from './service.mjs';
import {
  agentModelLimit,
  isAgentProvider,
  isProviderReasoningEffort,
  validModelDiscovery,
  validModelId,
} from '../generated/agent-provider-format.mjs';
import { rawCodexIsolationArgs, verifyPiIsolation } from './provider-runtime.mjs';
import { listPiModels } from './pi.mjs';
import { stopOwnedProcess } from '../owned-process.mjs';

const claudeModelAlias = /^(?:default|best|opus|sonnet|haiku|fable|opusplan)(?:\[1m\])?$/;

// Model discovery exchanges public catalog metadata with the installed runtime.
// Each session closes without submitting a prompt.
export async function listAgentModels(provider, cwd, signal, options = {}) {
  if (!isAgentProvider(provider)) throw new Error('Unknown agent.');
  if (!validModelDiscovery(provider, options.model, options.preferredModel))
    throw new Error('Invalid model discovery request.');
  if (signal.aborted) throw new Error('Model loading cancelled.');
  const launch = await (options.resolve || resolveAgent)(provider, { signal });
  if (signal.aborted) throw new Error('Model loading cancelled.');
  if (provider === 'deepseek' || provider === 'antigravity') {
    const { listACPModels } = await import('./acp.mjs');
    return listACPModels(provider, signal, {
      launch,
      timeoutMs: options.timeoutMs,
      model: options.model,
      preferredModel: options.preferredModel,
    });
  }
  if (provider === 'pi') {
    await verifyPiIsolation(launch, { ...options, signal });
    return listPiModels(launch, cwd, signal, options);
  }
  return new Promise((resolve, reject) => {
    const args =
      provider === 'claude'
        ? [
            '-p',
            '--bare',
            '--input-format',
            'stream-json',
            '--output-format',
            'stream-json',
            '--verbose',
            '--no-session-persistence',
            '--tools',
            '',
            '--strict-mcp-config',
            '--mcp-config',
            '{"mcpServers":{}}',
          ]
        : ['app-server', '--listen', 'stdio://', ...(options.raw ? rawCodexIsolationArgs : [])];
    const proc = spawn(launch.file, [...launch.args, ...args], {
      cwd,
      env: launch.env,
      windowsHide: true,
      shell: false,
      detached: process.platform !== 'win32',
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let closed = false,
      settled = false,
      stopping = false,
      stopTimer,
      configTimer;
    const configId = 2;
    let nextId = 3,
      pendingId = 1,
      inspected = 0;
    let catalogDone = false,
      configDone = false,
      useRecommendation = false;
    let defaultModel = null;
    let recommendedModel = null;
    const models = new Map();
    const cursors = new Set();
    const kill = () => {
      // An exited child may still have open pipes. Never launch a PID-based
      // helper after exit, and share one stop attempt with the EOF grace timer.
      if (closed || stopping || proc.exitCode !== null || proc.signalCode !== null) return;
      stopping = true;
      stopOwnedProcess(proc, {
        closed: () => closed,
        signal: 'SIGTERM',
        timeoutMs: 1000,
      });
    };
    const finish = (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      clearTimeout(configTimer);
      signal.removeEventListener('abort', abort);
      proc.stdin.end();
      if (!closed) stopTimer = setTimeout(kill, 300);
      if (error) reject(error);
      else
        resolve({
          models: [...models.values()],
          defaultModel: useRecommendation
            ? models.get(recommendedModel)?.textInput === false
              ? null
              : recommendedModel
            : defaultModel,
        });
    };
    const abort = () => {
      kill();
      finish(new Error('Model loading cancelled.'));
    };
    const timer = setTimeout(() => {
      kill();
      finish(catalogDone ? undefined : new Error('Model list timed out. Retry loading models.'));
    }, options.timeoutMs || 15000);
    const send = (value) => {
      if (!proc.stdin.destroyed) proc.stdin.write(JSON.stringify(value) + '\n');
    };
    const list = (cursor) => {
      pendingId = nextId++;
      send({
        id: pendingId,
        method: 'model/list',
        params: { limit: 100, includeHidden: true, ...(cursor ? { cursor } : {}) },
      });
    };
    const consume = (line) => {
      if (settled || !line.trim()) return;
      let e;
      try {
        e = JSON.parse(line);
      } catch {
        return;
      }
      if (!e || typeof e !== 'object' || Array.isArray(e))
        return finish(new Error('The CLI returned an invalid model response.'));
      if (provider === 'claude') {
        if (e.type === 'control_request')
          return finish(
            new Error(
              'Model discovery requested an interactive action. Use your CLI to resolve it.',
            ),
          );
        if (e.type !== 'control_response' || e.response?.request_id !== 'openpe-models') return;
        if (e.response.subtype !== 'success')
          return finish(new Error('Could not load Claude models. Update Claude Code and retry.'));
        const catalog = e.response.response?.models;
        if (!Array.isArray(catalog) || catalog.length > agentModelLimit)
          return finish(
            new Error('Claude Code returned an invalid model list. Update Claude Code and retry.'),
          );
        // Default can be the only row resolving to a concrete model. Its
        // controls describe the automatic choice. Prefer the model's own
        // declaration whenever both rows resolve to the same ID.
        const defaults = new Map();
        for (const item of catalog) {
          if (!item || !validModelId(item.value)) continue;
          if (item.resolvedModel !== undefined && !validModelId(item.resolvedModel))
            return finish(new Error('Claude Code returned an invalid resolved model ID.'));
          const id = item.resolvedModel ?? item.value;
          if (claudeModelAlias.test(id)) continue;
          const model = {
            id,
            label: id,
            description: typeof item.description === 'string' ? item.description.slice(0, 300) : id,
            ...(item.supportsEffort === false
              ? { efforts: [] }
              : Array.isArray(item.supportedEffortLevels)
                ? {
                    efforts: [
                      ...new Set(
                        item.supportedEffortLevels.filter((effort) =>
                          isProviderReasoningEffort('claude', effort),
                        ),
                      ),
                    ],
                  }
                : {}),
          };
          const target = item.value === 'default' ? defaults : models;
          const existing = target.get(id);
          if (existing) {
            if (
              JSON.stringify(existing.efforts?.slice().sort()) !==
              JSON.stringify(model.efforts?.slice().sort())
            )
              return finish(new Error('Claude Code returned conflicting model effort metadata.'));
          } else target.set(id, model);
        }
        for (const [id, model] of defaults) if (!models.has(id)) models.set(id, model);
        if (!models.size)
          return finish(
            new Error('Claude Code returned no concrete model IDs. Update Claude Code and retry.'),
          );
        return finish();
      }
      if (e.id !== undefined && e.method) {
        send({
          id: e.id,
          error: { code: -32601, message: 'OpenPE does not grant interactive requests.' },
        });
        return finish(
          new Error('Model discovery requested an interactive action. Use your CLI to resolve it.'),
        );
      }
      if (e.id === configId && pendingId !== 1 && !configDone) {
        const config = e.result?.config;
        if (!e.error && config && typeof config === 'object' && !Array.isArray(config)) {
          if (validModelId(config.model)) defaultModel = config.model;
          else if (config.model === null) useRecommendation = true;
        }
        configDone = true;
        if (catalogDone) finish();
        return;
      }
      if (e.id !== pendingId || catalogDone) return;
      if (e.error)
        return finish(new Error('Could not load Codex models. Check the CLI and retry.'));
      if (e.id === 1) {
        send({ method: 'initialized', params: {} });
        list();
        send({ id: configId, method: 'config/read', params: { includeLayers: false, cwd } });
        return;
      }
      if (!Array.isArray(e.result?.data))
        return finish(new Error('The CLI returned an invalid model list. Update Codex and retry.'));
      inspected += e.result.data.length;
      if (inspected > 2 * agentModelLimit)
        return finish(new Error('The CLI returned too many model records.'));
      for (const item of e.result.data) {
        if (!item || typeof item !== 'object' || !validModelId(item.model)) continue;
        const textInput =
          !Array.isArray(item.inputModalities) || item.inputModalities.includes('text');
        if (item.isDefault === true && textInput && recommendedModel === null)
          recommendedModel = item.model;
        includeModel(models, {
          id: item.model,
          label:
            typeof item.displayName === 'string' && item.displayName.trim()
              ? item.displayName.trim().slice(0, 100)
              : item.model,
          description: item.model,
          ...(!textInput && { textInput: false }),
          ...(Array.isArray(item.supportedReasoningEfforts)
            ? {
                efforts: [
                  ...new Set(
                    item.supportedReasoningEfforts
                      .map((e) => e?.reasoningEffort)
                      .filter((effort) => isProviderReasoningEffort('codex', effort)),
                  ),
                ],
              }
            : {}),
        });
      }
      if (models.size > agentModelLimit)
        return finish(new Error('The CLI returned too many models. Check your CLI configuration.'));
      const cursor = e.result.nextCursor;
      if (cursor != null) {
        if (
          typeof cursor !== 'string' ||
          !cursor.length ||
          cursor.length > 2000 ||
          cursors.has(cursor) ||
          cursors.size >= 63
        )
          return finish(
            new Error(
              'The CLI model list exceeded its supported size. Check your CLI configuration.',
            ),
          );
        cursors.add(cursor);
        list(cursor);
      } else {
        catalogDone = true;
        // The effective default is optional. Never discard a complete list
        // or guess the user's choice if config/read stalls or is unavailable.
        if (configDone) return finish();
        configTimer = setTimeout(() => finish(), optionalModelWaitMs);
      }
    };
    proc.on('spawn', () => {
      if (signal.aborted) return abort();
      if (provider === 'claude') {
        send({
          type: 'control_request',
          request_id: 'openpe-models',
          request: { subtype: 'initialize', hooks: null },
        });
        return;
      }
      send({
        id: 1,
        method: 'initialize',
        params: { clientInfo: { name: 'openpe', version: '0.1.0' } },
      });
    });
    const lines = modelLines(consume, finish);
    proc.stdout.on('data', (data) => {
      if (!settled) lines.write(data);
    });
    proc.stderr.resume();
    proc.stdin.on('error', () => finish(new Error('The model discovery connection closed.')));
    proc.on('error', () =>
      finish(new Error('Could not start model discovery. Check the selected CLI.')),
    );
    proc.on('close', (code) => {
      closed = true;
      clearTimeout(stopTimer);
      if (!settled) lines.end();
      if (catalogDone)
        finish(code === 0 ? undefined : new Error('The CLI stopped during model discovery.'));
      if (!settled)
        finish(
          new Error(
            provider === 'claude'
              ? 'Claude Code closed before returning its model list. Update Claude Code for isolated model discovery and retry.'
              : 'The CLI closed before returning its model list.',
          ),
        );
    });
    signal.addEventListener('abort', abort, { once: true });
    if (signal.aborted) abort();
  });
}
