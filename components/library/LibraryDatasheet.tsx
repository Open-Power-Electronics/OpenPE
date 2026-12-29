'use client';

import {
  useEffect,
  useEffectEvent,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type RefObject,
} from 'react';
import { createPortal } from 'react-dom';
import {
  ChevronDown,
  ChevronUp,
  Download,
  Maximize,
  Minimize,
  Printer,
  RotateCw,
  Search,
  X,
} from 'lucide-react';
import {
  readLibraryDatasheet,
  searchCatalogPdf,
  type CatalogPdf,
  type DatasheetPage,
  type PdfTextMatch,
} from '@/lib/library/references';
import type { LibraryDatasheetSource } from '@/lib/library/catalog';
import LibraryPdfSidebar, {
  pdfImageSource,
  type PdfSidebarMode,
} from './LibraryPdfSidebar';
import { PdfPrintDialog, PdfPrintDocument, useLibraryPdfOutput } from './LibraryPdfOutput';
import { isPanelFindShortcut } from '../panel-find';
import InspectorResize, { type InspectorSize } from '../InspectorResize';
import LoadingSignal from '../LoadingSignal';
import { SidebarIcon } from '../SidebarToggle';
import { guardButtonActivation } from '../button-activation';
import WorkspaceLoading from '../WorkspaceLoading';
import type { LoadingProgress } from '@/lib/loading-progress';

const inset = 8;
const pageGap = 12;
const rasterPageLimit = 8;
const searchLimit = 512;
const maxScrollHeight = 16_000_000;
const zoomSteps = [25, 33, 50, 67, 75, 100, 125, 150, 200, 300, 400];
type PdfZoom = number | 'fit-width';
type LibraryKind = 'symbols' | 'footprints';
type PageSize = { width: number; height: number };
type ReadingPosition = { page: number; x: number; y: number };
type PageRange = { start: number; current: number; end: number };
type PageSlot = PageSize & { page: number; top: number; bottom: number; scale: number };
type Rotation = 0 | 90 | 180 | 270;

function useLibraryPdfSearch(document: CatalogPdf, active: boolean) {
  const [search, setSearch] = useState({
    query: '',
    matches: [] as PdfTextMatch[],
    nextPage: null as number | null,
    truncated: false,
    failed: false,
  });
  const { query, nextPage, failed } = search;
  useEffect(() => {
    if (!active || !query || nextPage === null || failed) return;
    const control = new AbortController();
    void searchCatalogPdf(document, query, nextPage, control.signal).then(
      (batch) => {
        if (control.signal.aborted) return;
        setSearch((previous) => {
          if (previous.query !== query || previous.nextPage !== nextPage) return previous;
          const matches = [...previous.matches, ...batch.matches];
          return {
            ...previous,
            matches: matches.slice(0, searchLimit),
            nextPage: matches.length >= searchLimit ? null : batch.nextPage,
            truncated:
              previous.truncated ||
              batch.truncated ||
              matches.length > searchLimit ||
              (matches.length === searchLimit && batch.nextPage !== null),
          };
        });
      },
      () => {
        if (!control.signal.aborted)
          setSearch((previous) =>
            previous.query === query && previous.nextPage === nextPage
              ? { ...previous, failed: true }
              : previous,
          );
      },
    );
    return () => control.abort();
  }, [active, document, query, nextPage, failed]);
  return {
    ...search,
    submit(query: string) {
      setSearch({
        query: query.trim(),
        matches: [],
        nextPage: query.trim() ? 1 : null,
        truncated: false,
        failed: false,
      });
    },
    retry() {
      setSearch((previous) => ({ ...previous, failed: false }));
    },
  };
}

function rotateBox([x, y, width, height]: PdfTextMatch['boxes'][number], rotation: Rotation) {
  switch (rotation) {
    case 90:
      return [1 - y - height, x, height, width];
    case 180:
      return [1 - x - width, 1 - y - height, width, height];
    case 270:
      return [y, 1 - x - width, height, width];
    default:
      return [x, y, width, height];
  }
}

