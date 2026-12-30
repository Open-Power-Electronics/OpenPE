import { useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { Check } from 'lucide-react';
import { guardButtonActivation } from './button-activation';
import { moveMenuFocus } from './ContextMenuGroups';
import type { CanvasMenuAction } from './CanvasContextMenu';

/** Navigation runs immediately. Agent actions keep their optional prompt in this panel. */
export default function CanvasSubmenu({
  anchor,
  label,
  maxLength,
  items,
  onRun,
  onBack,
  onDismiss,
}: {
  anchor: RefObject<HTMLButtonElement | null>;
  label: string;
  maxLength?: number;
  items: CanvasMenuAction[];
  onRun: (id: string, prompt?: string) => void;
  onBack: () => void;
  onDismiss: () => void;
}) {
  const menu = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const run = useRef<HTMLButtonElement>(null);
  const composing = useRef(false);
  const [selectedId, setSelectedId] = useState<string>();
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const selected = items.find((item) => item.id === selectedId && !item.disabled);

  useLayoutEffect(() => {
    const trigger = anchor.current;
    const parent = trigger?.parentElement;
    const panel = menu.current;
    if (!trigger || !parent || !panel) return;
    const place = () => {
      const bounds = parent.getBoundingClientRect();
      const { width, height } = panel.getBoundingClientRect();
      const right = bounds.right + 2;
      const left = bounds.left - width - 2;
      const x =
        right + width <= innerWidth - 8 || bounds.left < innerWidth - bounds.right ? right : left;
      panel.style.left = Math.max(8, Math.min(x, innerWidth - width - 8)) + 'px';
      const top = trigger.getBoundingClientRect().top - 7;
      panel.style.top = Math.max(8, Math.min(top, innerHeight - height - 8)) + 'px';
    };
    place();
    const observer = new ResizeObserver(place);
    observer.observe(parent);
    observer.observe(panel);
    return () => observer.disconnect();
  }, [anchor]);

  useLayoutEffect(() => {
    input.current?.focus();
  }, [selectedId]);

  const submit = () => {
    if (selected && !composing.current) onRun(selected.id, drafts[selected.id] ?? '');
  };
  return (
    <div
      ref={menu}
      role="menu"
      aria-label={label}
      className={`select-popup canvas-context-menu ${maxLength === undefined ? 'canvas-highlight-menu' : 'canvas-prompt-menu'}`}
      onCompositionStart={() => {
        composing.current = true;
      }}
      onCompositionEnd={() => {
        composing.current = false;
      }}
      onKeyUp={(event) => {
        event.stopPropagation();
        if (event.target !== input.current) guardButtonActivation(event, composing.current);
      }}
      onKeyDown={(event) => {
        event.stopPropagation();
        const typing = event.target === input.current;
        if (typing) {
          if (
            composing.current ||
            event.nativeEvent.isComposing ||
            event.nativeEvent.keyCode === 229
          )
            return;
          if (event.key === 'Enter') {
            event.preventDefault();
            if (!event.repeat) submit();
            return;
          }
        } else {
          guardButtonActivation(event, composing.current);
          if (event.defaultPrevented) return;
        }
        const { key } = event;
        if (key === 'Escape' || (!typing && key === 'ArrowLeft')) {
          event.preventDefault();
          onBack();
          return;
        }
        if (key === 'Tab') {
          event.preventDefault();
          if (typing && !event.shiftKey) run.current?.focus();
          else if (event.target === run.current && event.shiftKey) input.current?.focus();
          else onDismiss();
          return;
        }
        if (typing && key !== 'ArrowUp' && key !== 'ArrowDown') return;
        moveMenuFocus(event);
      }}
    >
      {items.map(({ id, icon: Icon, label: name, disabled, description }) => (
        <button
          key={id}
          type="button"
          role={maxLength === undefined ? 'menuitem' : 'menuitemradio'}
          aria-checked={maxLength === undefined ? undefined : id === selected?.id}
          className="select-option"
          title={description || name}
          aria-description={description}
          disabled={disabled}
          onClick={() => {
            if (composing.current) return;
            if (maxLength === undefined) return onRun(id);
            if (id === selectedId) input.current?.focus();
            else setSelectedId(id);
          }}
        >
          <Icon size={16} aria-hidden="true" />
          <span>{name}</span>
          {id === selected?.id && <Check size={15} aria-hidden="true" />}
        </button>
      ))}
      {selected && (
        <div className="canvas-menu-prompt" data-agent-private>
          <input
            ref={input}
            aria-label={label + ' prompt (optional)'}
            placeholder="Prompt (optional)"
            autoComplete="off"
            maxLength={maxLength}
            value={drafts[selected.id] ?? ''}
            onChange={(event) => setDrafts({ ...drafts, [selected.id]: event.target.value })}
          />
          <button ref={run} type="button" onClick={submit}>
            Run
          </button>
        </div>
      )}
    </div>
  );
}
