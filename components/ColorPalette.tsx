import { useLayoutEffect, useRef, useState, type CSSProperties, type PointerEvent } from 'react';
import { Check, RotateCcw } from 'lucide-react';
import { scrollMovesAnchor } from '@/lib/popup-scroll';

const columns = 6;

function hsv(hex: string) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const v = Math.max(r, g, b);
  const delta = v - Math.min(r, g, b);
  const sector = !delta
    ? 0
    : v === r
      ? (g - b) / delta
      : v === g
        ? 2 + (b - r) / delta
        : 4 + (r - g) / delta;
  return { h: (sector * 60 + 360) % 360, s: v ? delta / v : 0, v };
}

function hex({ h, s, v }: ReturnType<typeof hsv>) {
  return (
    '#' +
    [5, 3, 1]
      .map((offset) => {
        const k = (offset + h / 60) % 6;
        const channel = v * (1 - s * Math.max(0, Math.min(k, 4 - k, 1)));
        return Math.round(channel * 255)
          .toString(16)
          .padStart(2, '0');
      })
      .join('')
  );
}

const clamp = (n: number) => Math.min(1, Math.max(0, n));

export default function ColorPalette({
  id,
  label,
  anchor,
  value,
  green = '#26965a',
  resetLabel,
  resetDisabled,
  onReset,
  onChange,
  onClose,
}: {
  id: string;
  label: string;
  anchor: HTMLButtonElement;
  value: string;
  green?: string;
  resetLabel: string;
  resetDisabled: boolean;
  onReset: () => void;
  onChange: (value: string) => void;
  onClose: (focus?: 'trigger' | 'input') => void;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const presets = [
    ['Red', '#d74949'],
    ['Orange', '#ed822f'],
    ['Yellow', '#edb939'],
    ['Green', green],
    ['Cyan', '#129ec3'],
    ['Blue', '#1d4ed8'],
    ['Purple', '#8054c4'],
    ['Rose', '#c34b82'],
    ['Black', '#202020'],
    ['Graphite', '#545d6b'],
    ['Silver', '#bfc3c6'],
    ['White', '#ffffff'],
  ] as const;
  const [active, setActive] = useState(() =>
    Math.max(
      0,
      presets.findIndex(([, color]) => color === value),
    ),
  );
  // Keep the hue even at white, black and grey, where RGB loses that information.
  const [custom, setCustom] = useState(() => hsv(value));
  const { h, s, v } = custom;
  function adjust(next: typeof custom) {
    setCustom(next);
    onChange(hex(next));
  }
  function sample(event: PointerEvent<HTMLDivElement>) {
    const rect = event.currentTarget.getBoundingClientRect();
    adjust({
      h,
      s: clamp((event.clientX - rect.left) / rect.width),
      v: clamp(1 - (event.clientY - rect.top) / rect.height),
    });
  }

  useLayoutEffect(() => {
    const menu = panel.current!;
    const field = anchor.parentElement!;
    const place = () => {
      const rect = field.getBoundingClientRect();
      const top = Math.max(
        8,
        parseFloat(getComputedStyle(anchor).getPropertyValue('--desktop-titlebar-height')) || 0,
      );
      const above = rect.top - top - 6;
      const below = window.innerHeight - rect.bottom - 14;
      const flip = below < menu.scrollHeight + 2 && above > below;
      menu.style.maxHeight = `${Math.max(0, flip ? above : below)}px`;
      menu.style.top = `${flip ? rect.top - menu.offsetHeight - 6 : rect.bottom + 6}px`;
      menu.style.left = `${Math.max(8, Math.min(rect.right, window.innerWidth - 8) - menu.offsetWidth)}px`;
    };
    place();
    menu
      .querySelector<HTMLElement>('[role="option"][tabindex="0"]')
      ?.focus({ preventScroll: true });
    const observer = new ResizeObserver(place);
    observer.observe(field);
    observer.observe(menu);
    const dismiss = () => onClose();
    const outside = (event: Event) => {
      if (!menu.contains(event.target as Node) && !anchor.contains(event.target as Node)) dismiss();
    };
    const scroll = (event: Event) => {
      if (scrollMovesAnchor(event, anchor)) dismiss();
    };
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('focusin', outside);
    window.addEventListener('resize', dismiss);
    window.addEventListener('scroll', scroll, true);
    return () => {
      observer.disconnect();
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('focusin', outside);
      window.removeEventListener('resize', dismiss);
      window.removeEventListener('scroll', scroll, true);
    };
  }, [anchor, onClose]);

  return (
    <div
      ref={panel}
      id={id}
      role="dialog"
      aria-label={label}
      className="select-popup color-palette"
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === 'Escape') {
          event.preventDefault();
          onClose('trigger');
        } else if (event.key === 'Tab') {
          const target = event.target as HTMLElement;
          const first = target.getAttribute('role') === 'option';
          const last = resetDisabled
            ? target instanceof HTMLInputElement
            : target === event.currentTarget.lastElementChild;
          if (event.shiftKey ? first : last) {
            event.preventDefault();
            onClose(event.shiftKey ? 'trigger' : 'input');
          }
        }
      }}
    >
      <div
        role="listbox"
        aria-label="Preset colors"
        className="color-presets"
        style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}
        onKeyDown={(event) => {
          const moves: Record<string, number> = {
            ArrowLeft: -1,
            ArrowRight: 1,
            ArrowUp: -columns,
            ArrowDown: columns,
            Home: -active,
            End: presets.length - 1 - active,
          };
          if (!Object.hasOwn(moves, event.key)) return;
          event.preventDefault();
          const next = (active + moves[event.key] + presets.length) % presets.length;
          (event.currentTarget.children[next] as HTMLButtonElement).focus();
        }}
      >
        {presets.map(([name, color], index) => (
          <button
            type="button"
            role="option"
            key={name}
            aria-label={name}
            aria-description={color.toUpperCase()}
            aria-selected={value === color}
            title={name}
            style={{ '--swatch': color } as CSSProperties}
            tabIndex={active === index ? 0 : -1}
            onFocus={() => setActive(index)}
            onClick={() => {
              onChange(color);
              onClose('trigger');
            }}
          >
            {value === color && <Check size={16} strokeWidth={2.5} aria-hidden />}
          </button>
        ))}
      </div>
      <div
        className="color-plane"
        role="slider"
        tabIndex={0}
        aria-label="Saturation and brightness"
        aria-valuenow={Math.round(s * 100)}
        aria-valuetext={`${Math.round(s * 100)}% saturation, ${Math.round(v * 100)}% brightness`}
        style={{ backgroundColor: `hsl(${h} 100% 50%)` }}
        onPointerDown={(event) => {
          if (event.button !== 0 || !event.isPrimary) return;
          event.currentTarget.setPointerCapture(event.pointerId);
          sample(event);
        }}
        onPointerMove={(event) => {
          if (event.currentTarget.hasPointerCapture(event.pointerId)) sample(event);
        }}
        onKeyDown={(event) => {
          const step = event.shiftKey ? 0.1 : 0.01;
          const moves: Record<string, [number, number]> = {
            ArrowLeft: [s - step, v],
            ArrowRight: [s + step, v],
            ArrowDown: [s, v - step],
            ArrowUp: [s, v + step],
            Home: [0, v],
            End: [1, v],
          };
          if (!Object.hasOwn(moves, event.key)) return;
          event.preventDefault();
          const [x, y] = moves[event.key];
          adjust({ h, s: clamp(x), v: clamp(y) });
        }}
      >
        <span style={{ left: `${s * 100}%`, top: `${(1 - v) * 100}%`, backgroundColor: value }} />
      </div>
      <div className="color-hue">
        <input
          type="range"
          aria-label="Hue"
          min={0}
          max={360}
          value={Math.round(h)}
          onChange={(event) => adjust({ ...custom, h: event.target.valueAsNumber })}
        />
        <span style={{ left: `${(h / 360) * 100}%`, backgroundColor: `hsl(${h} 100% 50%)` }} />
      </div>
      <button
        type="button"
        className="color-reset"
        disabled={resetDisabled}
        onClick={() => {
          onReset();
          onClose('trigger');
        }}
      >
        <RotateCcw size={14} aria-hidden />
        {resetLabel}
      </button>
    </div>
  );
}
