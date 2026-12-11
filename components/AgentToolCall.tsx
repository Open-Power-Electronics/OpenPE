'use client';
import { memo, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronRight,
  CircleAlert,
  CircleCheck,
  CircleSlash,
  Eye,
  Search,
  Terminal,
  TriangleAlert,
  X,
} from 'lucide-react';
import type { AgentToolActivity, ToolStatus } from '@/lib/agent-tool-activity';
import type { AgentCommandReview } from '@/lib/chat-stream';
import AgentDiagnostic from './AgentDiagnostic';
import AgentToolPreview from './AgentToolPreview';
import AgentToolStatusIcon from './AgentToolStatusIcon';

const labels: Record<ToolStatus, string> = {
  running: 'Running…',
  completed: 'Completed',
  review: 'Needs review',
  applying: 'Applying…',
  applied: 'Applied',
  rejected: 'Rejected',
  failed: 'Call failed',
  cancelled: 'Cancelled',
};

function AgentToolIcon({ tool, running }: { tool: AgentToolActivity['tool']; running: boolean }) {
  const Icon = tool === 'openpe_query' ? Search : tool === 'openpe_observe' ? Eye : Terminal;
  return (
    <Icon
      size={15}
      className="tool-kind-icon"
      data-tool={tool}
      data-running={running || undefined}
      aria-hidden="true"
    />
  );
}

export default memo(function AgentToolCall({
  activity,
  animateEntry = false,
  reviewCommand,
  reviewDescription,
  onApply,
  onReject,
  onRetireFocus,
}: {
  activity: AgentToolActivity;
  animateEntry?: boolean;
  reviewCommand?: AgentCommandReview;
  reviewDescription?: string;
  onApply?: () => void;
  onReject?: () => void;
  onRetireFocus?: (messageId: string) => void;
}) {
  const { tool, name, status } = activity;
  const [visited, setVisited] = useState(false);
  const argumentsPreview = useMemo(() => {
    if (!visited || !reviewCommand || !activity.arguments.truncated) return activity.arguments;
    return {
      text: JSON.stringify({ name: reviewCommand.name, input: reviewCommand.input }, null, 2),
      truncated: false,
    };
  }, [visited, reviewCommand, activity.arguments]);
  const card = useRef<HTMLDivElement>(null);
  useLayoutEffect(
    () => () => {
      if (card.current?.contains(document.activeElement)) onRetireFocus?.(activity.messageId);
    },
    [onRetireFocus, activity.messageId],
  );
  const succeeded = status === 'completed' || status === 'applied';
  const deliveryFailed = succeeded && !!activity.deliveryError;
  const summaryLabel = activity.deliveryError
    ? `${labels[status]}. Result delivery failed.`
    : labels[status];
  const pending = status === 'running' || status === 'applying';
  const StateIcon = pending
    ? null
    : status === 'failed' || deliveryFailed
      ? TriangleAlert
      : status === 'cancelled' || status === 'rejected'
        ? CircleSlash
        : status === 'review'
          ? CircleAlert
          : CircleCheck;
  return (
    <div
      ref={card}
      className="agent-tool-call proposal"
      data-tool-status={status}
      data-tool-delivery-error={activity.deliveryError ? true : undefined}
      data-review-id={reviewCommand?.id}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229)
          event.preventDefault();
      }}
    >
      <details
        onToggle={(event) => {
          if (event.target === event.currentTarget && event.currentTarget.open) setVisited(true);
        }}
      >
        <summary
          className="agent-disclosure-row"
          aria-label={`${tool} ${name}: ${summaryLabel}`}
          onClick={(event) => {
            if (!event.defaultPrevented) setVisited(true);
          }}
        >
          <AgentToolIcon tool={tool} running={status === 'running'} />
          <span className="tool-identity" title={name}>
            {name}
          </span>
          <span
            className="tool-state"
            data-success={(succeeded && !deliveryFailed) || undefined}
            role="status"
            aria-label={summaryLabel}
          >
            <AgentToolStatusIcon pending={pending} animateEntry={animateEntry}>
              {StateIcon && <StateIcon size={13} />}
            </AgentToolStatusIcon>
            {deliveryFailed ? 'Delivery failed' : !succeeded && labels[status]}
          </span>
          <ChevronRight size={14} className="tool-chevron" aria-hidden="true" />
        </summary>
        {visited && (
          <div className="tool-details">
            {activity.error && <AgentDiagnostic label="Tool error" text={activity.error} />}
            {activity.deliveryError && (
              <AgentDiagnostic label="Result delivery error" text={activity.deliveryError} />
            )}
            <AgentToolPreview
              label={`${name} arguments`}
              heading="Arguments"
              preview={argumentsPreview}
            />
            {activity.result && (
              <AgentToolPreview
                label={`${name} result`}
                heading="Results"
                preview={activity.result}
              />
            )}
          </div>
        )}
      </details>
      {(status === 'review' || status === 'applying') && reviewDescription && (
        <p className="tool-review-description">{reviewDescription}</p>
      )}
      {(status === 'applying' || (status === 'review' && onApply && onReject)) && (
        <div className="tool-actions">
          <button
            className="proposal-apply tool-reject"
            aria-disabled={status === 'applying' || undefined}
            onClick={() => {
              if (status === 'review') onReject?.();
            }}
            aria-label={`Reject ${name}`}
            title={`Reject ${name}`}
          >
            <X size={18} aria-hidden="true" />
          </button>
          <button
            className="proposal-apply dialog-footer-text"
            aria-disabled={status === 'applying' || undefined}
            onClick={() => {
              if (status === 'review') onApply?.();
            }}
            aria-label={`Apply ${name}`}
            aria-busy={status === 'applying'}
            title={status === 'applying' ? 'Applying…' : `Apply ${name}`}
          >
            {status === 'applying' ? 'Applying…' : 'Apply'}
          </button>
        </div>
      )}
    </div>
  );
});
