'use client';
import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type KeyboardEvent,
  type RefObject,
} from 'react';
import { createPortal } from 'react-dom';
import { api } from '@/lib/bridge';
import Select, { type SelectOption } from '../Select';
import { AlertCircle, ChevronDown } from 'lucide-react';
import { scrollMovesAnchor } from '@/lib/popup-scroll';
import type { ReasoningEffort } from '@/lib/agent/chat-stream';
import {
  isProviderReasoningEffort,
  validAgentModelId,
  validDeepSeekReasoningEffort,
} from '@/lib/agent/providers';
const hiddenCodexModelIds = new Set(['gpt-reserve', 'codex-auto-review']);
const settingsLabel = 'Model and reasoning effort';
const modelFields = new Set([
  'id',
  'label',
  'description',
  'textInput',
  'efforts',
  'deepseekReasoning',
]);

type DeepSeekReasoning = {
  options: { value: string; label: string; description?: string }[];
  currentValue: string;
};

type ModelOption = {
  id: string;
  label: string;
  description?: string;
  textInput?: false;
  efforts?: ReasoningEffort[];
  deepseekReasoning?: DeepSeekReasoning | null;
};
type ModelCatalog = {
  models: ModelOption[];
  defaultModel?: string | null;
};
type CatalogRequest = {
  control: AbortController;
  catalog?: ModelCatalog;
  error?: string;
};
type ModelReasoningRequest = {
  control: AbortController;
  model?: ModelOption;
  error?: string;
};

const catalogRequests = new Map<string, CatalogRequest>();
const modelReasoningRequests = new Map<string, ModelReasoningRequest>();
const catalogListeners = new Set<() => void>();

function subscribeToCatalogs(listener: () => void) {
  catalogListeners.add(listener);
  return () => {
    catalogListeners.delete(listener);
  };
}

function notifyCatalogListeners() {
  for (const listener of catalogListeners) listener();
}

function validDeepSeekReasoning(reasoning: DeepSeekReasoning | null) {
  if (reasoning === null) return true;
  if (
    typeof reasoning !== 'object' ||
    Object.keys(reasoning).length !== 2 ||
    !validDeepSeekReasoningEffort(reasoning.currentValue) ||
    !Array.isArray(reasoning.options) ||
    !reasoning.options.length ||
    reasoning.options.length > 64 ||
    reasoning.options.some(
      (option) =>
        !option ||
        !validDeepSeekReasoningEffort(option.value) ||
        typeof option.label !== 'string' ||
        !option.label.trim() ||
        option.label.length > 100 ||
        (option.description !== undefined &&
          (typeof option.description !== 'string' || option.description.length > 300)) ||
        Object.keys(option).some((key) => !['value', 'label', 'description'].includes(key)),
    )
  )
    return false;
  const values = new Set(reasoning.options.map((option) => option.value));
  return values.size === reasoning.options.length && values.has(reasoning.currentValue);
}

function validModelOption(provider: string, item: ModelOption) {
  if (!item || !validAgentModelId(provider, item.id) || typeof item.label !== 'string')
    return false;
  if (
    item.textInput !== undefined &&
    (!['codex', 'pi'].includes(provider) || item.textInput !== false)
  )
    return false;
  if (
    item.efforts !== undefined &&
    (!Array.isArray(item.efforts) ||
      item.efforts.some((effort) => !isProviderReasoningEffort(provider, effort)))
  )
    return false;
  if (
    item.deepseekReasoning !== undefined &&
    (provider !== 'deepseek' || !validDeepSeekReasoning(item.deepseekReasoning))
  )
    return false;
  return Object.keys(item).every((key) => modelFields.has(key));
}

export function loadAgentModelCatalog(provider: string) {
  if (catalogRequests.has(provider)) return;
  const control = new AbortController();
  const request: CatalogRequest = { control };
  catalogRequests.set(provider, request);
  notifyCatalogListeners();
  function settle(result: Omit<CatalogRequest, 'control'>) {
    if (control.signal.aborted) return;
    catalogRequests.set(provider, { control, ...result });
    notifyCatalogListeners();
  }
  void api(`models?provider=${encodeURIComponent(provider)}`, {
    signal: control.signal,
    cache: 'no-store',
  })
    .then((response) => response.json())
    .then((result) => {
      if (
        !Array.isArray(result.models) ||
        result.models.some((item: ModelOption) => !validModelOption(provider, item))
      )
        throw new Error('The agent returned an invalid model catalog.');
      settle({
        catalog: {
          models:
            provider === 'codex'
              ? result.models.filter((model: ModelOption) => !hiddenCodexModelIds.has(model.id))
              : result.models,
          defaultModel: result.defaultModel,
        },
      });
    })
    .catch((error) => settle({ error: error.message || 'Model discovery failed.' }));
}

