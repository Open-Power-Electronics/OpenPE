'use client';
import { useLayoutEffect, useRef, type ReactNode } from 'react';
import type { AgentProcessEntry } from '@/lib/agent-process';
import type { AgentToolActivity } from '@/lib/agent-tool-activity';
import type { ChatOutcome, ChatTimings } from '@/lib/chat-stream';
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
  visible = true,
  heading,
  startedAt,
  timings,
  outcome,
  renderText,
  renderTool,
}: {
  text: string;
  anchors: ActivityAnchor[];
  progress: AgentProcessEntry[];
  tools: AgentToolActivity[];
  running: boolean;
  visible?: boolean;
  heading: ReactNode;
  startedAt?: number;
  timings?: ChatTimings;
  outcome?: ChatOutcome;
  renderText: (text: string) => ReactNode;
  renderTool: (tool: AgentToolActivity) => ReactNode;
}) {
  const { work, answer, reviews } = agentTurnSections(
    agentTurnTimeline(text, anchors, progress, tools),
  );
  const answerKey = answer?.key;
  const answerText = answer?.text;
  const answerElement = useRef<HTMLDivElement>(null);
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
            { opacity: 0.55, translate: '0 3px' },
            { opacity: 1, translate: 'none' },
          ],
          {
            id: 'agent-answer-entry',
            duration: 180,
            easing: 'cubic-bezier(0.2, 0.75, 0.25, 1)',
          },
        )
      : tail?.animate([{ opacity: 0.5 }, { opacity: 1 }], {
          id: 'agent-answer-append',
          duration: 160,
          easing: 'ease-out',
        });
  }, [answerKey, answerText, running, visible]);
  const latestTools = work.findLast((part) => part.kind === 'tools');
  const latestCallId = latestTools?.kind === 'tools' ? latestTools.entries.at(-1)?.id : undefined;
  return (
    <>
      <AgentProcess
        running={running}
        visible={visible}
        timings={timings}
        outcome={outcome}
        heading={heading}
        startedAt={startedAt}
        hasWork={work.length > 0}
        answerKey={tools.some((tool) => tool.status === 'running') ? undefined : answerKey}
        issues={
          running
            ? undefined
            : summarizeToolIssues(
                work.flatMap((part) => (part.kind === 'tools' ? part.entries : [])),
              )
        }
      >
        {work.map((part) =>
          part.kind === 'tools' ? (
            <AgentToolList
              key={part.key}
              latestCallId={latestCallId}
              running={part.entries.some((entry) => entry.status === 'running')}
              issues={summarizeToolIssues(part.entries)}
            >
              {part.entries.map(renderTool)}
            </AgentToolList>
          ) : (
            <div
              className="agent-process-text"
              key={part.key}
              role={running ? undefined : 'region'}
              aria-label={running ? undefined : 'Work note'}
              tabIndex={running ? undefined : 0}
            >
              {renderText(part.kind === 'text' ? part.text : part.entry.text)}
            </div>
          ),
        )}
      </AgentProcess>
      {answer && (
        <div ref={answerElement} className="agent-answer-part">
          {renderText(answer.text)}
        </div>
      )}
      {reviews.map(renderTool)}
    </>
  );
}
