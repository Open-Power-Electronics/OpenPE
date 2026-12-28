import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { CapabilityHost } from '@/api/capabilities';
import {
  registerProjectFolderCapabilities,
  type ProjectFolderPorts,
} from '@/lib/project/folder-capabilities';
import type { ProjectFolderState } from '@/lib/project/folder';
import { operationMessage } from '../OperationNotice';

export type ReadingScope = NonNullable<ProjectFolderState['folder']> & {
  /** Stop using the folder. */
  onClear: () => Promise<void>;
};

/** The folder chosen for one project, for its menu, its conversations and its Agent tools. */
export function useProjectFolder({
  fileId,
  active,
  host,
  available,
  reportError,
}: {
  fileId: string | undefined;
  active: boolean;
  host: CapabilityHost;
  available: ProjectFolderPorts['available'];
  reportError: (message: string) => void;
}) {
  const [latest, setLatest] = useState<{ fileId: string; state: ProjectFolderState }>();
  const request = useRef(0);
  const reported = useRef<string | undefined>(undefined);
  const refresh = useCallback(async () => {
    const sequence = ++request.current;
    if (!fileId || typeof window.openpe?.projectFolder !== 'function') return;
    // A project that is closing has no grant left to ask with. Keep its last state.
    const state = await window.openpe.projectFolder(fileId).catch(() => null);
    if (!state || sequence !== request.current) return;
    setLatest((previous) =>
      previous?.fileId === fileId && JSON.stringify(previous.state) === JSON.stringify(state)
        ? previous
        : { fileId, state },
    );
    if (state.problem && state.problem !== reported.current) reportError(state.problem);
    reported.current = state.problem;
  }, [fileId, reportError]);
  useEffect(() => {
    if (!fileId || typeof window.openpe?.projectFolder !== 'function') return;
    const update = () => void refresh();
    update();
    const unsubscribe = window.openpe.onProjectFolderChanged(update);
    // A drive or Git can come back, or the folder can move, while another app is in front.
    if (active) window.addEventListener('focus', update);
    return () => {
      request.current++;
      unsubscribe();
      window.removeEventListener('focus', update);
    };
  }, [fileId, active, refresh]);

  const state = latest?.fileId === fileId ? latest?.state : undefined;
  const ports = useRef<ProjectFolderPorts>(null!);
  ports.current = {
    available,
    async query(query, signal) {
      const bridge = window.openpe;
      if (!fileId || !bridge) throw new Error('Open the desktop project to read its folder.');
      signal.throwIfAborted();
      const requestId = crypto.randomUUID();
      const cancel = () => void bridge.cancelProjectFolderQuery(requestId).catch(() => {});
      signal.addEventListener('abort', cancel, { once: true });
      try {
        const result = await bridge.queryProjectFolder(fileId, requestId, query);
        // The folder, or Git, works again.
        if (state?.folder?.missing || state?.folder?.withheld) void refresh();
        return result;
      } catch (error) {
        void refresh();
        throw new Error(operationMessage((error as Error).message));
      } finally {
        signal.removeEventListener('abort', cancel);
      }
    },
  };
  const chosen = Boolean(state?.folder);
  useEffect(() => {
    if (chosen) return registerProjectFolderCapabilities(host, () => ports.current);
  }, [host, chosen]);

  const onClear = useCallback(async () => {
    if (!fileId || !window.openpe) return;
    try {
      await window.openpe.clearProjectFolder(fileId);
    } catch (error) {
      reportError((error as Error).message);
    }
    await refresh();
  }, [fileId, refresh, reportError]);
  const folder = state?.folder;
  const scope = useMemo<ReadingScope | undefined>(
    () => (folder ? { ...folder, onClear } : undefined),
    [folder, onClear],
  );
  return {
    /** What the project menu can offer. A project without a location offers nothing. */
    menu: state?.located ? (chosen ? ('chosen' as const) : ('available' as const)) : undefined,
    scope,
  };
}
