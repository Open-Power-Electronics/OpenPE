'use client';
import {
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type RefObject,
} from 'react';
import { createPortal } from 'react-dom';
import Select from '../Select';
import { AlertCircle, ChevronDown } from 'lucide-react';
import { guardButtonActivation } from '../button-activation';
import { scrollMovesAnchor } from '@/lib/popup-scroll';
import { modelChoices, type ModelOption } from './model-catalog';

const settingsLabel = 'Model and reasoning effort';

export default function ModelSelect({
  models,
  currentModel,
  loading,
  placeholder,
  error,
  showErrorIcon,
  retryCatalog,
  composing,
  active,
  onModelChange,
  effortOptions,
  effortValue,
  onEffortChange,
  disabled,
}: {
  models: ModelOption[];
  currentModel: string;
  loading: boolean;
  placeholder: string;
  error?: string;
  showErrorIcon: boolean;
  retryCatalog: () => void;
  composing: RefObject<boolean>;
  active: boolean;
  onModelChange: (value: string) => void;
  effortOptions: { value: string; label: string }[];
  effortValue: string;
  onEffortChange?: (value: string) => void;
  disabled: boolean;
}) {
  const id = useId();
  const container = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const popup = useRef<HTMLDialogElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const slider = useRef<HTMLInputElement>(null);
  const restoreFocus = useRef(false);
  const [open, setOpen] = useState(false);
  const modelOptions = useMemo(() => modelChoices(models), [models]);
  const selectedModel = useMemo(
    () => modelOptions.find(({ value }) => value === currentModel),
    [modelOptions, currentModel],
  );
  const modelLabel = selectedModel?.label ?? placeholder;
  const effortIndex = effortOptions.findIndex(({ value }) => value === effortValue);
  const effortLabel = effortOptions[effortIndex]?.label;
  const hasEffort = effortIndex >= 0;
  const enabled = Boolean(selectedModel) && active && !disabled;
  const expanded = enabled && open;
  const popupStatus = loading
    ? 'Loading models…'
    : error
      ? 'Could not load models.'
      : !models.length
        ? 'No models available.'
        : undefined;
  function closeAndFocus() {
    restoreFocus.current = true;
    setOpen(false);
  }

  function guardComposition(event: KeyboardEvent<HTMLElement>) {
    if (composing.current || event.nativeEvent.isComposing || event.keyCode === 229) {
      event.preventDefault();
      event.stopPropagation();
      return true;
    }
    return false;
  }

  function chooseModel(value: string) {
    if (composing.current) return;
    onModelChange(value);
    setOpen(true);
  }

  useLayoutEffect(() => {
    if (!enabled) setOpen(false);
    if (!expanded && restoreFocus.current) {
      restoreFocus.current = false;
      if (active)
        container.current
          ?.querySelector<HTMLButtonElement>('.agent-settings-trigger')
          ?.focus({ preventScroll: true });
    }
  }, [active, enabled, expanded]);

  useLayoutEffect(() => {
    const button = trigger.current;
    const panel = popup.current;
    const body = content.current;
    if (!expanded || !button || !panel || !body) return;
    const initial = button.getBoundingClientRect();
    const placeBelow =
      initial.top - 16 < body.scrollHeight + 2 && innerHeight - initial.bottom > initial.top;
    const place = () => {
      const anchor = button.getBoundingClientRect();
      const available = (placeBelow ? innerHeight - anchor.bottom : anchor.top) - 16;
      panel.style.setProperty('--select-available-height', `${Math.max(0, available - 2)}px`);
      panel.style.height = `${body.offsetHeight + 2}px`;
      panel.style.right = `${Math.max(8, Math.min(innerWidth - anchor.right, innerWidth - panel.offsetWidth - 8))}px`;
      panel.style.top = placeBelow ? `${anchor.bottom + 8}px` : 'auto';
      panel.style.bottom = placeBelow ? 'auto' : `${innerHeight - anchor.top + 8}px`;
    };
    place();
    const observer = new ResizeObserver(place);
    observer.observe(button);
    observer.observe(body);
    return () => observer.disconnect();
  }, [expanded]);

  useLayoutEffect(() => {
    if (!expanded) return;
    const control = slider.current;
    const focus =
      control && !control.disabled && control.offsetHeight
        ? control
        : popup.current?.querySelector('button');
    focus?.focus({ preventScroll: true });
  }, [expanded, currentModel, hasEffort]);

  useEffect(() => {
    if (!expanded) return;
    const dismiss = () => setOpen(false);
    const outside = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!trigger.current?.contains(target) && !popup.current?.contains(target)) dismiss();
    };
    const scroll = (event: Event) => {
      if (scrollMovesAnchor(event, trigger.current)) dismiss();
    };
    document.addEventListener('pointerdown', outside, true);
    window.addEventListener('scroll', scroll, true);
    window.addEventListener('resize', dismiss);
    return () => {
      document.removeEventListener('pointerdown', outside, true);
      window.removeEventListener('scroll', scroll, true);
      window.removeEventListener('resize', dismiss);
    };
  }, [expanded]);

  const modelText = (
    <span className="select-value agent-settings-model" title={modelLabel}>
      {modelLabel}
    </span>
  );
  return (
    <div
      ref={container}
      className="composer-settings"
      onPointerDownCapture={(event) => {
        if (composing.current) event.preventDefault();
      }}
    >
      {hasEffort || expanded ? (
        <button
          ref={trigger}
          className="select-trigger select-compact agent-settings-trigger"
          type="button"
          aria-label={settingsLabel}
          aria-description={hasEffort ? `${modelLabel}, ${effortLabel}` : modelLabel}
          aria-haspopup="dialog"
          aria-expanded={expanded}
          aria-controls={expanded ? id : undefined}
          disabled={!enabled}
          onClick={() => {
            if (!composing.current) setOpen((value) => !value);
          }}
          onKeyDown={(event) => {
            if (guardComposition(event)) return;
            if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
              event.preventDefault();
              setOpen(true);
            } else if (expanded && event.key === 'Escape') {
              event.preventDefault();
              event.stopPropagation();
              closeAndFocus();
            }
          }}
          onKeyUp={guardComposition}
        >
          {modelText}
          {hasEffort && (
            <span className="agent-settings-effort" title={effortLabel}>
              {effortLabel}
            </span>
          )}
          <ChevronDown className="select-chevron" aria-hidden="true" />
        </button>
      ) : (
        <Select
          label={settingsLabel}
          popupStatus={popupStatus}
          popupClassName="agent-settings-menu composer-choice-menu"
          popupMatchWidth="content"
          popupPlacement="top-end"
          popupMaxOptions={5}
          triggerClassName="agent-settings-trigger"
          value={currentModel}
          selectedLabel={modelLabel}
          displayValue={modelText}
          active={active}
          disabled={disabled}
          compact
          options={modelOptions}
          onBeforeOpen={() => !composing.current}
          onChange={chooseModel}
        />
      )}
      {expanded &&
        createPortal(
          <dialog
            open
            id={id}
            ref={popup}
            className="agent-settings-popover"
            aria-label={settingsLabel}
            onBlur={(event) => {
              if (
                !popup.current?.contains(event.relatedTarget) &&
                event.relatedTarget !== trigger.current
              )
                setOpen(false);
            }}
            onKeyDownCapture={(event) => {
              if (guardComposition(event) || event.key !== 'Tab') return;
              const back = content.current?.querySelector<HTMLButtonElement>(
                '.select-inline-header button',
              );
              if (back && (event.target === back) === event.shiftKey) {
                event.preventDefault();
                event.stopPropagation();
                (event.shiftKey ? content.current?.querySelector('button') : back)?.focus();
                return;
              }
              const fromSlider = event.target === slider.current;
              if (
                slider.current?.disabled ||
                !slider.current?.offsetHeight ||
                fromSlider !== event.shiftKey
              ) {
                trigger.current?.focus({ preventScroll: true });
                setOpen(false);
              } else {
                event.preventDefault();
                (fromSlider ? popup.current?.querySelector('button') : slider.current)?.focus();
              }
            }}
            onKeyDown={(event) => {
              if (event.key === 'Escape') {
                event.preventDefault();
                event.stopPropagation();
                closeAndFocus();
              }
            }}
            onKeyUpCapture={guardComposition}
          >
            <div className="agent-settings-content" ref={content}>
              <Select
                label="Choose model"
                value={currentModel}
                selectedLabel={modelLabel}
                compact
                showChevron={false}
                displayValue={
                  <>
                    {hasEffort && (
                      <span className="agent-effort-label" title={effortLabel}>
                        {effortLabel}
                      </span>
                    )}
                    <span className="agent-model-caption">
                      <span className="select-value" title={modelLabel}>
                        {modelLabel}
                      </span>
                      <ChevronDown size={14} aria-hidden="true" />
                    </span>
                  </>
                }
                triggerClassName="agent-settings-model-row"
                popupClassName="agent-settings-menu composer-choice-menu"
                popupMatchWidth="content"
                popupPlacement="inline"
                popupMaxOptions={5}
                options={modelOptions}
                onChange={chooseModel}
                onClosedEscape={closeAndFocus}
              />
              {hasEffort && (
                <div
                  className="agent-effort-ruler"
                  data-single={effortOptions.length === 1 || undefined}
                >
                  <div className="agent-effort-track">
                    <input
                      ref={slider}
                      type="range"
                      aria-label="Reasoning effort"
                      aria-valuetext={effortLabel}
                      min={0}
                      max={effortOptions.length - 1}
                      step={1}
                      value={effortIndex}
                      disabled={!onEffortChange || effortOptions.length === 1}
                      style={
                        {
                          '--effort-progress': `${(100 * effortIndex) / Math.max(1, effortOptions.length - 1)}%`,
                        } as CSSProperties
                      }
                      onChange={(event) => {
                        if (composing.current) return;
                        const effort = effortOptions[event.currentTarget.valueAsNumber];
                        if (effort) onEffortChange?.(effort.value);
                      }}
                    />
                    <span className="agent-effort-ticks" aria-hidden="true">
                      {effortOptions.map(({ value, label }, index) => (
                        <span
                          key={value}
                          className="agent-effort-tick"
                          title={label}
                          data-reached={index < effortIndex || undefined}
                          data-current={index === effortIndex || undefined}
                        />
                      ))}
                    </span>
                  </div>
                </div>
              )}
            </div>
          </dialog>,
          trigger.current?.closest('dialog') ?? document.body,
        )}
      {showErrorIcon && error && (
        <span
          className="model-list-error"
          role="status"
          aria-label="Model list unavailable"
          aria-description={error}
        >
          <button
            type="button"
            className="icon-button"
            aria-label="Retry models"
            title="Retry models"
            disabled={!active || disabled}
            onKeyDown={(event) => guardButtonActivation(event, composing.current)}
            onKeyUp={(event) => guardButtonActivation(event, composing.current)}
            onClick={() => {
              if (!composing.current) retryCatalog();
            }}
          >
            <AlertCircle size={13} />
          </button>
        </span>
      )}
    </div>
  );
}
