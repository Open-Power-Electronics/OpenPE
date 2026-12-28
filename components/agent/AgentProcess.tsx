'use client';
import {
  type ReactNode,
  type Ref,
  useCallback,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { ChevronRight } from 'lucide-react';
import type { ChatOutcome, ChatTimings } from '@/lib/agent/chat-stream';
import AgentToolIssues, { type ToolIssues } from './AgentToolIssues';
import { AgentHeaderStatus, ChatLiveTiming, ChatTiming } from './ChatTiming';

type AgentProcessProps = {
  running: boolean;
  visible?: boolean;
  mark?: ReactNode;
  name?: string;
  hasWork: boolean;
  answerKey?: string;
  status?: string;
  animatedTool?: boolean;
  startedAt?: number;
  timings?: ChatTimings;
  outcome?: ChatOutcome;
  issues?: ToolIssues;
  renderWork: (live: boolean, animateEntry?: boolean) => ReactNode;
};

export default function AgentProcess({
  running,
  visible = true,
  mark,
  name,
  hasWork,
  answerKey,
  status,
  animatedTool,
  startedAt,
  outcome,
  ...props
}: AgentProcessProps) {
  const liveHeader = useRef<HTMLElement>(null);
  const liveWork = useRef<HTMLDivElement>(null);
  const summary = useRef<HTMLElement>(null);
  const outcomeId = useId();
  const liveWorkId = useId();
  const [disclosure, setDisclosure] = useState<{ answerKey?: string; expanded?: boolean }>({
    answerKey,
  });
  if (disclosure.answerKey !== answerKey) setDisclosure({ answerKey });
  const [previousRunning, setPreviousRunning] = useState(running);
  const [exiting, setExiting] = useState(false);
  if (previousRunning !== running) {
    setPreviousRunning(running);
    setExiting(!running && visible);
  }
  const liveExpanded = running && (disclosure.expanded ?? !answerKey);
  const failed = !running && outcome === 'failed';
  const stopped = !running && outcome === 'cancelled';
  const chevron = hasWork && (
    <ChevronRight className="agent-process-chevron" size={13} aria-hidden="true" />
  );
  const timing = running ? (
    startedAt !== undefined && <ChatLiveTiming startedAt={startedAt} active={visible} />
  ) : (
    <ChatTiming timings={props.timings} />
  );
  const liveStatus = running && !(liveExpanded && animatedTool) ? status : undefined;
  const header = (
    <>
      {mark}
      <span className="agent-author-text">
        {name && <span className="message-agent-name">{name}</span>}
        {timing}
      </span>
      {failed && (
        <span id={outcomeId} className="agent-response-outcome" data-outcome={outcome}>
          Run failed
        </span>
      )}
      {chevron}
    </>
  );
  const restoreFocus = useRef(false);
  const retainLiveFocus = useCallback((element: HTMLElement | null) => {
    if (!element) {
      const focused = document.activeElement;
      restoreFocus.current = !!(
        liveHeader.current?.contains(focused) || liveWork.current?.contains(focused)
      );
    }
    liveHeader.current = element;
  }, []);
  useLayoutEffect(() => {
    if (running && visible && !liveExpanded && liveWork.current?.contains(document.activeElement))
      liveHeader.current?.focus({ preventScroll: true });
    if (!restoreFocus.current) return;
    restoreFocus.current = false;
    if (
      !running &&
      hasWork &&
      visible &&
      (document.activeElement === document.body ||
        liveWork.current?.contains(document.activeElement)) &&
      summary.current?.getClientRects().length
    )
      summary.current.focus({ preventScroll: true });
  }, [running, hasWork, visible, liveExpanded]);
  useLayoutEffect(() => {
    if (!exiting) return;
    const header = summary.current ?? liveHeader.current;
    const motions = visible
      ? [...(liveWork.current?.getAnimations() ?? []), ...(header?.getAnimations() ?? [])]
      : [];
    if (!motions.length) {
      setExiting(false);
      return;
    }
    let current = true;
    void Promise.allSettled(motions.map((motion) => motion.finished)).then(() => {
      if (current) setExiting(false);
    });
    return () => {
      current = false;
    };
  }, [exiting, visible]);

  const hasCompletedWork = !running && hasWork;
  return (
    <div
      className={`agent-process-shell ${hasCompletedWork ? 'agent-process-frame' : 'agent-process'}`}
      data-running={running || undefined}
      data-completing={(exiting && visible) || undefined}
    >
      {hasCompletedWork ? (
        <CompletedProcess
          heading={header}
          issues={props.issues}
          outcomeDescription={failed ? outcomeId : undefined}
          summaryRef={summary}
          onReveal={exiting ? () => setExiting(false) : undefined}
        >
          {props.renderWork(false)}
        </CompletedProcess>
      ) : running && hasWork ? (
        <button
          type="button"
          ref={retainLiveFocus}
          className="message-author agent-live-work-toggle"
          aria-label="Thinking process"
          aria-controls={liveWorkId}
          aria-expanded={liveExpanded}
          title={liveExpanded ? 'Collapse thinking process' : 'Expand thinking process'}
          onClick={() => setDisclosure({ answerKey, expanded: !liveExpanded })}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing || event.keyCode === 229) event.preventDefault();
          }}
        >
          {header}
        </button>
      ) : (
        <div ref={retainLiveFocus} className="message-author">
          {header}
        </div>
      )}
      {!stopped && <AgentHeaderStatus status={liveStatus} visible={visible} />}
      {hasWork && (running || (exiting && visible)) && (
        <div
          ref={liveWork}
          id={liveWorkId}
          className="agent-live-work"
          data-expanded={liveExpanded || undefined}
          data-answer-started={answerKey !== undefined || undefined}
          aria-hidden={!liveExpanded || undefined}
          inert={!liveExpanded || undefined}
        >
          <div className="agent-live-work-clip">
            <div className="agent-process-body">
              {props.renderWork(true, liveExpanded && visible)}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function CompletedProcess({
  heading,
  issues,
  outcomeDescription,
  children,
  summaryRef,
  onReveal,
}: Pick<AgentProcessProps, 'issues'> & {
  heading: ReactNode;
  children: ReactNode;
  summaryRef: Ref<HTMLElement>;
  outcomeDescription?: string;
  onReveal?: () => void;
}) {
  const [visited, setVisited] = useState(false);
  const [open, setOpen] = useState(false);
  const issueDescription = useId();
  return (
    <details
      className="agent-process"
      onToggle={(event) => {
        if (event.target !== event.currentTarget) return;
        const expanded = event.currentTarget.open;
        setOpen(expanded);
        if (expanded) {
          setVisited(true);
          onReveal?.();
        }
      }}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing || event.keyCode === 229) event.preventDefault();
      }}
    >
      <summary
        ref={summaryRef}
        className="message-author agent-disclosure-row"
        aria-label="Work details"
        title={open ? 'Collapse thinking process' : 'Expand thinking process'}
        aria-describedby={
          [outcomeDescription, issues ? issueDescription : undefined].filter(Boolean).join(' ') ||
          undefined
        }
        onClick={(event) => {
          if (!event.defaultPrevented) {
            setVisited(true);
            onReveal?.();
          }
        }}
      >
        <span className="agent-process-identity">{heading}</span>
        {issues && <AgentToolIssues issues={issues} id={issueDescription} />}
      </summary>
      {visited && (
        <div
          className="agent-process-body"
          role="region"
          aria-label="Work details content"
          tabIndex={0}
        >
          {children}
        </div>
      )}
    </details>
  );
}
