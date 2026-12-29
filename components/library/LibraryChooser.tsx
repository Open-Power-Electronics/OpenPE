'use client';
import {
  memo,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
  type SyntheticEvent,
} from 'react';
import {
  CircleAlert,
  SearchX,
  SlidersHorizontal,
  Library,
  RotateCw,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Minus,
  Ellipsis,
  Square,
  SquareCheck,
  CircuitBoard,
  Box,
  FileText,
  Equal,
  Warehouse,
} from 'lucide-react';
import { api } from '@/lib/bridge';
import { commonSymbolMatches } from '@/lib/common-symbols';
import { readLibraryPrice } from '@/lib/library/references';
import type { CapabilityHost } from '@/api/capabilities';
import {
  catalogSource,
  footprintSearchTerm,
  isLibraryAssetUnavailable,
  isOnlineLibrary,
  matchesSymbolRequirements,
  catalogPriceSource,
  onlineFootprintLibrary,
  propertyValue,
  supportsLibraryRequirement,
  type LibraryEntry,
  type LibraryPrice,
  type SymbolDetail,
} from '@/lib/library/catalog';
import {
  compareSymbolAssets,
  isLibraryCatalogPage,
  isLibrarySearchEntry,
  readLibrarySearch,
  symbolAssetValue,
  type LibrarySearchPage,
  type SymbolSortDirection,
} from '@/lib/library/search';
import { child, children, val, type SExpr } from '@/lib/kicad/sexpr';
import { parseProject } from '@/lib/project/model';
import { projectFootprintSource } from '@/lib/library/project-assets';
import { footprintModels } from '@/lib/pcb/models';
import { previewProjectComponentModel } from '../assembly/model-preview-cache';
import { modelReferenceKey } from '@/lib/example-model-paths';
import Dialog from '../Dialog';
import FooterAction from '../FooterAction';
import InspectorResize, { type InspectorSize } from '../InspectorResize';
import LibraryDatasheet from './LibraryDatasheet';
import SearchField from '../SearchField';
import { guardButtonActivation } from '../button-activation';
import Select from '../Select';
import LibrarySourceSelect, {
  catalogLabels,
  projectDrawingSource,
  type LibraryCategoryReload,
  type LibraryCategoryStatus,
} from './LibrarySourceSelect';
import SymbolPreview from './SymbolPreview';
import FootprintPreview, { canPreviewFootprint } from './FootprintPreview';
import LoadingSignal from '../LoadingSignal';
import WorkspaceLoading from '../WorkspaceLoading';
import { isLoadingProgress, type LoadingProgress } from '@/lib/loading-progress';
import ModelPreview from '../assembly/ModelPreview';

export type FootprintDetail = Omit<LibraryEntry, 'footprint'> & {
  footprint: SExpr;
  pads: string[];
  models: { path: string }[];
  projectAssets?: true;
};
type Detail = SymbolDetail | FootprintDetail;
type ProjectDrawings = {
  entries: LibraryEntry[];
  preview: (id: string) => ReactNode;
  open: (id: string) => Promise<void>;
};

function readProjectFootprint(source: string, id: string): FootprintDetail | undefined {
  const library = onlineFootprintLibrary(id);
  if (!library) return;
  const local = projectFootprintSource(parseProject(source), id);
  if (!local) return;
  return {
    id,
    library,
    name: footprintSearchTerm(id),
    description: val(child(local.footprint, 'descr')),
    keywords: val(child(local.footprint, 'tags')),
    footprint: local.footprint,
    pads: [...new Set(children(local.footprint, 'pad').map((pad) => val(pad)).filter(Boolean))],
    models: footprintModels(local.footprint),
    projectAssets: true,
  };
}
const kiCadAssetColumns = [
  ['footprint', 'Footprint', CircuitBoard],
  ['model', 'Model', Box],
  ['datasheet', 'Datasheet', FileText],
] as const;
const onlineAssetColumns = [...kiCadAssetColumns, ['inStock', 'Price & stock', Warehouse]] as const;
const requirementOptions = [
  ['requireFootprint', 'Footprint', CircuitBoard, 'A linked footprint with a verified 2D preview'],
  ['requireModel', '3D model', Box, 'A footprint with a supported model reference'],
  ['requireDatasheet', 'Datasheet', FileText, 'A supported PDF link in this catalog'],
  ['requireStock', 'Price & stock', Warehouse, 'A matched USD quote and positive inventory'],
  ['pinMatch', 'Pin match', Equal, 'Match numbered pads to the current symbol'],
] as const;
type SearchFilters = Partial<Record<(typeof requirementOptions)[number][0], true>> & {
  terminalCount?: number;
  matchFootprintPads?: true;
};
type PinDraft = { count: string; matchPads: boolean };
const textColumns = [
  ['name', 'Name'],
  ['package', 'Package'],
] as const;
type AssetColumn = (typeof onlineAssetColumns)[number][0];
type SymbolColumn = (typeof textColumns)[number][0] | AssetColumn;
type SymbolSort = { column: SymbolColumn; direction: SymbolSortDirection };
type ResultRow = LibraryEntry & {
  provisional?: 'checking' | 'background' | 'interrupted';
};
type AssetStatus = 'yes' | 'no' | 'unknown' | 'checking';
const assetLabels: Record<AssetStatus, string> = {
  yes: 'Available',
  no: 'Unavailable',
  unknown: 'Unknown',
  checking: 'Checking…',
};
const assetIcons = { yes: SquareCheck, no: Square, unknown: Minus, checking: Ellipsis };
const catalogCollator = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });

function SymbolResultColumns({
  results,
  composing,
  children,
}: {
  results: RefObject<HTMLDivElement | null>;
  composing: RefObject<boolean>;
  children: ReactNode;
}) {
  const column = useRef<HTMLSpanElement>(null);
  const [size, setSize] = useState<InspectorSize>({});
  // Share one grid track with every loaded row without re-rendering the list during a drag.
  useLayoutEffect(() => {
    const style = results.current?.style;
    if (size.width === undefined) style?.removeProperty('--library-package-width');
    else style?.setProperty('--library-package-width', `${size.width}px`);
  }, [results, size.width]);
  function guardResize(event: SyntheticEvent) {
    if (composing.current) {
      event.preventDefault();
      event.stopPropagation();
    }
  }
  if (!children) return null;
  return (
    <div className="library-result-columns" role="group" aria-label="Sort library results">
      {children}
      <span
        ref={column}
        className="library-package-divider"
        title="Resize Name and Package columns"
        onPointerDownCapture={guardResize}
        onKeyDownCapture={guardResize}
        onDoubleClickCapture={guardResize}
      >
        <InspectorResize
          target={column}
          label="Package column"
          size={size}
          onResize={setSize}
          axes={['width']}
          minWidth={40}
          bounds={() => {
            const name = column.current?.parentElement?.firstElementChild;
            const textWidth = (name?.clientWidth ?? 0) + (column.current?.clientWidth ?? 0);
            return { width: Math.max(textWidth - 60, textWidth / 2), height: 0 };
          }}
        />
      </span>
    </div>
  );
}

function symbolPackage(entry: LibraryEntry) {
  return entry.package || entry.footprint?.split(':').at(-1) || '';
}

function availability(value: boolean | null | undefined): AssetStatus {
  return value == null ? 'unknown' : value ? 'yes' : 'no';
}

function priceAndStock(entry: LibraryEntry) {
  if (entry.inStock === false || entry.hasPrice === false) return false;
  return entry.inStock === true && entry.hasPrice === true ? true : null;
}

function displayedAssetStatus(entry: ResultRow, column: AssetColumn): AssetStatus {
  const value = column === 'inStock' ? priceAndStock(entry) : symbolAssetValue(entry, column);
  if (value != null || (entry.provisional !== 'checking' && entry.provisional !== 'background'))
    return availability(value);
  if (column === 'inStock') return 'unknown';
  return 'checking';
}

function mergeCheckedEntry(
  previous: ResultRow | undefined,
  entry: LibraryEntry,
  provisional?: ResultRow['provisional'],
): ResultRow {
  if (!previous) return provisional ? { ...entry, provisional } : entry;
  return {
    ...previous,
    ...entry,
    provisional,
    ...((previous.supplyCheckedAt ?? 0) > (entry.supplyCheckedAt ?? 0) && {
      inStock: previous.inStock,
      hasPrice: previous.hasPrice,
      supplyCheckedAt: previous.supplyCheckedAt,
    }),
  };
}

function assetDescription(entry: ResultRow, label: string, status: AssetStatus) {
  const text = `${label}: ${assetLabels[status]}`;
  if (label === 'Datasheet' && !isOnlineLibrary(entry.library))
    return text + ' (manufacturer PDF link)';
  if (label !== 'Price & stock') return text;
  const source = catalogPriceSource(entry.id);
  if (!source) return text;
  const supplier = priceSourceLabels[source];
  return [
    text,
    supplier,
    entry.supplyCheckedAt && new Date(entry.supplyCheckedAt).toLocaleString(),
    'In stock: ' + assetLabels[availability(entry.inStock)],
    'USD quote: ' +
      assetLabels[availability(entry.hasPrice)] +
      (entry.hasPrice ? ` (${supplier})` : ''),
  ]
    .filter(Boolean)
    .join(' · ');
}

