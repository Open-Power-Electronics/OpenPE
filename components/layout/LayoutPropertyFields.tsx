import QuantityInput from '../QuantityInput';
import { quantityUnitFromLabel, quantityLabel } from '../quantity-units';
import { useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import Select from '../Select';
import { isCommandModifier, projectSaveShortcut } from '@/lib/command-modifier';

export type LayoutCommit = boolean | Promise<boolean>;
type FieldResult = LayoutCommit | void;

const rejectedField = 'Change not applied. Check this value and try again.';

function outsideRange(draft: string, min: number, max: number) {
  const number = Number(draft);
  return !draft.trim() || !Number.isFinite(number) || number < min || number > max;
}

function rangeHint(label: string, min: number, max: number) {
  const unit = quantityUnitFromLabel(label);
  return `Enter a number from ${min} to ${max}${unit ? ` ${unit}` : ''}.`;
}

/** Enter, blur and Save can refer to the same draft. Wait for one acceptance
 * and never mark a replacement or a hidden revision with an older failure. */
function useFieldAcceptance(value: string | number, resetKey: boolean) {
  const [invalid, setInvalid] = useState(false);
  const pending = useRef<Promise<boolean> | null>(null);
  useLayoutEffect(() => () => { pending.current = null; }, [value, resetKey]);
  function accept(result: FieldResult) {
    if (!(result instanceof Promise)) {
      setInvalid(result === false);
      return result !== false;
    }
    const request = result.then((accepted) => {
      if (pending.current === request) {
        pending.current = null;
        setInvalid(!accepted);
      }
      return accepted;
    });
    pending.current = request;
    return request;
  }
  return { invalid, setInvalid, pending, accept };
}

function submitField(
  event: KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>,
  commit: () => LayoutCommit,
) {
  event.preventDefault();
  event.stopPropagation();
  // Copper preparation disables the field. Blur while its pending request
  // is already shared, so the focus change joins the same display update.
  if (commit() instanceof Promise) event.currentTarget.blur();
}

function saveField(
  event: KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>,
  saveAs: boolean,
  commit: () => LayoutCommit,
  save?: (saveAs: boolean) => void,
) {
  const result =
    !event.repeat && !event.nativeEvent.isComposing && event.nativeEvent.keyCode !== 229 && commit();
  if (result === true && !save) return;
  event.preventDefault();
  event.stopPropagation();
  if (result instanceof Promise) void result.then((ok) => { if (ok) save?.(saveAs); });
  else if (result) save?.(saveAs);
}

export function PropertySelect({
  className,
  displayLabel,
  ...props
}: React.ComponentProps<typeof Select> & { className?: string; displayLabel?: string }) {
  return (
    <div className={className ? `layout-property-select ${className}` : 'layout-property-select'}>
      <span>{displayLabel ?? props.label}</span>
      <Select {...props} />
    </div>
  );
}

export function NumberField({
  label,
  value,
  min = -10000,
  max = 10000,
  onCommit,
  normalize,
  onCancel,
  step = 'any',
  disabled = false,
  active = true,
  resetKey = true,
  accessibleLabel = label,
  format = String,
  decimalPlaces = step === '1' ? undefined : 2,
  onRequestSave,
}: {
  label: string;
  value: number;
  min?: number;
  max?: number;
  step?: string;
  disabled?: boolean;
  active?: boolean;
  resetKey?: boolean;
  accessibleLabel?: string;
  format?: (value: number) => string;
  decimalPlaces?: number | 'auto';
  onRequestSave?: (saveAs: boolean) => void;
  onCommit: (value: number) => FieldResult;
  normalize?: (value: number) => number;
  onCancel?: () => void;
}) {
  const [draft, setDraft] = useState(format(value));
  const { invalid, setInvalid, pending, accept } = useFieldAcceptance(value, resetKey);
  const cancelling = useRef(false);
  const composing = useRef(false);
  const issue = invalid
    ? outsideRange(draft, min, max)
      ? rangeHint(label, min, max)
      : rejectedField
    : undefined;
  useLayoutEffect(() => {
    setDraft(format(value));
    setInvalid(false);
  }, [value, resetKey, format]);
  function commit() {
    if (disabled || !active || cancelling.current || composing.current) return false;
    if (pending.current) return pending.current;
    const number = Number(draft);
    // Accepted native values can lie outside the range offered for new edits.
    // Merely visiting the field must retain that exact accepted value.
    if (draft === format(value) || (draft.trim() && Number.isFinite(number) && number === value)) {
      setInvalid(false);
      setDraft(format(value));
      return true;
    }
    if (outsideRange(draft, min, max)) {
      setInvalid(true);
      return false;
    }
    setInvalid(false);
    const canonical = normalize ? normalize(number) : number;
    if (canonical === value) {
      setDraft(String(canonical));
      return true;
    }
    const accepted = onCommit(canonical);
    // A snapped no-op and an accepted edit display the same canonical value.
    // Rejected proposals retain their entered draft for correction or retry.
    if (normalize && accepted === true) setDraft(String(canonical));
    return accept(accepted);
  }
  return (
    <label className="layout-field" data-pending-edit={draft !== format(value) || invalid}>
      <span>{quantityLabel(label)}</span>
      <QuantityInput
        decimalPlaces={decimalPlaces === 'auto' ? undefined : decimalPlaces}
        unit={quantityUnitFromLabel(label)}
        type="number"
        disabled={disabled || !active}
        aria-label={accessibleLabel}
        value={draft}
        min={min}
        max={max}
        step={step}
        aria-invalid={invalid || undefined}
        aria-description={issue}
        onCompositionStart={() => {
          composing.current = true;
        }}
        onCompositionEnd={() => {
          composing.current = false;
        }}
        onValueChange={(inputValue) => {
          if (!active) return;
          setDraft(inputValue);
          setInvalid(false);
        }}
        onBlur={commit}
        onKeyDown={(e) => {
          const shortcut = projectSaveShortcut(e);
          if (shortcut) {
            saveField(e, shortcut === 'saveAs', commit, onRequestSave);
            return;
          }
          if (!active || e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return;
          if (e.key === 'Enter') submitField(e, commit);
          if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            setDraft(format(value));
            setInvalid(false);
            if (onCancel) {
              // Focus changes blur synchronously, before this controlled draft
              // renders. Never apply the discarded value through that blur.
              cancelling.current = true;
              try {
                onCancel();
              } finally {
                cancelling.current = false;
              }
            }
          }
        }}
      />
      {issue && (
        <small className="layout-field-issue" role="alert">
          {issue}
        </small>
      )}
    </label>
  );
}

export function TextField({
  label,
  value,
  onCommit,
  active = true,
  resetKey = true,
  multiline = false,
  placeholder,
  disabled = false,
  decimalPlaces,
  invalidHint,
  onRequestSave,
}: {
  label: string;
  value: string;
  onCommit: (value: string) => FieldResult;
  onRequestSave?: (saveAs: boolean) => void;
  active?: boolean;
  resetKey?: boolean;
  multiline?: boolean;
  placeholder?: string;
  invalidHint?: (draft: string) => string;
  disabled?: boolean;
  decimalPlaces?: number;
}) {
  const [draft, setDraft] = useState(value);
  const { invalid, setInvalid, pending, accept } = useFieldAcceptance(value, resetKey);
  const composing = useRef(false);
  useLayoutEffect(() => {
    setDraft(value);
    setInvalid(false);
  }, [value, resetKey]);
  function commit() {
    if (!active || disabled || composing.current) return false;
    if (pending.current) return pending.current;
    if (draft === value) return true;
    return accept(onCommit(draft));
  }
  const issue = invalid ? (invalidHint?.(draft) ?? rejectedField) : undefined;
  const props = {
    'aria-label': label,
    'aria-invalid': invalid || undefined,
    'aria-description': issue,
    disabled: disabled || !active,
    value: draft,
    placeholder,
    onCompositionStart: () => {
      composing.current = true;
    },
    onCompositionEnd: () => {
      composing.current = false;
    },
    onChange: (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      setDraft(event.target.value);
      setInvalid(false);
    },
    onBlur: commit,
    onKeyDown: (event: React.KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      const shortcut = projectSaveShortcut(event);
      if (shortcut) {
        saveField(event, shortcut === 'saveAs', commit, onRequestSave);
        return;
      }
      if (
        !active ||
        composing.current ||
        event.nativeEvent.isComposing ||
        event.nativeEvent.keyCode === 229
      )
        return;
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        setDraft(value);
        setInvalid(false);
      } else if (event.key === 'Enter' && (!multiline || isCommandModifier(event))) {
        submitField(event, commit);
      }
    },
  };
  return (
    <label className="layout-field" data-pending-edit={draft !== value || invalid}>
      <span>{label}</span>
      {multiline ? (
        <textarea {...props} rows={2} />
      ) : quantityUnitFromLabel(label) || decimalPlaces !== undefined ? (
        <QuantityInput
          {...props}
          decimalPlaces={decimalPlaces ?? 2}
          unit={quantityUnitFromLabel(label)}
          onValueChange={(value) => {
            setDraft(value);
            setInvalid(false);
          }}
        />
      ) : (
        <input {...props} type="text" />
      )}
      {issue && (
        <small className="layout-field-issue" role="alert">
          {issue}
        </small>
      )}
    </label>
  );
}

