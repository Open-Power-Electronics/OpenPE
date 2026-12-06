'use client';
import type { AgentAnnotation } from '@/lib/agent-annotations';
import Dialog from './Dialog';
import FooterAction from './FooterAction';
import AnnotationAttachments from './AnnotationAttachments';

export default function AgentQueuedMessagePreview({
  text,
  annotations,
  queued,
  onClose,
}: {
  text: string;
  annotations: AgentAnnotation[];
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
      {annotations.length > 0 && <AnnotationAttachments annotations={annotations} />}
    </Dialog>
  );
}
