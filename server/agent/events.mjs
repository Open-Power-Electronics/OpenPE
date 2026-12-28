import { validAgentModelId } from '../generated/agent-provider-format.mjs';

const tokenCount = (value) => Number.isSafeInteger(value) && value >= 0;

function contextUsage(usedTokens, windowTokens) {
  if (!tokenCount(usedTokens)) return [];
  return [
    {
      type: 'context-usage',
      usedTokens,
      ...(tokenCount(windowTokens) && windowTokens > 0 && { windowTokens }),
    },
  ];
}

// ACP thoughts have no block IDs. Only the merged Workbench stream sees both
// provider chunks and actual OpenPE calls from the separate HTTP bridge.
export function createTurnEmitter(provider, write) {
  if (provider !== 'deepseek' && provider !== 'antigravity') return write;
  let block = 0;
  return (event) => {
    if (event.type === 'process') {
      if (event.text) write({ ...event, id: `${event.id}-${block}` });
      return;
    }
    if (
      event.type === 'capability-request' ||
      (event.type === 'text-delta' && event.delta) ||
      (event.type === 'text' && event.text) ||
      event.type === 'text-replace'
    )
      block++;
    write(event);
  };
}

// One decoder per run: final snapshots reconcile streamed text without duplication.
export function createEventNormalizer(provider, modelContextWindow, initialClaudeModel) {
  if (provider === 'deepseek' || provider === 'antigravity')
    return (event) => {
      if (event.method !== 'session/update') return [];
      const update = event.params?.update;
      if (update?.sessionUpdate === 'usage_update') return contextUsage(update.used, update.size);
      const content = update?.content;
      if (content?.type !== 'text' || typeof content.text !== 'string') return [];
      if (update.sessionUpdate === 'agent_thought_chunk')
        return [{ type: 'process', id: `${provider}-thought`, text: content.text, append: true }];
      if (update.sessionUpdate === 'agent_message_chunk')
        return [{ type: 'text-delta', delta: content.text }];
      return [];
    };
  if (!['codex', 'claude', 'pi'].includes(provider))
    throw new Error('Unknown agent event protocol.');
  const messages = new Map();
  const blocks = new Map();
  const phases = new Map();
  let text = '',
    claudeId = 'assistant',
    claudeModel = initialClaudeModel,
    claudeUsage,
    piId = 'assistant',
    piSequence = 0,
    piTokens,
    piFailure;
  const claudeModelInfo = (model) => {
    if (!validAgentModelId('claude', model)) return [];
    // A fallback can reuse the message ID. The result must not revive the old count.
    if (model !== claudeModel) claudeUsage = undefined;
    claudeModel = model;
    // Claude can limit the requested effort and does not report the effective level here.
    return [{ type: 'agent-info', model }];
  };
  const claudeInput = (message) => {
    const events = message?.model === claudeModel ? [] : claudeModelInfo(message?.model);
    const { input_tokens, cache_read_input_tokens, cache_creation_input_tokens } =
      message?.usage ?? {};
    const counts = [input_tokens, cache_read_input_tokens, cache_creation_input_tokens];
    const used = counts.every(tokenCount)
      ? input_tokens + cache_read_input_tokens + cache_creation_input_tokens
      : undefined;
    if (tokenCount(used)) {
      claudeUsage = { id: message.id, used, model: message.model };
      return [...events, ...contextUsage(used)];
    }
    // Claude can send several content blocks with the same main message ID.
    if (!claudeUsage || (message?.id && message.id === claudeUsage.id)) return events;
    claudeUsage = undefined;
    return [{ type: 'context-usage-cleared' }];
  };
  const clearPiUsage = () => {
    if (piTokens === undefined) return [];
    piTokens = undefined;
    return [{ type: 'context-usage-cleared' }];
  };
  const piUsage = (usage) => {
    // Pi initializes streaming usage with zeroes before the model reports a count.
    const used = usage?.totalTokens;
    if (!tokenCount(used) || !used || used === piTokens) return [];
    piTokens = used;
    return contextUsage(used, modelContextWindow);
  };
  const update = (id, value, append = false) => {
    messages.set(id, append ? (messages.get(id) || '') + value : value);
    const next = [...messages.values()].filter(Boolean).join('\n\n');
    if (next === text) return [];
    const event = next.startsWith(text)
      ? { type: 'text-delta', delta: next.slice(text.length) }
      : { type: 'text-replace', text: next };
    text = next;
    if (text.length > 2_000_000) throw new Error('Agent response exceeds the 2 MB limit.');
    return [event];
  };
  const status = (stage, text) => [{ type: 'status', stage, text }];
  const process = (id, text, append = false) =>
    typeof text === 'string' && text ? [{ type: 'process', id, text, append }] : [];
  return (event) => {
    if (provider === 'codex') {
      const p = event.params || {};
      if (event.method === 'thread/tokenUsage/updated')
        return contextUsage(p.tokenUsage?.last?.totalTokens, p.tokenUsage?.modelContextWindow);
      if (p.item?.type === 'contextCompaction') {
        if (event.method === 'item/started')
          return status('compacting', 'Compacting Codex context…');
        if (event.method === 'item/completed') return [{ type: 'context-compacted' }];
      }
      if (
        (event.method === 'item/started' || event.method === 'item/completed') &&
        p.item?.type === 'agentMessage'
      )
        phases.set(p.item.id, p.item.phase);
      if (event.method === 'item/reasoning/summaryTextDelta')
        return [
          ...status('thinking', 'Model is reasoning…'),
          ...process(`reasoning-${p.itemId}-${p.summaryIndex}`, p.delta, true),
        ];
      if (event.method === 'item/agentMessage/delta' && typeof p.delta === 'string')
        return phases.get(p.itemId) === 'commentary'
          ? process(p.itemId, p.delta, true)
          : update(p.itemId, p.delta, true);
      if (event.method === 'item/completed' && p.item?.type === 'agentMessage')
        return p.item.phase === 'commentary'
          ? process(p.item.id, p.item.text || '')
          : update(p.item.id, p.item.text || '');
      if (event.method === 'turn/started') return status('waiting', 'Waiting for the model…');
      if (
        event.method?.startsWith('item/reasoning/') ||
        (event.method === 'item/started' && p.item?.type === 'reasoning')
      )
        return status('thinking', 'Model is reasoning…');
      if (event.method === 'error') {
        const text = p.error?.message || 'Codex run failed.';
        return p.willRetry ? status('retrying', `Retrying: ${text}`) : [{ type: 'error', text }];
      }
      if (event.method === 'turn/completed') {
        const outcome = p.turn?.status;
        return outcome === 'completed'
          ? [{ type: 'complete' }]
          : [
              {
                type: 'error',
                text:
                  p.turn?.error?.message ||
                  (outcome === 'interrupted'
                    ? 'The agent interrupted this response.'
                    : 'Codex run failed.'),
              },
            ];
      }
    } else if (provider === 'pi') {
      if (event.type === 'compaction_start') return status('compacting', 'Compacting Pi context…');
      if (event.type === 'compaction_end') {
        if (
          event.aborted !== false ||
          event.errorMessage ||
          typeof event.result?.summary !== 'string'
        )
          return [];
        piTokens = undefined;
        return [{ type: 'context-compacted' }];
      }
      if (event.type === 'agent_start' || event.type === 'turn_start')
        return [...clearPiUsage(), ...status('waiting', 'Waiting for the model…')];
      if (event.type === 'message_start' && event.message?.role === 'assistant') {
        piId = `assistant-${++piSequence}`;
        blocks.set(piId, new Map());
        return clearPiUsage();
      }
      if (event.type === 'message_update') {
        const item = event.assistantMessageEvent || {};
        const usage = item.type === 'error' ? [] : piUsage(event.usage);
        if (item.type === 'thinking_delta' || item.type === 'thinking_start')
          return [
            ...usage,
            ...status('thinking', 'Model is reasoning…'),
            ...process(`${piId}-thinking-${item.contentIndex}`, item.delta, true),
          ];
        if (item.type === 'error') {
          piFailure =
            item.error?.errorMessage ||
            item.error?.message ||
            piFailure ||
            'Pi model response failed.';
          return [];
        }
        if (
          (item.type === 'text_delta' && typeof item.delta === 'string') ||
          (item.type === 'text_end' && typeof item.content === 'string')
        ) {
          const parts = blocks.get(piId) || new Map();
          parts.set(
            item.contentIndex,
            item.type === 'text_end'
              ? item.content
              : (parts.get(item.contentIndex) || '') + item.delta,
          );
          blocks.set(piId, parts);
          return [
            ...usage,
            ...update(
              piId,
              [...parts.entries()]
                .sort(([a], [b]) => a - b)
                .map(([, value]) => value)
                .join('\n'),
            ),
          ];
        }
        return usage;
      }
      if (event.type === 'message_end' && event.message?.role === 'assistant') {
        const message = event.message;
        if (message.stopReason === 'error' || message.stopReason === 'aborted') {
          piFailure = message.errorMessage || piFailure || 'Pi model response failed.';
          return [];
        }
        piFailure = undefined;
        const usage = piUsage(message.usage);
        if (Array.isArray(message.content))
          return [
            ...usage,
            ...update(
              piId,
              message.content
                .filter((item) => item.type === 'text')
                .map((item) => item.text || '')
                .join('\n'),
            ),
          ];
        return usage;
      }
      // Pi publishes assistant errors before deciding whether to retry this model step.
      if (event.type === 'auto_retry_start') {
        blocks.delete(piId);
        return [
          ...update(piId, ''),
          ...clearPiUsage(),
          ...status('retrying', 'Retrying the Pi model request…'),
        ];
      }
      if (event.type === 'auto_retry_end' && event.success === false)
        piFailure = event.finalError || piFailure || 'Pi model response failed.';
      if (event.type === 'agent_settled') {
        const failure = event.aborted ? 'Pi interrupted this response.' : piFailure;
        return failure ? [{ type: 'error', text: failure }] : [{ type: 'complete' }];
      }
    } else {
      // Subagent events are not part of the displayed main response.
      if (event.parent_tool_use_id) return [];
      if (event.type === 'system' && event.subtype === 'status' && event.status === 'compacting')
        return status('compacting', 'Compacting Claude Code context…');
      if (event.type === 'system' && event.subtype === 'compact_boundary') {
        claudeUsage = undefined;
        return [{ type: 'context-compacted' }];
      }
      if (event.type === 'system' && event.subtype === 'init')
        return [...claudeModelInfo(event.model), ...status('waiting', 'Waiting for the model…')];
      if (event.type === 'stream_event') {
        const e = event.event || {};
        if (e.type === 'message_start') {
          claudeId = e.message?.id || `assistant-${messages.size}`;
          blocks.set(claudeId, new Map());
          return [...status('waiting', 'Model response started…'), ...claudeInput(e.message)];
        }
        if (e.type === 'content_block_delta' && e.delta?.type === 'thinking_delta')
          return [
            ...status('thinking', 'Model is reasoning…'),
            ...process(`${claudeId}-thinking-${e.index}`, e.delta.thinking, true),
          ];
        const initial = e.type === 'content_block_start' && e.content_block?.type === 'text';
        if (initial || (e.type === 'content_block_delta' && e.delta?.type === 'text_delta')) {
          const parts = blocks.get(claudeId) || new Map();
          const value = initial ? e.content_block.text : e.delta.text;
          parts.set(e.index, (initial ? '' : parts.get(e.index) || '') + (value || ''));
          blocks.set(claudeId, parts);
          return update(
            claudeId,
            [...parts.entries()]
              .sort(([a], [b]) => a - b)
              .map(([, t]) => t)
              .join('\n'),
          );
        }
      }
      if (event.type === 'assistant') {
        const usage = claudeInput(event.message);
        const value = event.message?.content
          ?.filter((b) => b.type === 'text')
          .map((b) => b.text)
          .join('\n');
        return typeof value === 'string'
          ? [...usage, ...update(event.message.id || claudeId, value)]
          : usage;
      }
      if (event.type === 'result') {
        if (event.is_error || (event.subtype && event.subtype !== 'success'))
          return [
            {
              type: 'error',
              text: event.result || event.errors?.join('\n') || 'Claude Code run failed.',
            },
          ];
        const final = !text && event.result ? update(claudeId, event.result) : [];
        // Result usage accumulates across calls. Only the exact model's window applies.
        const model = claudeUsage?.model;
        const window =
          validAgentModelId('claude', model) && event.modelUsage?.[model]?.contextWindow;
        const usage =
          tokenCount(window) && window > 0 ? contextUsage(claudeUsage.used, window) : [];
        return [...usage, ...final, { type: 'complete' }];
      }
    }
    return [];
  };
}
