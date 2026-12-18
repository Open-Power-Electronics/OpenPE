import { useCallback, useId, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown } from 'lucide-react';
import ColorPalette from './ColorPalette';

export function parseHexColor(text: string) {
  const match = /^#?([\da-f]{6})$/i.exec(text.trim());
  return match ? `#${match[1].toLowerCase()}` : null;
}

export default function ColorField({
  label,
  hexLabel,
  value,
  text,
  disabled,
  composing,
  openOnMount = false,
  green,
  resetLabel = 'Reset to default',
  resetDisabled,
  onReset,
  onEdit,
  onChange,
  onCommit,
  onCancel,
}: {
  label: string;
  hexLabel: string;
  value: string;
  text?: string;
  disabled: boolean;
  composing: RefObject<boolean>;
  openOnMount?: boolean;
  green?: string;
  resetLabel?: string;
  resetDisabled: boolean;
  onReset: () => void;
  onEdit: (text: string) => void;
  onChange: (value: string) => void;
  onCommit?: () => void;
  onCancel?: () => void;
}) {
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  useLayoutEffect(() => {
    if (openOnMount) setOpen(true);
  }, [openOnMount]);
  const [showError, setShowError] = useState(false);
  const invalid = showError && text !== undefined && !parseHexColor(text);
  const paletteEdited = useRef(false);
  const commitCallback = useRef(onCommit);
  commitCallback.current = onCommit;
  const close = useCallback((focus?: 'trigger' | 'input') => {
    setOpen(false);
    // Keep continuous slider previews in a single edit until the palette closes.
    if (paletteEdited.current) commitCallback.current?.();
    paletteEdited.current = false;
    if (focus === 'trigger') trigger.current?.focus({ preventScroll: true });
    if (focus === 'input') input.current?.focus();
  }, []);
  useLayoutEffect(() => {
    if (disabled) {
      paletteEdited.current = false;
      setOpen(false);
    }
  }, [disabled]);
  function commit() {
    if (disabled || composing.current || text === undefined) return;
    const color = parseHexColor(text);
    if (color) {
      onChange(color);
      onCommit?.();
    } else setShowError(true);
  }
  return (
    <div
      className="color-control"
      onKeyDownCapture={(event) => {
        if (
          composing.current ||
          event.nativeEvent.isComposing ||
          event.nativeEvent.keyCode === 229
        ) {
          if (
            event.key === 'Enter' ||
            event.key === 'Escape' ||
            !(event.target instanceof HTMLInputElement && event.target.type === 'text')
          )
            event.preventDefault();
          event.stopPropagation();
        }
      }}
      onPointerDownCapture={(event) => {
        if (
          composing.current &&
          event.target instanceof Element &&
          !event.target.matches('input[type="text"]')
        ) {
          event.preventDefault();
          event.stopPropagation();
        }
      }}
      onClickCapture={(event) => {
        if (disabled || composing.current) {
          event.preventDefault();
          event.stopPropagation();
        }
      }}
    >
      <div className="color-field-value">
        <button
          ref={trigger}
          type="button"
          className="color-field-swatch"
          aria-label={label}
          aria-description={value.toUpperCase()}
          aria-haspopup="dialog"
          aria-expanded={open && !disabled}
          aria-controls={open && !disabled ? id : undefined}
          title={label}
          disabled={disabled}
          onClick={() => (open ? close() : setOpen(true))}
          onKeyDown={(event) => {
            if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
              event.preventDefault();
              event.stopPropagation();
              setOpen(true);
            }
          }}
        >
          <span aria-hidden style={{ backgroundColor: value }} />
          <ChevronDown size={14} aria-hidden />
        </button>
        <input
          ref={input}
          type="text"
          aria-label={hexLabel}
          autoComplete="off"
          spellCheck={false}
          aria-invalid={invalid}
          aria-describedby={invalid ? `${id}-error` : undefined}
          value={text ?? value}
          disabled={disabled}
          onChange={(event) => {
            setShowError(false);
            onEdit(event.currentTarget.value);
          }}
          onBlur={commit}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault();
              event.stopPropagation();
              commit();
            } else if (event.key === 'Escape' && onCancel) {
              event.preventDefault();
              event.stopPropagation();
              onCancel();
            }
          }}
        />
      </div>
      {invalid && (
        <small id={`${id}-error`} role="alert">
          Enter a six-digit HEX color.
        </small>
      )}
      {open &&
        !disabled &&
        trigger.current &&
        createPortal(
          <ColorPalette
            id={id}
            label={label}
            anchor={trigger.current}
            value={value.toLowerCase()}
            green={green}
            resetLabel={resetLabel}
            resetDisabled={resetDisabled && text === undefined}
            onReset={() => {
              paletteEdited.current = true;
              onReset();
            }}
            onChange={(color) => {
              paletteEdited.current = true;
              onChange(color);
            }}
            onClose={close}
          />,
          trigger.current.closest('dialog') ?? document.body,
        )}
    </div>
  );
}
