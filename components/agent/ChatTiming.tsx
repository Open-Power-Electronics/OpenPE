'use client';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { LoaderCircle, MessageCircleQuestion } from 'lucide-react';
import type { ChatTimings } from '@/lib/agent/chat-stream';
import LoadingSignal from '../LoadingSignal';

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

export function AgentHeaderStatus({ status, visible }: { status?: string; visible: boolean }) {
  const label = status?.replace(/(?:…|\.{3,})+\s*$/u, '').trimEnd();
  const [retainedStatus, setRetainedStatus] = useState(visible ? label : undefined);
  if (!visible && retainedStatus) setRetainedStatus(undefined);
  else if (visible && label && label !== retainedStatus) setRetainedStatus(label);
  const badge = useRef<HTMLSpanElement>(null);
  const exiting = visible && !label && !!retainedStatus;
  useLayoutEffect(() => {
    if (!exiting) return;
    const motion = badge.current?.getAnimations();
    if (!motion?.length) {
      setRetainedStatus(undefined);
      return;
    }
    let active = true;
    void Promise.allSettled(motion.map((animation) => animation.finished)).then(() => {
      if (active) setRetainedStatus(undefined);
    });
    return () => {
      active = false;
    };
  }, [exiting]);
  if (!visible || !retainedStatus) return null;
  return (
    <span
      ref={badge}
      className="agent-header-status"
      data-exiting={exiting || undefined}
      aria-hidden={exiting || undefined}
    >
      <ChatProgress status={retainedStatus} inline />
    </span>
  );
}

export function ChatProgress({
  status,
  questionState,
  inline = false,
}: {
  status?: string;
  questionState?: 'waiting' | 'sending';
  inline?: boolean;
}) {
  const label =
    questionState === 'waiting'
      ? 'Waiting for your answer…'
      : questionState === 'sending'
        ? 'Sending answers…'
        : status;
  return (
    <span className="chat-progress" data-inline={inline || undefined} title={inline ? label : undefined}>
      <span className="chat-stage-icon" aria-hidden="true">
        {questionState === 'waiting' ? (
          <MessageCircleQuestion size={14} />
        ) : inline ? (
          <LoaderCircle size={14} className="agent-spinner" />
        ) : (
          <LoadingSignal />
        )}
      </span>
      <span className="chat-stage-text" role="status" aria-atomic="true">
        <span className="chat-stage-label" key={label}>
          {label}
        </span>
      </span>
    </span>
  );
}
