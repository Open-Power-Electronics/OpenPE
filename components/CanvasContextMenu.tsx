'use client';

import { Fragment, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { createPortal, flushSync } from 'react-dom';
import { ChevronRight, type LucideIcon } from 'lucide-react';
import { createCanvasContextGesture } from '@/lib/canvas-context-gesture';
import { hasOpenOverlay } from './Dialog';
import ContextMenuGroups, { moveMenuFocus } from './ContextMenuGroups';
import CanvasSubmenu from './CanvasSubmenu';
import { ComponentHighlightIcon } from './EditorIcons';
import { guardButtonActivation } from './button-activation';

export type CanvasMenuAction = {
  id: string;
  label: string;
  icon: LucideIcon;
  group:
    | 'candidate'
    | 'highlight'
    | 'hierarchy'
    | 'transform'
    | 'geometry'
    | 'nets'
    | 'copper'
    | 'protection'
    | 'view'
    | 'orientation'
    | 'export'
    | 'selection'
    | 'tool'
    | 'organize'
    | 'agent'
    | 'remove';
  run: (prompt?: string) => void | Promise<void>;
  disabled?: boolean;
  description?: string;
  destructive?: boolean;
};

/** A stationary right click opens commands; right drags remain camera gestures. */
export default function CanvasContextMenu({
  target,
  active,
  identity,
  actions,
  promptSubmenu,
  onOpen,
  onError,
  label = 'Canvas actions',
  trigger,
  initialPosition,
  onDismiss,
}: {
  target: RefObject<Element | null>;
  active: boolean;
  identity: unknown;
  actions: CanvasMenuAction[];
  promptSubmenu?: {
    group: CanvasMenuAction['group'];
    label: string;
    icon: LucideIcon;
    maxLength: number;
  };
  onOpen?: (target: EventTarget | null, position?: { x: number; y: number }) => void;
  onError: (message: string) => void;
  label?: string;
  trigger?: { label: string; description: string; className: string; icon: LucideIcon };
  /** An explicit one-shot popup instead of the ordinary right-click gesture. */
  initialPosition?: { x: number; y: number };
  onDismiss?: () => void;
}) {
  const [position, setPosition] = useState<{
    x: number;
    y: number;
    identity: unknown;
    viaButton?: boolean;
  } | null>(() => (initialPosition ? { ...initialPosition, identity } : null));
  const popup = useRef<HTMLDivElement>(null);
  const promptTrigger = useRef<HTMLButtonElement>(null);
  const highlightTrigger = useRef<HTMLButtonElement>(null);
  const [expanded, setExpanded] = useState<'prompt' | 'highlight' | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const current = useRef({ active, identity, actions, onOpen, onError, onDismiss });
  useLayoutEffect(() => {
    current.current = { active, identity, actions, onOpen, onError, onDismiss };
  });
  const visible =
    active && actions.length > 0 && position !== null && position.identity === identity;
  useLayoutEffect(() => {
    if (!visible && position) {
      setPosition(null);
      current.current.onDismiss?.();
    }
  }, [visible, position]);

  useEffect(() => {
    const element = target.current;
    if (!element || !active || initialPosition) return;
    const gesture = createCanvasContextGesture<EventTarget | null>();
    const pointer = (e: PointerEvent) => ({
      id: e.pointerId,
      button: e.button,
      x: e.clientX,
      y: e.clientY,
      identity: current.current.identity,
      target: e.target,
    });
    function open(x: number, y: number, node: EventTarget | null, pointer = false) {
      if (!current.current.active || hasOpenOverlay()) return;
      // Object picking must publish its selection/actions before menu identity
      // and initial keyboard focus are captured.
      flushSync(() => current.current.onOpen?.(node, pointer ? { x, y } : undefined));
      if (!current.current.active || !current.current.actions.length) return;
      setPosition({ x, y, identity: current.current.identity });
    }
    const down = (event: Event) => gesture.start(pointer(event as PointerEvent));
    const move = (event: Event) => {
      const e = event as PointerEvent;
      gesture.move(e.pointerId, e.clientX, e.clientY);
    };
    const up = (event: Event) => {
      const click = gesture.finish(pointer(event as PointerEvent));
      if (click) open(click.x, click.y, click.target, true);
    };
    const cancel = () => gesture.cancel();
    const context = (event: Event) => {
      event.preventDefault();
    };
    const key = (event: Event) => {
      const e = event as KeyboardEvent;
      if (
        e.isComposing ||
        e.keyCode === 229 ||
        e.repeat ||
        !(e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10'))
      )
        return;
      e.preventDefault();
      e.stopPropagation();
      const bounds = element!.getBoundingClientRect();
      open(
        bounds.left + Math.min(32, bounds.width / 2),
        bounds.top + Math.min(32, bounds.height / 2),
        e.target,
      );
    };
    const events = [
      ['pointerdown', down],
      ['pointermove', move],
      ['pointerup', up],
      ['pointercancel', cancel],
      ['contextmenu', context],
      ['keydown', key],
    ] as const;
    for (const [name, handler] of events)
      element.addEventListener(name, handler, { capture: true });
    return () => {
      for (const [name, handler] of events) element.removeEventListener(name, handler, true);
    };
  }, [target, active, initialPosition]);

  useLayoutEffect(() => {
    setExpanded(null);
    if (!visible || !popup.current || !position) return;
    const bounds = popup.current.getBoundingClientRect();
    popup.current.style.left = `${Math.max(8, Math.min(position.x, window.innerWidth - bounds.width - 8))}px`;
    popup.current.style.top = `${Math.max(8, Math.min(position.y, window.innerHeight - bounds.height - 8))}px`;
    popup.current
      .querySelector<HTMLButtonElement>('button:not(:disabled)')
      ?.focus({ preventScroll: true });
  }, [visible, position]);

  useEffect(() => {
    if (!visible) return;
    const hide = () => {
      setPosition(null);
      current.current.onDismiss?.();
    };
    const outside = (event: PointerEvent) => {
      const node = event.target as Node;
      if (!popup.current?.contains(node) && !button.current?.contains(node)) hide();
    };
    const scroll = (event: Event) => {
      const scroller = event.target;
      if (
        scroller === document ||
        scroller === window ||
        (scroller instanceof Element && scroller.contains(target.current))
      )
        hide();
    };
    window.addEventListener('resize', hide);
    window.addEventListener('blur', hide);
    window.addEventListener('scroll', scroll, true);
    document.addEventListener('pointerdown', outside, true);
    return () => {
      window.removeEventListener('resize', hide);
      window.removeEventListener('blur', hide);
      window.removeEventListener('scroll', scroll, true);
      document.removeEventListener('pointerdown', outside, true);
    };
  }, [visible, target]);

  function dismiss() {
    flushSync(() => {
      setPosition(null);
      current.current.onDismiss?.();
    });
    const opener = position?.viaButton ? button.current : target.current;
    (opener as HTMLElement | SVGElement | null)?.focus({ preventScroll: true });
  }
  const control = trigger && active && actions.some((action) => !action.disabled) && (
    <button
      type="button"
      ref={button}
      className={trigger.className}
      aria-label={trigger.label}
      aria-description={trigger.description}
      title={trigger.label}
      aria-haspopup="menu"
      aria-expanded={visible}
      onKeyDown={guardButtonActivation}
      onKeyUp={guardButtonActivation}
      onClick={(event) => {
        if (visible) {
          dismiss();
          return;
        }
        if (hasOpenOverlay()) return;
        const bounds = event.currentTarget.getBoundingClientRect();
        setPosition({ x: bounds.left, y: bounds.bottom + 4, identity, viaButton: true });
      }}
    >
      <trigger.icon size={16} aria-hidden="true" />
    </button>
  );
  if (!visible || !position) return control || null;
  const subitems = promptSubmenu
    ? actions.filter((item) => item.group === promptSubmenu.group)
    : [];
  const mainItems = subitems.length
    ? actions.filter((item) => item.group !== promptSubmenu?.group)
    : actions;
  const highlights = mainItems.filter((item) => item.group === 'highlight');
  const openSubmenu = (kind: 'prompt' | 'highlight') => {
    flushSync(() => setExpanded(kind));
    popup.current
      ?.querySelector<HTMLButtonElement>(':scope > [role="menu"] > button:not(:disabled)')
      ?.focus();
  };
  const closeSubmenu = () => {
    setExpanded(null);
    (expanded === 'prompt' ? promptTrigger : highlightTrigger).current?.focus();
  };
  const runAction = (id: string, instructions?: string) => {
    const action = current.current.actions.find((item) => item.id === id);
    if (
      !current.current.active ||
      position.identity !== current.current.identity ||
      !action ||
      action.disabled
    )
      return;
    dismiss();
    try {
      void Promise.resolve(action.run(instructions)).catch((error: unknown) =>
        current.current.onError(error instanceof Error ? error.message : String(error)),
      );
    } catch (error) {
      current.current.onError(error instanceof Error ? error.message : String(error));
    }
  };
  function submenu(kind: 'prompt' | 'highlight', items: CanvasMenuAction[]) {
    const prompt = kind === 'prompt' ? promptSubmenu : undefined;
    const anchor = prompt ? promptTrigger : highlightTrigger;
    const Icon = prompt?.icon ?? ComponentHighlightIcon;
    const name = prompt?.label ?? 'Highlight';
    const open = expanded === kind;
    return (
      <Fragment key={kind}>
        <button
          ref={anchor}
          type="button"
          className={open ? 'select-option highlighted' : 'select-option'}
          role="menuitem"
          aria-haspopup="menu"
          aria-expanded={open}
          disabled={!!prompt && items.every((item) => item.disabled)}
          onFocus={() => {
            if (!open) setExpanded(null);
          }}
          onPointerMove={(event) => {
            if (
              !event.currentTarget.disabled &&
              event.pointerType === 'mouse' &&
              !popup.current?.querySelector('input')
            )
              setExpanded(kind);
          }}
          onClick={() => openSubmenu(kind)}
        >
          <Icon size={16} aria-hidden="true" />
          <span>{name}</span>
          <ChevronRight size={14} aria-hidden="true" />
        </button>
        {open && (
          <CanvasSubmenu
            anchor={anchor}
            label={name}
            maxLength={prompt?.maxLength}
            items={items}
            onRun={runAction}
            onDismiss={dismiss}
            onBack={closeSubmenu}
          />
        )}
      </Fragment>
    );
  }
  const menu = createPortal(
    <div
      ref={popup}
      role="menu"
      aria-label={label}
      className="select-popup canvas-context-menu"
      style={{ left: position.x, top: position.y }}
      onContextMenu={(e) => e.preventDefault()}
      onScroll={() => setExpanded(null)}
      onKeyUp={guardButtonActivation}
      onKeyDown={(e) => {
        e.stopPropagation();
        guardButtonActivation(e);
        if (e.defaultPrevented) return;
        if (
          e.key === 'ArrowRight' &&
          (e.target === promptTrigger.current || e.target === highlightTrigger.current)
        ) {
          e.preventDefault();
          openSubmenu(e.target === promptTrigger.current ? 'prompt' : 'highlight');
          return;
        }
        if (expanded && (e.key === 'Escape' || e.key === 'ArrowLeft')) {
          e.preventDefault();
          closeSubmenu();
          return;
        }
        if (e.key === 'Escape' || e.key === 'Tab') {
          e.preventDefault();
          dismiss();
          return;
        }
        moveMenuFocus(e);
      }}
    >
      {promptSubmenu && subitems.length > 0 && (
        <>
          {submenu('prompt', subitems)}
          {mainItems.length > 0 && <hr className="context-menu-separator" />}
        </>
      )}
      <ContextMenuGroups
        items={mainItems.filter((item) => item.group !== 'highlight' || item === highlights[0])}
        renderItem={({ id, group, label, icon: Icon, disabled, description, destructive }) =>
          group === 'highlight' ? (
            submenu('highlight', highlights)
          ) : (
            <button
              key={id}
              type="button"
              role="menuitem"
              className="select-option"
              disabled={disabled}
              title={description || label}
              aria-description={description}
              data-destructive={destructive || undefined}
              onFocus={() => setExpanded(null)}
              onPointerEnter={() => {
                if (expanded && !popup.current?.querySelector('input')) setExpanded(null);
              }}
              onClick={() => runAction(id)}
            >
              <Icon size={16} aria-hidden="true" />
              <span>{label}</span>
            </button>
          )
        }
      />
    </div>,
    document.body,
  );
  return (
    <>
      {control}
      {menu}
    </>
  );
}
