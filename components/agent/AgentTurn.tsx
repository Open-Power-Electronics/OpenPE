'use client';
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import type { AgentProcessEntry } from './agent-process-state';
import type { AgentToolActivity } from './agent-tool-activity';
import type { ChatOutcome, ChatTimings } from '@/lib/agent/chat-stream';
import AgentProcess from './AgentProcess';
import { summarizeToolIssues } from './AgentToolIssues';
import AgentToolList from './AgentToolList';
import { agentTurnSections, agentTurnTimeline, type ActivityAnchor } from './agent-turn-timeline';

export default function AgentTurn({
  text,
  anchors,
  progress,
  tools,
  running,
  status,
  visible = true,
  mark,
  name,
  startedAt,
  timings,
  outcome,
  renderText,
  renderTool,
  evidence,
  hasQuestionHistory = false,
  renderQuestions,
}: {
  text: string;
  anchors: ActivityAnchor[];
  progress: AgentProcessEntry[];
  tools: AgentToolActivity[];
  running: boolean;
  status?: string;
  visible?: boolean;
  mark?: ReactNode;
  name?: string;
  startedAt?: number;
  timings?: ChatTimings;
  outcome?: ChatOutcome;
  renderText: (text: string) => ReactNode;
  renderTool: (tool: AgentToolActivity, animateEntry?: boolean) => ReactNode;
  /** Sits above the review cards, to be read before Apply. */
  evidence?: ReactNode;
  hasQuestionHistory?: boolean;
  renderQuestions?: (historyTarget: HTMLDivElement | null) => ReactNode;
}) {
  const { work, answer, reviews } = agentTurnSections(
    agentTurnTimeline(text, anchors, progress, tools),
  );
  const answerKey = answer?.key;
  const answerText = answer?.text;
  const answerElement = useRef<HTMLDivElement>(null);
  const [questionHistoryTarget, setQuestionHistoryTarget] = useState<HTMLDivElement | null>(null);
  const previous = useRef({
    key: undefined as string | undefined,
    tail: null as Element | null,
    running: false,
    visible,
  });
  const answerMotion = useRef<Animation | undefined>(undefined);
  useLayoutEffect(() => {
    const element = answerElement.current;
    const tail = element?.firstElementChild?.lastElementChild ?? null;
    const before = previous.current;
    previous.current = { key: answerKey, tail, running, visible };
    if (!visible || !element) {
      answerMotion.current?.cancel();
      answerMotion.current = undefined;
      return;
    }
    if (!before.visible) return;
    const appearing = answerKey !== before.key && (running || before.running);
    // Animate only a newly appended prose block. The current line keeps its position
    // and a Markdown reparse or lazy replacement cannot replay the rest of the answer.
    const appended =
      running &&
      tail?.matches('p, ul, ol, blockquote') &&
      before.tail?.nextElementSibling &&
      before.tail.parentElement === tail.parentElement &&
      !(
        answerMotion.current?.id === 'agent-answer-entry' &&
        answerMotion.current.playState === 'running'
      );
    if (!appearing && !appended) return;
    const motion = document.documentElement.dataset.motion;
    if (
      motion === 'reduced' ||
      (motion !== 'full' && window.matchMedia('(prefers-reduced-motion: reduce)').matches)
    )
      return;
    answerMotion.current?.cancel();
    answerMotion.current = appearing
      ? element.animate(
          [
            { opacity: 0.7, translate: '0 2px' },
            { opacity: 1, translate: 'none' },
          ],
          {
            id: 'agent-answer-entry',
            duration: 320,
            easing: 'cubic-bezier(0.25, 0.65, 0.35, 1)',
          },
        )
      : tail?.animate([{ opacity: 0.5 }, { opacity: 1 }], {
          id: 'agent-answer-append',
          duration: 160,
          easing: 'ease-out',
        });
  }, [answerKey, answerText, running, visible]);
  const latestTools = work.findLast((part) => part.kind === 'tools');
  const latestCall = latestTools?.kind === 'tools' ? latestTools.entries.at(-1) : undefined;
  const hasRunningTools = tools.some((tool) => tool.status === 'running');
  return (
    <>
      <AgentProcess
        running={running}
        visible={visible}
        timings={timings}
        outcome={outcome}
        mark={mark}
        name={name}
        startedAt={startedAt}
        hasWork={work.length > 0 || hasQuestionHistory}
        answerKey={answerKey}
        status={status && (hasRunningTools ? 'Running tools…' : !answer ? status : undefined)}
        animatedTool={hasRunningTools}
        issues={
          running
            ? undefined
            : summarizeToolIssues(
                work.flatMap((part) => (part.kind === 'tools' ? part.entries : [])),
              )
        }
        renderWork={(live, animateEntry) => (
          <>
            {work.map((part) =>
              part.kind === 'tools' ? (
                <AgentToolList
                  key={part.key}
                  live={live}
                  latestCallId={latestCall?.id}
                  issues={summarizeToolIssues(part.entries)}
                  pending={part.entries.some((entry) => entry.status === 'running')}
                  animateEntry={animateEntry}
                  succeeded={part.entries.every(
                    (entry) => entry.status === 'completed' || entry.status === 'applied',
                  )}
                >
                  {part.entries.map((entry) => renderTool(entry, animateEntry))}
                </AgentToolList>
              ) : (
                <div
                  className="agent-process-text"
                  key={part.key}
                  role={live ? undefined : 'region'}
                  aria-label={live ? undefined : 'Work note'}
                  tabIndex={live ? undefined : 0}
                >
                  {renderText(part.kind === 'text' ? part.text : part.entry.text)}
                </div>
              ),
            )}
            {hasQuestionHistory && live === running && (
              <div className="agent-question-history" ref={setQuestionHistoryTarget} />
            )}
          </>
        )}
      />
      {answer && (
        <div ref={answerElement} className="agent-answer-part">
          {renderText(answer.text)}
        </div>
      )}
      {evidence}
      {reviews.map((entry) => renderTool(entry))}
      {renderQuestions?.(questionHistoryTarget)}
    </>
  );
}
