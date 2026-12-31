'use client';

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { agentName } from '@/lib/agent/providers';
import { api, type RawKiCadSelection } from '@/lib/bridge';
import {
  readChatEvents,
  type AgentQuestionRequest,
  type ReasoningEffort,
} from '@/lib/agent/chat-stream';
import { exceedsUtf8ByteLimit } from '@/api/utf8-byte-limit';
import { selectAgentProvider, type AgentPreferences } from '@/lib/workspace-state';
import AgentComposer from './AgentComposer';
import AgentLogo from './AgentLogo';
import AgentPicker from './AgentPicker';
import AgentQuestions from './AgentQuestions';
import ToggleSetting from '../ToggleSetting';
import type { Agent } from '@/lib/agent/discovery';
import { ChatProgress } from './ChatTiming';
import DesktopTitlebar from '../DesktopTitlebar';
import styles from './RawKiCadChat.module.css';

type Turn = { id: number; prompt: string; reply: string; completed: boolean };
type QuestionCard = Pick<AgentQuestionRequest, 'requestId' | 'questions'> & {
  turnId: number;
  state: 'pending' | 'sending' | 'answered' | 'closed';
};

function conversationHistory(turns: Turn[]) {
  return turns
    .filter((turn) => turn.completed)
    .flatMap(({ prompt, reply }) => [
      { role: 'user', text: prompt },
      { role: 'assistant', text: reply },
    ]);
}