// A streamed status update changes one entry at a time. Reuse unchanged
// buttons, including their accessible descriptions, icons and price timestamps.
const LibraryResultButton = memo(function LibraryResultButton({
  entry,
  index,
  columns,
  project,
  onSelect,
  onChoose,
}: {
  entry: ResultRow;
  index: number;
  columns?: typeof onlineAssetColumns | typeof kiCadAssetColumns;
  project: boolean;
  onSelect: (id: string) => void;
  onChoose?: () => void;
}) {
  const selected = !!onChoose;
  const assets = columns?.map(([column, label]) => {
    const status = displayedAssetStatus(entry, column);
    return { column, status, description: assetDescription(entry, label, status) };
  });
  const packageLabel = assets ? symbolPackage(entry) : '';
  const select = () => {
    if (!selected) onSelect(entry.id);
  };
  return (
    <button
      data-index={index}
      className={selected ? 'selected' : ''}
      aria-label={
        assets
          ? [entry.name, packageLabel, ...assets.map(({ description }) => description)]
              .filter(Boolean)
              .join(', ')
          : undefined
      }
      aria-description={project ? entry.library : entry.id}
      tabIndex={selected ? 0 : -1}
      aria-pressed={selected}
      onFocus={select}
      onClick={select}
      onDoubleClick={onChoose}
    >
      <strong title={entry.name}>{entry.name}</strong>
      {assets ? (
        <>
          <span className="library-result-package" title={entry.package || entry.footprint || ''}>
            {packageLabel || '—'}
          </span>
          {assets.map(({ column, status, description }) => {
            const StatusIcon = assetIcons[status];
            return (
              <span key={column} className="library-result-asset" data-status={status} title={description}>
                <StatusIcon size={status === 'checking' ? 16 : 14} aria-hidden="true" />
              </span>
            );
          })}
        </>
      ) : (
        <small title={project ? entry.description : entry.library}>
          {project ? entry.description : entry.library}
        </small>
      )}
    </button>
  );
});

function compareSymbolRows(
  first: LibraryEntry,
  second: LibraryEntry,
  { column, direction }: SymbolSort,
) {
  const sign = direction === 'ascending' ? 1 : -1;
  if (column === 'name') return sign * catalogCollator.compare(first.name, second.name);
  if (column === 'package') {
    const firstPackage = symbolPackage(first);
    const secondPackage = symbolPackage(second);
    return (
      Number(!firstPackage) - Number(!secondPackage) ||
      sign * catalogCollator.compare(firstPackage, secondPackage)
    );
  }
  if (column === 'inStock') {
    const a = priceAndStock(first);
    const b = priceAndStock(second);
    if (a === null || b === null) return Number(a === null) - Number(b === null);
    return sign * (Number(a) - Number(b));
  }
  return compareSymbolAssets(first, second, column, direction);
}

const noModel = 'This footprint has no 3D model.';
const noFootprintPreview = 'This footprint has no supported 2D preview.';
function readLibraryDetail(
  kind: 'symbols' | 'footprints',
  id: string,
  signal: AbortSignal,
  host?: CapabilityHost,
) {
  return (
    host
      ? host.query('library.detail', { kind, id }, { signal })
      : api(`libraries/${kind}?id=${encodeURIComponent(id)}`, { signal }).then((r) => r.json())
  ) as Promise<Detail>;
}

function LibraryModelSelect({
  models,
  index,
  unavailable,
  onChange,
}: {
  models: FootprintDetail['models'];
  index: number;
  unavailable?: Record<number, string>;
  onChange: (index: number) => void;
}) {
  return (
    <Select
      label="3D model"
      value={String(index)}
      options={models.map(({ path }, i) => ({
        value: String(i),
        label: path.split('/').at(-1)!,
        disabled: !!unavailable?.[i],
        description: unavailable?.[i],
      }))}
      onChange={(value) => onChange(Number(value))}
    />
  );
}

const previewTabs = ['symbol', 'footprint', '3d'] as const;
type PreviewTab = (typeof previewTabs)[number];

function LibraryPreviewStage({
  active,
  className,
  previews,
  fallback,
}: {
  active: PreviewTab | null;
  className: string;
  previews: Partial<Record<PreviewTab, ReactNode>>;
  fallback?: ReactNode;
}) {
  const [visited, setVisited] = useState(() => new Set(active ? [active] : []));
  if (active && !visited.has(active)) setVisited(new Set([...visited, active]));
  return (
    <div className={className} hidden={!active}>
      {previewTabs.map((tab) =>
        visited.has(tab) && previews[tab] ? (
          <div key={tab} className="library-preview-pane" hidden={tab !== active}>
            {previews[tab]}
          </div>
        ) : null,
      )}
      {fallback}
    </div>
  );
}

function LibrarySymbolPreview({
  detail,
  checkedPreview,
  unit,
  host,
  error,
  onError,
  retry,
  pdfActive,
  pdfTab,
  onSelectDrawing,
}: {
  detail: SymbolDetail;
  checkedPreview?: LibraryEntry['footprintPreview'];
  unit: number;
  host?: CapabilityHost;
  error: string;
  onError: (message: string) => void;
  retry: number;
  pdfActive: boolean;
  pdfTab: ReactNode;
  onSelectDrawing: () => boolean;
}) {
  const [tab, setTab] = useState<PreviewTab>('symbol');
  const [footprint, setFootprint] = useState<FootprintDetail | null>(null);
  const [packageUnavailable, setPackageUnavailable] = useState('');
  const [modelIndex, setModelIndex] = useState(0);
  const [unavailableModels, setUnavailableModels] = useState<Record<number, string>>({});
  const identity = (detail.footprint || propertyValue(detail.symbol, 'Footprint')).trim();
  const preview = checkedPreview ?? detail.footprintPreview;
  const packageReason =
    packageUnavailable ||
    (!identity ? 'This symbol has no linked footprint.' : '') ||
    (preview === 'unavailable' || detail.footprintPreview === 'unavailable'
      ? detail.warning || noFootprintPreview
      : '');
  const footprintReason =
    packageReason ||
    (footprint && !canPreviewFootprint(footprint.footprint) ? noFootprintPreview : '');
  const hasNoModel = preview === '2d' || (footprint && !footprint.models.length);
  const modelUnavailable = unavailableModels[modelIndex];
  const allModelsUnavailable = !!footprint?.models.every((_, index) => unavailableModels[index]);
  const modelReason =
    packageReason || (hasNoModel ? noModel : allModelsUnavailable ? modelUnavailable : '');
  let activeTab = tab;
  if (activeTab === '3d' && modelReason) activeTab = 'footprint';
  if (activeTab === 'footprint' && footprintReason) activeTab = 'symbol';
  const showPackage = !pdfActive && activeTab !== 'symbol';
  const previewNotice =
    modelUnavailable ||
    (tab === '3d' && hasNoModel && noModel) ||
    (!packageReason && !footprint && detail.warning);
  useEffect(() => {
    if (!showPackage || !identity || footprint || packageReason) return;
    const control = new AbortController();
    onError('');
    void readLibraryDetail('footprints', identity, control.signal, host)
      .then((loaded) => {
        if (!('pads' in loaded) || loaded.id !== identity)
          throw new Error('The footprint preview is unavailable.');
        if (!control.signal.aborted) setFootprint(loaded);
      })
      .catch((error) => {
        if (control.signal.aborted) return;
        if (isLibraryAssetUnavailable(error)) setPackageUnavailable(error.message);
        else onError(error.message);
      });
    return () => control.abort();
  }, [showPackage, identity, footprint, packageReason, retry, host, onError]);
  return (
    <>
      <div className="preview-tabs">
        <button
          aria-pressed={!pdfActive && activeTab === 'symbol'}
          onClick={() => {
            if (!onSelectDrawing()) return;
            onError('');
            setTab('symbol');
          }}
        >
          Symbol
        </button>
        <button
          aria-pressed={!pdfActive && activeTab === 'footprint'}
          disabled={!!footprintReason}
          title={footprintReason || undefined}
          onClick={() => {
            if (!onSelectDrawing()) return;
            setTab('footprint');
          }}
        >
          Footprint
        </button>
        <button
          aria-pressed={!pdfActive && activeTab === '3d'}
          disabled={!!modelReason}
          title={modelReason || undefined}
          onClick={() => {
            if (!onSelectDrawing()) return;
            setTab('3d');
          }}
        >
          Model
        </button>
        {pdfTab}
      </div>
      <LibraryPreviewStage
        active={pdfActive ? null : activeTab}
        className="symbol-detail-preview"
        previews={{
          symbol: <SymbolPreview library={detail.symbol} unit={unit} interactive />,
          footprint: footprint && <FootprintPreview footprint={footprint.footprint} />,
          '3d': footprint && !modelReason && !modelUnavailable && (
            <ModelPreview
              key={modelIndex}
              id={footprint.id}
              index={modelIndex}
              active={!pdfActive && activeTab === '3d'}
              onUnavailable={(message) =>
                setUnavailableModels((current) => ({ ...current, [modelIndex]: message }))
              }
            />
          ),
        }}
        fallback={
          showPackage &&
          !error &&
          !footprint && <WorkspaceLoading panel label="Loading footprint preview" />
        }
      />
      {!pdfActive && activeTab === '3d' && footprint && footprint.models.length > 1 && (
        <LibraryModelSelect
          models={footprint.models}
          index={modelIndex}
          unavailable={unavailableModels}
          onChange={setModelIndex}
        />
      )}
      {!pdfActive && previewNotice && <p role="status">{previewNotice}</p>}
    </>
  );
}
const libraryHomepages = [
  { id: 'jlceda', label: 'JLCEDA', domain: 'lceda.cn', href: 'https://lceda.cn/' },
  { id: 'easyeda', label: 'EasyEDA', domain: 'easyeda.com', href: 'https://easyeda.com/' },
] as const;

