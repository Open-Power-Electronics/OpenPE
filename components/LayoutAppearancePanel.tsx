'use client';

import { TagVisualization, VisualizationTabs } from './TagVisualization';
import type { PCBTagPaths } from '@/lib/pcb-tag-paths';
import { useLayoutEffect, useMemo, useRef, type Ref } from 'react';
import { Eye, EyeOff } from 'lucide-react';
import type { PCB, BoardLayer } from '@/lib/pcb';
import { copperFillOpacity, pcbLayerColor, type PCBDisplay } from '@/lib/pcb-display';
import type { PCBSelectionFilters } from '@/lib/pcb-selection';
import EditorDisplayDrawer from './EditorDisplayDrawer';
import NetVisibilityPanel from './NetVisibilityPanel';

export type LayoutAppearanceTab = 'layers' | 'objects' | 'nets' | 'tags';

const selectionCategories = [
  ['footprint', 'Footprints'],
  ['text', 'Text'],
  ['track', 'Tracks'],
  ['via', 'Vias'],
  ['pad', 'Pads'],
  ['graphic', 'Graphics'],
  ['zone', 'Zones'],
  ['ruleArea', 'Rule areas'],
  ['dimension', 'Dimensions'],
] as const;
const selectionRows = [
  ['all', 'All items'],
  ['locked', 'Locked items'],
  ...selectionCategories,
  ['point', 'Points'],
] as const;

