'use client';
import { useId, useLayoutEffect, useRef, useState, type ReactElement, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronRight, CircleCheck, Locate, MessageCircleQuestion } from 'lucide-react';
import type { AgentQuestion } from '@/lib/agent/chat-stream';
import { isCommandModifier } from '@/lib/command-modifier';
import FooterAction from '../FooterAction';

function QuestionHistorySummary({
  answered = false,
  summaryRef,
}: {
  answered?: boolean;
  summaryRef?: RefObject<HTMLElement | null>;
}) {
  return (
    <summary ref={summaryRef} className="agent-disclosure-row">
      <MessageCircleQuestion size={15} aria-hidden="true" />
      <span className="tool-identity">Question</span>
      {answered && (
        <span className="tool-state" data-success aria-hidden="true">
          <CircleCheck size={13} />
        </span>
      )}
      <ChevronRight size={14} className="tool-chevron" aria-hidden="true" />
    </summary>
  );
}

export default function AgentQuestions({
  questions,
  onAnswer,
  disabled,
  requestId,
  dock,
  historyTarget,
  composerInput,
}: {
  questions: AgentQuestion[];
  onAnswer: (answers: Record<string, string[]>) => Promise<void>;
  disabled: boolean;
  requestId?: string;
  dock?: HTMLDivElement | null;
  historyTarget?: HTMLDivElement | null;
  composerInput?: RefObject<HTMLTextAreaElement | null>;
}) {
  const [selected, setSelected] = useState<Record<string, string[]>>(() =>
    Object.fromEntries(questions.map((q) => [q.id, []])),
  );
  const [custom, setCustom] = useState<Record<string, string>>(() =>
    Object.fromEntries(questions.map((q) => [q.id, ''])),
  );
  const hintId = useId();
  const [delivery, setDelivery] = useState<'idle' | 'sending' | 'sent' | 'failed'>('idle');
  const busy = delivery === 'sending';
  const sent = delivery === 'sent';
  const [error, setError] = useState('');
  const composing = useRef(false);
  const submitted = useRef(false);
  const form = useRef<HTMLFormElement>(null);
  const submitButton = useRef<HTMLButtonElement>(null);
  const receiptSummary = useRef<HTMLElement>(null);
  const restoreFocus = useRef(false);
  useLayoutEffect(() => {
    if (!restoreFocus.current) return;
    if (busy) {
      const movedFocus = (event: FocusEvent) => {
        if (event.target instanceof Node && !form.current?.contains(event.target))
          restoreFocus.current = false;
      };
      document.addEventListener('focusin', movedFocus);
      return () => document.removeEventListener('focusin', movedFocus);
    }
    restoreFocus.current = false;
    const active = document.activeElement;
    if (active && active !== document.body && !form.current?.contains(active)) return;
    const target = sent
      ? dock
        ? composerInput?.current
        : receiptSummary.current
      : submitButton.current;
    if (target?.getClientRects().length && !target.matches(':disabled'))
      target.focus({ preventScroll: true });
  }, [busy, sent, error, dock, composerInput]);
  const answers = Object.fromEntries(
    questions.map((q) => [
      q.id,
      custom[q.id]?.trim()
        ? [...(q.multiSelect ? selected[q.id] || [] : []), custom[q.id].trim()]
        : selected[q.id] || [],
    ]),
  );
  const answered = questions.filter((q) => answers[q.id].length > 0).length;
  const firstUnanswered = questions.findIndex((q) => !answers[q.id].length);
  const canSubmit = !disabled && !busy && !sent && answered === questions.length;
  const inWorkHistory = historyTarget !== undefined;
  function locateUnanswered() {
    const card = form.current;
    const target = card?.querySelector<HTMLFieldSetElement>('fieldset[data-unanswered]');
    const body = target?.parentElement;
    if (composing.current || busy || !card || !target || !body || !target.getClientRects().length)
      return;
    // Focus the question, not a choice. Scroll only the two question viewports.
    target.focus({ preventScroll: true });
    body.scrollTop +=
      target.getBoundingClientRect().top -
      body.getBoundingClientRect().top -
      Number.parseFloat(getComputedStyle(body).paddingTop);
    if (dock) {
      const bounds = dock.getBoundingClientRect();
      const panel = card.getBoundingClientRect();
      if (panel.top < bounds.top) dock.scrollTop += panel.top - bounds.top;
      else if (panel.bottom > bounds.bottom) dock.scrollTop += panel.bottom - bounds.bottom;
    }
  }
  function showReceipt(receipt: ReactElement) {
    return inWorkHistory ? historyTarget && createPortal(receipt, historyTarget) : receipt;
  }
  if (sent)
    return showReceipt(
      <details
        className="agent-question-receipt"
        aria-label="Answers sent"
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing || event.keyCode === 229) event.preventDefault();
        }}
      >
        {inWorkHistory ? (
          <QuestionHistorySummary answered summaryRef={receiptSummary} />
        ) : (
          <summary ref={receiptSummary}>
            <Check size={15} className="agent-question-check" aria-hidden="true" />
            <span className="agent-question-receipt-label">Answered</span>
            <span className="agent-question-receipt-preview">
              {questions.map((q) => answers[q.id].join(', ').slice(0, 120)).join(' · ')}
            </span>
            <ChevronRight size={14} className="agent-question-receipt-chevron" aria-hidden="true" />
          </summary>
        )}
        <div
          className="agent-question-answers"
          role="region"
          aria-label="Submitted answers"
          tabIndex={0}
        >
          <dl>
            {questions.map((q) => (
              <div key={q.id}>
                <dt>{q.question}</dt>
                {answers[q.id].map((answer, index) => (
                  <dd key={index}>{answer}</dd>
                ))}
              </div>
            ))}
          </dl>
        </div>
      </details>,
    );
  const questionBody = (
    <div className="agent-question-body">
      {questions.map((q, index) => (
        <fieldset
          key={q.id}
          aria-label={disabled ? q.question : undefined}
          aria-describedby={!disabled && q.options.length ? `${hintId}-${index}` : undefined}
          data-unanswered={(!disabled && !answers[q.id].length) || undefined}
          tabIndex={!disabled && questions.length > 1 ? -1 : undefined}
          disabled={!disabled && (busy || sent)}
        >
          {!disabled && (
            <legend className="agent-question-prompt">
              {questions.length > 1 && (
                <span className="agent-question-number" aria-hidden="true">
                  {index + 1}
                </span>
              )}
              <span>{q.question}</span>
            </legend>
          )}
          {disabled && (index > 0 || inWorkHistory) && (
            <p className="agent-question-prompt">{q.question}</p>
          )}
          {q.detail && <p className="agent-question-detail">{q.detail}</p>}
          {!disabled && q.options.length > 0 && (
            <p className="agent-question-hint" id={`${hintId}-${index}`}>
              {q.multiSelect
                ? 'Select any and add your own answer if needed.'
                : 'Choose one or write your own answer.'}
            </p>
          )}
          {q.options.length > 0 && (
            <div className="agent-question-options">
              {q.options.map((option) => (
                <label className="agent-question-option" key={option.label}>
                  <input
                    type={q.multiSelect ? 'checkbox' : 'radio'}
                    name={q.id}
                    disabled={disabled}
                    checked={(selected[q.id] || []).includes(option.label)}
                    onChange={() => {
                      if (disabled || busy || sent) return;
                      setSelected((values) => ({
                        ...values,
                        [q.id]: q.multiSelect
                          ? (values[q.id] || []).includes(option.label)
                            ? values[q.id].filter((v) => v !== option.label)
                            : [...(values[q.id] || []), option.label]
                          : [option.label],
                      }));
                      if (!q.multiSelect) setCustom((values) => ({ ...values, [q.id]: '' }));
                    }}
                  />
                  <span>
                    <span className="agent-question-option-label">{option.label}</span>
                    {option.description && <small>{option.description}</small>}
                  </span>
                </label>
              ))}
            </div>
          )}
          {(!disabled || custom[q.id]) && (
            <textarea
              className="agent-question-custom"
              rows={1}
              aria-label={`Your answer: ${q.header}`}
              placeholder={
                disabled ? undefined : q.options.length ? 'Custom answer…' : 'Your answer…'
              }
              readOnly={disabled}
              value={custom[q.id] || ''}
              maxLength={16000}
              onChange={(event) => {
                if (disabled || busy || sent) return;
                const value = event.target.value;
                setCustom((values) => ({ ...values, [q.id]: value }));
                if (!q.multiSelect && value.trim())
                  setSelected((values) => ({ ...values, [q.id]: [] }));
              }}
            />
          )}
        </fieldset>
      ))}
    </div>
  );
  if (disabled)
    return showReceipt(
      <details
        className="agent-question-receipt agent-question-archive"
        data-question-request={requestId}
        aria-label="Archived questions"
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing || event.keyCode === 229) event.preventDefault();
        }}
      >
        {inWorkHistory ? (
          <QuestionHistorySummary />
        ) : (
          <summary>
            <span className="agent-question-receipt-preview">{questions[0]?.question}</span>
            {questions.length > 1 && (
              <span className="agent-question-receipt-label">{questions.length} questions</span>
            )}
            <ChevronRight size={14} className="agent-question-receipt-chevron" aria-hidden="true" />
          </summary>
        )}
        <div
          className="agent-questions agent-question-archive-body"
          role="region"
          aria-label="Archived question content"
          tabIndex={0}
        >
          {questionBody}
        </div>
      </details>,
    );
  const docked = dock;
  const questionForm = (
    <form
      ref={form}
      className="agent-questions"
      data-question-request={requestId}
      data-docked={docked ? '' : undefined}
      data-state={busy ? 'sending' : 'pending'}
      aria-label="Agent questions"
      onSubmit={async (event) => {
        event.preventDefault();
        if (composing.current || submitted.current || !canSubmit) return;
        submitted.current = true;
        restoreFocus.current = !!form.current?.contains(document.activeElement);
        setDelivery('sending');
        setError('');
        try {
          await onAnswer(answers);
          setDelivery('sent');
        } catch (e) {
          submitted.current = false;
          setError((e as Error).message);
          setDelivery('failed');
        }
      }}
      onCompositionStart={() => {
        composing.current = true;
      }}
      onCompositionEnd={() => {
        composing.current = false;
      }}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing || event.keyCode === 229 || composing.current) {
          event.stopPropagation();
          if (event.key === 'Enter' || event.target instanceof HTMLButtonElement)
            event.preventDefault();
          return;
        }
        if (event.key === 'Enter' && isCommandModifier(event) && !event.altKey && !event.shiftKey) {
          event.preventDefault();
          event.stopPropagation();
          const submit = submitButton.current;
          if (!event.repeat && canSubmit && submit && event.currentTarget.getClientRects().length)
            event.currentTarget.requestSubmit(submit);
        }
      }}
    >
      {questionBody}
      <div className="agent-questions-footer">
        {error && (
          <p className="message-error" role="alert">
            {error}
          </p>
        )}
        {questions.length > 1 && (
          <div className="agent-questions-progress">
            <span role="status">
              {answered} of {questions.length} answered
            </span>
            {firstUnanswered !== -1 && (
              <button
                type="button"
                className="icon-button agent-question-locate"
                aria-label="Go to first unanswered question"
                aria-description={`Question ${firstUnanswered + 1} of ${questions.length}`}
                title="Go to first unanswered question"
                onPointerDown={(event) => {
                  if (composing.current) event.preventDefault();
                }}
                onKeyDown={(event) => {
                  if (event.repeat && (event.key === 'Enter' || event.key === ' '))
                    event.preventDefault();
                }}
                onClick={locateUnanswered}
              >
                <Locate size={15} aria-hidden />
              </button>
            )}
          </div>
        )}
        <FooterAction
          ref={submitButton}
          type="submit"
          disabled={!canSubmit}
          label={busy ? 'Sending…' : 'Continue'}
          busy={busy}
          aria-keyshortcuts={canSubmit ? 'Control+Enter Meta+Enter' : undefined}
          onPointerDown={(event) => {
            if (composing.current) event.preventDefault();
          }}
          onClick={(event) => {
            if (composing.current) event.preventDefault();
          }}
        />
      </div>
    </form>
  );
  return docked ? createPortal(questionForm, docked) : questionForm;
}
