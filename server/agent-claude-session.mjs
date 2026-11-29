const sessions = new WeakMap();
const cleanupMs = 1500;

export const claudeNativeArgs = [
  '--no-session-persistence',
  '--settings',
  '{"autoCompactEnabled":true}',
  '--autocompact',
  'auto',
];
export const claudeNativeEnv = {
  CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS: '1',
  CLAUDE_CODE_BG_TASKS_REPORT_RUNNING: '1',
};

export function retainedClaudeSession(owner, scope) {
  const session = owner?.continuing ? sessions.get(owner.session) : undefined;
  return session?.scope === scope ? session : undefined;
}

function supportsNativeControls(version) {
  const match = typeof version === 'string' && /^(\d+)\.(\d+)\.(\d+)$/.exec(version);
  if (!match) return false;
  const [, major, minor, patch] = match.map(Number);
  return major > 2 || (major === 2 && (minor > 1 || (minor === 1 && patch >= 332)));
}

function confirmsMcpChange(status, change) {
  return (
    Array.isArray(status?.[change]) &&
    status[change].includes('openpe') &&
    status.errors &&
    typeof status.errors === 'object' &&
    !Object.keys(status.errors).length
  );
}

/** Run control messages before submission and after the result. Neither stage
 * has authority to ask questions on behalf of the current OpenPE turn. */
export function createClaudeNativeTurn(
  owner,
  retained,
  transport,
  servers,
  scope,
  { submit, fail, finish },
) {
  const session = retained ?? { transport, sequence: 0, id: undefined, model: undefined, scope };
  const hasTools = Boolean(servers.openpe);
  let pending, cleanupTimer;
  let submitted = false,
    running = false,
    idle = false,
    complete = false;

  function control(subtype, fields, accept) {
    const id = `openpe-${++session.sequence}`;
    pending = { id, accept };
    transport.send({ type: 'control_request', request_id: id, request: { subtype, ...fields } });
  }

  function startTurn() {
    submitted = true;
    submit(session.id, session.model);
  }

  function checkCompaction() {
    control('get_context_usage', { detail: 'summary' }, (usage) => {
      if (usage?.isAutoCompactEnabled !== true)
        return fail('Claude Code automatic compaction is unavailable.');
      if (!hasTools) return startTurn();
      control('mcp_set_servers', { servers }, (status) => {
        if (!confirmsMcpChange(status, 'added'))
          return fail('Claude Code could not connect to the current OpenPE tools.');
        startTurn();
      });
    });
  }

  function readyToRetain() {
    if (!hasTools) return finish(true);
    control('mcp_set_servers', { servers: {} }, (status) => {
      finish(Boolean(confirmsMcpChange(status, 'removed')));
    });
  }

  return {
    get submitted() {
      return submitted;
    },
    canAsk(event) {
      return (
        submitted &&
        running &&
        !idle &&
        !complete &&
        (!event.session_id || event.session_id === session.id)
      );
    },
    start() {
      if (retained) return checkCompaction();
      control('initialize', { hooks: {}, sdkMcpServers: [] }, (metadata) => {
        if (
          metadata?.session_state !== 'idle' ||
          !supportsNativeControls(metadata.claude_code_version)
        )
          return fail('Claude Code does not support OpenPE native conversation controls.');
        checkCompaction();
      });
    },
    consume(event) {
      if (event.type === 'control_response') {
        if (!pending || event.response?.request_id !== pending.id) return true;
        const { accept } = pending;
        pending = undefined;
        if (event.response.subtype === 'success') accept(event.response.response);
        else if (complete) finish(false);
        else fail('Claude Code rejected an OpenPE conversation control.');
        return true;
      }
      if (event.type === 'control_request') return false;
      if (!submitted) return true;
      const id = event.session_id;
      if (id && session.id && id !== session.id) return true;
      if (event.type === 'system' && event.subtype === 'session_state_changed') {
        if (typeof id !== 'string' || !id) return true;
        if (event.state === 'running' && !idle) {
          session.id = id;
          running = true;
        }
        if (event.state === 'idle' && running && !idle) {
          idle = true;
          if (complete) readyToRetain();
        }
        return true;
      }
      if (event.type === 'result' && retained && !running) return true;
      if (event.type === 'system' && event.subtype === 'init' && typeof id === 'string' && id) {
        session.id = id;
        if (typeof event.model === 'string') session.model = event.model;
      }
      return complete;
    },
    complete(resultSessionId) {
      complete = true;
      if (!session.id || resultSessionId !== session.id) return finish(false);
      cleanupTimer = setTimeout(() => finish(false), cleanupMs);
      if (idle) readyToRetain();
    },
    close(retain) {
      pending = undefined;
      clearTimeout(cleanupTimer);
      if (!retain) return;
      if (!retained) {
        const handle = { close: () => transport.close(), isAvailable: () => transport.idle };
        sessions.set(handle, session);
        owner.session = handle;
      }
    },
  };
}
