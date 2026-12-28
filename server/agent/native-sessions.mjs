import { randomBytes } from 'node:crypto';

const maxIdleSessions = 8;
const idleSessionMs = 30 * 60 * 1000;

export function validContinuation(value) {
  return typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);
}

export function createAgentNativeSessions() {
  const entries = new Map();
  const pendingCloses = new Set();
  let generation = 0;

  function dispose(session) {
    if (!session) return;
    // Adapters own idempotent cleanup. Wait for pending file disposal at shutdown.
    const closing = Promise.resolve()
      .then(() => session.close())
      .catch(() => {});
    pendingCloses.add(closing);
    void closing.then(() => pendingCloses.delete(closing));
  }

  function remove(owner) {
    const entry = entries.get(owner);
    if (entry) {
      entries.delete(owner);
      clearTimeout(entry.timer);
    }
    return entry;
  }

  function discard(owner) {
    dispose(remove(owner)?.session);
  }

  return {
    get generation() {
      return generation;
    },
    claim(owner, scope, continuation) {
      const entry = entries.get(owner);
      if (!entry || entry.scope !== scope || entry.continuation !== continuation) return;
      if (entry.session.isAvailable && !entry.session.isAvailable()) {
        discard(owner);
        return;
      }
      return remove(owner).session;
    },
    remember(owner, scope, session, startedGeneration, provider) {
      if (generation !== startedGeneration) {
        dispose(session);
        return;
      }
      discard(owner);
      if (entries.size >= maxIdleSessions) discard(entries.keys().next().value);
      const continuation = randomBytes(32).toString('hex');
      const timer = setTimeout(() => discard(owner), idleSessionMs);
      timer.unref();
      entries.set(owner, { scope, continuation, timer, session, provider });
      return continuation;
    },
    discard,
    discardProvider(provider) {
      for (const [owner, entry] of entries) if (entry.provider === provider) discard(owner);
    },
    dispose,
    drain: () => Promise.all(pendingCloses),
    release(owner, continuation) {
      if (entries.get(owner)?.continuation === continuation) discard(owner);
    },
    clear() {
      generation++;
      for (const owner of entries.keys()) discard(owner);
    },
  };
}