function usePdfDocument(
  id: string,
  kind: LibraryKind,
  source: LibraryDatasheetSource,
  active: boolean,
  onUnavailable: (id: string) => void,
) {
  const [range, setRange] = useState<PageRange>({ start: 1, current: 1, end: 1 });
  const [pdf, setPdf] = useState<{
    count: number;
    pages: DatasheetPage[];
    sizes: Record<number, PageSize>;
  }>({ count: 0, pages: [], sizes: {} });
  const { count, pages, sizes } = pdf;
  const [failedPages, setFailedPages] = useState(() => new Set<number>());
  const [transfer, setTransfer] = useState<{ page: number; progress: LoadingProgress }>();
  const needed = Array.from(
    { length: range.end - range.current + 1 },
    (_, index) => range.current + index,
  );
  if (range.start < range.current) needed.push(range.start);
  const pending = needed.find(
    (page) => !failedPages.has(page) && !pages.some((cached) => cached.page === page),
  );

  useEffect(() => {
    setTransfer(undefined);
    if (!active || pending === undefined) return;
    const control = new AbortController();
    void (async () => {
      try {
        const value = await readLibraryDatasheet(
          { id, kind, source, page: pending },
          control.signal,
          (progress) => setTransfer(progress && { page: pending, progress }),
        );
        if (control.signal.aborted) return;
        if (value === null) {
          onUnavailable(id);
          return;
        }
        if (count && value.pageCount !== count) throw new Error('The PDF page count changed.');
        const { width, height } = value.image;
        setPdf((previous) => ({
          count: value.pageCount,
          pages: [value, ...previous.pages].slice(0, rasterPageLimit),
          sizes:
            previous.sizes[pending]?.width === width && previous.sizes[pending]?.height === height
              ? previous.sizes
              : { ...previous.sizes, [pending]: { width, height } },
        }));
      } catch {
        if (!control.signal.aborted) setFailedPages((previous) => new Set(previous).add(pending));
      }
    })();
    return () => control.abort();
  }, [active, id, kind, source, count, pending, onUnavailable]);

  function retry(page: number) {
    setFailedPages((previous) => {
      const next = new Set(previous);
      next.delete(page);
      return next;
    });
  }

  return {
    count,
    pages,
    sizes,
    failedPages,
    range,
    setRange,
    retry,
    loadingPage: pending !== undefined,
    transfer: transfer?.page === pending ? transfer : undefined,
  };
}

