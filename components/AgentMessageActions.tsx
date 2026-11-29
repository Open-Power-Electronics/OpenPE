'use client';
import { memo } from 'react';
import { Pencil } from 'lucide-react';

export default memo(function AgentMessageActions({
  messageId,
  onEdit,
  disabled = false,
}: {
  messageId: string;
  onEdit: (messageId: string) => void;
  disabled?: boolean;
}) {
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
    </div>
  );
});
