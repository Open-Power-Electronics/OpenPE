'use client';
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import {
  CircleAlert,
  Search,
  SearchX,
  Library,
  RotateCw,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Minus,
  Square,
  SquareCheck,
} from 'lucide-react';
import { api } from '@/lib/bridge';
import { readLibraryPrice } from '@/lib/library-references';
import type { CapabilityHost } from '@/api/capabilities';
import {
  catalogSource,
  footprintSearchTerm,
  isLibraryAssetUnavailable,
  isLibraryPriceSource,
  isOnlineLibrary,
  libraryPackageQuery,
  libraryPriceSources,
  onlineFootprintLibrary,
  propertyValue,
  type LibraryEntry,
  type LibraryPrice,
  type LibraryPriceSource,
  type SymbolDetail,
} from '@/lib/library';
import {
  isLibrarySearchProgress,
  readLibrarySearch,
  type LibrarySearchPage,
  type LibrarySearchProgress,
} from '@/lib/library-search';
import { child, children, val, type SExpr } from '@/lib/sexpr';
import { parseProject } from '@/lib/project';
import { projectFootprintSource } from '@/lib/library-project-assets';
import { footprintModels } from '@/lib/pcb-models';
import { previewProjectComponentModel } from '@/lib/pcb-preview-cache';
import { modelReferenceKey } from '@/lib/example-model-paths';
import Dialog from './Dialog';
import FooterAction from './FooterAction';
import LibraryDatasheet from './LibraryDatasheet';
import Select from './Select';
import LibrarySourceSelect, {
  projectDrawingSource,
  type LibraryCategoryReload,
  type LibraryCategoryStatus,
} from './LibrarySourceSelect';
import SymbolPreview from './SymbolPreview';
import FootprintPreview, { canPreviewFootprint } from './FootprintPreview';
import LoadingSignal from './LoadingSignal';
import WorkspaceLoading from './WorkspaceLoading';
const ModelPreview = lazy(() => import('./ModelPreview'));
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
const symbolColumns = [
  ['name', 'Name'],
  ['package', 'Package'],
  ['footprint', 'Footprint'],
  ['model', 'Model'],
] as const;
type SymbolColumn = (typeof symbolColumns)[number][0];
type SymbolSort = { column: SymbolColumn; direction: 'ascending' | 'descending' };
type AssetStatus = 'yes' | 'no' | 'unknown';
type SymbolAssets = { footprint: AssetStatus; model: AssetStatus };
const symbolAssetStates: Record<
  NonNullable<LibraryEntry['footprintPreview']> | 'unknown',
  SymbolAssets
> = {
  unavailable: { footprint: 'no', model: 'no' },
  '2d': { footprint: 'yes', model: 'no' },
  '2d-and-3d': { footprint: 'yes', model: 'yes' },
  unknown: { footprint: 'unknown', model: 'unknown' },
};
const assetRank: Record<AssetStatus, number> = { yes: 1, no: 0, unknown: 0 };
const assetLabels: Record<AssetStatus, string> = {
  yes: 'Available',
  no: 'Unavailable',
  unknown: 'Unknown',
};
const assetIcons = { yes: SquareCheck, no: Square, unknown: Minus };
const catalogCollator = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });

function symbolPackage(entry: LibraryEntry) {
  return entry.package || entry.footprint?.split(':').at(-1) || '';
}