export default function RawKiCadChat({
  agents,
  detecting,
  agentError,
  onDetect,
  preferences,
  onExit,
}: {
  agents: Agent[];
  detecting: boolean;
  agentError: string;
  onDetect: () => Promise<void>;
  preferences: AgentPreferences;
  onExit: () => Promise<void>;
}) {
  const [rawPreferences, setRawPreferences] = useState(preferences);
  const { provider, models, effort, deepseekReasoning } = rawPreferences;
  const [selection, setSelection] = useState<RawKiCadSelection | null>(null);
  const [draft, setDraft] = useState('');
  const [turns, setTurns] = useState<Turn[]>([]);
  const [questionCards, setQuestionCards] = useState<QuestionCard[]>([]);
  const [questionDock, setQuestionDock] = useState<HTMLDivElement | null>(null);
  const [busy, setBusy] = useState(false);
  const [nativeBusy, setNativeBusy] = useState(false);
  const [error, setError] = useState('');
  const control = useRef<AbortController | null>(null);
  const questionRequests = useRef(new Map<string, AgentQuestionRequest>());
  const nativeActivity = useRef(false);
  const composing = useRef(false);
  const nextTurn = useRef(0);
  const transcript = useRef<HTMLDivElement>(null);
  const composerInput = useRef<HTMLTextAreaElement>(null);
  const following = useRef(true);
  const agent = agents.find(({ id }) => id === provider);
  const questionState = questionCards.some((card) => card.state === 'pending')
    ? 'waiting'
    : questionCards.some((card) => card.state === 'sending')
      ? 'sending'
      : undefined;

  useEffect(() => () => control.current?.abort(), []);
  useLayoutEffect(() => {
    const element = transcript.current;
    if (element && following.current) element.scrollTop = element.scrollHeight;
  }, [turns, questionCards]);

  async function nativeAction(action: () => Promise<void>) {
    if (nativeActivity.current || composing.current) return;
    nativeActivity.current = true;
    setNativeBusy(true);
    setError('');
    try {
      await action();
    } catch (caught) {
      setError(
        (caught as Error).message.replace(
          /^Error invoking remote method '[^']+': (?:Error: )?/,
          '',
        ),
      );
    } finally {
      nativeActivity.current = false;
      setNativeBusy(false);
    }
  }

  function resetConversation() {
    following.current = true;
    setTurns([]);
    setQuestionCards([]);
    setError('');
  }

  function updateQuestion(requestId: string, state: QuestionCard['state']) {
    setQuestionCards((cards) =>
      cards.map((card) =>
        card.requestId === requestId && (card.state !== 'closed' || state === 'answered')
          ? { ...card, state }
          : card,
      ),
    );
  }

  async function answerQuestion(requestId: string, answers: Record<string, string[]>) {
    const request = questionRequests.current.get(requestId);
    const signal = control.current?.signal;
    if (!request || !signal || signal.aborted)
      throw new Error('This Agent question is no longer active.');
    updateQuestion(requestId, 'sending');
    try {
      await api('chat/answer', {
        method: 'POST',
        signal,
        body: JSON.stringify({
          runId: request.runId,
          sessionId: request.sessionId,
          requestId,
          token: request.token,
          answers,
        }),
      });
      questionRequests.current.delete(requestId);
      updateQuestion(requestId, 'answered');
    } catch (error) {
      updateQuestion(requestId, 'pending');
      throw error;
    }
  }

  async function submit(
    resolvedEffort: ReasoningEffort | undefined,
    model?: string,
    deepseekReasoningEffort?: string,
  ) {
    if (
      !selection ||
      !agent?.available ||
      control.current ||
      nativeActivity.current ||
      composing.current ||
      !draft.trim() ||
      draft.length > 16000
    )
      return;
    const prompt = draft;
    const history = conversationHistory(turns);
    if (exceedsUtf8ByteLimit(JSON.stringify(history), 128 * 1024)) {
      setError(
        'Direct Mode conversation history exceeds 128 KiB. Choose files to start a new conversation.',
      );
      return;
    }
    const id = ++nextTurn.current;
    const request = new AbortController();
    control.current = request;
    setBusy(true);
    setError('');
    setDraft('');
    following.current = true;
    let admitted = false;
    let completed = false;
    let reply = '';
    const updateTurn = () => {
      const snapshot = { id, prompt, reply, completed };
      setTurns((previous) => previous.map((turn) => (turn.id === id ? snapshot : turn)));
    };
    try {
      const response = await api('raw-kicad/chat', {
        method: 'POST',
        signal: request.signal,
        body: JSON.stringify({
          selection: selection.id,
          provider,
          prompt,
          history,
          model,
          effort: resolvedEffort,
          deepseekReasoningEffort,
        }),
      });
      request.signal.throwIfAborted();
      if (!response.body) throw new Error('The Agent returned an empty stream.');
      admitted = true;
      setTurns((previous) => [...previous, { id, prompt, reply: '', completed: false }]);
      setQuestionCards((cards) => cards.filter((card) => card.turnId > id - 32));
      await readChatEvents(
        response.body,
        (event) => {
          switch (event.type) {
            case 'text-delta':
              reply += event.delta;
              updateTurn();
              break;
            case 'text-replace':
              reply = event.text;
              updateTurn();
              break;
            case 'question-request':
              if (
                event.sessionId !== selection.id ||
                request.signal.aborted ||
                questionRequests.current.has(event.requestId)
              )
                break;
              questionRequests.current.set(event.requestId, event);
              setQuestionCards((cards) =>
                [
                  ...cards,
                  {
                    turnId: id,
                    requestId: event.requestId,
                    questions: event.questions,
                    state: 'pending' as const,
                  },
                ].slice(-64),
              );
              break;
            case 'question-closed':
              if (
                event.sessionId === selection.id &&
                questionRequests.current.delete(event.requestId)
              )
                updateQuestion(event.requestId, 'closed');
              break;
            case 'error':
              setError(event.text);
              break;
            case 'done':
              completed = event.outcome === 'completed';
              updateTurn();
              break;
          }
        },
        request.signal,
      );
    } catch (caught) {
      if (!request.signal.aborted) setError((caught as Error).message);
    } finally {
      questionRequests.current.clear();
      setQuestionCards((cards) =>
        cards.map((card) =>
          card.turnId === id && card.state !== 'answered' ? { ...card, state: 'closed' } : card,
        ),
      );
      if (!admitted) setDraft((current) => current || prompt);
      control.current = null;
      setBusy(false);
    }
  }

  return (
    <>
      <DesktopTitlebar composing={composing} />
      <main
        className={styles.shell}
        onCompositionStart={() => {
          composing.current = true;
        }}
        onCompositionEnd={() => {
          composing.current = false;
        }}
        onBlur={() => {
          composing.current = false;
        }}
        onPointerDownCapture={(event) => {
          if (composing.current && (event.target as Element).closest('button'))
            event.preventDefault();
        }}
        onKeyDownCapture={(event) => {
          if (
            (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) &&
            (event.target as Element).closest('button')
          ) {
            event.preventDefault();
            event.stopPropagation();
          }
        }}
      >
        <header className={styles.header}>
          <h1>Direct Mode</h1>
          <ToggleSetting
            className={styles.harness}
            label="OpenPE harness"
            checked={false}
            disabled={nativeBusy}
            onChange={() => void nativeAction(onExit)}
          />
        </header>
        <div className={styles.controls}>
          <AgentPicker
            provider={provider}
            agents={agents}
            disabled={busy || nativeBusy}
            onChange={(value) => {
              if (
                value === provider ||
                control.current ||
                nativeActivity.current ||
                composing.current
              )
                return;
              setRawPreferences((current) => selectAgentProvider(current, value));
              resetConversation();
            }}
          />
          <button
            className="dialog-button"
            type="button"
            disabled={detecting}
            onClick={() => {
              if (!composing.current) void onDetect();
            }}
          >
            {detecting ? 'Detecting…' : 'Detect agents'}
          </button>
          <button
            className="dialog-button"
            type="button"
            disabled={busy || nativeBusy}
            onClick={() => {
              if (control.current) return;
              void nativeAction(async () => {
                const selected = await window.openpe!.chooseRawKiCadFiles();
                if (selected) {
                  setSelection(selected);
                  resetConversation();
                }
              });
            }}
          >
            Choose files
          </button>
          {selection && (
            <ul className={styles.files} aria-label="Selected files">
              {selection.names.map((name) => (
                <li key={name}>{name}</li>
              ))}
            </ul>
          )}
        </div>
        <div
          ref={transcript}
          className={styles.transcript}
          onFocusCapture={(event) => {
            if (event.target.closest('.agent-questions, .agent-question-receipt'))
              following.current = false;
          }}
          onScroll={(event) => {
            const { scrollHeight, scrollTop, clientHeight } = event.currentTarget;
            following.current =
              !event.currentTarget.querySelector(
                '.agent-questions textarea:focus, .agent-question-answers:focus, .agent-question-archive-body:focus',
              ) && scrollHeight - scrollTop - clientHeight < 24;
          }}
        >
          <div className={styles.messages}>
            {turns.map(({ id, prompt, reply }) => (
              <div key={id}>
                <div className={styles.message}>
                  <strong>You</strong>
                  <div>{prompt}</div>
                </div>
                {reply && (
                  <div className={styles.message}>
                    <div className={styles.replyAuthor}>
                      <span className="tiny-agent">
                        <AgentLogo provider={provider} size={14} />
                      </span>
                      <strong>{agentName(provider)}</strong>
                    </div>
                    <div>{reply}</div>
                  </div>
                )}
                {questionCards
                  .filter((card) => card.turnId === id)
                  .map((card) => (
                    <AgentQuestions
                      key={card.requestId}
                      requestId={card.requestId}
                      questions={card.questions}
                      disabled={card.state === 'closed'}
                      dock={questionDock}
                      composerInput={composerInput}
                      onAnswer={(answers) => answerQuestion(card.requestId, answers)}
                    />
                  ))}
              </div>
            ))}
            {busy && <ChatProgress status="Responding…" questionState={questionState} />}
          </div>
        </div>
        <div className={styles.composer}>
          {(error || agentError) && (
            <p className="dialog-error" role="alert">
              {error || agentError}
            </p>
          )}
          <div className="agent-question-dock" ref={setQuestionDock} />
          <AgentComposer
            inputRef={composerInput}
            provider={provider}
            available={!!agent?.available}
            agentAvailabilityKnown={!!agent}
            effort={effort}
            setEffort={(effort) => setRawPreferences((current) => ({ ...current, effort }))}
            deepseekReasoning={deepseekReasoning}
            setDeepSeekReasoning={(deepseekReasoning) =>
              setRawPreferences((current) => ({ ...current, deepseekReasoning }))
            }
            model={models[provider] ?? ''}
            setModel={(value) =>
              setRawPreferences((current) => ({
                ...current,
                models: { ...current.models, [provider]: value },
              }))
            }
            input={draft}
            setInput={setDraft}
            onSubmit={submit}
            onStop={() => control.current?.abort()}
            maxLength={16000}
            busy={busy}
            submitting={!selection || nativeBusy}
            allowSmartPunctuation={false}
          />
        </div>
      </main>
    </>
  );
}
