import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import { ArrowUpLeft, Search, X } from 'lucide-react';
import { scrollMovesAnchor } from '@/lib/popup-scroll';
import { guardButtonActivation } from './button-activation';

type Props = {
  className: string;
  'aria-label': string;
  clearLabel: string;
  placeholder: string;
  value: string;
  onChange: (value: string) => void;
  onKeyDown?: (event: KeyboardEvent<HTMLInputElement>) => void;
  autoFocus?: boolean;
  inputRef?: RefObject<HTMLInputElement | null>;
  composing?: RefObject<boolean>;
  suggestions?: {
    label: string;
    options: string[];
    onSelect: (value: string) => void;
  };
  children?: ReactNode;
};

/** Clearing is a text edit. The owning view decides when to submit a search. */
export default function SearchField({
  className,
  clearLabel,
  value,
  onChange,
  inputRef,
  composing,
  children,
  suggestions,
  onKeyDown,
  ...inputProps
}: Props) {
  const localInput = useRef<HTMLInputElement>(null);
  const localComposition = useRef(false);
  const input = inputRef ?? localInput;
  const editing = composing ?? localComposition;
  const menuId = useId();
  const menu = useRef<HTMLDivElement>(null);
  // Keep the draft and caret in the input. A plain Enter still searches the draft.
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const options = suggestions?.options;
  const expanded = open && !!options?.length;
  const highlighted = expanded && active >= 0 ? options[active] : undefined;

  function show() {
    if (!suggestions || editing.current) return;
    setActive(-1);
    setOpen(true);
  }
  function choose(name: string) {
    if (editing.current || !expanded) return;
    setOpen(false);
    suggestions?.onSelect(name);
  }
  useEffect(() => {
    if (!expanded) return;
    const outside = (event: PointerEvent) => {
      if (event.target !== input.current && !menu.current?.contains(event.target as Node))
        setOpen(false);
    };
    const scroll = (event: Event) => {
      if (scrollMovesAnchor(event, input.current)) setOpen(false);
    };
    document.addEventListener('pointerdown', outside, true);
    window.addEventListener('scroll', scroll, true);
    return () => {
      document.removeEventListener('pointerdown', outside, true);
      window.removeEventListener('scroll', scroll, true);
    };
  }, [expanded, input]);
  useLayoutEffect(() => {
    const list = menu.current;
    if (!list) return;
    // Keep the list above the chooser's scroll area even in a short dialog.
    // Manual dismissal leaves focus and IME handling with the input.
    if (!list.matches(':popover-open')) list.showPopover();
    const row = list.children[active];
    if (!(row instanceof HTMLElement)) {
      list.scrollTop = 0;
      return;
    }
    // Scroll only the popup, keeping the input and accepted results stationary.
    const inset = parseFloat(getComputedStyle(list).paddingTop);
    const top = row.offsetTop - inset;
    const bottom = row.offsetTop + row.offsetHeight + inset;
    if (top < list.scrollTop) list.scrollTop = top;
    else if (bottom > list.scrollTop + list.clientHeight)
      list.scrollTop = bottom - list.clientHeight;
  }, [active, value, expanded]);

  function handleKey(event: KeyboardEvent<HTMLInputElement>) {
    if (
      !editing.current &&
      !event.nativeEvent.isComposing &&
      event.nativeEvent.keyCode !== 229 &&
      !event.altKey &&
      !event.ctrlKey &&
      !event.metaKey &&
      !event.shiftKey &&
      options?.length
    ) {
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        event.stopPropagation();
        const step = event.key === 'ArrowDown' ? 1 : -1;
        const start = highlighted ? active : step > 0 ? -1 : 0;
        setActive((start + step + options.length) % options.length);
        setOpen(true);
        return;
      }
      if (event.key === 'Escape' && (expanded || event.repeat)) {
        event.preventDefault();
        event.stopPropagation();
        setOpen(false);
        return;
      }
      if (event.key === 'Enter' && highlighted) {
        event.preventDefault();
        event.stopPropagation();
        if (!event.repeat) choose(highlighted);
        return;
      }
    }
    onKeyDown?.(event);
  }
  function guardClear(event: KeyboardEvent<HTMLButtonElement>) {
    guardButtonActivation(event, editing.current);
  }
  return (
    <div className={`search-field ${className}`}>
      <label>
        <Search size={16} aria-hidden />
        <input
          {...inputProps}
          ref={input}
          value={value}
          role={suggestions ? 'combobox' : undefined}
          autoComplete={suggestions ? 'off' : undefined}
          aria-autocomplete={suggestions ? 'list' : undefined}
          aria-expanded={suggestions ? expanded : undefined}
          aria-controls={expanded ? menuId : undefined}
          aria-activedescendant={highlighted ? `${menuId}-${active}` : undefined}
          onKeyDown={handleKey}
          onFocus={show}
          onClick={show}
          onBlur={() => setOpen(false)}
          onChange={(event) => {
            onChange(event.target.value);
            show();
          }}
          onCompositionStart={() => {
            editing.current = true;
            setOpen(false);
          }}
          onCompositionEnd={() => {
            editing.current = false;
            show();
          }}
        />
      </label>
      {children}
      {value && (
        <button
          type="button"
          className="icon-button"
          aria-label={clearLabel}
          title={clearLabel}
          onPointerDown={(event) => event.preventDefault()}
          onKeyDown={guardClear}
          onKeyUp={guardClear}
          onClick={() => {
            if (editing.current) return;
            onChange('');
            input.current?.focus({ preventScroll: true });
          }}
        >
          <X size={15} aria-hidden />
        </button>
      )}
      {expanded && suggestions && (
        <div
          ref={menu}
          id={menuId}
          popover="manual"
          role="listbox"
          aria-label={suggestions.label}
          className="select-popup search-suggestions"
          onPointerDown={(event) => event.preventDefault()}
        >
          {options.map((name, index) => (
            <div
              key={name}
              id={`${menuId}-${index}`}
              role="option"
              aria-selected={highlighted === name}
              className="select-option"
              onClick={() => choose(name)}
            >
              <Search size={16} aria-hidden />
              <span title={name}>{name}</span>
              <ArrowUpLeft size={15} aria-hidden />
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