function englishNoticeSections(notice: string) {
  const [intro, ...sections] = notice.split(/【[^】/]+\/([A-Za-z][A-Za-z ]*)】/u);
  const parts = [{ heading: '', text: intro }];
  for (let i = 0; i < sections.length; i += 2)
    parts.push({ heading: sections[i], text: sections[i + 1] });
  const han = /\p{Script=Han}/u;
  return parts
    .map(({ heading, text }) => ({
      heading,
      text: han.test(text)
        ? text
            .split(/[\r\n。！？]+/u)
            .map((line) => line.trim())
            .filter((line) => /[A-Za-z]/.test(line) && !han.test(line))
            .join('\n')
        : text.trim(),
    }))
    .filter(({ text }) => text);
}

function JlcpcbAttribution({ notice }: { notice: string }) {
  const [linkError, setLinkError] = useState(false);
  const sections = englishNoticeSections(notice);
  function guardActivation(event: KeyboardEvent<HTMLElement>) {
    if (event.repeat || event.nativeEvent.isComposing || event.keyCode === 229)
      event.preventDefault();
  }
  return (
    <section className="library-info-section library-cad-source" aria-label="CAD source">
      <h3>JLCEDA/EasyEDA Official Library</h3>
      <div className="library-cad-source-links">
        {libraryHomepages.map(({ id, label, domain, href }) => (
          <a
            key={id}
            href={href}
            target="_blank"
            rel="noreferrer"
            aria-label={`${label} official website`}
            onKeyDown={guardActivation}
            onClick={(event) => {
              const desktop = window.openpe;
              if (!desktop) return;
              event.preventDefault();
              setLinkError(false);
              void desktop.openLibraryHomepage(id).catch(() => setLinkError(true));
            }}
          >
            {domain}
          </a>
        ))}
      </div>
      {sections.length > 0 && (
        <details className="library-cad-source-notice">
          <summary aria-label="Library terms" onKeyDown={guardActivation}>
            <ChevronRight size={16} aria-hidden="true" />
          </summary>
          <div className="library-cad-source-terms" lang="en" tabIndex={0}>
            {sections.map(({ heading, text }, index) => (
              <p key={index}>
                {heading && <strong>{heading}</strong>}
                {text}
              </p>
            ))}
          </div>
        </details>
      )}
      {linkError && <p role="status">Could not open the official website.</p>}
    </section>
  );
}

