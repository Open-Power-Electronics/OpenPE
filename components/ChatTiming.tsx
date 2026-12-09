'use client';
import { useEffect, useState } from 'react';
import { LoaderCircle, MessageCircleQuestion } from 'lucide-react';
import type { AgentToolActivity } from '@/lib/agent-tool-activity';
import type { ChatTimings } from '@/lib/chat-stream';

const scopeTrace = 'M4.5 10h3l1.5-3.5 2 7 1.5-3.5h3';

function elapsedTime(ms: number) {
  const seconds = Math.floor(Math.max(0, ms) / 1000);
  if (seconds < 1) return '<1s';
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  const remainder = seconds % 60;
  return `${minutes}m${remainder ? ` ${remainder}s` : ''}`;
}

export function ChatTiming({ timings: t }: { timings?: ChatTimings }) {
  if (t?.clientTotalMs === undefined || !Number.isFinite(t.clientTotalMs) || t.clientTotalMs < 0)
    return null;
  return (
    <span className="message-timing" aria-label="Elapsed time">
      {elapsedTime(t.clientTotalMs)}
    </span>
  );
}
export function ChatLiveTiming({
  startedAt,
  active = true,
}: {
  startedAt: number;
  active?: boolean;
}) {
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    if (!active) return;
    const update = () => setElapsed(performance.now() - startedAt);
    update();
    const timer = setInterval(update, 250);
    return () => clearInterval(timer);
  }, [startedAt, active]);
  return (
    <span className="message-timing" aria-label="Elapsed time">
      {elapsedTime(elapsed)}
    </span>
  );
}
export function ChatProgress({
  status,
  questionState,
  tool,
}: {
  status: string;
  questionState?: 'waiting' | 'sending';
  tool?: Pick<AgentToolActivity, 'id' | 'name'>;
}) {
  const activeTool = questionState ? undefined : tool;
  const label =
    questionState === 'waiting'
      ? 'Waiting for your answer…'
      : questionState === 'sending'
        ? 'Sending answers…'
        : status;
  return (
    <div className="chat-progress">
      <span className="chat-stage-icon" aria-hidden="true">
        {questionState === 'waiting' ? (
          <MessageCircleQuestion size={14} />
        ) : activeTool ? (
          <svg
            key={activeTool.id}
            className="chat-tool-scope"
            width={17}
            height={17}
            viewBox="0 0 20 20"
            fill="none"
            stroke="currentColor"
            strokeWidth={1.4}
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <rect x={1.75} y={2.75} width={16.5} height={14.5} rx={2.75} />
            <path d={scopeTrace} />
            <path className="chat-tool-scope-sweep" d={scopeTrace} pathLength={1} />
          </svg>
        ) : (
          <LoaderCircle size={14} className="spin" />
        )}
      </span>
      <span className="chat-stage-text" role="status" aria-atomic="true">
        <span
          className={activeTool ? 'chat-stage-label chat-tool-status' : 'chat-stage-label'}
          key={activeTool ? `tool:${activeTool.id}` : label}
        >
          {activeTool ? (
            <>
              <span>Running </span>
              <span className="chat-tool-name" title={activeTool.name}>
                {activeTool.name}
              </span>
            </>
          ) : (
            label
          )}
        </span>
      </span>
    </div>
  );
}