function listedSymbolAssets(entry: LibraryEntry) {
  return symbolAssetStates[entry.footprintPreview ?? 'unknown'];
}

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
  const firstAsset = listedSymbolAssets(first)[column];
  const secondAsset = listedSymbolAssets(second)[column];
  return (
    Number(firstAsset === 'unknown') - Number(secondAsset === 'unknown') ||
    sign * (assetRank[firstAsset] - assetRank[secondAsset])
  );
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
  verifiedModelMissing,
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
  verifiedModelMissing: boolean;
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
  const packageReason =
    packageUnavailable ||
    (detail.footprintPreview === 'unavailable' ? detail.warning || noFootprintPreview : '') ||
    (!identity ? 'This symbol has no linked footprint.' : '');
  const footprintReason =
    packageReason ||
    (footprint && !canPreviewFootprint(footprint.footprint) ? noFootprintPreview : '');
  const hasNoModel =
    verifiedModelMissing || (footprint ? !footprint.models.length : detail.footprintPreview === '2d');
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
            <Suspense fallback={<WorkspaceLoading panel label="Loading 3D model" />}>
              <ModelPreview
                key={modelIndex}
                id={footprint.id}
                index={modelIndex}
                active={!pdfActive && activeTab === '3d'}
                onUnavailable={(message) =>
                  setUnavailableModels((current) => ({ ...current, [modelIndex]: message }))
                }
              />
            </Suspense>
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
const priceSourceLabels = { lcsc: 'LCSC Electronics', huaqiu: 'HQ Online' };
const priceSourceOptions = libraryPriceSources.map((value) => ({
  value,
  label: priceSourceLabels[value],
}));
const priceSourceNames = priceSourceOptions.map(({ label }) => label);

