'use client';
import { useLayoutEffect, useRef, useState } from 'react';
import { CornerUpRight, ListStart, MoreHorizontal, Paperclip, Pencil, Trash2 } from 'lucide-react';
import Select from '../Select';
import type { AgentFile } from '@/lib/agent/files';
import type { AgentAnnotation } from '@/lib/agent/annotations';
import type { DraftReference } from '@/lib/agent/references';
import AgentQueuedMessagePreview from './AgentQueuedMessagePreview';
import { guardButtonActivation } from '../button-activation';

export default function AgentMessageQueue({
  items,
  active,
  paused,
  busy,
  canSteer,
  submitting,
  canEdit,
  onResume,
  onSteer,
  onEdit,
  onRemove,
  onFirst,
  onFocusInput,
}: {
  items: {
    id: string;
    text: string;
    references?: readonly DraftReference[];
    annotations: readonly AgentAnnotation[];
    files?: readonly AgentFile[];
    sameAgent: boolean;
  }[];
  active: boolean;
  paused: boolean;
  busy: boolean;
  canSteer: boolean;
  submitting: boolean;
  canEdit: boolean;
  onResume: () => void;
  onSteer: (id: string) => void;
  onEdit: (id: string) => void;
  onRemove: (id: string) => void;
  onFirst: (id: string) => void;
  onFocusInput: () => void;
}) {
  const list = useRef<HTMLOListElement>(null);
  const removeButtons = useRef(new Map<string, HTMLButtonElement>());
  const focusAfterRemove = useRef<{ id: string; index: number } | null>(null);
  const [preview, setPreview] = useState<{
    id: string;
    text: string;
    annotations: AgentAnnotation[];
    files: AgentFile[];
    hasReferences: boolean;
  } | null>(null);
  const restorePreviewFocus = useRef(false);
  useLayoutEffect(() => {
    if (!active) {
      restorePreviewFocus.current = false;
      if (preview) setPreview(null);
      return;
    }
    if (!restorePreviewFocus.current) return;
    restorePreviewFocus.current = false;
    if (document.activeElement === document.body) onFocusInput();
  }, [active, preview, onFocusInput]);
  useLayoutEffect(() => {
    const request = focusAfterRemove.current;
    if (!request) return;
    focusAfterRemove.current = null;
    if (items.some((item) => item.id === request.id)) return;
    if (document.activeElement && document.activeElement !== document.body) return;
    const target = items[Math.min(request.index, items.length - 1)];
    const button = target ? removeButtons.current.get(target.id) : undefined;
    if (!button || button.disabled || !button.getClientRects().length) {
      onFocusInput();
      return;
    }
    button.focus({ preventScroll: true });
    const container = list.current;
    if (container) {
      const bounds = container.getBoundingClientRect();
      const row = button.getBoundingClientRect();
      if (row.top < bounds.top) container.scrollTop += row.top - bounds.top;
      else if (row.bottom > bounds.bottom) container.scrollTop += row.bottom - bounds.bottom;
    }
  }, [items, onFocusInput]);
  if (!items.length && !preview) return null;
  return (
    <>
      {items.length > 0 && (
        <section className="agent-message-queue" aria-label="Queued messages">
          {paused && (
            <div className="agent-queue-heading">
              <span>Queue paused</span>
              {!busy && (
                <button
                  type="button"
                  onKeyDown={guardButtonActivation}
                  onKeyUp={guardButtonActivation}
                  onClick={onResume}
                >
                  Resume queue
                </button>
              )}
            </div>
          )}
          <ol ref={list}>
            {items.map((item, index) => {
              const attachmentCount = item.annotations.length + (item.files?.length ?? 0);
              return (
                <li key={item.id}>
                  <span className="agent-queue-position" aria-hidden="true">
                    {index + 1}
                  </span>
                  <button
                    type="button"
                    className="agent-queued-text"
                    aria-label="Preview queued message"
                    title="Preview queued message"
                    aria-description={
                      attachmentCount
                        ? `${attachmentCount} ${attachmentCount === 1 ? 'attachment' : 'attachments'}. ${item.text}`.trim()
                        : item.text
                    }
                    onKeyDown={guardButtonActivation}
                    onKeyUp={guardButtonActivation}
                    onClick={() => {
                      if (active)
                        setPreview({
                          id: item.id,
                          text: item.text,
                          hasReferences: !!item.references?.length,
                          annotations: structuredClone([...item.annotations]),
                          files: structuredClone([...(item.files ?? [])]),
                        });
                    }}
                  >
                    <span>{item.text || item.files?.[0]?.name || 'Design annotations'}</span>
                    {attachmentCount > 0 && (
                      <small aria-hidden="true">
                        <Paperclip size={13} />
                        {attachmentCount}
                      </small>
                    )}
                  </button>
                  <button
                    type="button"
                    className="agent-queue-steer"
                    disabled={
                      !busy ||
                      !canSteer ||
                      !item.sameAgent ||
                      submitting ||
                      attachmentCount > 0 ||
                      !!item.references?.length
                    }
                    onKeyDown={guardButtonActivation}
                    onKeyUp={guardButtonActivation}
                    onClick={() => onSteer(item.id)}
                  >
                    <CornerUpRight size={15} aria-hidden="true" />
                    Steer
                  </button>
                  <button
                    type="button"
                    className="icon-button"
                    aria-label="Remove queued message"
                    ref={(button) => {
                      if (button) removeButtons.current.set(item.id, button);
                      else removeButtons.current.delete(item.id);
                    }}
                    title="Remove queued message"
                    disabled={submitting}
                    onKeyDown={guardButtonActivation}
                    onKeyUp={guardButtonActivation}
                    onClick={(event) => {
                      if (event.currentTarget === document.activeElement)
                        focusAfterRemove.current = { id: item.id, index };
                      onRemove(item.id);
                    }}
                  >
                    <Trash2 size={15} />
                  </button>
                  <Select
                    label="Queued message actions"
                    icon={<MoreHorizontal size={16} />}
                    iconOnly
                    showChevron={false}
                    value=""
                    disabled={submitting}
                    popupPlacement="bottom"
                    options={[
                      {
                        value: 'edit',
                        label: 'Edit message',
                        icon: <Pencil size={15} />,
                        disabled: !canEdit,
                      },
                      {
                        value: 'first',
                        label: 'Send next',
                        icon: <ListStart size={15} />,
                        disabled: index === 0,
                      },
                    ]}
                    onChange={(value) => (value === 'edit' ? onEdit(item.id) : onFirst(item.id))}
                  />
                </li>
              );
            })}
          </ol>
        </section>
      )}
      {preview && active && (
        <AgentQueuedMessagePreview
          text={preview.text}
          annotations={preview.annotations}
          files={preview.files}
          hasReferences={preview.hasReferences}
          queued={items.some((item) => item.id === preview.id)}
          onClose={() => {
            restorePreviewFocus.current = !items.some((item) => item.id === preview.id);
            setPreview(null);
          }}
        />
      )}
    </>
  );
}
