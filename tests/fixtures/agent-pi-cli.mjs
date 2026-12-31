import assert from 'node:assert/strict';
import { once } from 'node:events';
import { appendFileSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { pathToFileURL } from 'node:url';
import { agentCapabilityLimits } from '../../server/agent/agent-capabilities.mjs';
import { piIsolationFlags, piToolAllowlistFlag } from '../../server/agent/provider-runtime.mjs';

const mode = process.argv[2];
const advertisesNative = mode.startsWith('native-session');
if (process.argv.includes('--help')) {
  console.log(
    mode === 'incompatible'
      ? '--mode --no-tools'
      : [
          ...piIsolationFlags,
          piToolAllowlistFlag,
          ...(advertisesNative ? ['--session', '--session-dir', '--session-id'] : []),
        ].join(' '),
  );
} else if (process.argv.includes('--version')) {
  console.log('pi fixture');
} else {
  const native = advertisesNative && !process.argv.includes('--no-session');
  if (mode !== 'native-session-no-metadata') assert.equal(native, advertisesNative);
  for (const flag of piIsolationFlags)
    assert.equal(process.argv.includes(flag), !native || flag !== '--no-session', flag);
  const argument = (flag) => {
    const index = process.argv.indexOf(flag);
    return index >= 0 ? process.argv[index + 1] : undefined;
  };
  assert.equal(argument('--session'), undefined);
  const sessionId = native && argument('--session-id');
  const sessionFile =
    native && path.join(argument('--session-dir'), `2026-11-29T10-00-00-000Z_${sessionId}.jsonl`);
  assert.equal(process.argv[process.argv.indexOf('--mode') + 1], 'rpc');
  assert.ok(!process.argv.includes('--approve'));
  const scoped = mode.startsWith('scoped-') || mode === 'native-session-tools';
  assert.equal(process.argv.includes('--extension'), scoped);
  const requestedEffort = process.argv.includes('--thinking')
    ? process.argv[process.argv.indexOf('--thinking') + 1]
    : undefined;
  if (mode.startsWith('effort-')) assert.equal(requestedEffort, mode.slice('effort-'.length));
  const send = (record) => process.stdout.write(JSON.stringify(record) + '\n');
  const state = {
    model: { provider: 'fixture', id: 'fixture-model', contextWindow: 64000 },
    ...(mode === 'large-state' && { unused: 'x'.repeat(2_000_001) }),
    thinkingLevel: mode === 'clamped-effort' ? 'high' : requestedEffort || 'medium',
    ...(native &&
      mode !== 'native-session-no-metadata' && {
        sessionId,
        sessionFile,
        autoCompactionEnabled: mode !== 'native-session-auto-off',
      }),
  };
  const tools = new Map();
  const requestedTools = ['openpe_query', 'openpe_execute', 'openpe_observe'];
  const allowlistFlag = process.argv.indexOf(piToolAllowlistFlag);
  assert.equal(allowlistFlag >= 0, scoped);
  if (scoped) {
    const allowedTools = process.argv[allowlistFlag + 1].split(',');
    assert.deepEqual(allowedTools, requestedTools);
    const extension = process.argv[process.argv.indexOf('--extension') + 1];
    const { default: install } = await import(pathToFileURL(extension));
    const hooks = new Map();
    let activeTools;
    install({
      registerTool: (tool) => {
        if (allowedTools.includes(tool.name)) tools.set(tool.name, tool);
      },
      on: (name, handler) => hooks.set(name, handler),
      setActiveTools: (names) => (activeTools = names.filter((name) => tools.has(name))),
      getActiveTools: () => activeTools,
      appendEntry: (customType, data) => {
        if (mode === 'scoped-unproved') return;
        send({
          type: 'entry_appended',
          entry: {
            type: 'custom',
            customType,
            data: mode === 'scoped-unexpected-tool' ? [...data, 'bash'] : data,
          },
        });
      },
    });
    const query = tools.get('openpe_query');
    await assert.rejects(query.execute('before-ready', { name: 'core.state' }), /not active/);
    hooks.get('session_start')();
    assert.deepEqual([...tools.keys()], requestedTools);
    assert.deepEqual(activeTools, requestedTools);
    assert.equal(hooks.get('tool_call')({ toolName: 'bash' }).block, true);
    assert.equal(hooks.get('tool_call')({ toolName: query.name }), undefined);
    assert.equal(process.env.OPENPE_QUESTIONS_URL, undefined);
    assert.equal(process.env.OPENPE_QUESTIONS_TOKEN, undefined);
  }
  const input = createInterface({ input: process.stdin });
  let prompted = false;
  input.on('line', async (line) => {
    const event = JSON.parse(line);
    if (event.type === 'get_state') {
      if (mode === 'handshake-hang' || mode === 'catalog-stalled-state') return;
      if (mode === 'catalog-eof' || mode === 'catalog-crash') return;
      if (mode === 'native-session-tools') {
        await assert.rejects(
          tools.get('openpe_query').execute('idle', { name: 'core.state' }),
          /no longer active/,
        );
      }
      if (prompted && mode === 'native-session-wrong') state.sessionId = 'unexpected';
      if (prompted && mode === 'native-session-disable') state.autoCompactionEnabled = false;
      send({ id: event.id, type: 'response', command: event.type, success: true, data: state });
    } else if (event.type === 'get_available_models') {
      if (mode === 'catalog-eof' || mode === 'catalog-crash') {
        const reply = {
          id: event.id,
          type: 'response',
          command: event.type,
          success: true,
          data: { models: [state.model] },
        };
        return process.stdout.write(JSON.stringify(reply) + '\n', () =>
          process.exit(mode === 'catalog-eof' ? 0 : 1),
        );
      }
      setTimeout(
        () =>
          send({
            id: event.id,
            type: 'response',
            command: mode === 'catalog-mismatch' ? 'get_state' : event.type,
            success: true,
            data: {
              models: [
                ...(['large-catalog', 'excessive-catalog'].includes(mode)
                  ? Array.from({ length: mode === 'large-catalog' ? 2300 : 4097 }, (_, index) => ({
                      provider: 'fixture',
                      id: `catalog-model-${index}`,
                      reasoning: false,
                      input: ['text'],
                      metadata: 'x'.repeat(900),
                    }))
                  : []),
                ...(mode === 'large-catalog'
                  ? [
                      { provider: 'public', id: '@group/network+v2', name: 'Common name' },
                      { provider: 'other', id: 'family/' + 'a'.repeat(260), name: 'Common name' },
                    ]
                  : []),
                {
                  ...state.model,
                  name: 'Fixture model',
                  reasoning: true,
                  thinkingLevelMap: { xhigh: 'xhigh', max: 'max' },
                  input: ['text', 'image'],
                },
                { provider: 'fixture', id: 'ordinary-reasoner', reasoning: true, input: ['text'] },
                {
                  provider: 'fixture',
                  id: 'restricted-reasoner',
                  reasoning: true,
                  thinkingLevelMap: {
                    off: null,
                    minimal: null,
                    low: null,
                    medium: null,
                    xhigh: null,
                    max: 'max',
                  },
                },
                { provider: 'fixture', id: 'no-reasoning', reasoning: false, input: ['text'] },
                { provider: 'fixture', id: '--bad' },
                { provider: 'fixture', id: 'image-only', input: ['image'] },
                ...(mode === 'catalog-stalled-state'
                  ? [{ provider: 'fixture', id: 'image-only', name: 'Duplicate', input: ['text'] }]
                  : []),
              ],
            },
          }),
        20,
      );
    } else if (event.type === 'prompt') {
      const continued = prompted;
      if (!native) assert.equal(prompted, false);
      prompted = true;
      assert.notEqual(mode, 'clamped-effort', 'A clamped effort must fail before prompting');
      if (native) {
        assert.notEqual(mode, 'native-session-no-metadata');
        if (continued) {
          assert.match(readFileSync(sessionFile, 'utf8'), /First private turn/);
          assert.ok(['native-session', 'native-session-tools'].includes(mode));
          assert.match(event.message, /Second private turn/);
          assert.doesNotMatch(event.message, /First private turn/);
        } else {
          assert.match(event.message, /First private turn/);
        }
        appendFileSync(sessionFile, event.message + '\n');
      }
      if (mode === 'native-session-tools') {
        await tools.get('openpe_query').execute('query', { name: 'core.state' });
      } else if (scoped) {
        const largeText = 'x'.repeat(2_050_000);
        if (mode === 'scoped-endless-echo') {
          const chunk = 'x'.repeat(1024 * 1024);
          const overLimit =
            2 * (agentCapabilityLimits.inputBytes + agentCapabilityLimits.resultBytes) + 3_000_000;
          process.stdout.write('{"type":"agent_end","messages":["');
          for (let sent = 0; sent < overLimit; sent += chunk.length) {
            if (!process.stdout.write(chunk)) await once(process.stdout, 'drain');
          }
          // End without a trailing newline. Readers must enforce the bound
          // while receiving the echo, not only on a completed record.
          process.stdout.end(() => process.exit(0));
          return;
        }
        if (mode === 'scoped-oversized-unknown')
          return send({
            type: 'tool_execution_end',
            toolCallId: 'foreign-tool',
            toolName: 'bash',
            result: largeText,
          });
        assert.equal(mode, 'scoped-normal', 'An unproved tool set must fail before prompting');
        for (const name of requestedTools) assert.ok(event.message.includes(name));
        assert.equal(event.message.includes(process.env.OPENPE_AGENT_BRIDGE_TOKEN), false);
        const firstArgs = { name: 'core.state' };
        const installedArgs = [
          firstArgs,
          { name: 'schematic.delete', input: { schematicId: 'fixture', ids: ['resistor'] } },
          {},
        ];
        globalThis.fetch = async () => assert.fail('Scoped OpenPE calls must bypass model fetch.');
        for (const [position, name] of requestedTools.entries()) {
          const result = await tools.get(name).execute('call', installedArgs[position]);
          const expected = { accepted: true, ...(position === 0 && { largeText }) };
          assert.deepEqual(result.content, [{ type: 'text', text: JSON.stringify(expected) }]);
          const toolCallId = 'fixture-tool';
          send({ type: 'tool_execution_end', toolCallId, toolName: name, result });
          const message = {
            role: 'toolResult',
            toolCallId,
            toolName: name,
            content: result.content,
          };
          send({ type: 'message_start', message });
          send({ type: 'message_end', message });
          send({ type: 'turn_end', toolResults: [message] });
        }
        send({ type: 'agent_end', messages: [{ role: 'toolResult', content: [largeText] }] });
        await assert.rejects(
          tools.get('openpe_query').execute('invalid', { ...firstArgs, url: 'ignored' }),
          /Unsupported capability argument/,
        );
      } else {
        assert.match(event.message, /Use only the supplied context and history/);
        assert.doesNotMatch(event.message, /openpe_(query|execute|observe)/);
      }
      if (mode === 'hang') return;
      if (mode === 'images') {
        assert.equal(event.images.length, 1);
        assert.equal(event.images[0].mimeType, 'image/png');
        assert.equal(Buffer.from(event.images[0].data, 'base64').subarray(1, 4).toString(), 'PNG');
      }
      if (mode === 'reject-rate')
        return send({
          id: event.id,
          type: 'response',
          command: event.type,
          success: false,
          error: 'HTTP 429 at https://fixture.invalid/model?token=private-fixture-token',
        });
      send({
        id: event.id,
        type: 'response',
        command: event.type,
        success: true,
        data: { disposition: 'started' },
      });
      send({ type: 'agent_start' });
      if (mode === 'normal') {
        send({ type: 'compaction_start', reason: 'threshold' });
        send({ type: 'compaction_end', aborted: false, result: { summary: 'private' } });
      }
      send({ type: 'message_start', message: { role: 'assistant', content: [] } });
      if (mode === 'tool')
        return send({
          type: 'tool_execution_start',
          toolName: 'bash',
          args: { command: 'blocked' },
        });
      const textDelta = (delta, totalTokens) =>
        send({
          type: 'message_update',
          ...(totalTokens !== undefined && { usage: { totalTokens } }),
          assistantMessageEvent: { type: 'text_delta', contentIndex: 0, delta },
        });
      const modelFailure = (errorMessage, willRetry) => {
        send({
          type: 'message_update',
          assistantMessageEvent: { type: 'error', error: { errorMessage } },
        });
        send({
          type: 'message_end',
          message: { role: 'assistant', stopReason: 'error', errorMessage },
        });
        send({ type: 'agent_end', messages: [], willRetry });
      };
      if (mode === 'error' || mode === 'error-auth') {
        const reason = mode === 'error-auth' ? 'HTTP 401 unauthorized' : 'Fixture model failure';
        modelFailure(
          `${reason} at https://fixture.invalid/model?token=private-fixture-token`,
          false,
        );
        return send({ type: 'agent_settled', aborted: false });
      }
      const retrying = mode.startsWith('retry-');
      if (retrying) {
        textDelta('Abandoned partial', 16000);
        modelFailure('Connection error.: read ECONNRESET', true);
        send({ type: 'auto_retry_start', attempt: 1 });
        send({ type: 'agent_start' });
        send({ type: 'message_start', message: { role: 'assistant', content: [] } });
        if (mode === 'retry-exhausted') {
          textDelta('Last partial.');
          const finalError = 'Provider connection still unavailable.';
          modelFailure(finalError, false);
          send({ type: 'auto_retry_end', success: false, finalError });
          return send({ type: 'agent_settled', aborted: false });
        }
      }
      const afterTool = mode.startsWith('tool-');
      if (afterTool) {
        const call = {
          role: 'assistant',
          stopReason: 'toolUse',
          usage: { totalTokens: 16000 },
          content: [{ type: 'toolCall', id: 'call', name: 'openpe_query' }],
        };
        const tool = {
          role: 'toolResult',
          toolCallId: 'call',
          toolName: 'openpe_query',
          content: [],
        };
        send({ type: 'message_end', message: call });
        send({ type: 'message_start', message: tool });
        send({ type: 'message_end', message: tool });
        send({ type: 'turn_end', message: call, toolResults: [tool] });
        send({ type: 'turn_start' });
        send({ type: 'message_start', message: { role: 'assistant', content: [] } });
      }
      const deltas = mode === 'retry-empty' ? [] : ['电感 ', 'ripple.'];
      for (const delta of deltas) textDelta(delta, afterTool ? 0 : undefined);
      send({
        type: 'message_end',
        message: {
          role: 'assistant',
          stopReason: 'stop',
          ...(mode === 'normal' && { usage: { totalTokens: 8000 } }),
          ...((mode === 'retry-zero' || mode === 'tool-zero') && { usage: { totalTokens: 0 } }),
          ...((mode === 'retry-same' || mode === 'tool-same') && { usage: { totalTokens: 16000 } }),
          content: deltas.length ? [{ type: 'text', text: deltas.join('') }] : [],
        },
      });
      if (retrying) send({ type: 'auto_retry_end', success: true });
      send({ type: 'agent_end', messages: [], willRetry: false });
      send({ type: 'agent_settled', aborted: false });
    } else throw new Error(`Unexpected RPC command: ${event.type}`);
  });
}