function loadModelReasoning(provider: string, model: string) {
  const key = provider + ':' + model;
  if (modelReasoningRequests.has(key)) return;
  const control = new AbortController();
  modelReasoningRequests.set(key, { control });
  notifyCatalogListeners();
  const query = new URLSearchParams({ provider, model });
  function settle(result: Omit<ModelReasoningRequest, 'control'>) {
    if (control.signal.aborted) return;
    modelReasoningRequests.set(key, { control, ...result });
    notifyCatalogListeners();
  }
  void api(`models?${query}`, { signal: control.signal, cache: 'no-store' })
    .then((response) => response.json())
    .then((catalog) => {
      const item = Array.isArray(catalog.models)
        ? catalog.models.find((entry: ModelOption) => entry?.id === model)
        : undefined;
      if (
        !validModelOption(provider, item) ||
        (provider === 'deepseek' ? item.deepseekReasoning : item.efforts) === undefined
      )
        throw new Error('The Agent returned invalid reasoning options.');
      settle({ model: item });
    })
    .catch((error) => settle({ error: error.message || 'Reasoning discovery failed.' }));
}

export function resetAgentModelCatalogs() {
  for (const request of catalogRequests.values()) request.control.abort();
  for (const request of modelReasoningRequests.values()) request.control.abort();
  catalogRequests.clear();
  modelReasoningRequests.clear();
  notifyCatalogListeners();
}

export function cachedAgentModel(provider: string, value: string) {
  const catalog = catalogRequests.get(provider)?.catalog;
  const selected = catalog?.models.find(({ id }) => id === (value || catalog.defaultModel));
  return selected && (modelReasoningRequests.get(provider + ':' + selected.id)?.model ?? selected);
}

export function useAgentModelCatalog({
  provider,
  available,
  value,
  observedModel = '',
}: {
  provider: string;
  available: boolean;
  value: string;
  observedModel?: string;
}) {
  const current = useSyncExternalStore(
    subscribeToCatalogs,
    () => (available ? catalogRequests.get(provider) : undefined),
    () => undefined,
  );
  useEffect(() => {
    if (available && !current) loadAgentModelCatalog(provider);
  }, [provider, available, current]);
  const loading = available && !current?.catalog && !current?.error;
  const models = current?.catalog?.models ?? [];
  const currentModel = value || current?.catalog?.defaultModel || observedModel;
  const selected = models.find((model) => model.id === currentModel);
  const reasoningKey =
    selected &&
    ((provider === 'deepseek' && selected.deepseekReasoning === undefined) ||
      (provider === 'antigravity' && selected.efforts === undefined))
      ? provider + ':' + selected.id
      : undefined;
  const reasoningRequest = useSyncExternalStore(
    subscribeToCatalogs,
    () => (available && reasoningKey ? modelReasoningRequests.get(reasoningKey) : undefined),
    () => undefined,
  );
  useEffect(() => {
    if (available && reasoningKey && selected && !reasoningRequest)
      loadModelReasoning(provider, selected.id);
  }, [available, reasoningKey, reasoningRequest, provider, selected]);
  return {
    models,
    currentModel,
    selected: reasoningRequest?.model ?? selected,
    reasoningLoading: Boolean(
      available && reasoningKey && !reasoningRequest?.model && !reasoningRequest?.error,
    ),
    reasoningError: reasoningRequest?.error,
    retryReasoning() {
      if (
        !available ||
        !reasoningKey ||
        !reasoningRequest?.error ||
        modelReasoningRequests.get(reasoningKey) !== reasoningRequest
      )
        return;
      modelReasoningRequests.delete(reasoningKey);
      loadModelReasoning(provider, currentModel);
    },
    loading,
    error: current?.error,
  };
}

export default function ModelSelect({
  models,
  currentModel,
  loading,
  placeholder,
  error,
  showErrorIcon,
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
  const selectedModel = models.find(({ id }) => id === currentModel);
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
  const modelOptions: SelectOption[] = models.map((model) => ({
    value: model.id,
    label: model.label,
    ...(model.textInput === false && {
      disabled: true,
      description: 'This model does not accept text input.',
    }),
  }));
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
          title="Models unavailable"
        >
          <AlertCircle size={13} />
        </span>
      )}
    </div>
  );
}
