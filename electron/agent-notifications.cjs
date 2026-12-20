const bodies = new Map([
  ['completed', 'Turn completed.'],
  ['failed', 'Turn failed.'],
  ['question', 'Waiting for your answer.'],
  ['review', 'Waiting for your approval.'],
  ['completed-review', 'Waiting for your approval.'],
]);
const validId = (id) => typeof id === 'string' && /^[a-zA-Z0-9-]{1,80}$/.test(id);

function registerAgentNotifications({
  ipcMain,
  authorize,
  win,
  Notification,
  enabled,
  sessionTitle,
}) {
  let presented = null;
  let failure;
  let sessions = new Map();
  const live = new Map();

  function status() {
    // On macOS even checking support can initialize the native presenter.
    if (failure) return failure;
    return !enabled() || Notification.isSupported() ? 'unknown' : 'unsupported';
  }

  function dismiss(id) {
    const notification = live.get(id);
    live.delete(id);
    try {
      notification?.close();
    } catch {
      // Native dismissal is best effort and must not interrupt recovery or grant release.
      failure = 'failed';
    }
  }

  // Only the existing, fully validated workspace can supply a title. Keep no
  // transcript, prompt, file or design data in the notification index.
  function capture(workspace) {
    if (!enabled()) {
      clear();
      return;
    }
    const next = new Map();
    for (const doc of workspace.documents) {
      for (const session of doc.sessions) {
        if (session.archived || !validId(session.id)) continue;
        const turn = session.messages.findLast((item) => item.role === 'assistant');
        if (!turn || !validId(turn.id) || turn.outcome === 'cancelled') continue;
        const title = sessionTitle(session);
        if (!title || title.length > 120 || /[\x00-\x1f\x7f\u2028\u2029]/.test(title)) continue;
        const previous = sessions.get(session.id);
        // The next queued prompt can start before the preceding completion
        // arrives over IPC. Keep both identities until that turn settles.
        const completed = turn.outcome
          ? turn
          : session.messages.findLast((item) => item.role === 'assistant' && item.outcome);
        next.set(session.id, {
          title,
          turn: turn.id,
          settled: completed?.id,
          sent: new Set(
            [...(previous?.sent ?? [])].filter((id) => id === turn.id || id === completed?.id),
          ),
        });
      }
    }
    sessions = next;
    for (const id of live.keys()) if (!sessions.has(id)) dismiss(id);
  }

  function clear() {
    sessions.clear();
    presented = null;
    for (const id of live.keys()) dismiss(id);
  }

  ipcMain.handle('openpe:agent-notification-status', (event, ...args) => {
    authorize(event);
    if (args.length) throw new Error('Notification status accepts no arguments.');
    return status();
  });
  ipcMain.handle('openpe:presented-agent-session', (event, id, ...extra) => {
    authorize(event);
    if (extra.length || (id !== null && !validId(id))) throw new Error('Invalid conversation.');
    presented = id;
  });
  ipcMain.handle('openpe:notify-agent-turn', (event, id, state, ...extra) => {
    authorize(event);
    const session = sessions.get(id);
    if (!session || !bodies.has(state) || extra.length)
      throw new Error('Invalid Agent notification.');
    // A completed turn can still need approval while its follow-up is running.
    const turn = state === 'question' || state === 'review' ? session.turn : session.settled;
    if (!turn || !enabled() || session.sent.has(turn) || status() !== 'unknown') return;
    if (id === presented && win.isFocused() && win.isVisible() && !win.isMinimized()) return;
    session.sent.add(turn);
    // Some platforms do not report every dismissal. Retain only the latest
    // native object for each open conversation.
    dismiss(id);
    let notification;
    try {
      notification = new Notification({ title: session.title, body: bodies.get(state) });
    } catch {
      failure = 'failed';
      return;
    }
    live.set(id, notification);
    const release = () => live.get(id) === notification && live.delete(id);
    notification.once('click', () => {
      if (!release() || win.isDestroyed() || !sessions.has(id) || !enabled()) return;
      if (win.isMinimized()) win.restore();
      win.show();
      win.focus();
      win.webContents.send('openpe:agent-notification', id);
    });
    notification.once('close', (details) => {
      // Windows keeps timed-out toasts clickable in the notification center.
      if (details?.reason !== 'timedOut') release();
    });
    notification.once('failed', (_event, reason) => {
      if (!release()) return;
      failure = /denied|not (?:allowed|authori[sz]ed)|permission/i.test(reason)
        ? 'denied'
        : 'failed';
    });
    try {
      notification.show();
    } catch {
      release();
      failure = 'failed';
    }
  });
  return { capture, clear };
}

module.exports = { registerAgentNotifications };
