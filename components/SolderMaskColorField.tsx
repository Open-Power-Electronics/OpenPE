import { useId, useLayoutEffect, useRef, useState } from 'react';
import Dialog from './Dialog';
import FooterAction from './FooterAction';

export default function SolderMaskColorField({
  value,
  defaultValue,
  disabled,
  onChange,
}: {
  value: string;
  defaultValue: string;
  disabled: boolean;
  onChange: (value: string) => void;
}) {
  const id = useId();
  const swatch = useRef<HTMLButtonElement>(null);
  const composing = useRef(false);
  const canonical = value.toUpperCase();
  const [draft, setDraft] = useState(canonical);
  const [invalid, setInvalid] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const resetAvailable = value !== defaultValue || draft !== canonical;

  useLayoutEffect(() => {
    setDraft(canonical);
    setInvalid(false);
  }, [canonical]);
  useLayoutEffect(() => {
    if (disabled) setPaletteOpen(false);
  }, [disabled]);

  function accept(next: string) {
    if (disabled || composing.current) return;
    setDraft(next.toUpperCase());
    setInvalid(false);
    if (next !== value) onChange(next);
  }

  function commit() {
    if (disabled || composing.current) return;
    const hex = draft.trim().replace(/^#/, '');
    if (/^[\da-f]{6}$/i.test(hex)) accept(`#${hex.toLowerCase()}`);
    else setInvalid(true);
  }

  return (
    <div
      className="model-board-mask-color"
      role="group"
      aria-labelledby={`${id}-label`}
      onCompositionStart={() => {
        composing.current = true;
      }}
      onCompositionEnd={() => {
        composing.current = false;
      }}
      onKeyDownCapture={(event) => {
        if (composing.current || event.nativeEvent.isComposing || event.keyCode === 229) {
          if (['Enter', 'Escape', ' '].includes(event.key)) event.preventDefault();
          event.stopPropagation();
        }
      }}
    >
      <span id={`${id}-label`} className="model-board-mask-label">
        Solder mask
      </span>
      <div className="color-field-value model-board-mask-field">
        <button
          ref={swatch}
          className="color-field-swatch model-board-mask-trigger"
          type="button"
          aria-label="Solder mask color"
          aria-haspopup="dialog"
          aria-expanded={paletteOpen && !disabled}
          title="Choose solder mask color"
          disabled={disabled}
          onClick={() => {
            if (!composing.current) setPaletteOpen(true);
          }}
        >
          <span aria-hidden style={{ backgroundColor: value }} />
        </button>
        <input
          className="model-board-mask-hex"
          type="text"
          aria-label="HEX color"
          title="HEX color"
          autoComplete="off"
          spellCheck={false}
          aria-invalid={invalid || undefined}
          aria-describedby={invalid ? `${id}-error` : undefined}
          value={draft}
          disabled={disabled}
          onChange={(event) => {
            setDraft(event.currentTarget.value);
            setInvalid(false);
          }}
          onBlur={commit}
          onKeyDown={(event) => {
            if (event.key !== 'Enter' && event.key !== 'Escape') return;
            event.preventDefault();
            event.stopPropagation();
            if (event.key === 'Enter') commit();
            else accept(value);
          }}
        />
      </div>
      {invalid && (
        <p id={`${id}-error`} className="model-board-mask-error" role="alert">
          Enter a six-digit HEX color.
        </p>
      )}
      {paletteOpen && !disabled && (
        <Dialog
          title="Solder mask color"
          compact
          anchorRef={swatch}
          className="model-board-mask-palette"
          onClose={() => setPaletteOpen(false)}
          footer={
            <FooterAction
              label="Reset to default"
              variant="secondary"
              disabled={!resetAvailable}
              onClick={() => {
                if (composing.current) return;
                accept(defaultValue);
                setPaletteOpen(false);
              }}
            />
          }
        >
          <label className="model-board-mask-palette-control">
            Custom color
            <input
              className="color-field-swatch"
              type="color"
              title="Choose custom solder mask color"
              value={value}
              onChange={(event) => accept(event.currentTarget.value)}
            />
          </label>
        </Dialog>
      )}
    </div>
  );
}