export default function LibraryDatasheet({
  id,
  kind,
  name,
  active,
  expanded,
  expandedBody,
  expandedFooter,
  onExpandedChange,
  canOperate,
  source,
  onUnavailable,
}: {
  id: string;
  kind: LibraryKind;
  name: string;
  active: boolean;
  expanded: boolean;
  expandedBody: HTMLDivElement | null;
  expandedFooter: HTMLDivElement | null;
  onExpandedChange: (expanded: boolean) => void;
  canOperate: () => boolean;
  source: LibraryDatasheetSource;
  onUnavailable: (id: string) => void;
}) {
  const inline = useRef<HTMLDivElement>(null);
  const expandButton = useRef<HTMLButtonElement>(null);
  const exitButton = useRef<HTMLButtonElement>(null);
  const restoreExpandFocus = useRef(false);
  const [zoom, setZoom] = useState<PdfZoom>('fit-width');
  const [fitScale, setFitScale] = useState(100);
  const [rotation, setRotation] = useState<Rotation>(0);
  const [sidebarMode, setSidebarMode] = useState<PdfSidebarMode>('pages');
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [sidebarSize, setSidebarSize] = useState<InspectorSize>({});
  const sidebarPane = useRef<HTMLDivElement>(null);
  const sidebarId = useId();
  const [pageDraft, setPageDraft] = useState<string>();
  const composingPage = useRef(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchFocus, setSearchFocus] = useState(0);
  const [searchDraft, setSearchDraft] = useState('');
  const searchInput = useRef<HTMLInputElement>(null);
  const searchOpener = useRef<HTMLElement | null>(null);
  const composingSearch = useRef(false);
  const [selection, setSelection] = useState<{ query: string; index: number }>();
  const [jump, setJump] = useState(0);
  const [printDialog, setPrintDialog] = useState(false);
  useEffect(() => {
    if (!active) {
      setPrintDialog(false);
      setSearchOpen(false);
      setPageDraft(undefined);
      composingPage.current = false;
      searchOpener.current = null;
    }
  }, [active]);
  const identity = useMemo(() => ({ id, kind, source }), [id, kind, source]);
  const output = useLibraryPdfOutput(identity, name, active);
  const search = useLibraryPdfSearch(identity, active && searchOpen && !output.task);
  const selectedMatch = selection?.query === search.query ? selection.index : -1;
  const position = useRef<ReadingPosition>({ page: 1, x: 0.5, y: 0 });
  const { count, pages, sizes, failedPages, range, setRange, retry, loadingPage, transfer } = usePdfDocument(
    id,
    kind,
    source,
    active && !output.task,
    onUnavailable,
  );
  useEffect(() => {
    if (active && count && searchOpen) {
      searchInput.current?.focus({ preventScroll: true });
      searchInput.current?.select();
    } else composingSearch.current = false;
  }, [active, count, searchFocus, searchOpen]);
  useLayoutEffect(() => {
    if (!active) {
      restoreExpandFocus.current = false;
      return;
    }
    if (expanded) {
      if (!expandedBody || !expandedFooter) return;
      restoreExpandFocus.current = true;
      const target =
        searchInput.current ??
        expandedBody.querySelector<HTMLElement>('[data-autofocus]') ??
        exitButton.current;
      target?.focus({ preventScroll: true });
    } else if (restoreExpandFocus.current) {
      restoreExpandFocus.current = false;
      (searchInput.current ?? expandButton.current)?.focus({ preventScroll: true });
    }
  }, [active, expanded, expandedBody, expandedFooter]);
  const percent = zoom === 'fit-width' ? fitScale : zoom;
  const pageText = pageDraft ?? String(range.current);
  const requestedPage = /^[0-9]+$/.test(pageText.trim()) ? Number(pageText) : NaN;
  const validPage = Number.isSafeInteger(requestedPage) && requestedPage >= 1 && requestedPage <= count;

  function allowed(event?: KeyboardEvent) {
    return (
      canOperate() &&
      !composingPage.current &&
      !composingSearch.current &&
      (!event || (!event.nativeEvent.isComposing && event.keyCode !== 229))
    );
  }

  function stepZoom(direction: -1 | 1) {
    if (!allowed() || !count) return;
    const choices = direction > 0 ? zoomSteps : [...zoomSteps].reverse();
    const next = choices.find((step) => direction * (step - percent) > 0.5);
    if (next !== undefined) setZoom(next);
  }

  function showSearch() {
    if (!searchOpen && document.activeElement instanceof HTMLElement)
      searchOpener.current = document.activeElement;
    setSearchOpen(true);
    setSearchFocus((previous) => previous + 1);
  }

  function closeSearch() {
    if (!allowed()) return;
    setSearchOpen(false);
    const opener = searchOpener.current;
    searchOpener.current = null;
    opener?.focus({ preventScroll: true });
    if (document.activeElement !== opener)
      (expanded ? expandedBody : inline.current)
        ?.querySelector<HTMLElement>('.library-pdf-viewport')
        ?.focus({ preventScroll: true });
  }

  const findShortcut = useEffectEvent((event: globalThis.KeyboardEvent) => {
    if (!isPanelFindShortcut(event) || !allowed() || printDialog) return;
    event.preventDefault();
    event.stopPropagation();
    if (!event.repeat) showSearch();
  });
  useEffect(() => {
    if (!active || !count) return;
    const dialog = inline.current?.closest('dialog');
    dialog?.addEventListener('keydown', findShortcut, true);
    return () => dialog?.removeEventListener('keydown', findShortcut, true);
  }, [active, count]);

  function jumpTo(page: number, y = 0) {
    if (!allowed() || page < 1 || page > count) return;
    position.current = { page, x: 0.5, y };
    setJump((previous) => previous + 1);
  }

  function pageKeys(event: KeyboardEvent<HTMLInputElement>) {
    const accept = event.key === 'Enter';
    const cancel = event.key === 'Escape' && (pageDraft !== undefined || !allowed(event));
    if (!accept && !cancel) return;
    event.preventDefault();
    event.stopPropagation();
    if (!allowed(event) || event.repeat) return;
    if (cancel || validPage) setPageDraft(undefined);
    if (accept && validPage) jumpTo(requestedPage);
  }

  function selectMatch(index: number) {
    if (!allowed()) return;
    const match = search.matches[index];
    if (!match) return;
    setSelection({ query: search.query, index });
    const box = match.boxes[0];
    jumpTo(match.page, box ? Math.max(0, rotateBox(box, rotation)[1] - 0.06) : 0);
  }

  function moveMatch(direction: -1 | 1) {
    const length = search.matches.length;
    if (length)
      selectMatch(
        selectedMatch < 0 && direction < 0
          ? length - 1
          : (selectedMatch + direction + length) % length,
      );
  }

  const revealFirstMatch = useEffectEvent(() => selectMatch(0));
  useEffect(() => {
    if (searchOpen && selectedMatch < 0 && search.matches.length) revealFirstMatch();
  }, [searchOpen, selectedMatch, search.matches.length]);

  function findKeys(event: KeyboardEvent<HTMLDivElement>) {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const fromInput = event.target === searchInput.current;
    if (event.key === 'Escape' || event.key === 'F3' || (fromInput && event.key === 'Enter')) {
      event.preventDefault();
      event.stopPropagation();
      if (!allowed(event) || event.repeat) return;
      if (event.key === 'Escape') closeSearch();
      else if (fromInput && event.key === 'Enter' && searchDraft.trim() !== search.query) {
        setSelection(undefined);
        search.submit(searchDraft);
      } else if (event.key === 'Enter' && search.failed) search.retry();
      else moveMatch(event.shiftKey ? -1 : 1);
    }
  }

  function rotate() {
    if (!allowed()) return;
    const { x, y } = position.current;
    position.current = { ...position.current, x: 1 - y, y: x };
    setRotation((angle) => ((angle + 90) % 360) as Rotation);
  }

  function wheelZoom(scale: number, delta: number) {
    if (!allowed()) return false;
    const next = Math.max(25, Math.min(400, Math.round(scale * 100 * Math.exp(-delta * 0.002))));
    if (next === zoom) return false;
    setZoom(next);
    return true;
  }

  function viewportKey(event: KeyboardEvent<HTMLDivElement>) {
    if (!allowed(event)) {
      event.preventDefault();
      return;
    }
    if (event.altKey || event.repeat) return;
    if ((event.ctrlKey || event.metaKey) && !['+', '=', '-', '0'].includes(event.key)) return;
    const viewport = event.currentTarget;
    switch (event.key) {
      case 'PageUp':
        viewport.scrollBy(0, -viewport.clientHeight);
        break;
      case 'PageDown':
        viewport.scrollBy(0, viewport.clientHeight);
        break;
      case 'Home':
        viewport.scrollTop = 0;
        break;
      case 'End':
        viewport.scrollTop = viewport.scrollHeight;
        break;
      case '+':
      case '=':
        stepZoom(1);
        break;
      case '-':
        stepZoom(-1);
        break;
      case '0':
        setZoom('fit-width');
        break;
      default:
        return;
    }
    event.preventDefault();
    event.stopPropagation();
  }
  function readerKeys(event: KeyboardEvent<HTMLDivElement>) {
    if (!allowed(event)) {
      if (event.target instanceof HTMLButtonElement) event.preventDefault();
      return;
    }
    if (!count || event.repeat || event.altKey || !(event.ctrlKey || event.metaKey)) return;
    switch (event.key.toLowerCase()) {
      case 'p':
        if (!output.task) setPrintDialog(true);
        break;
      case 's':
        if (!output.task && !printDialog) output.start({ type: 'download' });
        break;
      default:
        return;
    }
    event.preventDefault();
    event.stopPropagation();
  }

  const toolbar = (
    <div className="library-pdf-toolbar" data-agent-private onKeyDownCapture={readerKeys}>
      {count > 0 && (
        <>
          <div className="library-pdf-controls" role="group" aria-label="PDF navigation controls">
            <button
              type="button"
              className="icon-button sidebar-toggle"
              aria-label="Toggle PDF sidebar"
              title="Toggle sidebar"
              aria-controls={sidebarId}
              aria-pressed={sidebarOpen}
              onKeyDown={guardButtonActivation}
              onKeyUp={guardButtonActivation}
              onClick={(event) => {
                if (!allowed()) return;
                if (sidebarOpen && sidebarPane.current?.contains(document.activeElement))
                  event.currentTarget.focus({ preventScroll: true });
                setSidebarOpen((open) => !open);
              }}
            >
              <SidebarIcon side="left" visible={sidebarOpen} size={16} />
            </button>
            <button
              type="button"
              className="icon-button"
              aria-label="Find in PDF"
              aria-keyshortcuts="Control+F Meta+F"
              title="Find in PDF"
              aria-expanded={searchOpen}
              onClick={() => allowed() && showSearch()}
            >
              <Search size={16} aria-hidden="true" />
            </button>
          </div>
          <span className="library-pdf-page-position">
            <input
              type="text"
              inputMode="numeric"
              aria-label="Page number"
              aria-description={`Pages 1 to ${count}. Press Enter to go to the entered page.`}
              aria-invalid={validPage ? undefined : true}
              title={`Page number (1–${count})`}
              style={{ inlineSize: `calc(${String(count).length}ch + 2 * var(--space-2))` }}
              value={pageText}
              onChange={(event) => setPageDraft(event.target.value)}
              onFocus={(event) => event.currentTarget.select()}
              onBlur={() => {
                composingPage.current = false;
                setPageDraft(undefined);
              }}
              onCompositionStart={() => {
                composingPage.current = true;
              }}
              onCompositionEnd={() => {
                composingPage.current = false;
              }}
              onKeyDown={pageKeys}
            />
            <span aria-hidden="true">/ {count}</span>
          </span>
        </>
      )}
      <div
        className="library-pdf-controls library-pdf-actions"
        role="group"
        aria-label="PDF document actions"
      >
        {count > 0 && (
          <>
            <button
              type="button"
              className="icon-button"
              aria-label="Rotate clockwise"
              title="Rotate clockwise"
              onClick={rotate}
            >
              <RotateCw size={16} aria-hidden="true" />
            </button>
            <button
              type="button"
              className="icon-button"
              aria-label="Download PDF"
              title="Download PDF"
              aria-busy={output.task?.type === 'download'}
              disabled={!!output.task}
              onClick={() => allowed() && output.start({ type: 'download' })}
            >
              <Download size={16} aria-hidden="true" />
            </button>
            <button
              type="button"
              className="icon-button"
              aria-label="Print PDF"
              title="Print PDF"
              disabled={!!output.task}
              onClick={() => allowed() && setPrintDialog(true)}
            >
              <Printer size={16} aria-hidden="true" />
            </button>
          </>
        )}
        <button
          ref={expanded ? exitButton : expandButton}
          type="button"
          className="icon-button"
          aria-label={expanded ? 'Exit full screen' : 'Open PDF in window'}
          title={expanded ? 'Exit full screen' : 'Open in window'}
          onClick={() => {
            if (allowed()) onExpandedChange(!expanded);
          }}
        >
          {expanded ? (
            <Minimize size={16} aria-hidden="true" />
          ) : (
            <Maximize size={16} aria-hidden="true" />
          )}
        </button>
      </div>
    </div>
  );
  const retryPage = (page: number) => {
    if (allowed()) retry(page);
  };
  const surface =
    count > 0 ? (
      <div className="library-pdf-content" onKeyDownCapture={readerKeys}>
        <div
          ref={sidebarPane}
          id={sidebarId}
          className="library-pdf-sidebar-pane"
          data-open={sidebarOpen}
          inert={!sidebarOpen}
          aria-hidden={sidebarOpen ? undefined : true}
          style={
            sidebarSize.width === undefined
              ? undefined
              : ({ '--library-pdf-sidebar-preferred': `${sidebarSize.width}px` } as CSSProperties)
          }
        >
          <div className="library-pdf-sidebar-clip">
            <LibraryPdfSidebar
              document={identity}
              mode={sidebarMode}
              count={count}
              current={range.current}
              rasterPages={pages}
              onMode={(mode) => {
                if (allowed()) setSidebarMode(mode);
              }}
              onJump={jumpTo}
              allowed={allowed}
              busy={!sidebarOpen || !!output.task}
              readingPage={loadingPage}
            />
          </div>
          {sidebarOpen && (
            <InspectorResize
              target={sidebarPane}
              size={sidebarSize}
              onResize={setSidebarSize}
              label="PDF sidebar"
              minWidth={88}
              bounds={() => ({
                width: (sidebarPane.current?.parentElement?.clientWidth ?? 0) / 2,
                height: 0,
              })}
              horizontalAnchor="left"
              axes={['width']}
            />
          )}
        </div>
        <PdfDocumentViewport
          count={count}
          pages={pages}
          sizes={sizes}
          failedPages={failedPages}
          transfer={transfer}
          onRetry={retryPage}
          name={name}
          zoom={zoom}
          rotation={rotation}
          jump={jump}
          match={searchOpen ? search.matches[selectedMatch] : undefined}
          position={position}
          onWheelZoom={wheelZoom}
          onFitScale={setFitScale}
          onRangeChange={setRange}
          onKeyDown={viewportKey}
        />
        {output.task?.type === 'download' && (
          <div className="library-pdf-output-status" role="status">
            <LoadingSignal />
            <span>Downloading PDF…</span>
          </div>
        )}
        {searchOpen && (
          <div
            className="panel-find"
            data-panel-find="pdf"
            role="search"
            aria-label="Find in PDF"
            onKeyDown={findKeys}
          >
            <input
              ref={searchInput}
              type="search"
              aria-label="Search PDF text"
              placeholder="Find in PDF"
              maxLength={160}
              value={searchDraft}
              onChange={(event) => setSearchDraft(event.target.value)}
              onCompositionStart={() => {
                composingSearch.current = true;
              }}
              onCompositionEnd={() => {
                composingSearch.current = false;
              }}
              onBlur={() => {
                composingSearch.current = false;
              }}
            />
            {search.failed ? (
              <button
                type="button"
                aria-label="Retry search"
                title="Retry search"
                aria-description="Search interrupted"
                onClick={() => allowed() && search.retry()}
              >
                <RotateCw size={16} aria-hidden="true" />
              </button>
            ) : (
              <span role="status" aria-live="polite">
                {selectedMatch + 1}/{search.matches.length}
                {(search.truncated || search.nextPage !== null) && '+'}
              </span>
            )}
            <button
              type="button"
              aria-label="Previous match"
              title="Previous match"
              disabled={!search.matches.length}
              onPointerDown={(event) => event.preventDefault()}
              onClick={() => moveMatch(-1)}
            >
              <ChevronUp size={16} aria-hidden="true" />
            </button>
            <button
              type="button"
              aria-label="Next match"
              title="Next match"
              disabled={!search.matches.length}
              onPointerDown={(event) => event.preventDefault()}
              onClick={() => moveMatch(1)}
            >
              <ChevronDown size={16} aria-hidden="true" />
            </button>
            <button
              type="button"
              aria-label="Close find"
              title="Close find"
              onPointerDown={(event) => {
                if (!allowed()) event.preventDefault();
              }}
              onClick={closeSearch}
            >
              <X size={16} aria-hidden="true" />
            </button>
          </div>
        )}
      </div>
    ) : (
      <PdfPageStatus
        label="Loading PDF"
        progress={transfer?.progress}
        failed={failedPages.has(1)}
        onRetry={() => retryPage(1)}
      />
    );
  if (!active) return null;
  return (
    <>
      <div ref={inline} className="library-pdf-inline" data-agent-private>
        {!expanded && (
          <>
            {surface}
            {toolbar}
          </>
        )}
      </div>
      {expanded &&
        expandedBody &&
        createPortal(
          <div className="library-pdf-expanded" data-agent-private>
            {surface}
          </div>,
          expandedBody,
        )}
      {expanded && expandedFooter && createPortal(toolbar, expandedFooter)}
      {!printDialog && output.error && (
        <p className="dialog-error" role="alert" data-agent-private>
          {output.error}
        </p>
      )}
      {printDialog && (
        <PdfPrintDialog
          count={count}
          current={range.current}
          output={output}
          allowed={allowed}
          onClose={() => {
            output.finish();
            setPrintDialog(false);
          }}
        />
      )}
      {output.printPages && (
        <PdfPrintDocument
          pages={output.printPages}
          onFinish={(message) => {
            output.finish(message);
            if (!message) setPrintDialog(false);
          }}
        />
      )}
    </>
  );
}

