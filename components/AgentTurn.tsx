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
  const answerElement = useRef<HTMLDivElement>(null);
  const previous = useRef({ hasAnswer: false, running: false });
  const answerMotion = useRef<Animation | undefined>(undefined);
  const hasAnswer = Boolean(answer);
  useLayoutEffect(() => {
    const appearing =
      hasAnswer && !previous.current.hasAnswer && (running || previous.current.running);
    previous.current = { hasAnswer, running };
    if (!visible || !hasAnswer) {
      answerMotion.current?.cancel();
      answerMotion.current = undefined;
    } else if (appearing && window.matchMedia('(prefers-reduced-motion: no-preference)').matches) {
      answerMotion.current = answerElement.current?.animate(
        [
          { opacity: 0, translate: '0 4px' },
          { opacity: 1, translate: 'none' },
        ],
        { id: 'agent-answer-entry', duration: 180, easing: 'ease-out' },
      );
    }
  }, [hasAnswer, running, visible]);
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
