'use client';
import { useLayoutEffect, useRef, useState } from 'react';
import { FileText, Clock3, Trash2, MessageSquareText } from 'lucide-react';
import { guardButtonActivation } from '../button-activation';
import type { AgentFile } from '@/lib/agent/files';
import type { AgentAnnotation } from '@/lib/agent/annotations';
import Dialog from '../Dialog';
import AgentAnnotationDialog, { AnnotationPreview } from './AgentAnnotationDialog';

export default function AnnotationAttachments({
  annotations,
  files = [],
  onFilesChange,
  readingFiles,
  onChange,
  basis,
  layoutBasis,
  onFocusInput,
}: {
  annotations: AgentAnnotation[];
  files?: AgentFile[];
  onFilesChange?: (files: AgentFile[]) => void;
  readingFiles?: boolean;
  onChange?: (next: AgentAnnotation[]) => void;
  basis?: string;
  layoutBasis?: string;
  onFocusInput?: () => void;
}) {
  const [openedFile, setOpenedFile] = useState<AgentFile | null>(null);
  const [opened, setOpened] = useState<string | null>(null);
  const tray = useRef<HTMLDivElement>(null);
  const focusAfterRemove = useRef<number | null>(null);
  function removing(index: number) {
    if (annotations.length + files.length === 1) onFocusInput?.();
    else focusAfterRemove.current = index;
  }
  useLayoutEffect(() => {
    const index = focusAfterRemove.current;
    if (index === null) return;
    focusAfterRemove.current = null;
    const container = tray.current;
    if (!container?.getClientRects().length) return;
    const buttons = container.querySelectorAll<HTMLButtonElement>('.annotation-attachment-remove');
    const button = buttons[Math.min(index, buttons.length - 1)];
    if (
      !button?.getClientRects().length ||
      (document.activeElement !== document.body && document.activeElement !== button)
    )
      return;
    button.focus({ preventScroll: true });
    const bounds = container.getBoundingClientRect();
    const row = button.getBoundingClientRect();
    if (row.top < bounds.top) container.scrollTop += row.top - bounds.top;
    else if (row.bottom > bounds.bottom) container.scrollTop += row.bottom - bounds.bottom;
  }, [annotations, files]);
  const selected = annotations.find((a) => a.id === opened);
  return (
    <div
      ref={tray}
      className={`annotation-attachments${onChange ? ' annotation-attachments-pending' : ''}`}
      aria-label={
        files.length
          ? onChange
            ? 'Pending attachments'
            : 'Message attachments'
          : onChange
            ? 'Pending annotations'
            : 'Message annotations'
      }
      onKeyDown={(event) => {
        if (
          (event.nativeEvent.isComposing || event.keyCode === 229) &&
          event.target instanceof Element &&
          event.currentTarget.contains(event.target) &&
          event.target.closest('button')
        )
          event.preventDefault();
      }}
    >
      {annotations.map((annotation, index) => {
        const name =
          annotation.elements.map((element) => element.label).join(', ') ||
          (annotation.markup?.kind === 'freehand' ? 'Drawing' : 'Area');
        const stale = annotation.target
          ? layoutBasis && annotation.basis !== layoutBasis
          : basis && annotation.basis !== basis;
        return (
          <div className="annotation-attachment" key={annotation.id}>
            <button
              type="button"
              className="annotation-attachment-preview"
              aria-label={`Preview annotation ${index + 1}`}
              aria-description={`${name}. ${annotation.comment}${stale ? ' Captured before latest edits.' : ''}`}
              onClick={() => setOpened(annotation.id)}
            >
              <img
                src={annotation.image.dataUrl}
                width={annotation.image.width}
                height={annotation.image.height}
                alt=""
              />
              {onChange ? (
                <span>
                  <strong>{annotation.comment || name}</strong>
                  {stale && (
                    <small
                      className="annotation-attachment-stale"
                      aria-description="Captured before latest edits"
                    >
                      <Clock3 size={12} aria-hidden="true" />
                      Earlier capture
                    </small>
                  )}
                </span>
              ) : (
                <span>
                  <strong>
                    <MessageSquareText size={13} />
                    {index + 1}.{' '}
                    {annotation.target === 'object'
                      ? 'Assembly · '
                      : annotation.target === 'layout'
                        ? 'Layout · '
                        : ''}
                    {name}
                  </strong>
                  <span>{annotation.comment}</span>
                  {stale && <small>Captured before latest edits</small>}
                </span>
              )}
            </button>
            {onChange && (
              <button
                type="button"
                className="icon-button annotation-attachment-remove"
                aria-label={`Remove annotation ${index + 1}`}
                title="Remove"
                aria-description="Remove annotation"
                onClick={(event) => {
                  if (event.currentTarget === document.activeElement) {
                    removing(index);
                  }
                  onChange(annotations.filter((a) => a.id !== annotation.id));
                }}
              >
                <Trash2 size={15} aria-hidden="true" />
              </button>
            )}
          </div>
        );
      })}
      {files.map((file, index) => {
        const detail =
          file.kind === 'image'
            ? file.image.width + ' × ' + file.image.height + ' px'
            : (file.kind === 'pdf-text' ? 'PDF text only · ' : '') +
              file.text.length.toLocaleString() +
              (file.text.length === 1 ? ' character' : ' characters');
        return (
          <div key={index} className="annotation-attachment agent-file-row">
            <button
              type="button"
              className="annotation-attachment-preview"
              aria-label={'Preview ' + file.name}
              aria-description={detail}
              onKeyDown={guardButtonActivation}
              onKeyUp={guardButtonActivation}
              onClick={() => setOpenedFile(file)}
            >
              {file.kind === 'image' ? (
                <img src={file.image.dataUrl} alt="" />
              ) : (
                <FileText size={22} aria-hidden="true" />
              )}
              <span>
                <strong>{file.name}</strong>
                <small>{detail}</small>
              </span>
            </button>
            {onFilesChange && (
              <button
                type="button"
                className="icon-button annotation-attachment-remove"
                aria-label={'Remove ' + file.name}
                title="Remove file"
                disabled={readingFiles}
                onKeyDown={guardButtonActivation}
                onKeyUp={guardButtonActivation}
                onClick={(event) => {
                  if (event.currentTarget === document.activeElement) {
                    removing(annotations.length + index);
                  }
                  onFilesChange(files.filter((_, i) => i !== index));
                }}
              >
                <Trash2 size={15} aria-hidden="true" />
              </button>
            )}
          </div>
        );
      })}
      {openedFile && files.includes(openedFile) && (
        <Dialog
          title="File preview"
          compact
          wide
          className="agent-file-dialog"
          onClose={() => setOpenedFile(null)}
        >
          <p className="agent-file-name">{openedFile.name}</p>
          {openedFile.kind === 'pdf-text' && (
            <p className="muted">
              Extracted text only. Attach screenshots to include diagrams or scanned pages.
            </p>
          )}
          {openedFile.kind === 'image' ? (
            <img src={openedFile.image.dataUrl} alt={openedFile.name} />
          ) : (
            <pre tabIndex={0} role="region" aria-label="File contents">
              {openedFile.text}
            </pre>
          )}
          {onFilesChange && (
            <p className="muted">
              Stored with this conversation. Sent to the Agent when you send the message.
            </p>
          )}
        </Dialog>
      )}
      {selected &&
        (onChange ? (
          <AgentAnnotationDialog
            key={selected.id}
            annotation={selected}
            editing
            onClose={() => setOpened(null)}
            onSave={(next) => {
              onChange(annotations.map((a) => (a.id === next.id ? next : a)));
              setOpened(null);
            }}
          />
        ) : (
          <Dialog title="Annotation" onClose={() => setOpened(null)}>
            <AnnotationPreview annotation={selected} />
            <p className="annotation-comment">{selected.comment}</p>
          </Dialog>
        ))}
    </div>
  );
}
