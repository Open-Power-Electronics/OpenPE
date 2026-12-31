import {
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
  type RefObject,
} from 'react';
import { ArrowDown, ArrowUp } from 'lucide-react';
import type { PartsColumn, PartsWidths } from '@/lib/parts-list-preferences';
import {
  partsTableLayout,
  type PartsFilters,
  type PartsSort,
  type visiblePartsColumns,
} from './parts-list';

type Column = ReturnType<typeof partsTableLayout>['sizes'][number];

export default function PartsTable({
  visible,
  widths,
  onWidthsChange,
  onMove,
  sort,
  onSort,
  filters,
  onFiltersChange,
  composing,
  emptyMessage,
  children,
}: {
  visible: ReturnType<typeof visiblePartsColumns>;
  widths: PartsWidths;
  onWidthsChange: (widths: PartsWidths) => void;
  onMove: (from: PartsColumn, over: PartsColumn, after: boolean) => void;
  sort: PartsSort | null;
  onSort: (sort: PartsSort | null) => void;
  filters: PartsFilters | null;
  onFiltersChange: (filters: PartsFilters) => void;
  composing: RefObject<boolean>;
  emptyMessage: string;
  children: ReactNode;
}) {
  const viewport = useRef<HTMLDivElement>(null);
  const [available, setAvailable] = useState(0);
  const drag = useRef<{ pointer: number; x: number; column: Column } | null>(null);
  const [preview, setPreview] = useState<PartsWidths | null>(null);
  const { sizes, total } = partsTableLayout(visible, { ...widths, ...preview }, available);
  const pinned = sizes[0].width;
  const moving = useRef<{ pointer: number; x: number; id: PartsColumn } | null>(null);
  const suppressSort = useRef(false);
  const [drop, setDrop] = useState<{ id: PartsColumn; after: boolean } | null>(null);

  useLayoutEffect(() => {
    const node = viewport.current!;
    const measure = () => setAvailable(node.clientWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  function resize({ id, min, max }: Column, width?: number, preview = false) {
    const next: PartsWidths = preview ? {} : { ...widths };
    if (width === undefined) delete next[id];
    else next[id] = Math.min(max, Math.max(min, Math.round(width)));
    return next;
  }

  function finish(handle: HTMLElement, pointer: number, x?: number) {
    const start = drag.current;
    if (!start || start.pointer !== pointer) return;
    drag.current = null;
    if (handle.hasPointerCapture(pointer)) handle.releasePointerCapture(pointer);
    setPreview(null);
    if (x !== undefined && x !== start.x)
      onWidthsChange(resize(start.column, start.column.width + x - start.x));
  }

  function dropAt(button: HTMLButtonElement, x: number) {
    const cells = button.closest('tr')!.cells;
    const over = Array.from(cells).findIndex((cell) => x < cell.getBoundingClientRect().right);
    const i = over < 0 ? cells.length - 1 : over;
    const rect = cells[i].getBoundingClientRect();
    return { id: sizes[i].id, after: x >= rect.left + rect.width / 2 };
  }

  function finishMove(button: HTMLButtonElement, pointer: number, x?: number) {
    const start = moving.current;
    if (!start || start.pointer !== pointer) return;
    moving.current = null;
    if (button.hasPointerCapture(pointer)) button.releasePointerCapture(pointer);
    if (x === undefined) suppressSort.current = true;
    else if (suppressSort.current || Math.abs(x - start.x) >= 5) {
      // The final pointer movement can still be waiting for a React paint.
      suppressSort.current = true;
      const target = dropAt(button, x);
      onMove(start.id, target.id, target.after);
    }
    setDrop(null);
  }

  return (
    <div
      ref={viewport}
      className="parts-panel-list"
      data-pin-ref={(sizes[0].id === 'ref' && available >= pinned + 200) || undefined}
      style={
        {
          '--parts-pinned-width': pinned + 'px',
        } as CSSProperties
      }
    >
      <table aria-label="Components" style={{ width: total }}>
        <colgroup>
          {sizes.map(({ id, width }) => (
            <col key={id} style={{ width }} />
          ))}
        </colgroup>
        <thead>
          <tr>
            {sizes.map((column, index) => {
              const { id, label, width, min, max } = column;
              const direction = sort?.id === id ? sort.direction : undefined;
              const Arrow = direction === 'descending' ? ArrowDown : ArrowUp;
              return (
                <th
                  key={id}
                  scope="col"
                  aria-sort={direction}
                  data-drop={drop?.id === id ? (drop.after ? 'after' : 'before') : undefined}
                >
                  <button
                    type="button"
                    title="Click to sort. Drag to move or use Alt + Left or Right."
                    aria-label={'Sort by ' + label}
                    onPointerDown={(event) => {
                      if (event.button !== 0 || drag.current || moving.current || composing.current)
                        return;
                      suppressSort.current = false;
                      event.currentTarget.setPointerCapture(event.pointerId);
                      moving.current = { pointer: event.pointerId, x: event.clientX, id };
                    }}
                    onPointerMove={(event) => {
                      const start = moving.current;
                      if (
                        !start ||
                        start.pointer !== event.pointerId ||
                        (!suppressSort.current && Math.abs(event.clientX - start.x) < 5)
                      )
                        return;
                      suppressSort.current = true;
                      const view = viewport.current!;
                      const bounds = view.getBoundingClientRect();
                      if (event.clientX > bounds.right - 20) view.scrollLeft += 20;
                      if (event.clientX < bounds.left + 20) view.scrollLeft -= 20;
                      setDrop(dropAt(event.currentTarget, event.clientX));
                    }}
                    onPointerUp={(event) =>
                      finishMove(event.currentTarget, event.pointerId, event.clientX)
                    }
                    onLostPointerCapture={(event) =>
                      finishMove(event.currentTarget, event.pointerId)
                    }
                    onPointerCancel={(event) => finishMove(event.currentTarget, event.pointerId)}
                    onKeyDown={(event) => {
                      if (
                        composing.current ||
                        event.nativeEvent.isComposing ||
                        event.nativeEvent.keyCode === 229
                      )
                        return;
                      if (event.key === 'Escape' && moving.current) {
                        event.preventDefault();
                        event.stopPropagation();
                        finishMove(event.currentTarget, moving.current.pointer);
                      }
                      if (!event.altKey || !['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
                      event.preventDefault();
                      event.stopPropagation();
                      const right = event.key === 'ArrowRight';
                      const neighbor = sizes[index + (right ? 1 : -1)];
                      if (neighbor) onMove(id, neighbor.id, right);
                    }}
                    onClick={(event) => {
                      if (composing.current || (event.detail && suppressSort.current)) return;
                      onSort(
                        !direction
                          ? { id, direction: 'ascending' }
                          : direction === 'ascending'
                            ? { id, direction: 'descending' }
                            : null,
                      );
                    }}
                  >
                    <span>{label}</span>
                    <Arrow size={14} aria-hidden />
                  </button>
                  {filters && (
                    <input
                      type="text"
                      aria-label={'Filter ' + label}
                      placeholder="Filter"
                      title={
                        id === 'price' || id === 'value'
                          ? 'Contains text, =exact, = for empty, or a comparison such as >=10'
                          : 'Contains text, =exact, or = for empty'
                      }
                      value={filters[id] ?? ''}
                      onChange={(event) =>
                        onFiltersChange({ ...filters, [id]: event.target.value })
                      }
                    />
                  )}
                  <span
                    className="parts-column-resize"
                    role="separator"
                    tabIndex={0}
                    aria-label={'Resize ' + label + ' column'}
                    aria-orientation="vertical"
                    aria-valuemin={min}
                    aria-valuemax={max}
                    aria-valuenow={width}
                    aria-valuetext={width + ' px'}
                    title="Drag to resize. Double-click to reset."
                    data-resizing={preview?.[id] !== undefined || undefined}
                    onPointerDown={(event) => {
                      if (event.button !== 0 || drag.current || moving.current || composing.current)
                        return;
                      event.preventDefault();
                      event.currentTarget.focus({ preventScroll: true });
                      event.currentTarget.setPointerCapture(event.pointerId);
                      drag.current = { pointer: event.pointerId, x: event.clientX, column };
                    }}
                    onPointerMove={(event) => {
                      const start = drag.current;
                      if (start?.pointer === event.pointerId)
                        setPreview(
                          resize(start.column, start.column.width + event.clientX - start.x, true),
                        );
                    }}
                    onPointerUp={(event) =>
                      finish(event.currentTarget, event.pointerId, event.clientX)
                    }
                    onPointerCancel={(event) => finish(event.currentTarget, event.pointerId)}
                    onLostPointerCapture={(event) => finish(event.currentTarget, event.pointerId)}
                    onDoubleClick={() => {
                      if (!composing.current) onWidthsChange(resize(column));
                    }}
                    onKeyDown={(event) => {
                      if (
                        composing.current ||
                        event.nativeEvent.isComposing ||
                        event.nativeEvent.keyCode === 229
                      )
                        return;
                      if (event.key === 'Escape' && drag.current) {
                        event.preventDefault();
                        event.stopPropagation();
                        finish(event.currentTarget, drag.current.pointer);
                      }
                      if (drag.current || !['ArrowLeft', 'ArrowRight', 'Home'].includes(event.key))
                        return;
                      event.preventDefault();
                      event.stopPropagation();
                      onWidthsChange(
                        resize(
                          column,
                          event.key === 'Home'
                            ? undefined
                            : width + (event.key === 'ArrowLeft' ? -16 : 16),
                        ),
                      );
                    }}
                  />
                </th>
              );
            })}
          </tr>
        </thead>
        {children}
      </table>
      {emptyMessage && <p className="panel-empty">{emptyMessage}</p>}
    </div>
  );
}