function LibraryPricing({
  id,
  kind,
  defaultSource,
  composing,
  onKeyDown,
}: {
  id: string;
  kind: 'symbols' | 'footprints';
  defaultSource: LibraryPriceSource;
  composing: () => boolean;
  onKeyDown: (event: KeyboardEvent<HTMLButtonElement>) => void;
}) {
  const pending = useRef<AbortController | null>(null);
  const [source, setSource] = useState(defaultSource);
  const [quotes, setQuotes] = useState<Partial<Record<LibraryPriceSource, LibraryPrice>>>({});
  const [loading, setLoading] = useState(false);
  const [failure, setFailure] = useState<'service' | 'quote' | null>(null);
  useEffect(() => () => pending.current?.abort(), []);
  const quote = quotes[source];
  const sourceLabel = priceSourceLabels[source];

  function changeSource(value: string) {
    if (composing() || !isLibraryPriceSource(value) || value === source) return;
    pending.current?.abort();
    pending.current = null;
    setLoading(false);
    setFailure(null);
    setSource(value);
  }

  async function refresh() {
    if (pending.current || composing()) return;
    const request = new AbortController();
    pending.current = request;
    setLoading(true);
    setFailure(null);
    try {
      const data = await readLibraryPrice({ id, kind, source }, request.signal);
      if (!request.signal.aborted) setQuotes((previous) => ({ ...previous, [source]: data }));
    } catch (error) {
      if (!request.signal.aborted)
        setFailure(
          error instanceof Error && 'code' in error && error.code === 'LIBRARY_PRICE_SERVICE'
            ? 'service'
            : 'quote',
        );
    } finally {
      if (pending.current === request) {
        pending.current = null;
        if (!request.signal.aborted) setLoading(false);
      }
    }
  }

  const checkedAt = quote ? new Date(quote.checkedAt) : null;
  const hasPrices = Boolean(quote?.offers.length);
  const checkedTime = checkedAt && (hasPrices || (!loading && !failure)) && (
    <span className="library-price-checked">
      {failure || loading ? 'Last checked ' : 'Checked '}
      <time dateTime={checkedAt.toISOString()} title={checkedAt.toLocaleString('en-US')}>
        {checkedAt.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}
      </time>
    </span>
  );
  const priceActionLabel = failure ? 'Retry price check' : quote ? 'Refresh price' : 'Check price';
  let status = '';
  if (loading) status = `Checking ${sourceLabel}…`;
  else if (failure === 'service')
    status = window.openpe
      ? 'Price service unavailable. Restart OpenPE and try again.'
      : 'Price service unavailable. Reload the browser preview and try again.';
  else if (failure) status = 'Could not check prices. Try again.';
  else if (quote && !hasPrices) status = `No USD quote from ${sourceLabel} for this component.`;
  return (
    <section className="library-info-section library-pricing" aria-label="Price">
      <div className="library-pricing-heading">
        <h3>Price</h3>
        <div className="library-price-controls">
          <Select
            compact
            label="Price source"
            value={source}
            options={priceSourceOptions}
            fitLabels={priceSourceNames}
            onBeforeOpen={() => !composing()}
            onChange={changeSource}
            popupMatchWidth="content"
          />
          <button
            type="button"
            className="icon-button"
            aria-label={priceActionLabel}
            title={priceActionLabel}
            aria-disabled={loading}
            onClick={() => void refresh()}
            onKeyDown={onKeyDown}
          >
            <RotateCw size={16} aria-hidden="true" />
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
                    <th scope="col">Unit price (USD)</th>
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
            ['Source', catalogSource(detail.library)],
            ['Library', detail.library],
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

const symbolBatchSize = 16;
type BrowseSnapshot = {
  ready: boolean;
  query: string;
  submittedQuery: string;
  library: string;
  category: string;
  entries: LibraryEntry[];
  symbolResultLimit: number;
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
  const [entries, setEntries] = useState<LibraryEntry[]>([]),
    [libraries, setLibraries] = useState<string[]>([]);
  const [total, setTotal] = useState(0),
    [offset, setOffset] = useState(0),
    [selected, setSelected] = useState(initialFootprintId ?? '');
  const [exactFootprint, setExactFootprint] = useState(Boolean(initialFootprintId));
  const [symbolResultLimit, setSymbolResultLimit] = useState(symbolBatchSize);
  const [nextOffset, setNextOffset] = useState<number | null>(null);
  const [resultsError, setResultsError] = useState('');
  const [batchProgress, setBatchProgress] = useState<LibrarySearchProgress | null>(null);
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
  const [busy, setBusy] = useState(!initialFootprintId),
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
  const displayedEntries = useMemo<LibraryEntry[]>(() => {
    if (exactFootprint && detail) {
      const { footprint: _footprint, ...entry } = detail;
      return [entry];
    }
    if (kind !== 'symbols' || project) return entries;
    const visible = entries.slice(0, symbolResultLimit);
    return symbolSort
      ? visible.toSorted((first, second) => compareSymbolRows(first, second, symbolSort))
      : visible;
  }, [detail, entries, exactFootprint, kind, project, symbolResultLimit, symbolSort]);
  const listedEntry = entries.find((entry) => entry.id === selected);
  const selectedEntry = detail?.id === selected ? detail : listedEntry;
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
  const pdfSource =
    pdfEntry?.library === 'NextPCB' ? 'huaqiu' : pdfEntry?.library === 'JLCPCB' ? 'jlcpcb' : undefined;
  const pdfReason =
    !pdfEntry || !pdfSource
      ? 'This library has no PDF preview.'
      : unavailablePdfs.has(`${kind}:${pdfEntry.id}`)
        ? 'No PDF is available for this component.'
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
  const packageSearch = online && libraryPackageQuery(submittedQuery) !== undefined;
  const manualPaging = packageSearch || requireModel;
  const needsSymbolPage =
    kind === 'symbols' &&
    !manualPaging &&
    entries.length < symbolResultLimit &&
    !resultsError &&
    nextOffset !== null &&
    nextOffset > offset;
  const loadingDefaultPages =
    kind === 'symbols' && symbolResultLimit === symbolBatchSize && offset > 0;
  const resultsLoading = busy || needsSymbolPage;
  const loadingInitial = !error && !resultsError && resultsLoading;
  const loadedBatchCount = batchProgress
    ? `${batchProgress.completed} / ${batchProgress.total}`
    : undefined;
  const visibleCount = displayedEntries.length;
  const hasEntries = visibleCount > 0;
  const canLoadMore =
    (online || kind === 'symbols' || requireModel) &&
    (nextOffset !== null || visibleCount < entries.length) &&
    !resultsError;
  const chooseLabel =
    actionLabel ?? (requireModel ? 'Update' : kind === 'symbols' ? 'Place' : 'Assign');
  const loadingPreview = !project && !!selected && !detail && !error;
  const retryDisabled = confirming || resultsLoading || retryingCategories || loadingPreview;
  function blockComposingActivation(event: KeyboardEvent<HTMLElement>) {
    if (composing.current || event.nativeEvent.isComposing || event.keyCode === 229) {
      event.preventDefault();
      event.stopPropagation();
    }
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
      const first = column === 'footprint' || column === 'model' ? 'descending' : 'ascending';
      if (previous?.column !== column) return { column, direction: first };
      if (previous.direction !== first) return null;
      return { column, direction: first === 'ascending' ? 'descending' : 'ascending' };
    });
  }
  function invalidate() {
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
    setSymbolResultLimit(symbolBatchSize);
    setTotal(0);
    setNextOffset(null);
    setSelected('');
    setDetail(null);
    setConfirmationError('');
    chosen.current = false;
  }
  function loadMore() {
    if (resultsLoading || resultsError || (nextOffset === null && visibleCount === entries.length))
      return;
    if (kind === 'symbols') setSymbolResultLimit(symbolResultLimit + symbolBatchSize);
    if (nextOffset !== null && (kind === 'footprints' || manualPaging)) {
      setBusy(true);
      setOffset(nextOffset);
    }
  }
  function selectEntry(id: string) {
    if (id === selected) return;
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
  }
  function submitSearch() {
    if (composing.current) return;
    invalidate();
    setSubmittedQuery(query);
    setOffset(0);
    setRetry((value) => value + 1);
  }
  function retryLibraryRequest() {
    if (composing.current || retryDisabled) return;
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
    }
  }
  function changeLibrary(nextLibrary: string, nextCategory: string) {
    if (nextLibrary === library && nextCategory === category) return;
    setCategoryReload(null);
    const source = librarySource;
    const nextSource = nextLibrary === projectDrawingSource ? projectDrawingSource : catalogSource(nextLibrary);
    if (source !== nextSource)
      sourceSnapshots.current.set(source, {
        ready: !resultsLoading && !resultsError,
        query,
        submittedQuery,
        library,
        category,
        entries,
        symbolResultLimit,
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
      setQuery(previous?.query ?? '');
      setSubmittedQuery(previous ? previous.submittedQuery : '');
    } else setSubmittedQuery(query);
    if (previous?.ready && previous.library === nextLibrary && previous.category === nextCategory) {
      restoredSearch.current = true;
      restoredDetail.current = previous;
      setSubmittedQuery(previous.submittedQuery);
      setEntries(previous.entries);
      setSymbolResultLimit(previous.symbolResultLimit);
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
    if (offset === 0) {
      setError('');
      setEntries([]);
      setTotal(0);
      setNextOffset(null);
      setSelected('');
      setDetail(null);
    }
    const input = {
      kind,
      query: submittedQuery,
      library,
      offset,
      ...(requireModel && { requireModel }),
      ...(kind === 'symbols' ? { includeAssetStatus: true } : {}),
      ...(category ? { category } : {}),
    };
    const onProgress = (value: unknown) => {
      if (!control.signal.aborted && isLibrarySearchProgress(value)) setBatchProgress(value);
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
        const incoming = data.entries;
        setEntries((current) => {
          const combined = offset === 0 ? [] : [...current];
          const ids = new Set(combined.map((entry) => entry.id));
          for (const entry of incoming) {
            if (ids.has(entry.id)) continue;
            ids.add(entry.id);
            combined.push(entry);
          }
          return combined;
        });
        const consumed = offset + incoming.length;
        const next: number | null =
          isOnlineLibrary(library) || kind === 'symbols' || requireModel
            ? (data.nextOffset ?? null)
            : incoming.length && consumed < data.total
              ? consumed
              : null;
        setNextOffset(next);
        if (!isOnlineLibrary(library)) {
          setLibraries(data.libraries);
          setTotal(data.total);
        }
        if (incoming.length) setSelected((current) => current || incoming[0].id);
        setBatchProgress(null);
        setBusy(false);
      })
      .catch((e) => {
        if (!control.signal.aborted) {
          setResultsError(e.message);
          setBatchProgress(null);
          setBusy(false);
        }
      });
    return () => control.abort();
  }, [kind, submittedQuery, library, category, offset, retry, capabilityHost, exactFootprint, project, projectDrawings?.entries, requireModel]);
  useEffect(() => {
    if (busy || !needsSymbolPage || nextOffset === null) return;
    setBusy(true);
    setOffset(nextOffset);
  }, [busy, needsSymbolPage, nextOffset]);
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
        if ('symbol' in data && data.library !== 'JLCPCB') {
          const footprintPreview =
            data.footprintPreview ??
            (!propertyValue(data.symbol, 'Footprint').trim() ? 'unavailable' : undefined);
          if (footprintPreview)
            setEntries((current) =>
              current.map((entry) => (entry.id === data.id ? { ...entry, footprintPreview } : entry)),
            );
        }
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
    (!resultsLoading || loadingDefaultPages) &&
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
    (failedCategories && categoryStatus.error);
  const retryLabel = resultsError
    ? 'Retry loading results'
    : (error && selected && !footprintUnavailable) || packagePreviewError
      ? 'Retry loading preview'
      : !invalid && failedCategories
        ? 'Retry categories'
        : '';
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
    if (!['ArrowDown', 'ArrowUp'].includes(event.key) || (resultsLoading && !loadingDefaultPages))
      return;
    event.preventDefault();
    const index = displayedEntries.findIndex((entry) => entry.id === selected);
    const nextIndex = Math.max(
      0,
      Math.min(displayedEntries.length - 1, index + (event.key === 'ArrowDown' ? 1 : -1)),
    );
    const next = displayedEntries[nextIndex];
    if (!next) return;
    selectEntry(next.id);
    const row = results.current?.querySelector<HTMLButtonElement>(`[data-index="${nextIndex}"]`);
    row?.scrollIntoView({ block: 'nearest' });
    if (focusResult) row?.focus({ preventScroll: true });
    if (event.key === 'ArrowDown' && nextIndex >= displayedEntries.length - 5) loadMore();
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
                {retryLabel && !confirmationError && (
                  <FooterAction
                    label={retryLabel}
                    icon={RotateCw}
                    variant="secondary"
                    disabled={retryDisabled}
                    onClick={retryLibraryRequest}
                    onKeyDown={blockComposingActivation}
                  />
                )}
              </div>
            )}
            {projectDrawings && (
              <FooterAction label="Cancel" variant="secondary" onClick={closeChooser} onKeyDown={blockComposingActivation} />
            )}
            <FooterAction
              label={chooseLabel}
              disabled={!ready}
              busy={confirming}
              busyLabel="Preparing…"
              onClick={choose}
              onKeyDown={blockComposingActivation}
            />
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
                : !project && (online || requireModel)
                  ? `${visibleCount.toLocaleString()} ${visibleCount === 1 ? 'result' : 'results'} loaded`
                  : `${total.toLocaleString()} results`}
          </span>
        </div>
        <div
          className="library-search-row"
          inert={confirming}
          onCompositionStart={() => {
            composing.current = true;
          }}
          onCompositionEnd={() => {
            composing.current = false;
          }}
        >
          <div className="library-search">
            <Search size={16} aria-hidden="true" />
            <input
              autoFocus
              aria-label={
                project ? 'Search project drawings' : requireModel ? 'Search models' : kind === 'symbols' ? 'Search components' : 'Search footprints'
              }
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
              onChange={(e) => setQuery(e.target.value)}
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
          </div>
          <button
            type="button"
            className="dialog-button secondary"
            onClick={submitSearch}
            onKeyDown={blockComposingActivation}
          >
            Search
          </button>
        </div>
        <div
          className={`library-browser${kind === 'footprints' ? ' assignment-browser' : ''}${hasEntries ? '' : ' library-browser-empty'}`}
          inert={confirming}
        >
          <div
            ref={results}
            className={`library-results${kind === 'symbols' && !project ? ' library-component-results' : ''}`}
            aria-label="Library results"
            aria-busy={resultsLoading}
            onScroll={(event) => {
              const list = event.currentTarget;
              if (
                list.scrollTop > 0 &&
                list.scrollHeight - list.scrollTop - list.clientHeight < 120
              )
                loadMore();
            }}
          >
            {hasEntries && kind === 'symbols' && !project && (
              <div
                className="library-result-columns"
                role="group"
                aria-label="Sort library results"
              >
                {symbolColumns.map(([column, label]) => {
                  const direction = symbolSort?.column === column ? symbolSort.direction : null;
                  const SortIcon = direction === 'ascending' ? ChevronUp : ChevronDown;
                  return (
                    <button
                      key={column}
                      type="button"
                      data-asset-column={column === 'footprint' || column === 'model' || undefined}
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
                      <span>{label}</span>
                      <SortIcon size={12} aria-hidden="true" />
                    </button>
                  );
                })}
              </div>
            )}
            {displayedEntries.map((entry, i) => {
              const assets = kind === 'symbols' && !project ? listedSymbolAssets(entry) : null;
              const packageLabel = assets ? symbolPackage(entry) : '';
              return (
                <button
                  key={entry.id}
                  data-index={i}
                  className={selected === entry.id ? 'selected' : ''}
                  aria-label={
                    assets
                      ? `${entry.name}${packageLabel ? `, ${packageLabel}` : ''}, Footprint: ${assetLabels[assets.footprint]}, Model: ${assetLabels[assets.model]}`
                      : undefined
                  }
                  aria-description={project ? entry.library : entry.id}
                  tabIndex={selected === entry.id ? 0 : -1}
                  aria-pressed={selected === entry.id}
                  onKeyDown={(event) => navigate(event, true)}
                  onFocus={() => selectEntry(entry.id)}
                  onClick={() => selectEntry(entry.id)}
                  onDoubleClick={() => {
                    if (selected === entry.id) choose();
                  }}
                >
                  {assets ? (
                    <>
                      <strong title={entry.name}>{entry.name}</strong>
                      <span
                        className="library-result-package"
                        title={entry.package || entry.footprint || ''}
                      >
                        {packageLabel || '—'}
                      </span>
                      {(['footprint', 'model'] as const).map((asset) => {
                        const status = assets[asset];
                        const StatusIcon = assetIcons[status];
                        return (
                          <span
                            key={asset}
                            className="library-result-asset"
                            data-status={status}
                            title={`${asset === 'footprint' ? 'Footprint' : 'Model'}: ${assetLabels[status]}`}
                          >
                            <StatusIcon size={14} aria-hidden="true" />
                          </span>
                        );
                      })}
                    </>
                  ) : (
                    <>
                      <strong title={entry.name}>{entry.name}</strong>
                      <small title={project ? entry.description : entry.library}>
                        {project ? entry.description : entry.library}
                      </small>
                    </>
                  )}
                </button>
              );
            })}
            {!hasEntries && loadingInitial && (
              <WorkspaceLoading panel detail={loadedBatchCount} label="Loading library" />
            )}
            {!resultsLoading && !loadingPreview && !hasEntries && !error && !resultsError && (
              <div className="library-empty-state">
                <span className="library-empty-icon">
                  <SearchX size={20} aria-hidden="true" />
                </span>
                <h3>{`No matching ${requireModel ? 'models' : kind}${canLoadMore ? ' in this batch' : ''}.`}</h3>
                {!canLoadMore && <p>Try another keyword or category.</p>}
              </div>
            )}
            {hasEntries && resultsLoading ? (
              <div
                className="library-page-loading"
                role="status"
                aria-label="Loading more components"
                aria-description={loadedBatchCount}
              >
                <LoadingSignal size={20} />
                <span className="loading-message">
                  <span className="loading-caption">Loading more components</span>
                  {loadedBatchCount && <span className="loading-caption">{loadedBatchCount}</span>}
                </span>
              </div>
            ) : canLoadMore ? (
              <button
                className={`library-load-more${hasEntries ? '' : ' dialog-button secondary'}`}
                disabled={resultsLoading}
                onClick={loadMore}
                onKeyDown={(event) => {
                  blockComposingActivation(event);
                  if (event.key === 'Enter') {
                    event.stopPropagation();
                    if (event.repeat || composing.current) event.preventDefault();
                  }
                }}
              >
                Load more
              </button>
            ) : null}
          </div>
          <div className={`library-detail${kind === 'footprints' ? ' assignment-detail' : ''}`}>
            {detailHeading && (
              <div className="library-detail-heading">
                <strong className="library-detail-title">
                  {project ? `${detailHeading.name} · ${detailHeading.description}` : detailHeading.name}
                </strong>
                <small className="library-detail-id" title={project ? detailHeading.library : detailHeading.id}>
                  {project ? detailHeading.library : detailHeading.id}
                </small>
              </div>
            )}
            {project ? (
              projectPreview?.element && (
                <section className="assignment-preview-stage" aria-label="Drawing preview">{projectPreview.element}</section>
              )
            ) : detail ? (
              <>
                {'symbol' in detail ? (
                  <>
                    <LibrarySymbolPreview
                      key={detail.id}
                      detail={detail}
                      verifiedModelMissing={
                        listedEntry?.library === 'JLCPCB' && listedEntry.footprintPreview === '2d'
                      }
                      unit={unit}
                      host={capabilityHost}
                      error={packagePreviewError}
                      onError={setPackagePreviewError}
                      retry={packagePreviewRetry}
                      pdfActive={pdfActive}
                      pdfTab={pdfTab}
                      onSelectDrawing={selectDrawing}
                    />
                    {!pdfActive && detail.units > 1 && (
                      <Select
                        label="Symbol unit"
                        value={String(unit)}
                        options={Array.from({ length: detail.units }, (_, i) => ({
                          value: String(i + 1),
                          label: `Unit ${i + 1}`,
                        }))}
                        onChange={(v) => setUnit(Number(v))}
                      />
                    )}
                  </>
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
                          <Suspense fallback={<WorkspaceLoading panel label="Loading 3D model" />}>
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
                          </Suspense>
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
            {pdfEntry && pdfSource && !pdfReason && (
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
            {detail ? (
              <>
                <LibraryInformation detail={detail} requireModel={requireModel} />
                {detail.library === 'JLCPCB' && detail.attribution && (
                  <JlcpcbAttribution key={detail.id} notice={detail.attribution.notice} />
                )}
              </>
            ) : footprintUnavailable ? (
              <p role="status">{error}</p>
            ) : failedPreviewEntry ? (
              <>
                <div className="library-detail-sections">
                  <LibraryInfoSection title="Basic information" wide>
                    <LibraryInfoRows
                      rows={[
                        ['Source', librarySource],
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
            ) : !project && !pdfActive && !error && selected ? (
              <WorkspaceLoading panel label="Loading preview" />
            ) : null}
            {!project && kind === 'symbols' && selectedEntry && (
              <LibraryPricing
                key={`${kind}:${selectedEntry.id}`}
                id={selectedEntry.id}
                kind={kind}
                defaultSource={selectedEntry.library === 'JLCPCB' ? 'lcsc' : 'huaqiu'}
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
