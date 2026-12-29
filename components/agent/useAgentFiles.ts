import { useLayoutEffect, useRef, useState } from 'react';
import type { AgentFile } from '@/lib/agent/files';
import { readAgentFiles } from './read-agent-files';

// Keep a single selection in flight per draft. A partial read never replaces its files.
export function useAgentFiles(
  files: AgentFile[],
  setFiles: ((files: AgentFile[]) => void) | undefined,
  setError: (message: string) => void,
) {
  const [readingFiles, setReadingFiles] = useState(false);
  const fileReadPending = useRef<AbortController | null>(null);
  useLayoutEffect(() => () => fileReadPending.current?.abort(), []);

  async function attachFiles(selection: File[]) {
    if (!setFiles || !selection.length || fileReadPending.current) return;
    const control = new AbortController();
    fileReadPending.current = control;
    setReadingFiles(true);
    setError('');
    try {
      const next = await readAgentFiles(files, selection, control.signal);
      if (!control.signal.aborted) setFiles(next);
    } catch (error) {
      if (!control.signal.aborted) setError((error as Error).message);
    } finally {
      fileReadPending.current = null;
      if (!control.signal.aborted) setReadingFiles(false);
    }
  }
  return { attachFiles, readingFiles, fileReadPending };
}