function LibraryInfoSection({
  title,
  children,
  wide = false,
}: {
  title: string;
  children: ReactNode;
  wide?: boolean;
}) {
  return (
    <section
      className={`library-info-section${wide ? ' library-info-wide' : ''}`}
      aria-label={title}
    >
      <h3>{title}</h3>
      {children}
    </section>
  );
}
function LibraryInfoRows({ rows }: { rows: [string, ReactNode][] }) {
  return (
    <dl className="library-detail-attributes">
      {rows.map(([name, value]) => (
        <div key={name}>
          <dt>{name}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

const priceCurrency = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  maximumFractionDigits: 8,
});
const priceQuantity = new Intl.NumberFormat('en-US');
const priceSourceLabels = { jlcpcb: 'JLCPCB assembly', huaqiu: 'HQ Online' };

type PriceCheck = {
  quote?: LibraryPrice;
  loading?: boolean;
  failure?: 'service' | 'quote';
};

function LibraryPricing({
  id,
  source,
  loadingPreview,
  onChecked,
  composing,
  onKeyDown,
}: {
  id: string;
  source: keyof typeof priceSourceLabels;
  loadingPreview: boolean;
  onChecked: (id: string, quote: LibraryPrice | null) => void;
  composing: () => boolean;
  onKeyDown: (event: KeyboardEvent<HTMLButtonElement>) => void;
}) {
  const [{ quote, loading, failure }, setCheck] = useState<PriceCheck>({ loading: true });
  const pending = useRef<AbortController | null>(null);
  const check = useCallback(async () => {
    if (pending.current) return;
    const request = new AbortController();
    pending.current = request;
    setCheck({ loading: true });
    try {
      const result = await readLibraryPrice({ id, kind: 'symbols', source }, request.signal);
      if (request.signal.aborted) return;
      setCheck({ quote: result });
      onChecked(id, result);
    } catch (error) {
      if (request.signal.aborted) return;
      setCheck({
        failure:
          error instanceof Error && 'code' in error && error.code === 'LIBRARY_PRICE_SERVICE'
            ? 'service'
            : 'quote',
      });
      onChecked(id, null);
    } finally {
      if (pending.current === request) pending.current = null;
    }
  }, [id, source, onChecked]);

  useEffect(() => {
    // Skip transient selections while the user moves with the arrow keys.
    const timer = window.setTimeout(() => void check(), 120);
    return () => {
      window.clearTimeout(timer);
      pending.current?.abort();
      pending.current = null;
    };
  }, [check]);

  // Keep the quote in flight across preview loads and retries without showing the card.
  if (loadingPreview) return null;

  const sourceLabel = priceSourceLabels[source];
  const checkedAt = quote ? new Date(quote.checkedAt) : null;
  const hasPrices = Boolean(quote?.offers.length);
  const checkedTime = checkedAt && (
    <span>
      Checked{' '}
      <time dateTime={checkedAt.toISOString()} title={checkedAt.toLocaleString('en-US')}>
        {checkedAt.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}
      </time>
    </span>
  );
  let status = '';
  if (loading) status = `Checking ${sourceLabel}…`;
  else if (failure === 'service')
    status = window.openpe
      ? 'Price service unavailable. Restart OpenPE and try again.'
      : 'Price service unavailable. Reload the browser preview and try again.';
  else if (failure) status = 'Could not check prices. Try again.';
  else if (!hasPrices) status = `${sourceLabel} has no verified USD price for this part.`;
  return (
    <section className="library-info-section library-pricing" aria-label="Price">
      <div className="library-price-heading">
        <h3>
          Price <span>USD / unit</span>
        </h3>
        <div className="library-price-single" role="group" aria-label="Price source">
          <span className="library-supplier-name">{sourceLabel}</span>
          <button
            type="button"
            aria-disabled={!!loading}
            aria-label={`${failure ? 'Retry' : 'Refresh'} ${sourceLabel} price`}
            title={failure ? 'Retry price check' : 'Refresh price'}
            onClick={() => {
              if (!loading && !composing()) void check();
            }}
            onKeyDown={onKeyDown}
          >
            <RotateCw size={14} aria-hidden="true" />
            {failure && 'Retry'}
          </button>
        </div>
      </div>
      <p className="library-price-status" role="status" data-error={Boolean(failure)}>
        {loading && <LoadingSignal />}
        {failure && <CircleAlert size={15} aria-hidden="true" />}
        {status && <span>{status}</span>}
      </p>
      {quote && hasPrices && (
        <div className="library-price-offers">
          {quote.offers.map(({ sku, manufacturer, stock, tiers }, index) => {
            const offerCheckedTime = index === quote.offers.length - 1 ? checkedTime : null;
            return (
              <table className="library-price-table" key={sku}>
                {manufacturer !== null && <caption>{manufacturer}</caption>}
                <thead>
                  <tr>
                    <th scope="col">Quantity</th>
                    <th scope="col">Unit price</th>
                  </tr>
                </thead>
                <tbody>
                  {tiers.map((tier) => (
                    <tr key={tier.quantity}>
                      <td>{priceQuantity.format(tier.quantity)}+</td>
                      <td>{priceCurrency.format(tier.unitPrice)}</td>
                    </tr>
                  ))}
                </tbody>
                {(stock !== undefined || offerCheckedTime) && (
                  <tfoot>
                    <tr>
                      <td colSpan={2}>
                        <div className="library-price-footer">
                          {offerCheckedTime}
                          {stock !== undefined && <span>Stock {priceQuantity.format(stock)}</span>}
                        </div>
                      </td>
                    </tr>
                  </tfoot>
                )}
              </table>
            );
          })}
        </div>
      )}
      {!hasPrices && checkedTime && <div className="library-price-footer">{checkedTime}</div>}
    </section>
  );
}

function LibraryInformation({
  detail,
  requireModel,
}: {
  detail: Detail;
  requireModel: boolean;
}) {
  const symbol = 'symbol' in detail ? detail : null;
  const footprint = symbol
    ? symbol.footprint || propertyValue(symbol.symbol, 'Footprint')
    : detail.id;
  return (
    <div className="library-detail-sections">
      <LibraryInfoSection title="Basic information">
        <LibraryInfoRows
          rows={[
            ['Source', detail.library === 'NextPCB' ? 'HQ Online' : catalogSource(detail.library)],
            ['Library', detail.library === 'JLCPCB' ? 'EasyEDA' : detail.library],
            ...(symbol && detail.manufacturer
              ? [['Manufacturer', detail.manufacturer] as [string, ReactNode]]
              : []),
          ]}
        />
      </LibraryInfoSection>
      {symbol && (
        <LibraryInfoSection title="Symbol details">
          <LibraryInfoRows
            rows={[
              ['Units', symbol.units],
              ['Prefix', propertyValue(symbol.symbol, 'Reference') || 'Not provided'],
            ]}
          />
        </LibraryInfoSection>
      )}
      <LibraryInfoSection title="Package" wide={Boolean(symbol)}>
        <LibraryInfoRows
          rows={[
            ...(detail.package ? [['Package', detail.package] as [string, ReactNode]] : []),
            ['Footprint', footprint || 'Not assigned'],
          ]}
        />
      </LibraryInfoSection>
      {requireModel && !('symbol' in detail) && detail.models.length > 0 && (
        <LibraryInfoSection title="3D models" wide>
          <LibraryInfoRows
            rows={[
              ['Available models', detail.models.length],
              ...detail.models.map((model, index): [string, ReactNode] => [
                `Model ${index + 1}`,
                model.path,
              ]),
            ]}
          />
        </LibraryInfoSection>
      )}
      {!requireModel && detail.description && (
        <LibraryInfoSection title="Description" wide>
          <p>{detail.description}</p>
        </LibraryInfoSection>
      )}
    </div>
  );
}
type ModelAvailability = { detail: FootprintDetail; unavailable: Record<number, string> };

function PinFilters({
  filters,
  draft,
  onDraft,
  onApply,
  composing,
}: {
  filters: SearchFilters;
  draft?: PinDraft;
  onDraft: (draft: PinDraft) => void;
  onApply: (next: SearchFilters) => void;
  composing: RefObject<boolean>;
}) {
  const id = useId();
  const popup = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const { terminalCount, matchFootprintPads, ...assets } = filters;
  const count = draft?.count ?? String(terminalCount ?? '');
  const matchPads = draft?.matchPads ?? !!matchFootprintPads;
  const invalid = count !== '' && (!/^\d+$/.test(count) || !Number.isSafeInteger(Number(count)));
  const summary = [
    terminalCount !== undefined && `${terminalCount} ${terminalCount === 1 ? 'pin' : 'pins'}`,
    matchFootprintPads && 'Match pad count',
  ].filter(Boolean);

  function apply(reset = false) {
    if (composing.current) return;
    if (!reset && invalid) return input.current?.focus();
    popup.current?.hidePopover();
    onApply({
      ...assets,
      ...(!reset && count !== '' && { terminalCount: Number(count) }),
      ...(!reset && matchPads && { matchFootprintPads: true }),
    });
  }
  return (
    <>
      <button
        type="button"
        className="library-pin-trigger"
        popoverTarget={id}
        aria-label="Pin filters"
        aria-description={summary.join(', ') || undefined}
        title={summary.join(' · ') || 'Filter by pin count and linked pads'}
      >
        <SlidersHorizontal size={16} aria-hidden />
        <span>Pin filters</span>
        {summary.length > 0 && <strong>{summary.length}</strong>}
        <ChevronDown size={14} aria-hidden />
      </button>
      <div
        id={id}
        ref={popup}
        popover="auto"
        role="group"
        aria-label="Pin filter settings"
        className="select-popup library-pin-popup"
        onToggle={(event) => {
          if (event.newState === 'open') input.current?.focus({ preventScroll: true });
        }}
        onCompositionStart={() => {
          composing.current = true;
        }}
        onCompositionEnd={() => {
          composing.current = false;
        }}
      >
        <label>
          Pin count
          <input
            ref={input}
            inputMode="numeric"
            title="Distinct pin numbers across all symbol units"
            placeholder="Any"
            aria-invalid={invalid}
            value={count}
            onChange={(event) => onDraft({ count: event.target.value, matchPads })}
            onKeyDown={(event) => {
              if (event.key !== 'Enter') return;
              guardButtonActivation(event, composing.current);
              if (event.defaultPrevented) return;
              event.preventDefault();
              apply();
            }}
          />
        </label>
        {invalid && <small role="alert">Enter a whole number or leave the field blank.</small>}
        <button
          type="button"
          aria-pressed={matchPads}
          title="Compare counts only. Check pin assignments separately."
          onClick={() => onDraft({ count, matchPads: !matchPads })}
        >
          {matchPads ? <SquareCheck size={16} /> : <Square size={16} />}
          Match footprint pad count
        </button>
        <div>
          <FooterAction label="Reset" variant="quiet" onClick={() => apply(true)} />
          <FooterAction label="Apply" onClick={() => apply()} />
        </div>
      </div>
    </>
  );
}

type BrowseSnapshot = {
  ready: boolean;
  filters: SearchFilters;
  pinDraft?: PinDraft;
  query: string;
  submittedQuery: string;
  library: string;
  category: string;
  entries: ResultRow[];
  total: number;
  offset: number;
  nextOffset: number | null;
  selected: string;
  detail: Detail | null;
  unit: number;
  model: number;
  modelAvailability: ModelAvailability | null;
  exactFootprint: boolean;
};
export default function LibraryChooser({
  kind,
  onClose,
  onChoose,
  initialSearch = '',
  initialLibrary = '',
  capabilityHost,
  title,
  label,
  actionLabel,
  header,
  canChoose = true,
  requireModel = false,
  targetCount,
  initialModelPath,
  initialFootprintId,
  projectSource,
  fileId,
  projectDrawings,
}: {
  kind: 'symbols' | 'footprints';
  onClose: () => void;
  onChoose: (
    detail: Detail,
    unit: number,
    modelIndex: number,
    signal: AbortSignal,
  ) => void | Promise<void>;
  initialSearch?: string;
  initialLibrary?: string;
  capabilityHost?: CapabilityHost;
  title?: string;
  label?: string;
  actionLabel?: 'Place' | 'Assign' | 'Update' | 'Load drawing' | 'Replace draft';
  header?: ReactNode;
  canChoose?: boolean;
  requireModel?: boolean;
  targetCount?: number;
  initialModelPath?: string;
  initialFootprintId?: string;
  projectSource?: string;
  fileId?: string;
  projectDrawings?: ProjectDrawings;
}) {
  const [query, setQuery] = useState(initialSearch),
    [library, setLibrary] = useState(initialLibrary);
  const [category, setCategory] = useState('');
  const [submittedQuery, setSubmittedQuery] = useState(initialSearch);
  const [pdfSelected, setPdfSelected] = useState(false);
  const [expandedPdfId, setExpandedPdfId] = useState<string>();
  const [expandedPdfBody, setExpandedPdfBody] = useState<HTMLDivElement | null>(null);
  const [expandedPdfFooter, setExpandedPdfFooter] = useState<HTMLDivElement | null>(null);
  const [unavailablePdfs, setUnavailablePdfs] = useState(() => new Set<string>());
  const [symbolSort, setSymbolSort] = useState<SymbolSort | null>(null);
  const [entries, setEntries] = useState<ResultRow[]>([]),
    [libraries, setLibraries] = useState<string[]>([]);
  const excludedSupply = useRef(new Set<string>());
  const recordPrice = useCallback((id: string, quote: LibraryPrice | null) => {
    if (quote && (!quote.offers.length || quote.inStock === false)) excludedSupply.current.add(id);
    else if (quote) excludedSupply.current.delete(id);
    setEntries((rows) =>
      rows.map((row) => {
        if (row.id !== id) return row;
        if (!quote) return { ...row, hasPrice: null };
        if ((row.supplyCheckedAt ?? 0) > quote.checkedAt) return row;
        return {
          ...row,
          inStock: quote.inStock ?? null,
          hasPrice: quote.offers.length > 0,
          supplyCheckedAt: quote.checkedAt,
        };
      }),
    );
  }, []);
  const [total, setTotal] = useState(0),
    [offset, setOffset] = useState(0),
    [selected, setSelected] = useState(initialFootprintId ?? '');
  const [exactFootprint, setExactFootprint] = useState(Boolean(initialFootprintId));
  const [filters, setFilters] = useState<SearchFilters>({});
  const [pinDraft, setPinDraft] = useState<PinDraft>();
  const filtering = Object.keys(filters).length > 0;
  const canMatchPins = kind === 'footprints' && !requireModel && !!targetCount;
  const [nextOffset, setNextOffset] = useState<number | null>(null);
  const [pendingPage, setPendingPage] = useState<{ nextOffset: number; advance: () => void }>();
  const background = useRef<AbortController | null>(null);
  useEffect(() => () => background.current?.abort(), []);
  const [resultsError, setResultsError] = useState('');
  const [batchProgress, setBatchProgress] = useState<LoadingProgress | null>(null);
  const [previewRetry, setPreviewRetry] = useState(0);
  const [packagePreviewError, setPackagePreviewError] = useState('');
  const [packagePreviewRetry, setPackagePreviewRetry] = useState(0);
  const [footprintUnavailable, setFootprintUnavailable] = useState(false);
  const [modelAvailability, setModelAvailability] = useState<ModelAvailability | null>(null);
  const [verifiedModel, setVerifiedModel] = useState<{ detail: FootprintDetail; index: number }>();
  const [confirming, setConfirming] = useState(false);
  const [confirmationError, setConfirmationError] = useState('');
  const [retry, setRetry] = useState(0);
  const [categoryStatus, setCategoryStatus] = useState<LibraryCategoryStatus>({
    source: '',
    pending: false,
    error: '',
    reloadSerial: 0,
  });
  const [categoryReload, setCategoryReload] = useState<LibraryCategoryReload | null>(null);
  const categoryReloadSerial = useRef(0);
  const [detail, setDetail] = useState<Detail | null>(null),
    [unit, setUnit] = useState(1);
  const [resultsLoading, setBusy] = useState(!initialFootprintId),
    [error, setError] = useState(''),
    [model, setModel] = useState(0);
  const results = useRef<HTMLDivElement>(null);
  const chosen = useRef(false);
  const confirmationRequest = useRef<AbortController | null>(null);
  useEffect(() => () => confirmationRequest.current?.abort(), []);
  const composing = useRef(false);
  const sourceSnapshots = useRef(new Map<string, BrowseSnapshot>());
  const restoredSearch = useRef(false);
  const restoredDetail = useRef<BrowseSnapshot | null>(null);
  const project = !!projectDrawings && library === projectDrawingSource;
  const provider = catalogSource(library);
  const librarySource = project ? projectDrawingSource : provider;
  const online = isOnlineLibrary(library);
  const assetColumns = online ? onlineAssetColumns : kiCadAssetColumns;
  const activeSort = !online && symbolSort?.column === 'inStock' ? null : symbolSort;
  const displayedEntries = useMemo<ResultRow[]>(() => {
    if (exactFootprint && detail) {
      const { footprint: _footprint, ...entry } = detail;
      return [entry];
    }
    if (kind !== 'symbols' || project) return entries;
    const visible = unavailablePdfs.size
      ? entries.map((entry) =>
          unavailablePdfs.has(`${kind}:${entry.id}`) ? { ...entry, hasDatasheet: false } : entry,
        )
      : entries;
    return activeSort
      ? visible.toSorted((first, second) => compareSymbolRows(first, second, activeSort))
      : visible;
  }, [
    detail,
    entries,
    exactFootprint,
    kind,
    project,
    activeSort,
    unavailablePdfs,
  ]);
  const listedEntry = entries.find((entry) => entry.id === selected);
  // A fresh quote can invalidate a previously checked catalog entry.
  useEffect(() => {
    if (!filters.requireStock || !listedEntry || priceAndStock(listedEntry) !== false) return;
    const remaining = entries.filter((entry) => entry.id !== listedEntry.id);
    setEntries(remaining);
    selectEntry(remaining[0]?.id ?? '');
  }, [filters.requireStock, listedEntry, entries]);
  const selectedEntry = detail?.id === selected ? detail : listedEntry;
  const priceSource = !project && kind === 'symbols' && selectedEntry
    ? catalogPriceSource(selectedEntry.id)
    : undefined;
  const projectEntry = project ? selectedEntry : undefined;
  const projectPreview = useMemo(() => {
    if (!projectEntry || !projectDrawings) return undefined;
    try {
      return { element: projectDrawings.preview(projectEntry.id) };
    } catch (cause) {
      return { error: (cause as Error).message };
    }
  }, [projectDrawings, projectEntry]);
  const pdfEntry = !project && kind === 'symbols' ? selectedEntry : undefined;
  const pdfReference = pdfEntry?.hasDatasheet ?? listedEntry?.hasDatasheet;
  const pdfSource =
    pdfEntry?.library === 'NextPCB' ? 'huaqiu' : pdfEntry?.library === 'JLCPCB' ? 'jlcpcb' : 'kicad';
  const pdfReason =
    !pdfEntry ||
    (pdfSource === 'kicad' ? !pdfReference : pdfReference === false) ||
    unavailablePdfs.has(`${kind}:${pdfEntry.id}`)
      ? 'No supported PDF is available for this component.'
      : undefined;
  const pdfActive = pdfSelected && !!(detail || error) && !pdfReason;
  const pdfExpanded = pdfActive && expandedPdfId !== undefined && pdfEntry?.id === expandedPdfId;
  const markPdfUnavailable = useCallback(
    (id: string) => {
      setUnavailablePdfs((previous) => new Set(previous).add(`${kind}:${id}`));
      setExpandedPdfId((previous) => (previous === id ? undefined : previous));
    },
    [kind],
  );
  const failedPreviewEntry = error ? selectedEntry : undefined;
  const detailHeading =
    projectEntry || (detail?.id === selected || selectedEntry?.library === 'NextPCB'
      ? selectedEntry
      : failedPreviewEntry);
  const failedCategories = !project && categoryStatus.source === provider && Boolean(categoryStatus.error);
  const retryingCategories = categoryReload?.source === librarySource;
  const loadingInitial = !error && !resultsError && resultsLoading;
  const checkingRows = resultsLoading && online
    ? entries.filter((entry) => entry.provisional === 'checking')
    : [];
  const loadingCaption = filtering
    ? 'Checking matches'
    : checkingRows.length
      ? 'Checking details'
      : 'Loading more components';
  const progress = checkingRows.length && !filtering
    ? {
        completed: checkingRows.filter((entry) =>
          assetColumns.every(([column]) => displayedAssetStatus(entry, column) !== 'checking'),
        ).length,
        total: checkingRows.length,
      }
    : batchProgress;
  const loadedBatchCount = progress ? `${progress.completed} / ${progress.total}` : undefined;
  const visibleCount = displayedEntries.length;
  const hasEntries = visibleCount > 0;
  const chooseLabel =
    actionLabel ?? (requireModel ? 'Update' : kind === 'symbols' ? 'Place' : 'Assign');
  const loadingPreview = !project && !!selected && !detail && !error;
  const placement = chooseLabel === 'Place';
  const refreshDisabled = confirming || (resultsError
    ? resultsLoading
    : error || packagePreviewError
      ? loadingPreview
      : retryingCategories || (!failedCategories && (resultsLoading || loadingPreview)));
  function blockComposingActivation(event: KeyboardEvent<HTMLElement>) {
    guardButtonActivation(event, composing.current);
  }
  const canUsePdf = () => !composing.current && !confirming;
  const selectDrawing = () => {
    if (!canUsePdf()) return false;
    setExpandedPdfId(undefined);
    setPdfSelected(false);
    return true;
  };
  const pdfTab = pdfEntry && (
    <button
      type="button"
      aria-pressed={pdfActive}
      disabled={!!pdfReason}
      title={pdfReason}
      onKeyDown={blockComposingActivation}
      onClick={() => {
        if (canUsePdf()) setPdfSelected(true);
      }}
    >
      Datasheet
    </button>
  );
  function sortSymbols(column: SymbolColumn) {
    if (composing.current) return;
    setSymbolSort((previous) => {
      const first = column === 'name' || column === 'package' ? 'ascending' : 'descending';
      if (previous?.column !== column) return { column, direction: first };
      if (previous.direction !== first) return null;
      return { column, direction: first === 'ascending' ? 'descending' : 'ascending' };
    });
  }
  function invalidate() {
    background.current?.abort();
    background.current = null;
    setPendingPage(undefined);
    if (results.current) results.current.scrollTop = 0;
    setBusy(true);
    setExactFootprint(false);
    setBatchProgress(null);
    setResultsError('');
    setError('');
    setPackagePreviewError('');
    setFootprintUnavailable(false);
    setPdfSelected(false);
    setExpandedPdfId(undefined);
    setModelAvailability(null);
    setEntries([]);
    excludedSupply.current.clear();
    setTotal(0);
    setNextOffset(null);
    setSelected('');
    setDetail(null);
    setConfirmationError('');
    chosen.current = false;
  }
  const selectEntry = useCallback((id: string) => {
    setError('');
    setPackagePreviewError('');
    setFootprintUnavailable(false);
    setPdfSelected(false);
    setExpandedPdfId(undefined);
    setModelAvailability(null);
    setDetail(null);
    setSelected(id);
    setConfirmationError('');
    chosen.current = false;
  }, []);
  function restartSearch() {
    invalidate();
    setOffset(0);
    setRetry((value) => value + 1);
  }
  function submitSearch(next: SearchFilters = filters, keyword = query) {
    if (composing.current) return;
    setFilters(next);
    setQuery(keyword);
    setSubmittedQuery(keyword);
    restartSearch();
  }
  function refreshLibrary() {
    if (composing.current || refreshDisabled) return;
    if (resultsError) {
      setResultsError('');
      setBusy(true);
      setRetry((value) => value + 1);
      return;
    }
    if (error && selected && !footprintUnavailable) {
      setError('');
      setPreviewRetry((value) => value + 1);
      return;
    }
    if (packagePreviewError) {
      setPackagePreviewRetry((value) => value + 1);
      return;
    }
    if (failedCategories) {
      setCategoryReload({ source: provider, serial: ++categoryReloadSerial.current });
      return;
    }
    restartSearch();
  }
  function changeLibrary(nextLibrary: string, nextCategory: string) {
    if (composing.current || (nextLibrary === library && nextCategory === category)) return;
    const source = librarySource;
    const nextSource = nextLibrary === projectDrawingSource ? projectDrawingSource : catalogSource(nextLibrary);
    setCategoryReload(null);
    if (source !== nextSource)
      sourceSnapshots.current.set(source, {
        ready: !resultsLoading && !resultsError,
        filters,
        pinDraft,
        query,
        submittedQuery,
        library,
        category,
        entries: entries.map((row) =>
          row.provisional === 'background' ? { ...row, provisional: undefined } : row,
        ),
        total,
        offset,
        nextOffset,
        selected,
        detail,
        unit,
        model,
        modelAvailability,
        exactFootprint,
      });
    const previous = source !== nextSource ? sourceSnapshots.current.get(nextSource) : undefined;
    if (previous) {
      nextLibrary = previous.library;
      nextCategory = previous.category;
    }
    invalidate();
    setLibrary(nextLibrary);
    setCategory(nextCategory);
    setOffset(0);
    if (source !== nextSource) {
      setFilters(previous?.filters ?? {});
      setPinDraft(previous?.pinDraft);
      setQuery(previous?.query ?? '');
      setSubmittedQuery(previous ? previous.submittedQuery : '');
    } else setSubmittedQuery(query);
    if (previous?.ready && previous.library === nextLibrary && previous.category === nextCategory) {
      restoredSearch.current = true;
      restoredDetail.current = previous;
      setSubmittedQuery(previous.submittedQuery);
      setEntries(previous.entries);
      setTotal(previous.total);
      setOffset(previous.offset);
      setNextOffset(previous.nextOffset);
      setSelected(previous.selected);
      setDetail(previous.detail);
      setUnit(previous.unit);
      setModel(previous.model);
      setModelAvailability(previous.modelAvailability);
      setExactFootprint(previous.exactFootprint);
      setBusy(false);
    }
  }
  useEffect(() => {
    if (
      !categoryReload ||
      categoryReload.source !== librarySource ||
      categoryStatus.source !== librarySource ||
      categoryStatus.reloadSerial !== categoryReload.serial ||
      categoryStatus.pending
    )
      return;
    setCategoryReload(null);
  }, [categoryReload, librarySource, categoryStatus]);
  useEffect(() => {
    if (restoredSearch.current) {
      restoredSearch.current = false;
      return;
    }
    if (exactFootprint) return;
    if (project && projectDrawings) {
      const terms = submittedQuery.toLowerCase().trim().split(/\s+/);
      const matches = projectDrawings.entries.filter((entry) => {
        const text = `${entry.name} ${entry.description} ${entry.library} ${entry.keywords}`.toLowerCase();
        return terms.every((term) => text.includes(term));
      });
      setEntries(matches);
      setTotal(matches.length);
      setSelected(matches[0]?.id ?? '');
      setBusy(false);
      return;
    }
    const control = new AbortController();
    setBusy(true);
    setBatchProgress(null);
    setResultsError('');
    const resuming = entries.some((row) => row.provisional === 'interrupted');
    if (offset === 0 && !resuming) {
      setError('');
      setEntries([]);
      setTotal(0);
      setNextOffset(null);
      setSelected('');
      setDetail(null);
    }
    const { pinMatch, ...required } = filters;
    const input = {
      kind,
      query: submittedQuery,
      library,
      offset,
      ...required,
      ...(required.requireStock && { requirePrice: true }),
      ...(pinMatch && canMatchPins && { terminalCount: targetCount }),
      ...(requireModel && { requireModel }),
      ...(kind === 'symbols' ? { includeAssetStatus: true } : {}),
      ...(category ? { category } : {}),
    };
    // Keep the accepted page boundary while the current catalog rows stream in.
    const accepted = new Set(
      offset ? entries.filter((row) => !row.provisional || row.provisional === 'background')
        .map(({ id }) => id) : [],
    );
    const excluded = (entry: LibraryEntry) =>
      (filters.requireDatasheet && unavailablePdfs.has(`${kind}:${entry.id}`)) ||
      (filters.requireStock && (excludedSupply.current.has(entry.id) || priceAndStock(entry) !== true));
    // Once the catalog has fixed the page order, scrolling can promote this
    // request to background work. Only one previous page keeps checking CAD.
    let detached = false;
    function finishBackground() {
      if (background.current !== control) return;
      background.current = null;
      setEntries((rows) => rows.map((row) =>
        row.provisional === 'background' ? { ...row, provisional: undefined } : row,
      ));
    }
    const onProgress = (value: unknown) => {
      if (control.signal.aborted) return;
      if (detached) {
        if (isLibrarySearchEntry(value, library)) {
          const { entry } = value;
          setEntries((rows) => rows.map((row) =>
            row.id === entry.id && row.provisional === 'background'
              ? mergeCheckedEntry(row, entry, 'background') : row,
          ));
        }
        return;
      }
      if (kind === 'symbols' && online && isLibraryCatalogPage(value, offset)) {
        setPendingPage({
          nextOffset: value.nextOffset,
          advance() {
            if (control.signal.aborted || detached) return;
            detached = true;
            background.current?.abort();
            background.current = control;
            setEntries((rows) => {
              const previous = rows.filter((row) => accepted.has(row.id)).map((row) =>
                row.provisional === 'background' ? { ...row, provisional: undefined } : row,
              );
              const incoming = new Map(rows.map((row) => [row.id, row]));
              for (const id of value.ids) {
                const row = incoming.get(id);
                if (row && !accepted.has(id) && !excluded(row))
                  previous.push({ ...row, provisional: 'background' });
              }
              return previous;
            });
          },
        });
      } else if (isLoadingProgress(value)) setBatchProgress(value);
      else if (kind === 'symbols' && isLibrarySearchEntry(value, library)) {
        const { entry } = value;
        if (accepted.has(entry.id) || excluded(entry) || !matchesSymbolRequirements(entry, input)) return;
        setEntries((current) => {
          const index = current.findIndex((row) => row.id === entry.id);
          const row = mergeCheckedEntry(current[index], entry, 'checking');
          return index < 0 ? [...current, row] : current.with(index, row);
        });
        setSelected((current) => current || entry.id);
      }
    };
    const search = capabilityHost
      ? (capabilityHost.query('library.search', input, {
          signal: control.signal,
          onProgress,
        }) as Promise<LibrarySearchPage>)
      : readLibrarySearch(input, control.signal, onProgress);
    void search
      .then((data) => {
        if (control.signal.aborted) return;
        if (detached) return finishBackground();
        setPendingPage(undefined);
        const incoming = data.entries.filter((entry) => !excluded(entry));
        setEntries((current) => {
          const combined = current.filter((entry) => accepted.has(entry.id));
          const previous = new Map(current.map((entry) => [entry.id, entry]));
          const ids = new Set(accepted);
          for (const entry of incoming) {
            if (ids.has(entry.id)) continue;
            ids.add(entry.id);
            combined.push(mergeCheckedEntry(previous.get(entry.id), entry));
          }
          return combined;
        });
        const consumed = offset + incoming.length;
        const next: number | null =
          isOnlineLibrary(library) || kind === 'symbols' || requireModel || filtering
            ? (data.nextOffset ?? null)
            : incoming.length && consumed < data.total
              ? consumed
              : null;
        setNextOffset(next);
        if (!isOnlineLibrary(library)) {
          setLibraries(data.libraries);
          setTotal(data.total);
        }
        setSelected((current) =>
          accepted.has(current) || incoming.some((entry) => entry.id === current)
            ? current
            : (incoming[0]?.id ?? accepted.values().next().value ?? ''),
        );
        setBatchProgress(null);
        setBusy(false);
      })
      .catch((e) => {
        if (!control.signal.aborted) {
          if (detached) return finishBackground();
          setPendingPage(undefined);
          // A failed CAD/STEP check need not erase the verified catalog or its
          // independent quote. Retry replaces only this page at the same cursor.
          if (online && kind === 'symbols')
            setEntries((current) =>
              current.map((row) =>
                row.provisional === 'checking' ? { ...row, provisional: 'interrupted' } : row,
              ),
            );
          setResultsError(e.message);
          setBatchProgress(null);
          setBusy(false);
        }
      });
    return () => {
      if (!detached) control.abort();
    };
  }, [kind, submittedQuery, library, category, offset, retry, capabilityHost, exactFootprint, project, projectDrawings?.entries, requireModel, filters, targetCount]);
  // Keep one viewport ahead. Recheck after each completed cursor even when
  // filtering or deduplication added no rows and there was no scroll event.
  useLayoutEffect(() => {
    const list = results.current;
    const cursor = resultsLoading ? pendingPage?.nextOffset : nextOffset;
    if (
      !list || resultsError || project || exactFootprint ||
      confirming || pdfExpanded || cursor == null || cursor <= offset
    ) return;
    let requested = false;
    const prefetch = () => {
      if (requested || !list.clientHeight) return;
      const remaining = list.scrollHeight - list.scrollTop - list.clientHeight;
      if (remaining > list.clientHeight) return;
      requested = true;
      if (resultsLoading) pendingPage?.advance();
      setPendingPage(undefined);
      setBusy(true);
      setOffset(cursor);
    };
    const observer = new ResizeObserver(prefetch);
    observer.observe(list);
    list.addEventListener('scroll', prefetch, { passive: true });
    prefetch();
    return () => {
      observer.disconnect();
      list.removeEventListener('scroll', prefetch);
    };
  }, [resultsLoading, resultsError, project, exactFootprint, confirming, pdfExpanded, nextOffset, pendingPage, offset, visibleCount]);
  useEffect(() => {
    const restored = restoredDetail.current;
    restoredDetail.current = null;
    if (restored?.selected === selected && restored.detail) {
      setError('');
      return;
    }
    setDetail(null);
    setError('');
    setFootprintUnavailable(false);
    setModelAvailability(null);
    setUnit(1);
    setModel(0);
    if (project || !selected) return;
    const control = new AbortController();
    void Promise.resolve()
      .then(() => {
        control.signal.throwIfAborted();
        return (
          (kind === 'footprints' && projectSource && readProjectFootprint(projectSource, selected)) ||
          readLibraryDetail(kind, selected, control.signal, capabilityHost)
        );
      })
      .then((value) => {
        const data = value as Detail;
        if (control.signal.aborted) return;
        setDetail(data);
        if ('models' in data) {
          const query = submittedQuery.trim().toLowerCase();
          const matchedModel = data.models.findIndex(({ path }) => {
            const file = path.split(/[\\/]/).at(-1)?.toLowerCase() ?? '';
            return query && (query === file || query === file.replace(/\.(?:step|stp|wrl)$/i, ''));
          });
          const assignedModel = initialModelPath ? modelReferenceKey(initialModelPath) : undefined;
          const index =
            matchedModel >= 0
              ? matchedModel
              : data.models.findIndex(({ path }) => modelReferenceKey(path) === assignedModel);
          if (index >= 0) setModel(index);
        }
        // Only the checked search owns the row's CAD status. Detail may contain
        // an unverified model reference or a temporary package warning.
        if ('symbol' in data && data.hasDatasheet !== undefined)
          setEntries((current) => {
            const index = current.findIndex((entry) => entry.id === data.id);
            if (index < 0 || current[index].hasDatasheet === data.hasDatasheet) return current;
            return current.with(index, { ...current[index], hasDatasheet: data.hasDatasheet });
          });
      })
      .catch((e) => {
        if (!control.signal.aborted) {
          setError(e.message);
          if (kind === 'footprints') setFootprintUnavailable(isLibraryAssetUnavailable(e));
        }
      });
    return () => control.abort();
  }, [
    kind,
    selected,
    capabilityHost,
    initialModelPath,
    previewRetry,
    projectSource,
    requireModel,
    submittedQuery,
    project,
  ]);
  const footprintDetail = detail && 'models' in detail ? detail : null;
  const projectLibraryId = footprintDetail?.projectAssets ? footprintDetail.id : undefined;
  const loadProjectModel = useCallback(
    (signal: AbortSignal) =>
      previewProjectComponentModel(projectSource!, fileId, { libraryId: projectLibraryId! }, model, signal),
    [fileId, model, projectLibraryId, projectSource],
  );
  const projectModel = footprintDetail?.projectAssets
    ? footprintModels(footprintDetail.footprint)[model]
    : undefined;
  const modelErrors =
    modelAvailability?.detail === footprintDetail ? modelAvailability.unavailable : undefined;
  const modelError = modelErrors?.[model];
  const hasPreviewableModel = footprintDetail?.models.some((_, index) => !modelErrors?.[index]);
  const modelReason = hasPreviewableModel ? undefined : modelError || noModel;
  const selectedModelIssue = modelError || modelReason;
  const footprintReason =
    footprintDetail && !canPreviewFootprint(footprintDetail.footprint) ? noFootprintPreview : '';
  const invalid =
    detail && 'error' in detail && detail.error
      ? detail.error
      : requireModel && footprintDetail
        ? selectedModelIssue
        : '';
  const ready =
    canChoose &&
    !confirming &&
    (!resultsLoading || hasEntries) &&
    (!filters.requireStock || (!!listedEntry && priceAndStock(listedEntry) === true)) &&
    !error &&
    (project
      ? !!projectEntry && !!projectPreview?.element
      : detail?.id === selected &&
        !!detail &&
        !invalid &&
        (!requireModel || (verifiedModel?.detail === footprintDetail && verifiedModel.index === model)));
  const footerError =
    confirmationError ||
    projectPreview?.error ||
    resultsError ||
    (!footprintUnavailable && error) ||
    packagePreviewError ||
    (!requireModel && invalid) ||
    (failedCategories && (
      <>Categories · <span>{categoryStatus.error}</span></>
    ));
  const retryLabel = resultsError
    ? 'Retry loading results'
    : (error && selected && !footprintUnavailable) || packagePreviewError
      ? 'Retry loading preview'
      : !invalid && failedCategories
        ? 'Retry categories'
        : '';
  const refreshAction = (
    <FooterAction
      label={placement ? 'Refresh' : retryLabel}
      title={retryLabel || undefined}
      icon={placement ? undefined : RotateCw}
      variant="secondary"
      disabled={refreshDisabled}
      onClick={refreshLibrary}
      onKeyDown={blockComposingActivation}
    />
  );
  const choose = () => {
    if (ready && !chosen.current && !composing.current) {
      chosen.current = true;
      const request = new AbortController();
      confirmationRequest.current = request;
      const confirmation = projectEntry
        ? projectDrawings?.open(projectEntry.id)
        : detail && onChoose(detail, unit, model, request.signal);
      if (!confirmation) {
        confirmationRequest.current = null;
        return;
      }
      setConfirming(true);
      setConfirmationError('');
      void confirmation
        .catch((error: Error) => {
          if (request.signal.aborted) return;
          chosen.current = false;
          setConfirming(false);
          setConfirmationError(error.message);
        })
        .finally(() => {
          if (confirmationRequest.current === request) confirmationRequest.current = null;
        });
    }
  };
  function closeChooser() {
    confirmationRequest.current?.abort();
    onClose();
  }
  function navigate(event: KeyboardEvent<HTMLElement>, focusResult: boolean) {
    if (composing.current || event.nativeEvent.isComposing || event.keyCode === 229) {
      if (event.key === 'Enter' || event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
      }
      return;
    }
    if (event.key === 'Enter') {
      event.preventDefault();
      event.stopPropagation();
      if (!event.repeat) choose();
      return;
    }
    if (!['ArrowDown', 'ArrowUp'].includes(event.key) || !hasEntries)
      return;
    event.preventDefault();
    const index = displayedEntries.findIndex((entry) => entry.id === selected);
    const nextIndex = Math.max(
      0,
      Math.min(displayedEntries.length - 1, index + (event.key === 'ArrowDown' ? 1 : -1)),
    );
    const next = displayedEntries[nextIndex];
    if (!next) return;
    if (next.id !== selected) selectEntry(next.id);
    const row = results.current?.querySelector<HTMLButtonElement>(`[data-index="${nextIndex}"]`);
    row?.scrollIntoView({ block: 'nearest' });
    if (focusResult) row?.focus({ preventScroll: true });
  }
  return (
    <Dialog
      wide
      className={`library-chooser${kind === 'footprints' ? ' footprint-chooser assignment-dialog' : ''}`}
      title={title ?? (kind === 'symbols' ? 'Choose symbol' : 'Choose footprint')}
      label={label ?? (kind === 'symbols' ? 'Components' : 'Footprints')}
      icon={<Library size={20} />}
      onClose={closeChooser}
      footer={
        pdfExpanded ? (
          <div className="library-pdf-expanded-footer" ref={setExpandedPdfFooter} />
        ) : (
          <>
            {footerError && (
              <div className="library-footer-feedback">
                <p role="alert">{footerError}</p>
                {!placement && retryLabel && !confirmationError && refreshAction}
              </div>
            )}
            <div className="dialog-footer-actions">
              {projectDrawings && (
                <FooterAction label="Cancel" variant="secondary" onClick={closeChooser} onKeyDown={blockComposingActivation} />
              )}
              {placement && refreshAction}
              <FooterAction
                label={chooseLabel}
                disabled={!ready}
                busy={confirming}
                busyLabel="Preparing…"
                onClick={choose}
                onKeyDown={blockComposingActivation}
              />
            </div>
          </>
        )
      }
    >
      <div className="library-chooser-browse" hidden={pdfExpanded}>
        {header}
        <div className="library-filter" inert={confirming}>
          <LibrarySourceSelect
            kind={kind}
            library={library}
            category={category}
            libraries={libraries}
            capabilityHost={capabilityHost}
            reload={categoryReload}
            onStatus={setCategoryStatus}
            onChange={changeLibrary}
            includeProjectDrawings={!!projectDrawings}
          />
          <span className="library-result-status" role="status">
            {exactFootprint
              ? detail ? '1 result' : loadingPreview ? 'Loading…' : 'Unavailable'
              : resultsLoading
              ? offset
                ? 'Loading…'
                : 'Searching…'
              : resultsError && !entries.length
                ? 'Unavailable'
                : !project && (online || requireModel || filtering)
                  ? `${visibleCount.toLocaleString()} ${visibleCount === 1 ? 'result' : 'results'} loaded`
                  : `${total.toLocaleString()} results`}
          </span>
        </div>
        <div className="library-search-row" inert={confirming}>
          <SearchField
            className="library-search"
            autoFocus
            aria-label={
              project
                ? 'Search project drawings'
                : requireModel
                  ? 'Search models'
                  : kind === 'symbols'
                    ? 'Search components'
                    : 'Search footprints'
            }
            clearLabel="Clear library search"
            placeholder={
              project
                ? 'Search reference, value or library…'
                : requireModel
                  ? 'Search model or package…'
                  : kind === 'symbols'
                    ? 'Search name, part number or package…'
                    : 'Search footprint or package…'
            }
            value={query}
            composing={composing}
            onChange={setQuery}
            suggestions={
              kind === 'symbols' && librarySource === 'KiCad'
                ? {
                    label: 'Common KiCad part numbers',
                    options:
                      query === submittedQuery ? [] : commonSymbolMatches(query, library).names,
                    onSelect: (name) => submitSearch(filters, name),
                  }
                : undefined
            }
            onKeyDown={(event) => {
              if (
                event.key === 'Enter' &&
                !composing.current &&
                !event.nativeEvent.isComposing &&
                event.keyCode !== 229
              ) {
                event.preventDefault();
                event.stopPropagation();
                if (!event.repeat) submitSearch();
              } else navigate(event, false);
            }}
          />
          <button
            type="button"
            className="dialog-button secondary"
            data-pending={query !== submittedQuery || undefined}
            aria-description={query !== submittedQuery ? 'Search to update the results' : undefined}
            onPointerDown={(event) => {
              if (composing.current) event.preventDefault();
            }}
            onClick={() => submitSearch()}
            onKeyDown={blockComposingActivation}
          >
            Search
          </button>
          {!project && (
            <div
              className="library-requirements"
              role="group"
              aria-label="Search filters"
              onKeyDown={(event) => {
                blockComposingActivation(event);
                if (event.key === 'Enter' || event.key === ' ') {
                  event.stopPropagation();
                  if (event.repeat) event.preventDefault();
                }
              }}
            >
              {requirementOptions.map(([key, text, Icon, hint]) => {
                if (key === 'requireFootprint' && kind !== 'symbols') return null;
                if (key === 'pinMatch' && !canMatchPins) return null;
                if (key === 'requireStock' && !online) return null;
                const supported = key === 'pinMatch' || supportsLibraryRequirement(key, kind, library);
                const fixed = requireModel && key === 'requireModel';
                const description = !supported
                  ? 'Choose HQ Online or JLCPCB for part-specific information'
                  : key === 'pinMatch'
                    ? `${hint} (${targetCount})`
                    : hint;
                return (
                  <button
                    type="button"
                    key={key}
                    aria-label={key === 'pinMatch' ? text : `Require ${text}`}
                    aria-pressed={fixed || !!filters[key]}
                    title={fixed ? '3D model required for model selection' : `${text} · ${description}`}
                    disabled={fixed || !supported}
                    onClick={() => {
                      const next = { ...filters };
                      if (next[key]) delete next[key];
                      else next[key] = true;
                      submitSearch(next);
                    }}
                  >
                    <Icon size={16} aria-hidden="true" />
                    {key === 'pinMatch' && <span>{text}</span>}
                  </button>
                );
              })}
              {kind === 'symbols' && (
                <PinFilters
                  filters={filters}
                  draft={pinDraft}
                  onDraft={setPinDraft}
                  composing={composing}
                  onApply={(next) => {
                    setPinDraft(undefined);
                    submitSearch(next);
                  }}
                />
              )}
            </div>
          )}
        </div>
        <div
          className={`library-browser${kind === 'footprints' ? ' assignment-browser' : ''}${hasEntries ? '' : ' library-browser-empty'}`}
          inert={confirming}
        >
          <div
            ref={results}
            className={`library-results${kind === 'symbols' && !project ? ' library-component-results' : ''}`}
            data-library-source={librarySource}
            aria-label="Library results"
            aria-busy={resultsLoading}
            onKeyDown={(event) => {
              if (event.target instanceof HTMLButtonElement && event.target.hasAttribute('data-index'))
                navigate(event, true);
            }}
          >
            <SymbolResultColumns results={results} composing={composing}>
              {hasEntries &&
                kind === 'symbols' &&
                !project &&
                [...textColumns, ...assetColumns].map(([column, label, HeaderIcon]) => {
                  const direction = activeSort?.column === column ? activeSort.direction : null;
                  const SortIcon = direction === 'ascending' ? ChevronUp : ChevronDown;
                  return (
                    <button
                      key={column}
                      type="button"
                      data-asset-column={HeaderIcon ? column : undefined}
                      aria-label={`Sort by ${label}`}
                      aria-pressed={!!direction}
                      aria-description={direction ? `Sorted ${direction}` : undefined}
                      title={direction ? `${label}: sorted ${direction}` : `Sort by ${label}`}
                      onPointerDown={(event) => {
                        if (composing.current) event.preventDefault();
                      }}
                      onKeyDown={(event) => {
                        blockComposingActivation(event);
                        if (event.repeat && (event.key === 'Enter' || event.key === ' '))
                          event.preventDefault();
                      }}
                      onClick={() => sortSymbols(column)}
                    >
                      {HeaderIcon ? (
                        <HeaderIcon size={16} aria-hidden="true" />
                      ) : (
                        <span>{label}</span>
                      )}
                      <SortIcon className="library-sort-icon" size={10} aria-hidden="true" />
                    </button>
                  );
                })}
            </SymbolResultColumns>
            {displayedEntries.map((entry, index) => (
              <LibraryResultButton
                key={entry.id}
                entry={entry}
                index={index}
                columns={kind === 'symbols' && !project ? assetColumns : undefined}
                project={project}
                onSelect={selectEntry}
                onChoose={selected === entry.id ? choose : undefined}
              />
            ))}
            {!hasEntries && loadingInitial && (
              <WorkspaceLoading
                panel
                label="Loading library"
                detail={loadedBatchCount}
                progress={progress ?? undefined}
              />
            )}
            {!resultsLoading && !loadingPreview && !hasEntries && !error && !resultsError && (
              <div className="library-empty-state">
                <span className="library-empty-icon">
                  <SearchX size={20} aria-hidden="true" />
                </span>
                <h3>{`No matching ${requireModel ? 'models' : kind}.`}</h3>
              </div>
            )}
            {hasEntries && resultsLoading && (
              <div
                className="library-page-loading"
                role="status"
                aria-label={loadingCaption}
                aria-description={loadedBatchCount}
              >
                <LoadingSignal size={20} label={loadingCaption} progress={progress ?? undefined} />
                <span className="loading-message">
                  <span className="loading-caption">{loadingCaption}</span>
                  {loadedBatchCount && <span className="loading-caption">{loadedBatchCount}</span>}
                </span>
              </div>
            )}
          </div>
          <div className={`library-detail${kind === 'footprints' ? ' assignment-detail' : ''}`}>
            {detailHeading && (
              <div className="library-detail-heading">
                <div className={kind === 'symbols' && !project ? 'library-symbol-identity' : undefined}>
                  <strong className="library-detail-title">
                    {project ? `${detailHeading.name} · ${detailHeading.description}` : detailHeading.name}
                  </strong>
                  <small className="library-detail-id" title={project ? detailHeading.library : detailHeading.id}>
                    {project ? detailHeading.library : detailHeading.id}
                  </small>
                </div>
                {!project && !pdfActive && detail?.id === detailHeading.id &&
                  'symbol' in detail && detail.units > 1 && (
                  <Select
                    compact
                    triggerClassName="library-symbol-unit"
                    popupMatchWidth="content"
                    label="Symbol unit"
                    value={String(unit)}
                    options={Array.from({ length: detail.units }, (_, i) => ({
                      value: String(i + 1),
                      label: `Unit ${i + 1}`,
                    }))}
                    onChange={(v) => setUnit(Number(v))}
                  />
                )}
              </div>
            )}
            {project ? (
              projectPreview?.element && (
                <section className="assignment-preview-stage" aria-label="Drawing preview">{projectPreview.element}</section>
              )
            ) : detail ? (
              <>
                {'symbol' in detail ? (
                  <LibrarySymbolPreview
                    key={detail.id}
                    detail={detail}
                    checkedPreview={listedEntry?.footprintPreview}
                    unit={unit}
                    host={capabilityHost}
                    error={packagePreviewError}
                    onError={setPackagePreviewError}
                    retry={packagePreviewRetry}
                    pdfActive={pdfActive}
                    pdfTab={pdfTab}
                    onSelectDrawing={selectDrawing}
                  />
                ) : (
                  <>
                    <section
                      key={detail.id}
                      className="assignment-preview-stage"
                      aria-label={requireModel ? 'Model preview' : 'Footprint preview'}
                    >
                      {requireModel ? (
                        selectedModelIssue ? (
                          <p role="status">{selectedModelIssue}</p>
                        ) : (
                          <ModelPreview
                            key={model}
                            id={detail.id}
                            index={model}
                            load={projectLibraryId ? loadProjectModel : undefined}
                            model={projectModel}
                            onReady={() => setVerifiedModel({ detail, index: model })}
                            onUnavailable={(message) =>
                              setModelAvailability((current) => ({
                                detail,
                                unavailable: {
                                  ...(current?.detail === detail ? current.unavailable : undefined),
                                  [model]: message,
                                },
                              }))
                            }
                          />
                        )
                      ) : footprintReason ? (
                        <p role="status">{footprintReason}</p>
                      ) : (
                        <FootprintPreview footprint={detail.footprint} />
                      )}
                    </section>
                    {requireModel && detail.models.length > 1 && (
                      <LibraryModelSelect
                        models={detail.models}
                        index={model}
                        unavailable={modelErrors}
                        onChange={(index) => {
                          setConfirmationError('');
                          setModel(index);
                        }}
                      />
                    )}
                  </>
                )}
              </>
            ) : (
              error && kind === 'symbols' && pdfTab && (
                <div className="preview-tabs">
                  <button disabled title={error}>Symbol</button>
                  <button disabled title={error}>Footprint</button>
                  <button disabled title={error}>Model</button>
                  {pdfTab}
                </div>
              )
            )}
            {pdfEntry && !pdfReason && (
              <LibraryDatasheet
                key={`pdf:${kind}:${pdfEntry.id}`}
                id={pdfEntry.id}
                kind={kind}
                name={pdfEntry.name}
                active={pdfActive}
                expanded={pdfExpanded}
                expandedBody={expandedPdfBody}
                expandedFooter={expandedPdfFooter}
                onExpandedChange={(expanded) => setExpandedPdfId(expanded ? pdfEntry.id : undefined)}
                canOperate={canUsePdf}
                source={pdfSource}
                onUnavailable={markPdfUnavailable}
              />
            )}
            {!detail && (footprintUnavailable ? (
              <p role="status">{error}</p>
            ) : failedPreviewEntry ? (
              <>
                <div className="library-detail-sections">
                  <LibraryInfoSection title="Basic information" wide>
                    <LibraryInfoRows
                      rows={[
                        ['Source', catalogLabels[provider]],
                        ...(failedPreviewEntry.manufacturer
                          ? [
                              ['Manufacturer', failedPreviewEntry.manufacturer] as [
                                string,
                                ReactNode,
                              ],
                            ]
                          : []),
                        ...(failedPreviewEntry.package
                          ? [['Package', failedPreviewEntry.package] as [string, ReactNode]]
                          : []),
                      ]}
                    />
                  </LibraryInfoSection>
                  {failedPreviewEntry.description && (
                    <LibraryInfoSection title="Description" wide>
                      <p>{failedPreviewEntry.description}</p>
                    </LibraryInfoSection>
                  )}
                </div>
              </>
            ) : loadingPreview ? (
              <WorkspaceLoading panel label="Loading preview" />
            ) : null)}
            {detail && <LibraryInformation detail={detail} requireModel={requireModel} />}
            {detail?.library === 'JLCPCB' && detail.attribution && (
              <JlcpcbAttribution key={detail.id} notice={detail.attribution.notice} />
            )}
            {priceSource && selectedEntry && (
              <LibraryPricing
                key={`${kind}:${selectedEntry.id}`}
                id={selectedEntry.id}
                source={priceSource}
                loadingPreview={loadingPreview}
                onChecked={recordPrice}
                composing={() => composing.current}
                onKeyDown={blockComposingActivation}
              />
            )}
          </div>
        </div>
      </div>
      <div className="library-pdf-expanded-slot" hidden={!pdfExpanded} ref={setExpandedPdfBody} />
    </Dialog>
  );
}