export default function LayoutAppearancePanel({
  panelRef,
  board,
  displayLayers,
  layers,
  onLayersChange,
  priorityLayer,
  onPriorityLayerChange,
  tab,
  onTabChange,
  visualizationExpanded,
  onVisualizationExpandedChange,
  filters,
  onFiltersChange,
  filtersExpanded,
  onFiltersExpandedChange,
  hiddenNets,
  onHiddenNetsChange,
  highlightNets,
  onHighlightNetsChange,
  netSearch,
  onNetSearchChange,
  netEdges,
  connectivityError,
  tagPaths,
}: {
  panelRef?: Ref<HTMLElement>;
  board: Pick<PCB, 'layers' | 'nets'>;
  displayLayers: BoardLayer[];
  layers: PCBDisplay;
  onLayersChange: (layers: PCBDisplay) => void;
  priorityLayer: BoardLayer | null;
  onPriorityLayerChange: (layer: BoardLayer) => void;
  tab: LayoutAppearanceTab;
  onTabChange: (tab: LayoutAppearanceTab) => void;
  visualizationExpanded: boolean;
  onVisualizationExpandedChange: (expanded: boolean) => void;
  filters: PCBSelectionFilters;
  onFiltersChange: (filters: PCBSelectionFilters) => void;
  filtersExpanded: boolean;
  onFiltersExpandedChange: (expanded: boolean) => void;
  hiddenNets: Set<string>;
  onHiddenNetsChange: (nets: Set<string>) => void;
  highlightNets: Set<string>;
  onHighlightNetsChange: (nets: Set<string>) => void;
  netSearch: string;
  onNetSearchChange: (value: string) => void;
  netEdges: readonly { netId: string }[];
  connectivityError?: string;
  tagPaths?: PCBTagPaths;
}) {
  const currentActions = {
    onLayersChange,
    onPriorityLayerChange,
    onTabChange,
    onVisualizationExpandedChange,
    onFiltersChange,
    onFiltersExpandedChange,
    onHiddenNetsChange,
    onHighlightNetsChange,
    onNetSearchChange,
  };
  const latestActions = useRef(currentActions);
  useLayoutEffect(() => {
    latestActions.current = currentActions;
  });
  const actions = useMemo(
    () => ({
      onLayersChange: (...args: Parameters<typeof onLayersChange>) =>
        latestActions.current.onLayersChange(...args),
      onPriorityLayerChange: (...args: Parameters<typeof onPriorityLayerChange>) =>
        latestActions.current.onPriorityLayerChange(...args),
      onTabChange: (...args: Parameters<typeof onTabChange>) =>
        latestActions.current.onTabChange(...args),
      onVisualizationExpandedChange: (...args: Parameters<typeof onVisualizationExpandedChange>) =>
        latestActions.current.onVisualizationExpandedChange(...args),
      onFiltersChange: (...args: Parameters<typeof onFiltersChange>) =>
        latestActions.current.onFiltersChange(...args),
      onFiltersExpandedChange: (...args: Parameters<typeof onFiltersExpandedChange>) =>
        latestActions.current.onFiltersExpandedChange(...args),
      onHiddenNetsChange: (...args: Parameters<typeof onHiddenNetsChange>) =>
        latestActions.current.onHiddenNetsChange(...args),
      onHighlightNetsChange: (...args: Parameters<typeof onHighlightNetsChange>) =>
        latestActions.current.onHighlightNetsChange(...args),
      onNetSearchChange: (...args: Parameters<typeof onNetSearchChange>) =>
        latestActions.current.onNetSearchChange(...args),
    }),
    [],
  );
  const tabs = [
    ['layers', 'Layers'],
    ['objects', 'Objects'],
    ['nets', 'Nets'],
    ['tags', 'Tags'],
  ] as const;
  const categoryChecked = (key: keyof PCBSelectionFilters) =>
    key === 'pad' || key === 'point'
      ? Boolean(filters[key])
      : key === 'text' || key === 'dimension'
        ? (filters[key] ?? filters.graphic)
        : key === 'ruleArea'
          ? (filters.ruleArea ?? filters.zone)
          : key === 'locked'
            ? filters.locked !== false
            : Boolean(filters[key]);
  const allItemsChecked = selectionCategories.every(([key]) => categoryChecked(key));
  const someItemsChecked = selectionCategories.some(([key]) => categoryChecked(key));
  const fillColors = board.layers
    .filter((layer) => layer.endsWith('.Cu'))
    .map(
      (layer) =>
        `color-mix(in srgb, ${pcbLayerColor(layer, true)} ${copperFillOpacity * 100}%, transparent)`,
    );
  const fillSwatch =
    fillColors.length > 1
      ? `linear-gradient(135deg, ${fillColors
          .map(
            (color, index) =>
              `${color} ${(index * 100) / fillColors.length}% ${((index + 1) * 100) / fillColors.length}%`,
          )
          .join(', ')})`
      : (fillColors[0] ?? 'transparent');

  // Keep controls intact while their display data agrees; actions read current props.
  const body = useMemo(
    () => (
      <div className="editor-display-drawers">
        <EditorDisplayDrawer
          label="Visualization"
          className="editor-visualization-drawer"
          open={visualizationExpanded}
          onOpenChange={actions.onVisualizationExpandedChange}
        >
          <VisualizationTabs
            label="Appearance"
            tabs={tabs}
            active={tab}
            onChange={actions.onTabChange}
            contentClass="layout-appearance-content"
          >
            {tab === 'tags' && (
              <TagVisualization paths={tagPaths} />
            )}
            {tab === 'layers' && (
              <div role="group" aria-label="Visible layers">
                {displayLayers.map((name) => (
                  <div
                    className="layout-design-layer editor-visibility-row"
                    key={name}
                    data-active={priorityLayer === name}
                  >
                    <button
                      type="button"
                      className="layout-layer-name editor-visibility-name"
                      aria-label={name}
                      aria-pressed={priorityLayer === name}
                      title={priorityLayer === name ? 'Restore default view' : undefined}
                      data-edit-action
                      onClick={() => actions.onPriorityLayerChange(name)}
                    >
                      <i
                        className="layout-layer-swatch editor-visibility-swatch"
                        style={{ background: pcbLayerColor(name) }}
                        aria-hidden
                      />
                      <span>{name}</span>
                    </button>
                    <label
                      className="layout-layer-visibility editor-visibility-toggle"
                      aria-description={layers[name] ? `Hide ${name}` : `Show ${name}`}
                    >
                      {layers[name] ? (
                        <Eye size={15} aria-hidden />
                      ) : (
                        <EyeOff size={15} aria-hidden />
                      )}
                      <input
                        type="checkbox"
                        aria-label={name}
                        checked={Boolean(layers[name])}
                        onChange={(event) =>
                          actions.onLayersChange({ ...layers, [name]: event.target.checked })
                        }
                      />
                    </label>
                  </div>
                ))}
              </div>
            )}
            {tab === 'objects' && (
              <div role="group" aria-label="Visible objects">
                {(
                  [
                    ['footprints', 'Footprints', 'var(--pcb-silk-front)'],
                    ['padNumbers', 'Pad numbers', 'var(--pcb-through)'],
                    ['padNets', 'Pad net names', 'var(--pcb-through)'],
                    ['airwires', 'Airwires', 'var(--pcb-airwire)'],
                    ['zoneOutlines', 'Zone outlines', 'var(--pcb-zone)'],
                    ['copper', 'Filled zones', fillSwatch],
                  ] as const
                ).map(([key, label, color]) => (
                  <label className="editor-visibility-row" key={key}>
                    <span className="editor-visibility-name">
                      <i
                        className="layout-layer-swatch editor-visibility-swatch"
                        style={{ background: color }}
                        aria-hidden
                      />
                      <span>{label}</span>
                    </span>
                    <span
                      className="editor-visibility-toggle"
                      aria-description={`${layers[key] ? 'Hide' : 'Show'} ${label.toLowerCase()}`}
                    >
                      {layers[key] ? (
                        <Eye size={15} aria-hidden />
                      ) : (
                        <EyeOff size={15} aria-hidden />
                      )}
                      <input
                        type="checkbox"
                        aria-label={label}
                        checked={layers[key]}
                        onChange={(event) =>
                          actions.onLayersChange({ ...layers, [key]: event.target.checked })
                        }
                      />
                    </span>
                  </label>
                ))}
              </div>
            )}
            {tab === 'nets' && (
              <NetVisibilityPanel
                side="pcb"
                nets={board.nets}
                netEdges={netEdges}
                netSearch={netSearch}
                onNetSearchChange={actions.onNetSearchChange}
                hiddenNets={hiddenNets}
                onHiddenNetsChange={actions.onHiddenNetsChange}
                highlightNets={highlightNets}
                onSelectNet={(id) =>
                  actions.onHighlightNetsChange(new Set(id === undefined ? [] : [id]))
                }
                connectivityError={connectivityError}
              />
            )}
          </VisualizationTabs>
        </EditorDisplayDrawer>
        <EditorDisplayDrawer
          label="Selection"
          className="editor-filters-drawer"
          open={filtersExpanded}
          onOpenChange={actions.onFiltersExpandedChange}
        >
          <div className="layout-filter-grid editor-filter-grid">
            {selectionRows.map(([key, label]) => (
              <label
                key={key}
                aria-description={
                  key === 'point'
                    ? 'Point and endpoint selection is not available in Layout.'
                    : key === 'pad'
                      ? 'Footprint pads and non-plated holes; independent of board vias.'
                      : key === 'via'
                        ? 'Board through vias connecting copper layers; independent of footprint pads.'
                        : key === 'locked'
                          ? 'Select locked objects in the enabled categories without unlocking them.'
                          : label
                }
              >
                <input
                  type="checkbox"
                  checked={key === 'all' ? allItemsChecked : categoryChecked(key)}
                  aria-label={label}
                  disabled={key === 'point'}
                  ref={(input) => {
                    if (input)
                      input.indeterminate = key === 'all' && someItemsChecked && !allItemsChecked;
                  }}
                  onChange={(event) => {
                    const checked = event.target.checked;
                    const next = { ...filters };
                    if (key === 'all') {
                      for (const [category] of selectionCategories) next[category] = checked;
                    } else next[key] = checked;
                    actions.onFiltersChange(next);
                  }}
                />
                <span>{label}</span>
              </label>
            ))}
          </div>
        </EditorDisplayDrawer>
      </div>
    ),
    [
      board,
      displayLayers,
      layers,
      priorityLayer,
      tab,
      visualizationExpanded,
      filters,
      filtersExpanded,
      hiddenNets,
      highlightNets,
      netSearch,
      netEdges,
      tab === 'nets' ? connectivityError : undefined,
      tab === 'tags' ? tagPaths : undefined,
      actions,
    ],
  );
  return (
    <section ref={panelRef} className="layout-appearance" aria-label="Appearance">
      {body}
    </section>
  );
}
