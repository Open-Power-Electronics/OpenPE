import { isSystemTag } from '@/lib/component-tags';
import { createContext, useContext, useRef, useState, type ReactNode, type RefObject } from 'react';
import type { CapabilityHost } from '@/api/capabilities';
import type { ComponentTag } from '@/lib/component-tags';
import { guardButtonActivation } from '../button-activation';
import ColorField, { parseHexColor } from '../ColorField';

export type VisualizationEditing = {
  host: CapabilityHost;
  revision: number;
  disabled: boolean;
  netDeleteBlock?: () => string;
};

type Draft = {
  tag: ComponentTag;
  revision: number;
  viewId: string;
  text: string;
  error?: string;
};

const Context = createContext<{
  editing?: VisualizationEditing;
  draft?: Draft;
  setDraft: (next?: Draft) => void;
  saving: boolean;
  composing: RefObject<boolean>;
  apply: (text: string) => void;
} | null>(null);

// Keep one draft per project when switching visualization tabs and editors.
export function TagColorProvider({
  editing,
  children,
}: {
  editing?: VisualizationEditing;
  children: ReactNode;
}) {
  const [draft, setDraft] = useState<Draft>();
  const [saving, setSaving] = useState(false);
  const writing = useRef(false);
  const composing = useRef(false);
  async function apply(text: string) {
    if (
      !editing ||
      editing.disabled ||
      !draft ||
      composing.current ||
      writing.current ||
      draft.revision !== editing.revision
    )
      return;
    const color = parseHexColor(text);
    if (!color) return;
    const { tag, revision } = draft;
    if (color === tag.color.toLowerCase()) return setDraft(undefined);
    writing.current = true;
    setSaving(true);
    try {
      // Recolor through an existing resolved member without changing assignments.
      await editing.host.execute(
        'part.tags',
        { partId: tag.componentIds[0], tagId: tag.id, assigned: true, color },
        { expectedRevision: String(revision) },
      );
      setDraft(undefined);
    } catch (error) {
      setDraft({ ...draft, text, error: (error as Error).message });
    } finally {
      writing.current = false;
      setSaving(false);
    }
  }
  return (
    <Context.Provider value={{ editing, draft, setDraft, saving, composing, apply }}>
      {children}
    </Context.Provider>
  );
}

export function useTagEditor() {
  return useContext(Context);
}

export function useVisualizationEditing() {
  const editor = useTagEditor();
  return editor?.draft ? undefined : editor?.editing;
}

export function TagSwatch({ tag, viewId }: { tag: ComponentTag; viewId: string }) {
  const { editing, draft, setDraft, saving, composing } = useContext(Context)!;
  const swatch = (
    <span className="editor-visibility-swatch" style={{ backgroundColor: tag.color }} aria-hidden />
  );
  if (!editing || isSystemTag(tag.id) || !tag.componentIds.length)
    return <span className="tag-color-trigger">{swatch}</span>;
  const label = 'Edit color for ' + tag.name;
  const expanded = draft?.tag.id === tag.id;
  const pending = draft && (draft.text !== draft.tag.color || draft.revision !== editing.revision);
  return (
    <button
      type="button"
      className="tag-color-trigger"
      aria-label={label}
      title={label + ' · ' + tag.color.toUpperCase()}
      disabled={saving || (!expanded && (editing.disabled || pending))}
      aria-expanded={expanded}
      onPointerDown={(event) => {
        // Dismissing from the swatch must not commit the HEX field on blur first.
        if (expanded) event.preventDefault();
      }}
      onKeyDown={(event) => guardButtonActivation(event, composing.current)}
      onClick={() => {
        if (composing.current) return;
        setDraft(
          expanded ? undefined : { tag, revision: editing.revision, viewId, text: tag.color },
        );
      }}
    >
      {swatch}
    </button>
  );
}

export function TagColorEditor({ viewId }: { viewId: string }) {
  const { editing, draft, setDraft, saving, composing, apply } = useContext(Context)!;
  // A preset changes and commits in one event, before React publishes the new draft.
  const selected = useRef('');
  if (!draft || !editing) return null;
  const stale = draft.revision !== editing.revision;
  const disabled = editing.disabled || stale || saving;
  const color = parseHexColor(draft.text);
  const change = (text: string) => {
    selected.current = text;
    setDraft({ ...draft, text, error: undefined });
  };
  const cancel = () => {
    if (!saving && !composing.current) setDraft(undefined);
  };
  return (
    <div
      className="tag-color-editor"
      role="group"
      aria-label={'Color for ' + draft.tag.name}
      data-pending-edit
      onCompositionStart={() => (composing.current = true)}
      onCompositionEnd={() => (composing.current = false)}
      onKeyDown={(event) => {
        guardButtonActivation(event, composing.current);
        if (event.defaultPrevented || event.key !== 'Escape') return;
        event.preventDefault();
        event.stopPropagation();
        cancel();
      }}
    >
      <ColorField
        label="Choose tag color"
        hexLabel="Tag color HEX"
        value={color ?? draft.tag.color}
        text={draft.text === draft.tag.color ? undefined : draft.text}
        composing={composing}
        openOnMount={draft.viewId === viewId}
        disabled={disabled}
        resetLabel="Reset to original color"
        resetDisabled={draft.text === draft.tag.color}
        onReset={() => change(draft.tag.color)}
        onEdit={change}
        onChange={change}
        onCommit={() => apply(selected.current)}
        onCancel={cancel}
      />
      {(stale || draft.error) && !saving && (
        <small role="alert">
          {stale ? 'The project changed. Reopen the color editor to try again.' : draft.error}
          {stale && (
            <button type="button" onClick={cancel}>
              Discard draft
            </button>
          )}
        </small>
      )}
    </div>
  );
}