export function OptionalNumberField({
  value,
  onCommit,
  min = -10000,
  max = 10000,
  ...props
}: {
  label: string;
  value: number | undefined;
  onCommit: (value: number | undefined) => FieldResult;
  onRequestSave?: (saveAs: boolean) => void;
  min?: number;
  max?: number;
  active?: boolean;
  resetKey?: boolean;
}) {
  return (
    <TextField
      {...props}
      decimalPlaces={2}
      value={value === undefined ? '' : String(value)}
      placeholder="Inherit"
      invalidHint={(draft) =>
        draft.trim() && outsideRange(draft, min, max)
          ? rangeHint(props.label, min, max)
          : rejectedField
      }
      onCommit={(draft) => {
        if (!draft.trim()) return value === undefined || onCommit(undefined);
        if (outsideRange(draft, min, max)) return false;
        const number = Number(draft);
        if (number === value) return true;
        return onCommit(number);
      }}
    />
  );
}

export function PropertyRow({
  label,
  value,
  description,
  singleLine = false,
}: {
  label: string;
  value: ReactNode;
  description?: string;
  singleLine?: boolean;
}) {
  return (
    <div className="layout-property-readout" data-single-line={singleLine || undefined}>
      <span>{label}</span>
      <output aria-description={description}>{value}</output>
    </div>
  );
}

export function PropertySection({
  title,
  children,
  actions,
  showTitle = true,
}: {
  title: string;
  children: ReactNode;
  actions?: ReactNode;
  showTitle?: boolean;
}) {
  return (
    <section className="layout-property-section" aria-label={title}>
      {actions ? (
        <div className="layout-property-section-title">
          {showTitle && <h3>{title}</h3>}
          {actions}
        </div>
      ) : (
        showTitle && <h3>{title}</h3>
      )}
      {children}
    </section>
  );
}

export function PropertyGrid({ columns = 2, children }: { columns?: 2 | 3; children: ReactNode }) {
  return (
    <div className="layout-property-grid" data-columns={columns}>
      {children}
    </div>
  );
}

export function PropertyToggle({
  label,
  checked,
  onChange,
  active = true,
  disabled = false,
}: {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  active?: boolean;
  disabled?: boolean;
}) {
  return (
    <label className="layout-property-toggle">
      <span>{label}</span>
      <input
        type="checkbox"
        aria-label={label}
        checked={checked}
        disabled={!active || disabled}
        onChange={(event) => {
          if (active && !disabled) onChange(event.target.checked);
        }}
      />
    </label>
  );
}
