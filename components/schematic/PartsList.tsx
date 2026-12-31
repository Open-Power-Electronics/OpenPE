import { useCallback, useMemo, useRef, useState, type MouseEvent } from 'react';
import { Columns3, List, ListFilter, Pencil, X } from 'lucide-react';
import {
  defaultPartsList,
  partsColumnChoices,
  type PartsListPreferences,
} from '@/lib/parts-list-preferences';
import type { Footprint } from '@/lib/pcb/board';
import type { SheetPage } from '@/lib/schematic/hierarchy';
import Dialog, { type DialogSizeProps } from '../Dialog';
import FooterAction from '../FooterAction';
import type { EditorView } from '../EditorViewSwitch';
import SearchField from '../SearchField';
import { guardButtonActivation } from '../button-activation';
import PartsTable from './PartsTable';
import PartsLocations, { type PartsAnchor } from './PartsLocations';
import {
  movePartsColumn,
  partsLocationBlock,
  partsRows,
  visibleParts,
  visiblePartsColumns,
  type PartsFilters,
  type PartsRow,
  type PartsSort,
  type PartsTarget,
} from './parts-list';

export default function PartsList({
  activeView,
  pages,
  footprints,
  selected,
  preferences,
  onPreferencesChange,
  onEdit,
  onLocate,
  highlightBlocked,
  onClose,
  size,
  onResize,
}: {
  activeView: EditorView;
  pages: readonly SheetPage[];
  footprints?: Footprint[];
  selected: PartsTarget | null;
  preferences: PartsListPreferences;
  onPreferencesChange: (preferences: PartsListPreferences) => void;
  onEdit: (target: PartsTarget) => void;
  onLocate: (target: PartsTarget, mode: EditorView) => void | Promise<void>;
  highlightBlocked: string;
  onClose: () => void;
} & DialogSizeProps) {
  const [query, setQuery] = useState('');
  const [choosing, setChoosing] = useState(false);
  const [filtering, setFiltering] = useState(false);
  const [filters, setFilters] = useState<PartsFilters>({});
  const [sort, setSort] = useState<PartsSort | null>(null);
  const [error, setError] = useState('');
  const [anchor, setAnchor] = useState<PartsAnchor | null>(null);
  const closeLocations = useCallback(() => setAnchor(null), []);
  const { columns, order, widths } = preferences;
  const composing = useRef(false);
  const rows = useMemo(() => partsRows(pages, footprints), [pages, footprints]);
  const multipleSheets = pages.length > 1;
  const visible = useMemo(
    () => visiblePartsColumns(columns, multipleSheets, order),
    [columns, multipleSheets, order],
  );
  const matches = useMemo(
    () => visibleParts(rows, visible, query, filters, sort),
    [rows, visible, query, filters, sort],
  );
  const filterCount = visible.filter(({ id }) => filters[id]?.trim()).length;
  function changeColumns(next: PartsListPreferences) {
    onPreferencesChange(next);
    const shown = visiblePartsColumns(next.columns, multipleSheets, next.order);
    if (sort && !shown.some(({ id }) => id === sort.id)) setSort(null);
    const retained: PartsFilters = {};
    for (const { id } of shown) {
      if (filters[id]) retained[id] = filters[id];
    }
    setFilters(retained);
  }

  function showLocations(row: PartsRow, event: MouseEvent<HTMLTableRowElement>) {
    const trigger = event.currentTarget.querySelector<HTMLButtonElement>('.parts-panel-ref')!;
    const rect = trigger.getBoundingClientRect();
    setAnchor({ row, trigger, x: event.detail ? event.clientX : rect.left + rect.width / 2 });
  }

  async function locate(target: PartsTarget, mode: EditorView) {
    if (composing.current) return;
    closeLocations();
    setError('');
    try {
      await onLocate(target, mode);
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Could not locate the component.');
    }
  }

  return (
    <Dialog
      title="List"
      allowFullscreen
      icon={<List size={16} />}
      className="independent-window parts-panel"
      onClose={onClose}
      size={size}
      onResize={onResize}
      minWidth={340}
    >
      <div
        className="parts-panel-body"
        onCompositionStartCapture={() => {
          composing.current = true;
        }}
        onCompositionEndCapture={() => {
          composing.current = false;
        }}
        onKeyDownCapture={(event) => {
          if (
            event.target instanceof Element &&
            event.target.closest('button, input[type="checkbox"]')
          )
            guardButtonActivation(event, composing.current);
        }}
      >
        <div className="parts-panel-navigation">
          <SearchField
            className="parts-panel-search"
            data-autofocus
            aria-label="Search parts"
            clearLabel="Clear parts search"
            placeholder="Search parts"
            value={query}
            onChange={setQuery}
            composing={composing}
            onKeyDown={(event) => {
              if (event.key !== 'Enter' && event.key !== 'Escape') return;
              guardButtonActivation(event, composing.current);
              if (event.defaultPrevented || event.key !== 'Enter') return;
              event.preventDefault();
              event.stopPropagation();
              if (matches.length === 1) void locate(matches[0].target, 'canvas');
            }}
          >
            <span className="parts-match-count" role="status">
              {(query.trim() || filterCount > 0) && `${matches.length} of ${rows.length}`}
            </span>
          </SearchField>
          <button
            type="button"
            className="parts-view-button"
            aria-label="Columns"
            aria-haspopup="dialog"
            onClick={() => setChoosing(true)}
          >
            <Columns3 size={16} aria-hidden />
            <span>Columns</span>
          </button>
          <button
            type="button"
            className="parts-view-button"
            aria-label="Filters"
            aria-pressed={filtering}
            onClick={() => setFiltering(!filtering)}
          >
            <ListFilter size={16} aria-hidden />
            <span>Filters</span>
            {filterCount > 0 && <strong>{filterCount}</strong>}
          </button>
          {filterCount > 0 && (
            <button
              type="button"
              className="icon-button"
              aria-label="Clear column filters"
              title="Clear column filters"
              onClick={() => setFilters({})}
            >
              <X size={15} aria-hidden />
            </button>
          )}
        </div>
        {error && (
          <p className="parts-error" role="alert">
            {error}
          </p>
        )}
        <PartsTable
          visible={visible}
          widths={widths}
          onWidthsChange={(next) => onPreferencesChange({ ...preferences, widths: next })}
          onMove={(from, over, after) => {
            const next = movePartsColumn(order, from, over, after);
            if (next !== order) onPreferencesChange({ ...preferences, order: next });
          }}
          sort={sort}
          onSort={setSort}
          filters={filtering ? filters : null}
          onFiltersChange={setFilters}
          composing={composing}
          emptyMessage={
            matches.length ? '' : rows.length ? 'No matching components' : 'No components'
          }
        >
          <tbody>
            {matches.map((row) => {
              const { target, cells } = row;
              const current = selected?.sheetId === target.sheetId && selected.id === target.id;
              const open = anchor?.row === row;
              return (
                <tr
                  key={`${target.sheetId}/${target.id}`}
                  className="parts-panel-row"
                  aria-selected={current}
                  data-locating={open || undefined}
                  onClick={(event) => {
                    if (composing.current || event.detail > 1) return;
                    if (open) closeLocations();
                    else showLocations(row, event);
                  }}
                  onDoubleClick={(event) => {
                    if (composing.current) return;
                    if (partsLocationBlock(row, activeView, highlightBlocked))
                      showLocations(row, event);
                    else void locate(target, activeView);
                  }}
                >
                  {visible.map(({ id }) =>
                    id === 'ref' ? (
                      <th key={id} scope="row">
                        <div className="parts-reference">
                          <button
                            type="button"
                            className="parts-panel-ref"
                            aria-label={'Locate ' + cells.ref}
                            aria-current={current || undefined}
                            aria-expanded={open}
                            aria-description={multipleSheets ? cells.sheet : undefined}
                            title={'Locate ' + cells.ref}
                          >
                            <strong>{cells.ref}</strong>
                          </button>
                          <button
                            type="button"
                            className="parts-panel-edit icon-button"
                            aria-label={'Edit ' + cells.ref}
                            title={'Edit ' + cells.ref}
                            onDoubleClick={(event) => event.stopPropagation()}
                            onClick={(event) => {
                              event.stopPropagation();
                              if (composing.current) return;
                              closeLocations();
                              onEdit(target);
                            }}
                          >
                            <Pencil size={14} aria-hidden />
                          </button>
                        </div>
                      </th>
                    ) : (
                      <td key={id} title={cells[id] || undefined}>
                        {cells[id] || <span className="parts-missing">—</span>}
                      </td>
                    ),
                  )}
                </tr>
              );
            })}
          </tbody>
        </PartsTable>
        {anchor && matches.includes(anchor.row) && (
          <PartsLocations
            anchor={anchor}
            blocked={highlightBlocked}
            onClose={closeLocations}
            onLocate={(mode) => void locate(anchor.row.target, mode)}
          />
        )}
        {choosing && (
          <Dialog
            title="List columns"
            compact
            icon={<Columns3 size={20} />}
            onClose={() => setChoosing(false)}
            footer={
              <>
                <FooterAction
                  variant="secondary"
                  label="Reset"
                  onClick={() => changeColumns(defaultPartsList)}
                />
                <FooterAction label="Done" onClick={() => setChoosing(false)} />
              </>
            }
          >
            <div className="editor-filter-grid parts-columns">
              {partsColumnChoices.map(({ id, label }) => (
                <label key={id}>
                  <input
                    type="checkbox"
                    checked={columns.includes(id)}
                    onChange={(event) => {
                      if (composing.current) return;
                      changeColumns({
                        ...preferences,
                        columns: event.target.checked
                          ? [...columns, id]
                          : columns.filter((item) => item !== id),
                      });
                    }}
                  />
                  <span>{label}</span>
                </label>
              ))}
            </div>
          </Dialog>
        )}
      </div>
    </Dialog>
  );
}
