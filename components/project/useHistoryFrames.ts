import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { CapabilityHost } from '@/api/capabilities';
import type { HistoryEntry, HistoryPage } from '@/lib/project/history';
import { importDocumentForAdmission, type Project } from '@/lib/project/model';
import { emptySession, type HistorySession } from './history-session';

export const worktreeId = 'current';
const worktree: HistoryEntry = { id: worktreeId, date: '', message: 'Worktree' };
type Version = { id: string; source: string; project: Project };
type Page = HistoryPage & { head?: Version };
type Pair = { target: Version | null; base: Version | null; custom: boolean };
const livePair: Pair = { target: null, base: null, custom: false };
const initial: Page = { version: '', commits: [], more: false };
const subscribeEmpty = () => () => {};
const readEmpty = () => emptySession;

export function useHistoryFrames(
  host: CapabilityHost,
  session: HistorySession | undefined,
  live: Version,
  visible: boolean,
) {
  const { frames } = useSyncExternalStore(
    visible && session ? session.subscribe : subscribeEmpty,
    session?.getSnapshot ?? readEmpty,
  );
  const [page, setPage] = useState(initial);
  const [pair, setPair] = useState(livePair);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  useEffect(() => {
    if (!status) return;
    const timer = window.setTimeout(() => setStatus(''), 3500);
    return () => window.clearTimeout(timer);
  }, [status]);
  const [seeking, setSeeking] = useState<string>();
  const cache = useRef(new Map<string, Version>());
  const generation = useRef(0);
  const queue = useRef(Promise.resolve());
  const locked = useRef(false);
  const mounted = useRef(true);
  const rows = useMemo(() => [worktree, ...page.commits], [page]);
  const byId = useMemo(() => new Map(rows.map((entry) => [entry.id, entry])), [rows]);
  const labels = useMemo(() => {
    const counts = new Map<string, number>();
    for (const { message } of rows) counts.set(message, (counts.get(message) ?? 0) + 1);
    return new Map(
      rows.map(({ id, message }) => [
        id,
        id === worktreeId || counts.get(message) === 1 ? message : message + ' · ' + id.slice(0, 8),
      ]),
    );
  }, [rows]);
  const target = pair.target && byId.has(pair.target.id) ? pair.target : null;
  const base = target || pair.custom ? pair.base : (page.head ?? null);
  const selected = byId.get(target?.id ?? worktreeId)!;

  // Git rejects concurrent operations on one repository. Queue reads and discard
  // superseded selections before they can start or publish an old pair.
  const run = useCallback(
    (
      operation: (current: () => boolean) => Promise<void>,
      options: { seek?: string; write?: boolean } = {},
    ) => {
      if (locked.current) return;
      if (options.write) locked.current = true;
      const token = ++generation.current;
      const valid = () => mounted.current && token === generation.current;
      setSeeking(options.seek);
      setBusy(true);
      setError('');
      setStatus('');
      queue.current = queue.current.then(async () => {
        try {
          if (valid()) await operation(valid);
        } catch (e) {
          if (valid()) setError((e as Error).message);
        } finally {
          if (options.write) locked.current = false;
          if (valid()) {
            setSeeking(undefined);
            setBusy(false);
          }
        }
      });
    },
    [],
  );

  const queryPage = useCallback(
    async (offset: number) => (await host.query('versions.list', { offset })) as HistoryPage,
    [host],
  );
  const read = useCallback(
    async (id: string) => {
      const saved = cache.current.get(id);
      if (saved) {
        cache.current.delete(id);
        cache.current.set(id, saved);
        return saved;
      }
      const { source } = (await host.query('versions.read', { id })) as { source: string };
      if (typeof source !== 'string' || !source.startsWith('{'))
        throw new Error('Expected a complete private project snapshot.');
      const version = { id, source, project: importDocumentForAdmission(source) };
      cache.current.set(id, version);
      // Keep only nearby validated, immutable previews. Restore always re-reads on the host.
      while (
        cache.current.size > 4 ||
        Array.from(cache.current.values()).reduce((size, item) => size + item.source.length, 0) >
          96_000_000
      )
        cache.current.delete(cache.current.keys().next().value!);
      return version;
    },
    [host],
  );

  const retained = useRef({ page, pair });
  retained.current = { page, pair };
  const refresh = useCallback(
    async (valid: () => boolean, reset = false) => {
      const state = retained.current;
      const result = await queryPage(0);
      if (!valid()) return;
      const commits = [...result.commits];
      let more = result.more;
      while (!reset && more && commits.length < state.page.commits.length) {
        const next = await queryPage(commits.length);
        if (!valid()) return;
        commits.push(...next.commits);
        more = next.more && next.commits.length > 0;
      }
      const ids = new Set(commits.map((entry) => entry.id));
      const { target, base } = state.pair;
      const head = commits.length ? await read(commits[0].id) : undefined;
      if (!valid()) return;
      setPage({ ...result, commits, more, head });
      if (reset || (target && !ids.has(target.id)) || (base && !ids.has(base.id)))
        setPair(livePair);
    },
    [queryPage, read],
  );

  useEffect(() => {
    mounted.current = true;
    if (visible) run((valid) => refresh(valid, true));
    // Agent commits can arrive while the player is open. An in-dialog Commit
    // already owns the queue and refreshes it after clearing its message.
    const unsubscribe = visible ? session?.onCommitted(() => run(refresh)) : undefined;
    return () => {
      unsubscribe?.();
      mounted.current = false;
      if (!locked.current) generation.current++;
    };
  }, [visible, run, refresh, session]);

  function older() {
    run(async (valid) => {
      const next = await queryPage(page.commits.length);
      if (valid())
        setPage({ ...page, commits: [...page.commits, ...next.commits], more: next.more });
    });
  }

  // The host refreshes page.head on Commit. Discard any late selection from
  // the list before exposing the live worktree against that exact snapshot.
  function compareWorktree() {
    if (locked.current) return;
    if (seeking) {
      generation.current++;
      setSeeking(undefined);
      setBusy(false);
    }
    setPair(livePair);
  }

  function choose(id: string, from?: string) {
    if (busy && !seeking) return;
    const index = rows.findIndex((entry) => entry.id === id);
    if (index < 0) return;
    run(
      async (valid) => {
        const resolve = async (item?: HistoryEntry) => {
          if (!item || item.id === worktreeId) return null;
          return read(item.id);
        };
        let previous = from ? byId.get(from) : rows[index + 1];
        let expanded = page;
        if (!from && !previous && page.more) {
          const next = await queryPage(page.commits.length);
          if (!valid()) return;
          expanded = { ...page, commits: [...page.commits, ...next.commits], more: next.more };
          previous = next.commits[0];
        }
        const target = await resolve(rows[index]);
        if (!valid()) return;
        const base = await resolve(previous);
        if (!valid()) return;
        if (expanded !== page) setPage(expanded);
        setPair({ target, base, custom: from !== undefined });
      },
      { seek: id },
    );
  }

  function write(operation: () => Promise<string | void>, reload = false) {
    if (busy) return;
    run(
      async (valid) => {
        const message = await operation();
        if (valid() && reload && message) await refresh(valid, true);
        if (valid() && message) setStatus(message);
      },
      { write: true },
    );
  }
  return {
    page,
    rows,
    frames,
    labels,
    selected,
    base,
    custom: pair.custom,
    target,
    before: base ?? live,
    after: target ?? live,
    restoreTarget: target ?? base,
    busy,
    seeking,
    error,
    status,
    compareWorktree,
    choose,
    older,
    write,
    retry: () => run(refresh),
  };
}
