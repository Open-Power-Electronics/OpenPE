import { useEffect, useRef, useState, type RefObject } from 'react';
import { Check, Pencil, Plus, X } from 'lucide-react';
import type { CapabilityHost } from '@/api/capabilities';
import { uid } from '@/lib/circuit';
import {
  MAX_COMPONENT_TAGS,
  isSystemTag,
  PULSIM_TAG,
  MAX_TAG_NAME,
  type ComponentTagOption,
  type TagEdit,
} from '@/lib/component-tags';
import ColorField, { parseHexColor } from '../ColorField';
import TagRow from '../tags/TagRow';
import { tagsForDisplay } from '../tags/tag-order';

const colors = ['#3683ed', '#e68b22', '#b65acd', '#0aab86', '#e2506c', '#62982f'];

type Draft = {
  revision: number;
  tagId: string;
  name: string;
  color: string;
  original?: ComponentTagOption;
};

export default function ComponentTags({
  partId,
  host,
  active,
  locked,
  revision,
  getRevision,
  composing,
}: {
  partId: string;
  host: CapabilityHost;
  active: boolean;
  locked: boolean;
  revision: number;
  getRevision?: () => number;
  composing: RefObject<boolean>;
}) {
  const [read, setRead] = useState<{ revision: number; tags: ComponentTagOption[] }>();
  const [draft, setDraft] = useState<Draft>();
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const writing = useRef(false);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!active) return;
    const request = new AbortController();
    void host
      .query('part.tags.get', { partId }, { signal: request.signal })
      .then((result) => {
        if (!request.signal.aborted && getRevision?.() === revision)
          setRead({
            revision,
            tags: tagsForDisplay((result as { tags: ComponentTagOption[] }).tags),
          });
      })
      .catch((failure) => {
        if (!request.signal.aborted) setError((failure as Error).message);
      });
    return () => request.abort();
  }, [active, host, partId, revision, getRevision]);

  const openId = draft?.tagId;
  useEffect(() => {
    if (openId) input.current?.select();
  }, [openId]);

  const tags = read?.tags ?? [];
  const stale = draft && draft.revision !== revision;
  const disabled = !active || locked || !getRevision || revision !== read?.revision || saving;
  const initialColor = draft?.original?.color ?? colors[tags.length % colors.length];

  function start(tag?: ComponentTagOption) {
    if (disabled || composing.current || draft) return;
    setError('');
    setDraft({
      revision,
      tagId: tag?.id ?? uid(),
      name: tag?.name ?? '',
      color: tag?.color ?? initialColor,
      original: tag,
    });
  }

  function cancel() {
    if (composing.current || writing.current || !active) return;
    setError('');
    setDraft(undefined);
  }

  async function save(change: Omit<TagEdit, 'partId'>) {
    if (disabled || stale || writing.current || composing.current || revision !== getRevision?.())
      return;
    writing.current = true;
    setSaving(true);
    setError('');
    try {
      await host.execute(
        'part.tags',
        { partId, ...change },
        { expectedRevision: String(revision) },
      );
      setDraft(undefined);
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      writing.current = false;
      setSaving(false);
    }
  }

  function apply() {
    if (!draft || composing.current || stale) return;
    const color = parseHexColor(draft.color);
    const name = draft.name.trim();
    if (!name || !color) {
      setError('Enter a tag name and a six-digit HEX color.');
      return;
    }
    void save({ tagId: draft.tagId, assigned: true, name, color });
  }

  return (
    <section
      className="component-tags"
      aria-label="Component tags"
      data-pending-edit={!!draft || saving}
      onKeyDown={(event) => {
        if (
          composing.current ||
          event.nativeEvent.isComposing ||
          event.nativeEvent.keyCode === 229
        ) {
          if (event.key === ' ' || event.key === 'Enter' || event.key === 'Escape')
            event.preventDefault();
          event.stopPropagation();
          return;
        }
        if (event.key === 'Escape' && draft) {
          event.preventDefault();
          event.stopPropagation();
          cancel();
        } else if (
          event.key === 'Enter' &&
          event.target instanceof HTMLInputElement &&
          event.target.type === 'text'
        ) {
          event.preventDefault();
          event.stopPropagation();
          apply();
        }
      }}
    >
      <div className="component-tag-heading">
        <h3>Tags</h3>
        <button
          type="button"
          className="icon-button"
          aria-label="Add tag"
          title="Add tag"
          disabled={
            disabled ||
            !!draft ||
            tags.filter((t) => !isSystemTag(t.id) || (t.id === PULSIM_TAG && t.count)).length >=
              MAX_COMPONENT_TAGS
          }
          onClick={() => start()}
        >
          <Plus size={17} aria-hidden />
        </button>
      </div>
      {tags.map((tag) => {
        const title =
          !isSystemTag(tag.id) && tag.assigned && tag.count === 1
            ? 'Removing the last assignment deletes this tag.'
            : tag.name;
        return (
          <TagRow
            key={tag.id}
            tag={tag}
            editing={{ host, revision, disabled: disabled || !!draft }}
            composing={composing}
            className="component-tag-row"
          >
            <label title={title}>
              <input
                type="checkbox"
                checked={tag.assigned}
                disabled={disabled || !!draft}
                aria-label={'Assign tag ' + tag.name}
                onChange={(event) => void save({ tagId: tag.id, assigned: event.target.checked })}
              />
              <span
                className="editor-visibility-swatch"
                style={{ backgroundColor: tag.color }}
                aria-hidden
              />
              <span>{tag.name}</span>
            </label>
            {!isSystemTag(tag.id) && tag.assigned && (
              <button
                type="button"
                className="icon-button"
                aria-label={'Edit tag ' + tag.name}
                title="Edit tag"
                disabled={disabled || !!draft}
                onClick={() => start(tag)}
              >
                <Pencil size={14} aria-hidden />
              </button>
            )}
          </TagRow>
        );
      })}
      {draft && (
        <div className="component-tag-editor">
          <input
            ref={input}
            type="text"
            aria-label="Tag name"
            placeholder="Tag name"
            maxLength={MAX_TAG_NAME}
            value={draft.name}
            disabled={disabled || !!stale}
            onChange={(event) => {
              setError('');
              setDraft({ ...draft, name: event.target.value });
            }}
          />
          <ColorField
            label="Choose tag color"
            hexLabel="Tag color HEX"
            value={parseHexColor(draft.color) ?? initialColor}
            text={draft.color}
            composing={composing}
            disabled={disabled || !!stale}
            resetDisabled={draft.color === initialColor}
            onReset={() => setDraft({ ...draft, color: initialColor })}
            onEdit={(color) => {
              setError('');
              setDraft({ ...draft, color });
            }}
            onChange={(color) => setDraft({ ...draft, color })}
          />
          <button
            type="button"
            className="icon-button"
            title="Cancel tag edit"
            aria-label="Cancel tag edit"
            disabled={!active || saving}
            onClick={cancel}
          >
            <X size={16} aria-hidden />
          </button>
          <button
            type="button"
            className="icon-button"
            title="Apply tag"
            aria-label="Apply tag"
            aria-description={
              draft.original && draft.original.count > 1
                ? 'Changes apply to all components with this tag.'
                : undefined
            }
            disabled={disabled || !!stale}
            onClick={apply}
          >
            <Check size={17} aria-hidden />
          </button>
        </div>
      )}
      {(stale || error) && (
        <p className="dialog-error" role="alert">
          {stale ? 'The project changed. Cancel this tag edit before trying again.' : error}
        </p>
      )}
    </section>
  );
}
