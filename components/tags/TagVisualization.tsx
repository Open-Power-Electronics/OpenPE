import {
  Fragment,
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { Check } from 'lucide-react';
import type { Part } from '@/lib/circuit';
import type { PCBTag, PCBTagPaths } from '@/lib/pcb/tag-paths';
import { componentTagGroups, taggedSymbolColors, type ComponentTag } from '@/lib/component-tags';
import { guardButtonActivation } from '../button-activation';
import { focusHighlightedCanvas } from '../drawing/highlight-view';
import TagRow from './TagRow';
import { tagsForDisplay } from './tag-order';
import {
  TagColorProvider,
  TagColorEditor,
  TagSwatch,
  useTagEditor,
  type VisualizationEditing,
} from './TagColorEditor';

const emptyColors = new Map<string, string>();
const TagContext = createContext<{
  groups: ReturnType<typeof componentTagGroups>;
  highlight?: PCBTag;
  colors: ReadonlyMap<string, string>;
  setActive: (id?: string) => void;
} | null>(null);

export function ComponentTagProvider({
  tags,
  parts,
  editing,
  children,
}: {
  tags: ComponentTag[];
  parts?: Part[];
  editing?: VisualizationEditing;
  children: ReactNode;
}) {
  const [active, setActive] = useState<string>();
  const groups = useMemo(
    () => componentTagGroups(parts ?? [], tagsForDisplay(tags)),
    [parts, tags],
  );
  const value = useMemo(() => {
    const tag = groups.tags.find(({ id }) => id === active);
    const colors = tag ? taggedSymbolColors(groups, tag) : emptyColors;
    return {
      groups,
      highlight: tag && { id: tag.id, color: tag.color, symbolIds: [...colors.keys()] },
      setActive,
      colors,
    };
  }, [groups, active]);
  useEffect(() => {
    if (active && !value.highlight) setActive(undefined);
  }, [active, value.highlight]);
  return (
    <TagContext.Provider value={value}>
      <TagColorProvider editing={editing}>{children}</TagColorProvider>
    </TagContext.Provider>
  );
}

export function useComponentTagGroups() {
  return useContext(TagContext)?.groups;
}

export function useTagColors() {
  return useContext(TagContext)?.colors ?? emptyColors;
}

export function useTagHighlight() {
  return useContext(TagContext)?.highlight;
}

// Nets belong to one editor. A shared tag replaces them even in hidden editors.
export function useNetHighlight<T>(scope?: object) {
  const tags = useContext(TagContext);
  const setTag = tags?.setActive;
  const [choice, setChoice] = useState<{ scope?: object; value: T }>();
  const current = !tags?.highlight && choice?.scope === scope ? choice : undefined;
  useEffect(() => {
    if (choice && !current) setChoice(undefined);
  }, [choice, current]);
  const select = useCallback(
    (value?: T) => {
      if (value !== undefined) setTag?.(undefined);
      setChoice(value === undefined ? undefined : { scope, value });
    },
    [scope, setTag],
  );
  return [current?.value, select] as const;
}

export function VisualizationTabs<T extends string>({
  label,
  tabs,
  active,
  onChange,
  className = '',
  contentClass,
  children,
}: {
  label: string;
  tabs: readonly (readonly [T, string])[];
  active: T;
  onChange: (tab: T) => void;
  className?: string;
  contentClass: string;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <>
      <div
        className={'editor-dock-tabs editor-visualization-tabs display-tabs ' + className}
        role="tablist"
        aria-label={label}
        data-edit-action
      >
        {tabs.map(([key, name], index) => (
          <button
            key={key}
            type="button"
            className="editor-dock-tab"
            role="tab"
            id={id + '-' + key}
            aria-selected={active === key}
            aria-controls={id + '-panel'}
            tabIndex={active === key ? 0 : -1}
            onClick={() => onChange(key)}
            onKeyDown={(event) => {
              guardButtonActivation(event);
              if (event.defaultPrevented) return;
              let next: number;
              if (event.key === 'ArrowRight') next = (index + 1) % tabs.length;
              else if (event.key === 'ArrowLeft') next = (index + tabs.length - 1) % tabs.length;
              else if (event.key === 'Home') next = 0;
              else if (event.key === 'End') next = tabs.length - 1;
              else return;
              event.preventDefault();
              onChange(tabs[next][0]);
              event.currentTarget.parentElement
                ?.querySelectorAll<HTMLButtonElement>('[role="tab"]')
                [next]?.focus();
            }}
          >
            {name}
          </button>
        ))}
      </div>
      <div
        className={contentClass}
        role="tabpanel"
        id={id + '-panel'}
        aria-labelledby={id + '-' + active}
      >
        {children}
      </div>
    </>
  );
}

export function TagVisualization({
  rendering,
  paths,
}: {
  rendering?: boolean;
  paths?: PCBTagPaths;
}) {
  const state = useContext(TagContext);
  const viewId = useId();
  const editingId = useTagEditor()?.draft?.tag.id;
  if (!state) return null;
  const {
    groups: { tags, owners },
    highlight,
    setActive,
  } = state;
  return (
    <div className="tag-visualization" data-edit-action>
      {tags.map((tag) => {
        const { id, name, componentIds } = tag;
        const pressed = highlight?.id === id;
        const refs = componentIds.slice(0, 24).map((key) => owners.get(key)!.ref);
        if (componentIds.length > refs.length) refs.push('…');
        const detail = refs.length ? name + ' · ' + refs.join(', ') : name;
        return (
          <Fragment key={id}>
            <TagRow tag={tag} className="editor-visibility-row" pressed={pressed}>
              <TagSwatch tag={tag} viewId={viewId} />
              <button
                onKeyDown={guardButtonActivation}
                type="button"
                className="editor-visibility-name"
                aria-label={'Highlight tag ' + name}
                title={rendering ? detail + ' · Turn off Render to see tag colors.' : detail}
                aria-pressed={pressed}
                onClick={(event) => {
                  setActive(pressed ? undefined : id);
                  if (!pressed && !rendering && event.detail)
                    focusHighlightedCanvas(event.currentTarget);
                }}
              >
                <span>{name}</span>
                {pressed && <Check size={14} aria-hidden />}
              </button>
            </TagRow>
            {editingId === id && <TagColorEditor viewId={viewId} />}
          </Fragment>
        );
      })}
      {editingId && !tags.some(({ id }) => id === editingId) && <TagColorEditor viewId={viewId} />}
      {highlight &&
        !rendering &&
        paths &&
        [
          ...paths.warnings,
          ...paths.nets.flatMap((net) => (net.error ? [net.name + ' · ' + net.error] : [])),
        ].map((warning, index) => (
          <p role="alert" key={index}>
            {warning}
          </p>
        ))}
    </div>
  );
}
