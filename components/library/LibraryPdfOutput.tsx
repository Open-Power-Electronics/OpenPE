'use client';

import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { downloadBytes } from '@/lib/download';
import {
  downloadCatalogPdf,
  readLibraryDatasheet,
  type CatalogPdf,
  type DatasheetPage,
} from '@/lib/library/references';
import Dialog from '../Dialog';
import FooterAction from '../FooterAction';
import LoadingSignal from '../LoadingSignal';
import { pdfImageSource } from './LibraryPdfSidebar';

type OutputTask = { type: 'download' } | { type: 'print'; first: number; last: number };

export function useLibraryPdfOutput(document: CatalogPdf, name: string, active: boolean) {
  const [task, setTask] = useState<OutputTask>();
  const [printPages, setPrintPages] = useState<DatasheetPage[]>();
  const [error, setError] = useState('');
  const [progress, setProgress] = useState(0);

  useEffect(() => {
    if (!active) {
      setTask(undefined);
      setPrintPages(undefined);
    }
  }, [active]);

  useEffect(() => {
    if (!active || !task) return;
    const control = new AbortController();
    void (async () => {
      try {
        if (task.type === 'download') {
          const bytes = await downloadCatalogPdf(document, control.signal);
          control.signal.throwIfAborted();
          const filename = name
            .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_')
            .slice(0, 100)
            .trim();
          downloadBytes(
            bytes,
            `${filename.replace(/\.pdf$/i, '') || 'Datasheet'}.pdf`,
            'application/pdf',
          );
          setTask(undefined);
          return;
        }
        const pages: DatasheetPage[] = [];
        let pixels = 0;
        let encodedBytes = 0;
        for (let page = task.first; page <= task.last; page++) {
          const result = await readLibraryDatasheet({ ...document, page }, control.signal);
          control.signal.throwIfAborted();
          if (!result) throw new Error('The PDF is unavailable.');
          pixels += result.image.width * result.image.height;
          encodedBytes += result.image.data.length;
          if (pixels > 32_000_000 || encodedBytes > 64 * 1024 * 1024)
            throw new Error('This print range is too large. Choose fewer pages.');
          pages.push(result);
          setProgress(pages.length);
        }
        setPrintPages(pages);
      } catch (reason) {
        if (!control.signal.aborted) {
          setError(reason instanceof Error ? reason.message : 'PDF output failed.');
          setTask(undefined);
        }
      }
    })();
    return () => control.abort();
  }, [active, document, name, task]);

  function finish(message = '') {
    setError(message);
    setPrintPages(undefined);
    setTask(undefined);
  }
  return {
    task,
    error,
    progress,
    printPages,
    finish,
    start(next: OutputTask) {
      setError('');
      setProgress(0);
      setTask(next);
    },
  };
}

export function PdfPrintDialog({
  count,
  current,
  output,
  onClose,
  allowed,
}: {
  count: number;
  current: number;
  output: ReturnType<typeof useLibraryPdfOutput>;
  onClose: () => void;
  allowed: () => boolean;
}) {
  const [first, setFirst] = useState('1');
  const [last, setLast] = useState(String(count));
  const composing = useRef(false);
  const start = Number(first);
  const end = Number(last);
  const valid =
    /^[0-9]+$/.test(first) && /^[0-9]+$/.test(last) && start >= 1 && end <= count && start <= end;
  const printing = output.task?.type === 'print';
  return (
    <Dialog
      title="Print PDF"
      compact
      onClose={onClose}
      footer={
        <>
          <FooterAction label="Cancel" variant="secondary" onClick={onClose} />
          <FooterAction
            label="Print"
            busy={printing}
            disabled={!valid || printing}
            onClick={() => {
              if (allowed() && !composing.current)
                output.start({ type: 'print', first: start, last: end });
            }}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing || event.keyCode === 229) event.preventDefault();
            }}
          />
        </>
      }
    >
      <div
        className="library-pdf-print-options"
        onCompositionStart={() => {
          composing.current = true;
        }}
        onCompositionEnd={() => {
          composing.current = false;
        }}
      >
        <label>
          First page
          <input
            inputMode="numeric"
            maxLength={5}
            value={first}
            disabled={printing}
            onChange={(event) => setFirst(event.target.value)}
          />
        </label>
        <label>
          Last page
          <input
            inputMode="numeric"
            maxLength={5}
            value={last}
            disabled={printing}
            onChange={(event) => setLast(event.target.value)}
          />
        </label>
        <button
          type="button"
          className="dialog-button secondary"
          disabled={printing}
          onClick={() => {
            if (allowed() && !composing.current) {
              setFirst(String(current));
              setLast(String(current));
            }
          }}
        >
          Current page
        </button>
        {printing && (
          <p className="library-pdf-output-status" role="status">
            <LoadingSignal />
            <span>Preparing {output.progress} of {end - start + 1} pages…</span>
          </p>
        )}
        {output.error && (
          <p role="alert" className="dialog-error">
            {output.error}
          </p>
        )}
      </div>
    </Dialog>
  );
}

export function PdfPrintDocument({
  pages,
  onFinish,
}: {
  pages: DatasheetPage[];
  onFinish: (message?: string) => void;
}) {
  const root = useRef<HTMLDivElement>(null);
  const finish = useRef(onFinish);
  finish.current = onFinish;
  useEffect(() => {
    let active = true;
    const close = () => finish.current();
    window.addEventListener('afterprint', close, { once: true });
    void Promise.all(Array.from(root.current!.querySelectorAll('img'), (image) => image.decode()))
      .then(() => {
        if (active) window.print();
      })
      .catch(() => {
        if (active) finish.current('Could not print the PDF.');
      });
    return () => {
      active = false;
      window.removeEventListener('afterprint', close);
    };
  }, [pages]);
  return createPortal(
    <div className="library-pdf-print-document" ref={root} aria-hidden="true" data-agent-private>
      {pages.map(({ page, image }) => (
        <div key={page}>
          <img src={pdfImageSource(image)} alt="" />
        </div>
      ))}
    </div>,
    document.body,
  );
}
