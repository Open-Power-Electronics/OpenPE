'use client';
import {
  useCallback,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type KeyboardEvent,
  type Ref,
  type RefObject,
} from 'react';
import {
  ArrowRight,
  ArrowUp,
  CornerUpRight,
  ListPlus,
  Maximize2,
  Paperclip,
  LoaderCircle,
  Minimize2,
  Square,
  ShieldCheck,
  ShieldAlert,
} from 'lucide-react';
import type { ContextUsage, ReasoningEffort } from '@/lib/chat-stream';
import type { DeepSeekReasoningPreference } from '@/lib/workspace-state';
import { smartPunctuationEdit } from '@/lib/appearance';
import Select from './Select';
import ModelSelect, { useAgentModelCatalog } from './ModelSelect';
import useRetiringConversationControl from './useRetiringConversationControl';
import { imageExtensions, textExtensions } from '@/lib/agent-files';
import { guardButtonActivation } from './button-activation';
import useAgentCompletions, { type CompletionProps } from './useAgentCompletions';
import {
  agentName,
  defaultReasoningEffort,
  isProviderReasoningEffort,
} from '@/lib/agent-providers';

const effortLabels: Record<ReasoningEffort, string> = {
  none: 'None',
  off: 'Off',
  minimal: 'Minimal',
  low: 'Low',
  medium: 'Medium',
  high: 'High',
  xhigh: 'Extra high',
  max: 'Max',
  ultra: 'Ultra',
};

function ContextIndicator({
  ref,
  usage: { usedTokens, windowTokens },
  composing,
}: {
  ref: Ref<HTMLSpanElement>;
  usage: ContextUsage;
  composing: RefObject<boolean>;
}) {
  const detail = useId();
  const used = usedTokens.toLocaleString('en-US');
  const percent = windowTokens ? (usedTokens / windowTokens) * 100 : undefined;
  return (
    <span
      ref={ref}
      className="composer-context"
      role="group"
      aria-label="Context usage"
      aria-describedby={detail}
      tabIndex={0}
      onPointerDown={(event) => {
        if (composing.current) event.preventDefault();
      }}
    >
      {percent !== undefined && (
        <svg
          width="16"
          height="16"
          viewBox="0 0 16 16"
          fill="none"
          strokeWidth="2"
          aria-hidden="true"
        >
          <circle cx="8" cy="8" r="6" stroke="var(--line)" />
          <circle
            cx="8"
            cy="8"
            r="6"
            stroke="currentColor"
            pathLength="100"
            strokeDasharray={`${percent} 100`}
            transform="rotate(-90 8 8)"
          />
        </svg>
      )}
      <span>
        {percent === undefined
          ? used
          : percent > 0 && percent < 1
            ? '<1%'
            : `${Math.round(percent)}%`}
      </span>
      <span role="tooltip" id={detail}>
        {used}
        {windowTokens ? ` of ${windowTokens.toLocaleString('en-US')}` : ''} context tokens used
      </span>
    </span>
  );
}

export type AgentComposerProps = CompletionProps & {
  provider: string;
  available: boolean;
  active?: boolean;
  agentAvailabilityKnown?: boolean;
  requiresAgent?: boolean;
  effort: ReasoningEffort;
  setEffort: (value: ReasoningEffort) => void;
  deepseekReasoning?: DeepSeekReasoningPreference;
  setDeepSeekReasoning?: (value: DeepSeekReasoningPreference) => void;
  approvalMode?: 'review' | 'auto';
  setApprovalMode?: (value: 'review' | 'auto') => void;
  model: string;
  setModel: (value: string) => void;
  input: string;
  onSubmit: (
    effort: ReasoningEffort | undefined,
    model?: string,
    deepseekReasoningEffort?: string,
  ) => void;
  onStop?: () => void;
  onAgentSettings?: () => void;
  onRecall?: (direction: -1 | 1) => boolean;
  busy?: boolean;
  autoFocus?: boolean;
  inputRef?: RefObject<HTMLTextAreaElement | null>;
  expandableDraft?: boolean;
  observedModel?: string;
  contextUsage?: ContextUsage & { provider: string; model: string };
  className?: string;
  inputLabel?: string;
  placeholder?: string;
  submitLabel?: string;
  maxLength?: number;
  attachments?: ReactNode;
  onFiles?: (files: File[]) => void;
  readingFiles?: boolean;
  hasAttachments?: boolean;
  followUpAction?: 'queue' | 'steer';
  submitting?: boolean;
  allowSmartPunctuation?: boolean;
};