function PdfPageStatus({
  label,
  progress,
  failed,
  onRetry,
}: {
  label: string;
  progress?: LoadingProgress;
  failed: boolean;
  onRetry: () => void;
}) {
  if (!failed)
    return <WorkspaceLoading panel label={label} progress={progress} detail={progress && 'Downloading PDF'} />;
  return (
    <div className="library-pdf-status">
      <p className="dialog-error" role="alert">
        Could not load the PDF.
      </p>
      <button type="button" className="dialog-button secondary" onClick={onRetry}>
        Retry
      </button>
    </div>
  );
}

function slotAt(slots: PageSlot[], offset: number) {
  const index = slots.findIndex((slot) => offset < slot.bottom);
  return index < 0 ? slots.length - 1 : index;
}

function PdfDocumentViewport({
  count,
  pages,
  sizes,
  failedPages,
  transfer,
  onRetry,
  name,
  zoom,
  rotation,
  jump,
  match,
  position,
  onWheelZoom,
  onFitScale,
  onRangeChange,
  onKeyDown,
}: {
  count: number;
  pages: DatasheetPage[];
  sizes: Record<number, PageSize>;
  failedPages: ReadonlySet<number>;
  transfer?: { page: number; progress: LoadingProgress };
  onRetry: (page: number) => void;
  name: string;
  zoom: PdfZoom;
  rotation: Rotation;
  jump: number;
  match?: PdfTextMatch;
  position: RefObject<ReadingPosition>;
  onWheelZoom: (scale: number, delta: number) => boolean;
  onFitScale: (percent: number) => void;
  onRangeChange: (range: PageRange) => void;
  onKeyDown: (event: KeyboardEvent<HTMLDivElement>) => void;
}) {
  const viewport = useRef<HTMLDivElement>(null);
  const wheelAnchor = useRef<{ position: ReadingPosition; offsetX: number; offsetY: number }>(
    undefined,
  );
  const quarterTurn = rotation === 90 || rotation === 270;
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [scrollTop, setScrollTop] = useState<number>();
  const layout = useMemo(() => {
    let top = inset;
    let widest = Math.max(1, size.width - 2 * inset);
    // Reserve room for very short pages so the viewport fits in the raster window.
    const minSlotHeight = size.height / (rasterPageLimit - 3);
    const slots = Array.from({ length: count }, (_, index) => {
      const page = index + 1;
      const dimensions = sizes[page] ?? sizes[1];
      const naturalWidth = quarterTurn ? dimensions.height : dimensions.width;
      const naturalHeight = quarterTurn ? dimensions.width : dimensions.height;
      const scale =
        zoom === 'fit-width' ? Math.max(1, size.width - 2 * inset) / naturalWidth : zoom / 100;
      const width = Math.max(1, naturalWidth * scale);
      const height = Math.max(1, naturalHeight * scale);
      const bottom = top + Math.max(minSlotHeight, height + pageGap);
      const slot = { page, top, bottom, width, height, scale };
      top = bottom;
      widest = Math.max(widest, width);
      return slot;
    });
    const last = slots[count - 1];
    // Let an entered page align to the top even when the last sheet is short.
    const height = last.top + Math.max(last.height + inset, size.height - inset);
    return { slots, width: widest + 2 * inset, height };
  }, [count, quarterTurn, size, sizes, zoom]);
  // Large documents can exceed Chromium's layout height. Map the scrollbar to
  // the full document while keeping the nearby sheets at their actual scale.
  const scrollHeight = Math.min(layout.height, maxScrollHeight);
  const scrollScale =
    layout.height > scrollHeight ? (layout.height - size.height) / (scrollHeight - size.height) : 1;
  const scrollOffset =
    scrollTop ?? (layout.slots[position.current.page - 1].top - inset) / scrollScale;
  const top = scrollOffset * scrollScale;
  // Allow for the browser rounding an aligned page's scroll offset to a pixel.
  const pageTopTolerance = scrollScale;
  const current = slotAt(layout.slots, top + inset + pageTopTolerance);
  const start = Math.max(0, current - 1);
  const end = Math.min(
    start + rasterPageLimit - 1,
    Math.max(current, slotAt(layout.slots, top + size.height * 1.35)),
  );
  const { scale } = layout.slots[current];

  useLayoutEffect(() => {
    const node = viewport.current!;
    const measure = () => {
      const { clientWidth: width, clientHeight: height } = node;
      if (width && height)
        setSize((old) => (old.width === width && old.height === height ? old : { width, height }));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  useLayoutEffect(() => {
    const node = viewport.current!;
    if (!size.width || !node.clientWidth) return;
    const anchor = wheelAnchor.current;
    wheelAnchor.current = undefined;
    const { page, x, y } = anchor?.position ?? position.current;
    const slot = layout.slots[page - 1];
    node.scrollTo(
      (layout.width - slot.width) / 2 + slot.width * x - (anchor?.offsetX ?? node.clientWidth / 2),
      (slot.top + slot.height * y - (anchor?.offsetY ?? inset)) / scrollScale,
    );
    setScrollTop(node.scrollTop);
  }, [jump, layout, position, scrollScale, size.width]);

  useEffect(() => {
    const node = viewport.current!;
    const zoomWithWheel = (event: WheelEvent) => {
      if (!(event.ctrlKey || event.metaKey)) return;
      event.preventDefault();
      event.stopPropagation();
      if (!event.deltaY) return;
      const frame = node.getBoundingClientRect();
      const offsetX = event.clientX - frame.left;
      const offsetY = event.clientY - frame.top;
      const documentY = node.scrollTop * scrollScale + offsetY;
      const slot = layout.slots[slotAt(layout.slots, documentY)];
      const left = (layout.width - slot.width) / 2;
      const unit =
        event.deltaMode === WheelEvent.DOM_DELTA_LINE
          ? 16
          : event.deltaMode === WheelEvent.DOM_DELTA_PAGE
            ? node.clientHeight
            : 1;
      if (onWheelZoom(slot.scale, event.deltaY * unit))
        wheelAnchor.current = {
          position: {
            page: slot.page,
            x: Math.max(0, Math.min(1, (node.scrollLeft + offsetX - left) / slot.width)),
            y: Math.max(0, Math.min(1, (documentY - slot.top) / slot.height)),
          },
          offsetX,
          offsetY,
        };
    };
    node.addEventListener('wheel', zoomWithWheel, { passive: false });
    return () => node.removeEventListener('wheel', zoomWithWheel);
  }, [layout, onWheelZoom, scrollScale]);

  useEffect(() => {
    if (!size.width) return;
    onRangeChange({ start: start + 1, current: current + 1, end: end + 1 });
    if (zoom === 'fit-width') onFitScale(scale * 100);
  }, [current, end, onFitScale, onRangeChange, scale, size.width, start, zoom]);

  return (
    <div
      className="library-pdf-viewport"
      ref={viewport}
      tabIndex={0}
      role="region"
      data-autofocus
      aria-label="PDF preview"
      onKeyDown={onKeyDown}
      onScroll={(event) => {
        if (!size.width) return;
        const node = event.currentTarget;
        const documentTop = node.scrollTop * scrollScale + inset;
        const slot = layout.slots[slotAt(layout.slots, documentTop + pageTopTolerance)];
        const left = (layout.width - slot.width) / 2;
        position.current = {
          page: slot.page,
          x: Math.max(0, Math.min(1, (node.scrollLeft + node.clientWidth / 2 - left) / slot.width)),
          y: Math.max(0, Math.min(1, (documentTop - slot.top) / slot.height)),
        };
        setScrollTop(node.scrollTop);
      }}
    >
      <div className="library-pdf-stack" style={{ width: layout.width, height: scrollHeight }}>
        {layout.slots.slice(start, end + 1).map(({ page, top: sheetTop, width, height }) => {
          const image = pages.find((candidate) => candidate.page === page)?.image;
          return (
            <div
              className="library-pdf-sheet"
              key={page}
              style={{ top: sheetTop + scrollOffset - top, width, height }}
            >
              {image ? (
                <img
                  src={pdfImageSource(image)}
                  style={{
                    width: quarterTurn ? height : width,
                    height: quarterTurn ? width : height,
                    transform: `translate(-50%, -50%) rotate(${rotation}deg)`,
                  }}
                  alt={`${name}, page ${page}`}
                  draggable={false}
                />
              ) : (
                <PdfPageStatus
                  label={`Loading PDF page ${page}`}
                  progress={transfer?.page === page ? transfer.progress : undefined}
                  failed={failedPages.has(page)}
                  onRetry={() => onRetry(page)}
                />
              )}
              {image &&
                match?.page === page &&
                match.boxes.map((box, index) => {
                  const [left, top, width, height] = rotateBox(box, rotation);
                  return (
                    <span
                      aria-hidden="true"
                      className="library-pdf-match"
                      key={index}
                      style={{
                        left: `${left * 100}%`,
                        top: `${top * 100}%`,
                        width: `${width * 100}%`,
                        height: `${height * 100}%`,
                      }}
                    />
                  );
                })}
            </div>
          );
        })}
      </div>
    </div>
  );
}
