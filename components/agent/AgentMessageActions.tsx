'use client';
import { memo, useState } from 'react';
import { Pencil, RotateCcw } from 'lucide-react';
import { guardButtonActivation } from '../button-activation';

export default memo(function AgentMessageActions({
  messageId,
  onEdit,
  disabled = false,
  attachmentCount = 0,
  onRetry,
  retryDisabled,
}: {
  messageId: string;
  onEdit: (messageId: string) => void;
  disabled?: boolean;
  attachmentCount?: number;
  onRetry?: (originalCount: number) => void;
  retryDisabled?: boolean;
}) {
  // Each mounted row is keyed by message ID. Remember the size without retaining extra payloads.
  const [originalCount] = useState(attachmentCount);
  return (
    <div className="message-actions">
      <button
        type="button"
        className="icon-button agent-message-edit"
        aria-label="Edit"
        title="Edit"
        aria-description={
          disabled
            ? 'Editing requires an empty draft with no attachments and no pending input delivery.'
            : 'Restore this message and its attachments to the composer for editing.'
        }
        disabled={disabled}
        onClick={() => onEdit(messageId)}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing || event.keyCode === 229) event.preventDefault();
        }}
      >
        <Pencil size={14} aria-hidden="true" />
      </button>
      {onRetry && (
        <button
          type="button"
          className="icon-button agent-message-retry"
          aria-label="Retry"
          title="Retry"
          aria-description="Send this message and its attachments again using the current Agent settings."
          disabled={retryDisabled}
          onKeyDown={guardButtonActivation}
          onKeyUp={guardButtonActivation}
          onClick={(event) => {
            if (event.detail < 2) onRetry(originalCount);
          }}
        >
          <RotateCcw size={14} aria-hidden="true" />
        </button>
      )}
    </div>
  );
});
