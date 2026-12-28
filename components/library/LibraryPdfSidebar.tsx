'use client';

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ImageOff, ListTree, PanelsTopLeft } from 'lucide-react';
import {
  readCatalogPdfOutline,
  readLibraryDatasheet,
  type CatalogPdf,
  type DatasheetPage,
  type PdfOutlineEntry,
} from '@/lib/library/references';
import LoadingSignal from '../LoadingSignal';

export type PdfSidebarMode = 'pages' | 'outline';
const tabs = [
  ['pages', 'Page thumbnails', PanelsTopLeft],
  ['outline', 'Document outline', ListTree],
] as const;
const thumbnailRow = 116;
const thumbnailCacheLimit = 20;

export function pdfImageSource(image: DatasheetPage['image']) {
  return `data:${image.mimeType};base64,${image.data}`;
}

function Thumbnails({
  document,
  count,
  current,
  rasterPages,
  onJump,
  busy,
}: {
  document: CatalogPdf;
  count: number;
  current: number;
  rasterPages: readonly DatasheetPage[];
  onJump: (page: number) => void;
  busy: boolean;
}) {
  const list = useRef<HTMLDivElement>(null);
  const [window, setWindow] = useState({ start: current, end: current });
  const [cache, setCache] = useState<DatasheetPage[]>([]);
  const [failed, setFailed] = useState(() => new Set<number>());
  const visible = Array.from(
    { length: window.end - window.start + 1 },
    (_, index) => window.start + index,
  );
  const imageForPage = (page: number) =>
    cache.find((thumbnail) => thumbnail.page === page) ??
    rasterPages.find((raster) => raster.page === page);
  const needsImage = (page: number) => !failed.has(page) && !imageForPage(page);
  const pending =
    visible.includes(current) && needsImage(current) ? current : visible.find(needsImage);
  function measure(node: HTMLDivElement) {
    const start = Math.max(1, Math.floor(node.scrollTop / thumbnailRow));
    const end = Math.min(
      count,
      start + thumbnailCacheLimit - 1,
      Math.ceil((node.scrollTop + node.clientHeight) / thumbnailRow) + 1,
    );
    setWindow((previous) =>
      previous.start === start && previous.end === end ? previous : { start, end },
    );
  }
  useLayoutEffect(() => {
    const node = list.current!;
    const position = (current - 1) * thumbnailRow;
    if (position < node.scrollTop || position + thumbnailRow > node.scrollTop + node.clientHeight)
      node.scrollTop = position - (node.clientHeight - thumbnailRow) / 2;
    const observer = new ResizeObserver(() => measure(node));
    observer.observe(node);
    measure(node);
    return () => observer.disconnect();
  }, [current, count]);
  useEffect(() => {
    if (busy || pending === undefined) return;
    const control = new AbortController();
    let retry: ReturnType<typeof setTimeout> | undefined;
    const fail = () => {
      if (!control.signal.aborted) setFailed((previous) => new Set(previous).add(pending));
    };
    const load = (allowRetry: boolean) => {
      void readLibraryDatasheet(
        { ...document, page: pending, operation: 'thumbnail' },
        control.signal,
      ).then(
        (thumbnail) => {
          if (control.signal.aborted) return;
          if (!thumbnail) fail();
          else setCache((previous) => [thumbnail, ...previous].slice(0, thumbnailCacheLimit));
        },
        () => {
          if (control.signal.aborted) return;
          if (allowRetry) retry = setTimeout(() => load(false), 250);
          else fail();
        },
      );
    };
    load(true);
    return () => {
      control.abort();
      clearTimeout(retry);
    };
  }, [busy, document, pending]);
  return (
    <div
      className="library-pdf-sidebar-scroll"
      ref={list}
      onScroll={(event) => measure(event.currentTarget)}
    >
      <div className="library-pdf-thumbnails" style={{ height: thumbnailRow * count }}>
        {visible.map((page) => {
          const thumbnail = imageForPage(page);
          return (
            <button
              type="button"
              className="library-pdf-thumbnail"
              key={page}
              style={{ top: (page - 1) * thumbnailRow, height: thumbnailRow }}
              aria-current={page === current ? 'page' : undefined}
              aria-label={`Go to page ${page}`}
              title={
                !thumbnail && failed.has(page)
                  ? 'Thumbnail unavailable. Open the page to preview it.'
                  : undefined
              }
              onClick={() => onJump(page)}
            >
              <span className="library-pdf-thumbnail-image">
                {thumbnail ? (
                  <img src={pdfImageSource(thumbnail.image)} alt="" draggable={false} />
                ) : failed.has(page) ? (
                  <ImageOff size={16} aria-hidden="true" />
                ) : null}
              </span>
              <span>{page}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

export default function LibraryPdfSidebar({
  document,
  mode,
  count,
  current,
  rasterPages,
  onMode,
  onJump,
  allowed,
  busy,
  readingPage,
}: {
  document: CatalogPdf;
  mode: PdfSidebarMode;
  count: number;
  current: number;
  rasterPages: readonly DatasheetPage[];
  onMode: (mode: PdfSidebarMode) => void;
  onJump: (page: number) => void;
  allowed: () => boolean;
  busy: boolean;
  readingPage: boolean;
}) {
  const [outline, setOutline] = useState<PdfOutlineEntry[]>();
  const [outlineError, setOutlineError] = useState(false);
  const composing = useRef(false);
  useEffect(() => {
    if (busy || mode !== 'outline' || outline || outlineError) return;
    const control = new AbortController();
    void readCatalogPdfOutline(document, control.signal).then(
      (entries) => {
        if (!control.signal.aborted) setOutline(entries);
      },
      () => {
        if (!control.signal.aborted) setOutlineError(true);
      },
    );
    return () => control.abort();
  }, [busy, document, mode, outline, outlineError]);
  return (
    <aside
      className="library-pdf-sidebar"
      aria-label="PDF navigation"
      onCompositionStart={() => {
        composing.current = true;
      }}
      onCompositionEnd={() => {
        composing.current = false;
      }}
      onKeyDownCapture={(event) => {
        if (
          (!allowed() ||
            composing.current ||
            event.nativeEvent.isComposing ||
            event.keyCode === 229) &&
          (event.key === 'Enter' || event.key === ' ')
        )
          event.preventDefault();
      }}
    >
      <div className="library-pdf-sidebar-tabs" role="group" aria-label="PDF sidebar view">
        {tabs.map(([value, label, Icon]) => (
          <button
            type="button"
            className="icon-button"
            key={value}
            aria-label={label}
            title={label}
            aria-pressed={mode === value}
            onClick={() => {
              if (!composing.current) onMode(value);
            }}
          >
            <Icon size={16} aria-hidden="true" />
          </button>
        ))}
      </div>
      {mode === 'pages' && (
        <Thumbnails
          document={document}
          count={count}
          current={current}
          rasterPages={rasterPages}
          onJump={onJump}
          busy={busy || readingPage}
        />
      )}
      {mode === 'outline' && (
        <div className="library-pdf-sidebar-scroll">
          {outline?.map(({ title, page, depth }, index) => (
            <button
              type="button"
              className="library-pdf-navigation-row"
              key={index}
              style={{ paddingInlineStart: 8 + Math.min(depth, 4) * 10 }}
              title={title}
              onClick={() => onJump(page)}
            >
              {title}
            </button>
          ))}
          {outlineError ? (
            <button
              className="dialog-button secondary"
              type="button"
              onClick={() => allowed() && setOutlineError(false)}
            >
              Retry outline
            </button>
          ) : (
            !outline?.length && (
              <p role="status">
                {outline ? (
                  'No document outline.'
                ) : (
                  <>
                    <LoadingSignal /> Loading outline…
                  </>
                )}
              </p>
            )
          )}
        </div>
      )}
    </aside>
  );
}
