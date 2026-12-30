import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { schematicNetIndex, type SchematicHighlight } from '@/lib/schematic/net-highlight';
import type { SheetPage } from '@/lib/schematic/hierarchy';
import {
  useComponentTagGroups,
  useNetHighlight,
  useTagColors,
  useTagHighlight,
} from '../tags/TagVisualization';

type Tab = 'objects' | 'nets' | 'tags';
type Panel = {
  tab: Tab;
  changeTab: (tab: Tab) => void;
  nets: { id: string; name: string }[];
  hiddenNets: ReadonlySet<string>;
  setHiddenNets: (nets: Set<string>) => void;
  selected?: string;
  select: (id?: string) => void;
  error?: string;
};

const PanelContext = createContext<Panel | null>(null);
const HighlightContext = createContext<SchematicHighlight | undefined>(undefined);

export function useSchematicPanel() {
  return useContext(PanelContext)!;
}

export function useSchematicHighlight() {
  return useContext(HighlightContext);
}

const none = new Set<string>();

export function useSchematicNetVisibility(pages: readonly SheetPage[]) {
  const [hidden, setHidden] = useState<{
    pages: typeof pages;
    nets: ReadonlySet<string>;
    ids: ReadonlySet<string>;
  }>();
  const current = hidden?.pages === pages ? hidden : undefined;
  useEffect(() => {
    if (hidden && !current) setHidden(undefined);
  }, [hidden, current]);
  return {
    hiddenNets: current?.nets ?? none,
    hiddenConnections: current?.ids,
    update(nets: Set<string>, ids: Set<string>) {
      setHidden(nets.size ? { pages, nets, ids } : undefined);
    },
  };
}

export default function SchematicVisualization({
  pages,
  boardNets,
  visibility,
  located,
  children,
}: {
  pages: readonly SheetPage[];
  boardNets?: readonly { name: string }[];
  visibility: ReturnType<typeof useSchematicNetVisibility>;
  located?: string;
  children: ReactNode;
}) {
  const [tab, setTab] = useState<Tab>('objects');
  const tag = useTagHighlight();
  const colors = useTagColors();
  const groups = useComponentTagGroups();
  const [selected, select] = useNetHighlight<string>(pages);

  const needed = tab === 'nets' || !!selected || !!tag;
  const { index, error } = useMemo(() => {
    if (!needed) return {};
    try {
      return { index: schematicNetIndex(pages) };
    } catch (reason) {
      return { error: (reason as Error).message };
    }
  }, [needed, pages]);
  const nets = useMemo(() => {
    if (!index) return [];
    if (!boardNets?.length) return index.nets;
    const order = new Map(boardNets.map((n, i) => [n.name, i]));
    const rank = (name: string) => order.get(name) ?? boardNets.length;
    return [...index.nets].sort((a, b) => rank(a.name) - rank(b.name));
  }, [index, boardNets]);
  const { highlight, warning } = useMemo(() => {
    if (index && selected) return { highlight: index.whole(selected) };
    if (!tag && located) {
      const color = 'var(--schematic-selection-ink)';
      const highlight: SchematicHighlight = {
        color,
        symbols: new Map([[located, color]]),
        markers: new Set(),
        wires: new Map(),
      };
      return { highlight };
    }
    if (!tag || !groups) return {};
    try {
      if (index) return { highlight: index.tagged(colors, groups.owners, tag.color) };
    } catch (reason) {
      return { warning: (reason as Error).message };
    }
    return {};
  }, [index, selected, groups, colors, tag, located]);

  return (
    <PanelContext.Provider
      value={{
        tab,
        changeTab: setTab,
        nets,
        hiddenNets: visibility.hiddenNets,
        setHiddenNets(next) {
          if (index) visibility.update(next, index.hiddenConnections(next));
        },
        selected,
        select,
        error: error ?? warning,
      }}
    >
      <HighlightContext.Provider value={highlight}>{children}</HighlightContext.Provider>
    </PanelContext.Provider>
  );
}
