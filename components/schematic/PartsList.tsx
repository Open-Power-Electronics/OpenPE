import { useRef, useState } from 'react';
import { List, Locate } from 'lucide-react';
import type { Part } from '@/lib/circuit';
import { displayPartValue, partFields } from '@/lib/library/catalog';
import Dialog, { type DialogSizeProps } from '../Dialog';
import SearchField from '../SearchField';

export default function PartsList({
  parts,
  selected,
  onEdit,
  onLocate,
  onClose,
  size,
  onResize,
}: {
  parts: Part[];
  selected: string | null;
  onEdit: (id: string) => void;
  onLocate: (id: string) => void;
  onClose: () => void;
} & DialogSizeProps) {
  const [query, setQuery] = useState('');
  const composing = useRef(false);
  const components = parts
    .filter((part) => !part.ref.startsWith('#'))
    .map((part) => ({
      part,
      value: displayPartValue(part),
      footprint: partFields(part).Footprint || '',
    }));
  const search = query.trim().toLowerCase();
  const matches = components.filter(({ part, value, footprint }) =>
    [part.ref, value, footprint].some((text) => text.toLowerCase().includes(search)),
  );
  return (
    <Dialog
      title="List"
      icon={<List size={16} />}
      className="independent-window parts-panel"
      onClose={onClose}
      size={size}
      onResize={onResize}
      minWidth={340}
    >
      <div className="parts-panel-navigation">
        <SearchField
          className="parts-panel-search"
          data-autofocus
          aria-label="Search parts"
          clearLabel="Clear parts search"
          placeholder="Reference, value or footprint"
          value={query}
          onChange={setQuery}
          composing={composing}
          onKeyDown={(event) => {
            if (event.key !== 'Enter' && event.key !== 'Escape') return;
            if (
              composing.current ||
              event.nativeEvent.isComposing ||
              event.nativeEvent.keyCode === 229
            ) {
              event.preventDefault();
              event.stopPropagation();
              return;
            }
            if (event.key === 'Enter') {
              event.preventDefault();
              event.stopPropagation();
              if (!event.repeat && matches.length === 1) onLocate(matches[0].part.id);
            }
          }}
        >
          <span className="parts-match-count" role="status">
            {search && `${matches.length} of ${components.length}`}
          </span>
        </SearchField>
        <div className="parts-panel-heading" aria-hidden="true">
          <div>
            <span>Ref.</span>
            <span>Value</span>
            <span>Footprint</span>
          </div>
          <span />
        </div>
      </div>
      <div className="parts-panel-list">
        {matches.map(({ part: p, footprint: assignedFootprint, value }) => {
          const footprint = assignedFootprint || 'No footprint';
          return (
            <div className="parts-panel-row" key={p.id}>
              <button
                className="parts-panel-edit"
                aria-description={[p.ref, value, footprint].join(' · ')}
                aria-label={'Edit ' + p.ref}
                aria-current={selected === p.id || undefined}
                data-autofocus={selected === p.id || undefined}
                onClick={() => onEdit(p.id)}
              >
                <strong aria-description={p.ref}>{p.ref}</strong>
                <span aria-description={value}>{value}</span>
                <span className="parts-panel-footprint" aria-description={footprint}>
                  {footprint}
                </span>
              </button>
              <button
                className="parts-panel-locate"
                aria-label={'Locate ' + p.ref}
                title="Locate part"
                onClick={() => onLocate(p.id)}
              >
                <Locate size={16} aria-hidden />
              </button>
            </div>
          );
        })}
        {!matches.length && (
          <p className="panel-empty">
            {components.length ? 'No matching components' : 'No components'}
          </p>
        )}
      </div>
    </Dialog>
  );
}
