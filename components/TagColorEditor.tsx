import { createContext, useContext, useRef, useState, type ReactNode } from 'react';
import { Check, X } from 'lucide-react';
import type { CapabilityHost } from '@/api/capabilities';
import type { ComponentTag } from '@/lib/component-tags';
import { guardButtonActivation } from './button-activation';
import ColorField, { parseHexColor } from './ColorField';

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
  apply: () => void;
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
  async function apply() {
    if (
      !editing ||
      editing.disabled ||
      !draft ||
      writing.current ||
      draft.revision !== editing.revision
    )
      return;
    const color = parseHexColor(draft.text);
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
      setDraft({ ...draft, error: (error as Error).message });
    } finally {
      writing.current = false;
      setSaving(false);
    }
  }
  return (
    <Context.Provider value={{ editing, draft, setDraft, saving, apply }}>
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
  const { editing, draft, setDraft } = useContext(Context)!;
  const swatch = (
    <span className="editor-visibility-swatch" style={{ backgroundColor: tag.color }} aria-hidden />
  );
  if (!editing || !tag.componentIds.length)
    return <span className="tag-color-trigger">{swatch}</span>;
  const label = 'Edit color for ' + tag.name;
  return (
    <button
      type="button"
      className="tag-color-trigger"
      aria-label={label}
      title={label + ' · ' + tag.color.toUpperCase()}
      disabled={editing.disabled || !!draft}
      aria-expanded={draft?.tag.id === tag.id}
      onKeyDown={guardButtonActivation}
      onClick={() => setDraft({ tag, revision: editing.revision, viewId, text: tag.color })}
    >
      {swatch}
    </button>
  );
}

export function TagColorEditor({ viewId }: { viewId: string }) {
  const { editing, draft, setDraft, saving, apply } = useContext(Context)!;
  const composing = useRef(false);
  if (!draft || !editing) return null;
  const stale = draft.revision !== editing.revision;
  const disabled = editing.disabled || stale || saving;
  const color = parseHexColor(draft.text);
  const change = (text: string) => setDraft({ ...draft, text, error: undefined });
  const cancel = () => {
    if (!saving && !composing.current) setDraft(undefined);
  };
  return (
    <div
      className="component-tag-editor tag-color-editor"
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
        text={draft.text}
        composing={composing}
        openOnMount={draft.viewId === viewId}
        disabled={disabled}
        resetLabel="Reset to original color"
        resetDisabled={draft.text === draft.tag.color}
        onReset={() => change(draft.tag.color)}
        onEdit={change}
        onChange={change}
        onCancel={cancel}
      />
      <button
        type="button"
        className="icon-button"
        title="Cancel tag color"
        aria-label="Cancel tag color"
        disabled={saving}
        onClick={cancel}
      >
        <X size={16} aria-hidden />
      </button>
      <button
        type="button"
        className="icon-button"
        title="Apply tag color"
        aria-label="Apply tag color"
        disabled={disabled || !color}
        onClick={() => {
          if (!composing.current) apply();
        }}
      >
        <Check size={17} aria-hidden />
      </button>
      {(stale || draft.error) && !saving && (
        <small role="alert">
          {stale ? 'The project changed. Cancel this color edit before trying again.' : draft.error}
        </small>
      )}
    </div>
  );
}