type ComposerModelProps = Pick<
  AgentComposerProps,
  | 'provider'
  | 'available'
  | 'model'
  | 'observedModel'
  | 'effort'
  | 'deepseekReasoning'
  | 'requiresAgent'
>;

export function useComposerModel({
  provider,
  available,
  model,
  observedModel,
  effort,
  deepseekReasoning,
  requiresAgent = true,
}: ComposerModelProps) {
  const catalog = useAgentModelCatalog({ provider, available, value: model, observedModel });
  const selected = catalog.selected;
  const modelEfforts = selected?.efforts ?? null;
  const reasoning = selected?.deepseekReasoning;
  const reasoningOverride =
    deepseekReasoning?.model === selected?.id
      ? reasoning?.options.find((option) => option.value === deepseekReasoning?.value)?.value
      : undefined;
  const effortOptions = reasoning
    ? reasoning.options.map(({ value, label }) => ({ value, label }))
    : (modelEfforts ?? []).map((value) => ({ value, label: effortLabels[value] }));
  const providerDefaultEffort = defaultReasoningEffort(provider);
  const usesNativeModel =
    provider === 'deepseek' && !model && !catalog.error && catalog.models.length === 0;
  const submissionBlocked =
    requiresAgent &&
    (!available ||
      catalog.loading ||
      catalog.reasoningLoading ||
      Boolean(catalog.reasoningError) ||
      (!selected && !usesNativeModel) ||
      selected?.textInput === false);
  const effectiveEffort = modelEfforts?.length
    ? modelEfforts.includes(effort)
      ? effort
      : modelEfforts.includes(providerDefaultEffort)
        ? providerDefaultEffort
        : modelEfforts[0]
    : isProviderReasoningEffort(provider, effort)
      ? effort
      : providerDefaultEffort;
  const effortValue = reasoning ? (reasoningOverride ?? reasoning.currentValue) : effectiveEffort;
  return {
    provider,
    available,
    requiresAgent,
    catalog,
    usesNativeModel,
    submissionBlocked,
    effortOptions,
    effortValue,
    request: {
      model: selected?.id,
      effort: modelEfforts?.length ? effectiveEffort : undefined,
      deepseekReasoningEffort: reasoningOverride,
    },
  };
}

export default function AgentComposer(props: AgentComposerProps) {
  const selection = useComposerModel(props);
  return <AgentComposerControls {...props} selection={selection} />;
}

