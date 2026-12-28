'use client';
import type { AgentFile } from '@/lib/agent/files';
import type { AgentAnnotation } from '@/lib/agent/annotations';
import Dialog from '../Dialog';
import FooterAction from '../FooterAction';
import AnnotationAttachments from './AnnotationAttachments';

export default function AgentQueuedMessagePreview({
  text,
  annotations,
  files,
  hasReferences,
  queued,
  onClose,
}: {
  text: string;
  annotations: AgentAnnotation[];
  files: AgentFile[];
  hasReferences: boolean;
  queued: boolean;
  onClose: () => void;
}) {
  return (
    <Dialog
      title="Queued message"
      className="agent-queue-preview"
      onClose={onClose}
      footer={
        <FooterAction
          label="Done"
          onClick={onClose}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing || event.keyCode === 229) event.preventDefault();
          }}
        />
      }
    >
      {queued && annotations.length + files.length > 0 && (
        <p className="muted">Steer is unavailable for messages with attachments.</p>
      )}
      {queued && hasReferences && (
        <p className="muted">
          Design references require fresh project context and cannot use Steer.
        </p>
      )}
      {!queued && (
        <p className="muted" role="status">
          No longer queued
        </p>
      )}
      {text && (
        <div
          className="agent-queue-preview-text"
          role="region"
          aria-label="Queued message text"
          tabIndex={0}
          data-autofocus
        >
          {text}
        </div>
      )}
      {annotations.length + files.length > 0 && (
        <AnnotationAttachments annotations={annotations} files={files} />
      )}
    </Dialog>
  );
}
