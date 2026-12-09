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
import type { ChatOutcome, ChatTimings } from '@/lib/chat-stream';
import AgentToolIssues, { revealNewestToolIssue, type ToolIssues } from './AgentToolIssues';
import { ChatLiveTiming, ChatTiming } from './ChatTiming';

type AgentProcessProps = {
  running: boolean;
  visible?: boolean;
  heading: ReactNode;
  hasWork: boolean;
  answerKey?: string;
  startedAt?: number;
  timings?: ChatTimings;
  outcome?: ChatOutcome;
  issues?: ToolIssues;
  children: ReactNode;
};

export default function AgentProcess({
  running,
  visible = true,
  heading,
  hasWork,
  answerKey,
  startedAt,
  outcome,
  ...props
}: AgentProcessProps) {
  const liveHeader = useRef<HTMLElement>(null);
  const liveWork = useRef<HTMLDivElement>(null);
  const summary = useRef<HTMLElement>(null);
  const outcomeId = useId();
  const liveWorkId = useId();
  const [collapsed, setCollapsed] = useState(false);
  const [expandedAnswer, setExpandedAnswer] = useState<string>();
  const [previousRunning, setPreviousRunning] = useState(running);
  const [exiting, setExiting] = useState(false);
  if (previousRunning !== running) {
    setPreviousRunning(running);
    setExiting(!running && hasWork && visible);
  }
  const liveExpanded =
    running && !collapsed && (answerKey === undefined || expandedAnswer === answerKey);
  const outcomeLabel =
    !running &&
    (outcome === 'cancelled' ? 'Stopped' : outcome === 'failed' ? 'Run failed' : undefined);
  const header = (
    <>
      {heading}
      {outcomeLabel && (
        <span id={outcomeId} className="agent-response-outcome" data-outcome={outcome}>
          {outcomeLabel}
        </span>
      )}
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
    const motions = visible ? liveWork.current?.getAnimations() : undefined;
    if (!motions?.length) {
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

  const liveTiming = startedAt !== undefined && (
    <ChatLiveTiming startedAt={startedAt} active={visible} />
  );
  const hasCompletedWork = !running && hasWork;
  return (
    <div
      className={hasCompletedWork ? 'agent-process-frame' : 'agent-process'}
      data-running={running || undefined}
    >
      {hasCompletedWork ? (
        <CompletedProcess
          heading={header}
          timings={props.timings}
          issues={props.issues}
          outcomeDescription={outcomeLabel ? outcomeId : undefined}
          summaryRef={summary}
          onReveal={exiting ? () => setExiting(false) : undefined}
        >
          {props.children}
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
          onClick={() => {
            setCollapsed(liveExpanded);
            setExpandedAnswer(liveExpanded ? undefined : answerKey);
          }}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing || event.keyCode === 229) event.preventDefault();
          }}
        >
          {header}
          <ChevronRight className="agent-process-chevron" size={13} aria-hidden="true" />
          {liveTiming}
        </button>
      ) : (
        <div ref={retainLiveFocus} className="message-author">
          {header}
          {running ? liveTiming : <ChatTiming timings={props.timings} />}
        </div>
      )}
      {((running && hasWork) || (exiting && visible)) && (
        <div
          ref={liveWork}
          id={liveWorkId}
          className="agent-live-work"
          data-expanded={liveExpanded || undefined}
          aria-hidden={!liveExpanded || undefined}
          inert={!liveExpanded || undefined}
        >
          <div className="agent-live-work-clip">
            <div className="agent-process-body">{props.children}</div>
          </div>
        </div>
      )}
    </div>
  );
}

function CompletedProcess({
  heading,
  timings,
  issues,
  outcomeDescription,
  children,
  summaryRef,
  onReveal,
}: Pick<AgentProcessProps, 'heading' | 'timings' | 'issues' | 'children'> & {
  summaryRef: Ref<HTMLElement>;
  outcomeDescription?: string;
  onReveal?: () => void;
}) {
  const [visited, setVisited] = useState(false);
  const [open, setOpen] = useState(false);
  const body = useRef<HTMLDivElement>(null);
  const revealOnExpansion = useRef(true);
  const issueDescription = useId();
  useLayoutEffect(() => {
    const element = body.current;
    if (!open || !revealOnExpansion.current || !element) return;
    revealOnExpansion.current = false;
    if (element.getClientRects().length)
      revealNewestToolIssue(element, ':scope > [data-tool-issues] > details > summary');
  }, [open]);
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
        className="message-author"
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
        {heading}
        {issues && <AgentToolIssues issues={issues} id={issueDescription} />}
        <ChevronRight className="agent-process-chevron" size={13} aria-hidden="true" />
        <ChatTiming timings={timings} />
      </summary>
      {visited && (
        <div
          ref={body}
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