export function AgentComposerControls({
  selection,
  active = true,
  agentAvailabilityKnown = true,
  setEffort,
  setDeepSeekReasoning,
  approvalMode,
  setApprovalMode,
  setModel,
  input,
  setInput,
  references,
  getReferencePages,
  sheetDetails,
  onNewSession,
  projectClosing,
  onSubmit,
  onStop,
  onAgentSettings,
  onRecall,
  busy = false,
  autoFocus = false,
  inputRef,
  expandableDraft = false,
  contextUsage,
  className = '',
  inputLabel = 'Message your agent',
  placeholder,
  submitLabel,
  maxLength,
  attachments,
  onFiles,
  readingFiles = false,
  hasAttachments = false,
  followUpAction,
  submitting = false,
  allowSmartPunctuation = true,
}: Omit<AgentComposerProps, keyof ComposerModelProps> & {
  selection: ReturnType<typeof useComposerModel>;
}) {
  const {
    provider,
    available,
    requiresAgent,
    catalog,
    usesNativeModel,
    submissionBlocked,
    effortOptions,
    effortValue,
    request,
  } = selection;
  const name = agentName(provider);
  const picker = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  useLayoutEffect(() => {
    if (!active) setDragging(false);
  }, [active]);
  const ownInput = useRef<HTMLTextAreaElement>(null);
  const field = inputRef ?? ownInput;
  const inputId = useId();
  const composing = useRef(false);
  const composingKey = useRef(false);
  const replacement = useRef<{ start: number; end: number } | undefined>(undefined);
  const hasReferences = Boolean(references?.length);
  useLayoutEffect(() => {
    const element = field.current;
    if (!element || !hasReferences) return;
    // Native beforeinput sees the original selection, including clipboard and IME edits.
    const capture = (event: InputEvent) => {
      const { selectionStart: start, selectionEnd: end } = element;
      replacement.current =
        start < end && !event.inputType.startsWith('history') ? { start, end } : undefined;
    };
    element.addEventListener('beforeinput', capture);
    return () => {
      element.removeEventListener('beforeinput', capture);
      replacement.current = undefined;
    };
  }, [field, hasReferences]);
  const completions = useAgentCompletions({
    field,
    composing,
    active,
    input,
    setInput,
    references,
    getReferencePages,
    sheetDetails,
    maxLength,
    onNewSession,
    projectClosing,
    stop: busy && onStop ? stop : undefined,
  });
  const [draftExpanded, setDraftExpanded] = useState(false);
  const [draftOverflows, setDraftOverflows] = useState(false);
  const focusDraft = useCallback(() => field.current?.focus({ preventScroll: true }), [field]);
  const measureDraft = useCallback(() => {
    const element = field.current;
    if (element?.clientWidth) setDraftOverflows(element.scrollHeight > element.clientHeight + 1);
  }, [field]);
  const retainExpandControl = useRetiringConversationControl(expandableDraft, focusDraft);
  const retainUsageControl = useRetiringConversationControl(active, focusDraft);
  useLayoutEffect(() => {
    const element = field.current;
    if (!expandableDraft || !element) return;
    const observer = new ResizeObserver(measureDraft);
    observer.observe(element);
    return () => observer.disconnect();
  }, [expandableDraft, field, measureDraft]);
  useLayoutEffect(() => {
    if (!input) setDraftExpanded(false);
    if (expandableDraft) measureDraft();
  }, [input, expandableDraft, draftExpanded, measureDraft]);
  const expandLabel = draftExpanded ? 'Collapse draft' : 'Expand draft';
  function guardAction(event: KeyboardEvent<HTMLButtonElement>) {
    guardButtonActivation(event, composing.current);
  }
  function stop() {
    if (composing.current) return;
    focusDraft();
    onStop?.();
  }
  const { selected } = catalog;
  const reasoning = selected?.deepseekReasoning;
  const hasDraft = Boolean(input.trim() || hasAttachments);
  const followUp = hasDraft && followUpAction;
  const isStop = busy && !followUp;
  const remaining = expandableDraft && maxLength !== undefined ? maxLength - input.length : null;
  const showRemaining = remaining !== null && remaining <= 500;
  const remainingId = `${inputId}-remaining`;
  const actionLabel = isStop
    ? 'Stop generation'
    : followUp
      ? followUp === 'steer'
        ? 'Steer current run'
        : 'Queue message'
      : (submitLabel ?? 'Send message');
  const textAction = !isStop && Boolean(followUp || submitLabel);
  const loadingModels = requiresAgent && catalog.loading && submissionBlocked;
  let placeholderStatus = loadingModels ? 'Loading models…' : '';
  let availabilityText = '';
  let availabilityAction: { label: string; run: () => void } | undefined;
  if (requiresAgent && !catalog.loading) {
    if (!available) {
      if (agentAvailabilityKnown) {
        availabilityText = `${name} is unavailable.`;
        if (onAgentSettings) availabilityAction = { label: 'Agent settings', run: onAgentSettings };
      }
    } else if (catalog.error || (!usesNativeModel && !catalog.models.length)) {
      availabilityText = catalog.error
        ? provider === 'antigravity'
          ? catalog.error
          : 'Could not load models.'
        : 'No models available.';
    } else if (catalog.reasoningLoading) {
      placeholderStatus = 'Loading reasoning options…';
    } else if (catalog.reasoningError) {
      availabilityText = 'Could not load reasoning options.';
      availabilityAction = {
        label: 'Retry reasoning options',
        run: catalog.retryReasoning,
      };
    } else if (submissionBlocked) {
      placeholderStatus = 'Choose an available model to send.';
    }
  }
  const availabilityId = `${inputId}-availability`;
  const statusText = placeholderStatus || availabilityText;
  const availabilityStatus = statusText && (
    <span
      className={placeholderStatus ? 'composer-placeholder-status' : undefined}
      id={availabilityId}
      role="status"
      aria-description={catalog.error ?? catalog.reasoningError}
    >
      {statusText}
    </span>
  );
  function submit() {
    if (
      composing.current ||
      (!input.trim() && !hasAttachments) ||
      (busy && !followUpAction) ||
      submissionBlocked ||
      submitting
    )
      return;
    // Focus before dispatch so a synchronous dialog or navigation keeps its own focus.
    focusDraft();
    onSubmit(request.effort, request.model, request.deepseekReasoningEffort);
  }
  return (
    <div
      className={`composer-stack ${className}`}
      data-file-drag={dragging || undefined}
      onDragOver={
        onFiles
          ? (event) => {
              if (!event.dataTransfer.types.includes('Files')) return;
              event.preventDefault();
              event.stopPropagation();
              const allowed = active && !readingFiles && !composing.current;
              event.dataTransfer.dropEffect = allowed ? 'copy' : 'none';
              setDragging(allowed);
            }
          : undefined
      }
      onDragLeave={
        onFiles
          ? (event) => {
              if (!(
                event.relatedTarget instanceof Node &&
                event.currentTarget.contains(event.relatedTarget)
              ))
                setDragging(false);
            }
          : undefined
      }
      onDrop={
        onFiles
          ? (event) => {
              if (!event.dataTransfer.types.includes('Files')) return;
              event.preventDefault();
              event.stopPropagation();
              setDragging(false);
              if (active && !readingFiles && !composing.current)
                onFiles(Array.from(event.dataTransfer.files));
            }
          : undefined
      }
    >
      {attachments}
      <div className="composer" data-draft-expanded={draftExpanded || undefined}>
        {completions.popup}
        <textarea
          ref={field}
          {...completions.attributes}
          onPaste={
            onFiles
              ? (event) => {
                  if (!event.clipboardData.files.length) return;
                  event.preventDefault();
                  if (active && !readingFiles && !composing.current)
                    onFiles(Array.from(event.clipboardData.files));
                }
              : undefined
          }
          id={inputId}
          autoFocus={autoFocus}
          aria-label={inputLabel}
          aria-describedby={
            [statusText && availabilityId, showRemaining && remainingId]
              .filter(Boolean)
              .join(' ') || undefined
          }
          aria-keyshortcuts={onRecall ? 'ArrowUp ArrowDown' : undefined}
          maxLength={maxLength}
          placeholder={placeholderStatus || placeholder || `Work with ${name}`}
          value={input}
          onCompositionStart={() => {
            composing.current = true;
            completions.cancelPendingHyphen();
            completions.close();
          }}
          onCompositionEnd={() => {
            composing.current = false;
            composingKey.current = false;
          }}
          onInput={(e) => {
            // React's change event skips replacements with identical text.
            const element = e.currentTarget;
            const event = e.nativeEvent as InputEvent;
            let range = replacement.current;
            replacement.current = undefined;
            const { value, selectionStart: caret } = element;
            // The Edit menu's insertText command can deliver input without beforeinput.
            if (!range && hasReferences && event.inputType === 'insertText' && event.data) {
              const start = caret - event.data.length;
              const end = caret + input.length - value.length;
              if (start >= 0 && start < end && value.slice(start, caret) === event.data)
                range = { start, end };
            }
            if (
              allowSmartPunctuation &&
              document.documentElement.dataset.smartPunctuation === 'true' &&
              event.inputType === 'insertText' &&
              !composing.current &&
              !composingKey.current &&
              !event.isComposing
            ) {
              const edit = smartPunctuationEdit(value, caret);
              const typedHyphen =
                event.data === '-' &&
                caret === element.selectionEnd &&
                value === input.slice(0, caret - 1) + '-' + input.slice(caret - 1);
              completions.change(edit.value, edit.caret, false, range, typedHyphen);
              if (edit.value !== value)
                requestAnimationFrame(() => {
                  if (
                    !composing.current &&
                    document.activeElement === element &&
                    element.value === edit.value
                  )
                    element.setSelectionRange(edit.caret, edit.caret);
                });
            } else
              completions.change(
                value,
                caret,
                composing.current || composingKey.current || event.isComposing,
                range,
              );
          }}
          onKeyUp={(e) => {
            if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229)
              completions.cancelPendingHyphen();
            composingKey.current = false;
          }}
          onKeyDown={(e) => {
            composingKey.current = e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229;
            if (!active || composing.current || composingKey.current) {
              completions.cancelPendingHyphen();
              e.stopPropagation();
              return;
            }
            if (completions.keyDown(e)) return;
            const plainKey = !e.repeat && !e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey;
            const { selectionStart, selectionEnd, value } = e.currentTarget;
            if (plainKey && onRecall && selectionStart === selectionEnd) {
              const direction =
                e.key === 'ArrowUp' && selectionStart === 0
                  ? -1
                  : e.key === 'ArrowDown' && selectionEnd === value.length
                    ? 1
                    : null;
              if (direction && onRecall(direction)) {
                e.preventDefault();
                e.stopPropagation();
                return;
              }
            }
            if (e.key === 'Escape' && busy && onStop && plainKey) {
              e.preventDefault();
              e.stopPropagation();
              stop();
              return;
            }
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              if (!e.repeat) submit();
            }
          }}
        />
        {placeholderStatus && availabilityStatus}
        {expandableDraft && (showRemaining || draftOverflows || draftExpanded) && (
          <div className="composer-draft-info">
            {showRemaining && (
              <span id={remainingId} data-limit={remaining <= 0 || undefined}>
                {remaining <= 0
                  ? 'Character limit reached'
                  : `${remaining} character${remaining === 1 ? '' : 's'} left`}
              </span>
            )}
            {(draftOverflows || draftExpanded) && (
              <button
                ref={retainExpandControl}
                className="composer-draft-size"
                type="button"
                aria-controls={inputId}
                aria-expanded={draftExpanded}
                onPointerDown={(event) => {
                  if (composing.current) event.preventDefault();
                }}
                onKeyDown={guardAction}
                onKeyUp={guardAction}
                onClick={() => {
                  if (composing.current || !field.current?.clientWidth) return;
                  focusDraft();
                  setDraftExpanded((expanded) => !expanded);
                }}
              >
                {draftExpanded ? (
                  <Minimize2 size={14} aria-hidden="true" />
                ) : (
                  <Maximize2 size={14} aria-hidden="true" />
                )}
                {expandLabel}
              </button>
            )}
          </div>
        )}
        <div className="composer-bottom">
          {approvalMode && setApprovalMode && (
            <div className="approval-control">
              <Select
                label="Agent permissions"
                popupClassName="permission-menu"
                value={approvalMode}
                onChange={(value) => setApprovalMode(value as 'review' | 'auto')}
                icon={
                  approvalMode === 'auto' ? (
                    <ShieldAlert className="permission-auto" size={18} />
                  ) : (
                    <ShieldCheck className="permission-review" size={18} />
                  )
                }
                iconOnly
                showChevron={false}
                compact
                options={[
                  {
                    value: 'review',
                    label: 'Review changes',
                    description: (
                      <span aria-description="Confirm file and design changes.">
                        Confirm file and design changes.
                      </span>
                    ),
                    icon: <ShieldCheck className="permission-review" size={16} />,
                  },
                  {
                    value: 'auto',
                    label: 'Auto-approve',
                    icon: <ShieldAlert className="permission-auto" size={16} />,
                    description: (
                      <span aria-description="Run supported commands automatically.">
                        Run supported commands automatically.
                      </span>
                    ),
                  },
                ]}
              />
            </div>
          )}
          {onFiles && (
            <>
              <input
                ref={picker}
                type="file"
                hidden
                multiple
                accept={['pdf', ...imageExtensions, ...textExtensions]
                  .map((ext) => '.' + ext)
                  .join(',')}
                onChange={(event) => {
                  const selection = Array.from(event.currentTarget.files ?? []);
                  event.currentTarget.value = '';
                  if (active && !composing.current && !readingFiles) onFiles(selection);
                }}
              />
              <button
                type="button"
                className="icon-button agent-add-files"
                title="Attach files"
                aria-label="Attach files"
                aria-description="Choose up to four images, PDFs or UTF-8 text files. PDFs include extracted text only. Files are stored with this conversation and sent to the Agent with your message."
                aria-busy={readingFiles}
                disabled={readingFiles}
                onKeyDown={guardButtonActivation}
                onKeyUp={guardButtonActivation}
                onPointerDown={(event) => {
                  if (composing.current) event.preventDefault();
                }}
                onClick={() => {
                  if (active && !composing.current) picker.current?.click();
                }}
              >
                {readingFiles ? (
                  <LoaderCircle size={17} aria-hidden="true" />
                ) : (
                  <Paperclip size={17} aria-hidden="true" />
                )}
              </button>
            </>
          )}
          {active &&
            contextUsage?.provider === provider &&
            contextUsage.model === (selected?.id ?? '') && (
              <ContextIndicator
                ref={retainUsageControl}
                usage={contextUsage}
                composing={composing}
              />
            )}
          <ModelSelect
            key={provider}
            active={active}
            models={catalog.models}
            currentModel={catalog.currentModel}
            loading={catalog.loading}
            placeholder={
              catalog.loading && (!loadingModels || Boolean(input))
                ? 'Loading model…'
                : 'Choose model'
            }
            error={catalog.error}
            showErrorIcon={!requiresAgent}
            composing={composing}
            onModelChange={setModel}
            effortOptions={effortOptions}
            effortValue={effortValue}
            onEffortChange={
              reasoning && selected
                ? setDeepSeekReasoning &&
                  ((value) => setDeepSeekReasoning({ model: selected.id, value }))
                : (value) => setEffort(value as ReasoningEffort)
            }
            disabled={busy || !available}
          />
          {busy && followUp && (
            <button
              className="send-button stop"
              aria-label="Stop generation"
              title="Stop generation"
              type="button"
              onPointerDown={(event) => {
                if (composing.current) event.preventDefault();
              }}
              onKeyDown={guardAction}
              onKeyUp={guardAction}
              onClick={stop}
            >
              <Square size={12} fill="currentColor" aria-hidden="true" />
            </button>
          )}
          <button
            className={`send-button ${isStop ? 'stop' : textAction ? 'text-action' : ''}`}
            aria-label={actionLabel}
            title={textAction ? undefined : actionLabel}
            aria-describedby={statusText && !isStop ? availabilityId : undefined}
            type="button"
            onPointerDown={(event) => {
              if (composing.current) event.preventDefault();
            }}
            onKeyDown={guardAction}
            onKeyUp={guardAction}
            disabled={isStop ? false : submissionBlocked || submitting || !hasDraft}
            onClick={() => (isStop ? stop() : submit())}
          >
            {isStop ? (
              <Square size={12} fill="currentColor" aria-hidden="true" />
            ) : followUp ? (
              followUp === 'steer' ? (
                <>
                  <CornerUpRight size={15} aria-hidden="true" />
                  Steer
                </>
              ) : (
                <>
                  <ListPlus size={15} aria-hidden="true" />
                  Queue
                </>
              )
            ) : submitLabel ? (
              <>
                {submitLabel}
                <ArrowRight size={16} aria-hidden="true" />
              </>
            ) : (
              <ArrowUp size={17} aria-hidden="true" />
            )}
          </button>
        </div>
        {availabilityText && (
          <div className="composer-availability">
            {availabilityStatus}
            {availabilityAction && (
              <button
                type="button"
                onPointerDown={(event) => {
                  if (composing.current) event.preventDefault();
                }}
                onKeyDown={guardAction}
                onKeyUp={guardAction}
                onClick={() => {
                  if (composing.current || !field.current?.clientWidth) return;
                  focusDraft();
                  availabilityAction.run();
                }}
              >
                {availabilityAction.label}
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
