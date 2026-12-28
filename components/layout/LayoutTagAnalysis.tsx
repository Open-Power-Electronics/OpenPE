import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { taggedSymbolColors, type ComponentTag } from '@/lib/component-tags';
import type { PCB } from '@/lib/pcb/board';
import type { PCBRouteGroup, PCBTagPaths, TagNetPaths } from '@/lib/pcb/tag-paths';
import { useComponentTagGroups, useTagHighlight } from '../tags/TagVisualization';
import { TagLayerProvider } from '../tags/TagRouteKey';
import { configureOpenPEKernel } from '../openpe-kernel';

export function useLayoutTagPaths(board: PCB | undefined, group?: PCBRouteGroup) {
  const request = useMemo(() => (board && group ? { board, group } : undefined), [board, group]);
  const [result, setResult] = useState<{ request: typeof request; paths: PCBTagPaths }>();
  useEffect(() => {
    if (!request) {
      setResult(undefined);
      return;
    }
    let running = true;
    let worker: Worker | undefined;
    const finish = (paths: PCBTagPaths) => {
      worker?.terminate();
      if (running) setResult({ request, paths });
      running = false;
    };
    const fail = (error: unknown) =>
      finish({
        nets: [],
        warnings: [error instanceof Error ? error.message : 'Tag connection analysis failed.'],
      });
    try {
      if (typeof Worker === 'function' && import.meta.url) {
        worker = configureOpenPEKernel(
          new Worker(new URL('./pcb-tag-paths.worker.ts', import.meta.url), {
            type: 'module',
            name: 'OpenPE tag connections',
          }),
        );
        worker.onmessage = ({ data }) => finish(data);
        worker.onerror = fail;
        worker.postMessage(request);
      } else {
        void import('@/lib/pcb/tag-paths')
          .then(({ pcbTagPaths }) => {
            if (running) finish(pcbTagPaths(request.board, request.group));
          })
          .catch(fail);
      }
    } catch (error) {
      fail(error);
    }
    return () => {
      running = false;
      worker?.terminate();
    };
  }, [request]);
  return result && result.request === request ? result.paths : undefined;
}

export type TagConnection = TagNetPaths['copper'][number] | TagNetPaths['airwires'][number];
type TagAnalysis = {
  tags: ComponentTag[];
  selected?: ComponentTag;
  select: (id: string) => void;
  colors: ReadonlyMap<string, string>;
  paths?: PCBTagPaths;
  focus?: TagConnection;
  setFocus: (pair?: TagConnection) => void;
};
const Context = createContext<TagAnalysis | null>(null);
export const useLayoutTagAnalysis = () => useContext(Context);

// The dock is portaled outside the retained canvas. Share one worker result
// across both without changing the project's Visualization switches.
export function LayoutTagAnalysisProvider({
  board,
  open,
  enabled,
  children,
}: {
  board?: PCB;
  open: boolean;
  enabled: boolean;
  children: ReactNode;
}) {
  const groups = useComponentTagGroups();
  const highlight = useTagHighlight();
  const [choice, select] = useState<string>();
  const [focus, setFocus] = useState<TagConnection>();
  const id = choice ?? highlight?.id;
  const selected = enabled ? groups?.tags.find((t) => t.id === id) : undefined;
  const colors = useMemo(
    () => (groups && selected ? taggedSymbolColors(groups, selected) : new Map<string, string>()),
    [groups, selected],
  );
  const group = useMemo(
    () =>
      selected
        ? { id: selected.id, color: selected.color, symbolIds: [...colors.keys()] }
        : undefined,
    [selected, colors],
  );
  const paths = useLayoutTagPaths(board, group);
  useEffect(() => {
    if (!open) select(undefined);
  }, [open]);
  useEffect(() => setFocus(undefined), [paths]);
  const value = useMemo(
    () =>
      enabled && groups && board
        ? { tags: groups.tags, selected, select, colors, paths, focus, setFocus }
        : null,
    [enabled, groups, board, selected, colors, paths, focus],
  );
  return (
    <TagLayerProvider>
      <Context.Provider value={value}>{children}</Context.Provider>
    </TagLayerProvider>
  );
}
