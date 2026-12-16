'use client';

import {
  Aperture,
  Box,
  Cuboid,
  Eye,
  EyeOff,
  Grid3X3,
  Layers,
  Move,
  MoveVertical,
  PanelBottom,
  PanelLeft,
  PanelRight,
  PanelTop,
  Settings,
  Square,
  SquareDashed,
} from 'lucide-react';
import { TagVisualization, VisualizationTabs } from './TagVisualization';
import type { PCB } from '@/lib/pcb';
import type { AssemblyRoutes } from './useAssemblyRoutes';
import ModelNetList from './ModelNetList';
import { createPCBPresentationAnalysis } from './pcbPresentationAnalysis';
import { guardButtonActivation } from './button-activation';
import { useId, useState, type CSSProperties, type ReactNode } from 'react';
import type { ModelCadSelectionFilters } from '@/lib/model-cad-selection';
import {
  componentModelEstimateColor,
  modelBoardDisplayLayers,
  type ModelBoardDisplay,
} from '@/lib/model-board-display';
import EditorDisplayDrawer from './EditorDisplayDrawer';
import type { ModelExplodedView } from '@/lib/model-exploded-view';
import { NumberField } from './LayoutPropertyFields';

const filterCategories = [
  ['bodies', 'Solids'],
  ['faces', 'Faces'],
  ['edges', 'Edges'],
  ['lines', 'Lines'],
] as const;
const visualizationTabs = [
  ['Views', 'Views'],
  ['Objects', 'Objects'],
  ['Nets', 'Nets'],
  ['Tags', 'Tags'],
] as const;
const modelViews = [
  { view: 'top', label: 'Top view', Icon: PanelTop },
  { view: 'front', label: 'Front view', Icon: Square },
  { view: 'left', label: 'Left view', Icon: PanelLeft },
  { view: 'bottom', label: 'Bottom view', Icon: PanelBottom },
  { view: 'back', label: 'Back view', Icon: SquareDashed },
  { view: 'right', label: 'Right view', Icon: PanelRight },
  { view: 'isometric', label: 'Isometric view', Icon: Box },
] as const;
export type ModelView = (typeof modelViews)[number]['view'];

export default function ModelDisplayPanel({
  ready,
  board,
  routes,
  orthographic,
  onOrthographicChange,
  renderEnabled,
  renderLoading,
  renderDisabled,
  onRenderChange,
  onRenderSettings,
  cadVisible,
  cadColors,
  modelsVisible,
  boardDisplay,
  maskColor,
  onCadVisibleChange,
  onModelsVisibleChange,
  onBoardDisplayChange,
  referencePlaneVisible,
  onReferencePlaneVisibleChange,
  selectionDisabled = false,
  filters,
  onFiltersChange,
  onView,
  initialExplosion,
  onExplodedChange: applyExplosion,
  explodedDisabled,
}: {
  ready: boolean;
  board: PCB;
  routes: AssemblyRoutes;
  orthographic: boolean;
  onOrthographicChange: (value: boolean) => void;
  renderEnabled: boolean;
  renderLoading: boolean;
  renderDisabled: boolean;
  onRenderChange: (enabled: boolean) => void;
  onRenderSettings?: () => void;
  cadVisible: boolean;
  cadColors: readonly number[];
  modelsVisible: boolean;
  boardDisplay: ModelBoardDisplay;
  maskColor: string;
  onCadVisibleChange: (visible: boolean) => void;
  onModelsVisibleChange: (visible: boolean) => void;
  onBoardDisplayChange: (display: ModelBoardDisplay) => void;
  referencePlaneVisible: boolean;
  onReferencePlaneVisibleChange: (visible: boolean) => void;
  selectionDisabled?: boolean;
  filters: ModelCadSelectionFilters;
  onFiltersChange: (filters: ModelCadSelectionFilters) => void;
  onView: (view: ModelView) => void;
  initialExplosion: ModelExplodedView;
  onExplodedChange: (settings: ModelExplodedView) => void;
  explodedDisabled: boolean;
}) {
  const [tab, setTab] = useState<(typeof visualizationTabs)[number][0]>('Views');
  const [search, setSearch] = useState('');
  const [analysis] = useState(createPCBPresentationAnalysis);
  const explosionSettingsId = useId();
  const [exploded, setExploded] = useState(initialExplosion);
  function onExplodedChange(next: ModelExplodedView) {
    setExploded(next);
    applyExplosion(next);
  }
  const [pausedDistance, setPausedDistance] = useState(0);
  const explosionOn = exploded.distance > 0;
  const canExplode = tab === 'Views' && ready && !explodedDisabled;
  // Keep the accepted field value stable while switched off so a hidden
  // invalid draft survives. Explicitly entering zero resets the distance.
  const distance = exploded.distance || pausedDistance;
  const spread = Math.log1p(distance) / Math.log1p(1000);
  function toggleExplosion() {
    setPausedDistance(exploded.distance);
    onExplodedChange({ ...exploded, distance: explosionOn ? 0 : pausedDistance || 2 });
  }
  const allItemsChecked = filterCategories.every(([key]) => filters[key]);
  const someItemsChecked = filterCategories.some(([key]) => filters[key]);
  const cadSwatches = cadColors.map((color) => `#${color.toString(16).padStart(6, '0')}`);
  const visibilityRows: {
    label: string;
    ariaLabel: string;
    checked: boolean;
    onChange: (visible: boolean) => void;
    color?: string;
    icon?: ReactNode;
    disabled?: boolean;
  }[] = [
    {
      label: 'CAD solids',
      ariaLabel: 'Show CAD solids',
      checked: cadVisible,
      onChange: onCadVisibleChange,
      color:
        cadSwatches.length === 1
          ? cadSwatches[0]
          : `linear-gradient(135deg, ${cadSwatches.join(', ')})`,
    },
    {
      label: 'Components',
      ariaLabel: 'Show components',
      checked: modelsVisible,
      onChange: onModelsVisibleChange,
      color: `#${componentModelEstimateColor.toString(16)}`,
    },
    ...modelBoardDisplayLayers.map(({ key, label, color }) => ({
      label,
      ariaLabel: `Show ${label.toLowerCase()}`,
      checked: boardDisplay[key],
      onChange: (visible: boolean) => onBoardDisplayChange({ ...boardDisplay, [key]: visible }),
      color: key === 'mask' ? maskColor : `#${color.toString(16).padStart(6, '0')}`,
    })),
    {
      label: 'Reference plane',
      ariaLabel: 'Show reference plane',
      checked: referencePlaneVisible,
      onChange: onReferencePlaneVisibleChange,
      icon: <Grid3X3 size={14} className="editor-visibility-icon" aria-hidden />,
      disabled: !ready,
    },
  ];

  return (
    <div className="editor-display-drawers model-display-panel">
      <EditorDisplayDrawer
        label="Visualization"
        className="editor-visualization-drawer"
        defaultOpen
      >
        <VisualizationTabs
          label="Assembly visualization"
          tabs={visualizationTabs}
          active={tab}
          onChange={setTab}
          className="model-visualization-tabs"
          contentClass="model-visualization-content"
        >
          {tab === 'Nets' && (
            <ModelNetList
              board={board}
              analysis={analysis}
              routes={routes}
              search={search}
              onSearch={setSearch}
              rendering={renderEnabled}
            />
          )}
          {tab === 'Tags' && (
            <TagVisualization rendering={renderEnabled} paths={routes.paths} />
          )}
          {tab === 'Views' && (
            <>
              <div
                className="model-view-controls"
                role="group"
                aria-label="View presets"
                data-edit-action
              >
                {modelViews.map(({ view, label, Icon }) => (
                  <button
                    key={view}
                    type="button"
                    className="editor-visibility-name"
                    data-model-view={view}
                    aria-label={label}
                    disabled={!ready}
                    onKeyDown={guardButtonActivation}
                    onClick={() => onView(view)}
                  >
                    <Icon size={14} aria-hidden />
                    <span>{label.replace(' view', '')}</span>
                  </button>
                ))}
              </div>
              <div
                className="model-projection-controls"
                role="group"
                aria-label="View settings"
                data-edit-action
              >
                <button
                  type="button"
                  className="editor-visibility-name"
                  aria-label="Orthographic projection"
                  aria-pressed={orthographic}
                  onKeyDown={guardButtonActivation}
                  disabled={!ready}
                  onClick={() => onOrthographicChange(!orthographic)}
                >
                  <Cuboid size={14} aria-hidden />
                  <span>Orthographic projection</span>
                  <i className="model-view-switch" aria-hidden />
                </button>
                <button
                  type="button"
                  className="editor-visibility-name model-render-toggle"
                  aria-pressed={renderEnabled}
                  onKeyDown={guardButtonActivation}
                  aria-busy={renderLoading}
                  aria-description="Progressive path tracing with physical materials and studio lighting. Export image waits for the completed render."
                  disabled={!renderEnabled && (!ready || renderDisabled)}
                  onClick={() => onRenderChange(!renderEnabled)}
                >
                  <Aperture size={14} aria-hidden />
                  <span>Render</span>
                  <i className="model-view-switch" aria-hidden />
                </button>
                {onRenderSettings && (
                  <button
                    type="button"
                    className="icon-button model-render-settings"
                    aria-label="Render settings"
                    title="Render settings"
                    aria-haspopup="dialog"
                    onKeyDown={guardButtonActivation}
                    onClick={onRenderSettings}
                  >
                    <Settings size={15} aria-hidden />
                  </button>
                )}
                <button
                  type="button"
                  className="editor-visibility-name"
                  aria-pressed={explosionOn}
                  aria-expanded={explosionOn}
                  aria-controls={explosionSettingsId}
                  disabled={!canExplode}
                  onKeyDown={guardButtonActivation}
                  onClick={toggleExplosion}
                >
                  <Layers size={14} aria-hidden />
                  <span>Explosion</span>
                  <i className="model-view-switch" aria-hidden />
                </button>
              </div>
            </>
          )}
          <div
            id={explosionSettingsId}
            hidden={tab !== 'Views' || !explosionOn}
            className="model-exploded-controls"
            role="group"
            aria-label="Explosion settings"
            data-edit-action
          >
            <div className="model-exploded-direction" role="group" aria-label="Explosion direction">
              {(
                [
                  ['vertical', 'Vertical', MoveVertical],
                  ['radial', 'Radial', Move],
                ] as const
              ).map(([direction, label, Icon]) => (
                <button
                  key={direction}
                  type="button"
                  disabled={!canExplode || !explosionOn}
                  aria-pressed={exploded.direction === direction}
                  onKeyDown={guardButtonActivation}
                  onClick={() => onExplodedChange({ ...exploded, direction })}
                >
                  <Icon size={14} aria-hidden />
                  {label}
                </button>
              ))}
            </div>
            <div className="model-exploded-fields">
              {/* Keep low millimetre values easy to reach over the full 1 m range. */}
              <input
                type="range"
                min={0}
                max={600}
                step={1}
                disabled={!canExplode || !explosionOn}
                aria-label="Explosion distance"
                aria-valuetext={distance + ' mm'}
                style={{ '--spread': spread * 100 + '%' } as CSSProperties}
                value={Math.round(600 * spread)}
                onKeyDown={guardButtonActivation}
                onChange={(e) =>
                  onExplodedChange({
                    ...exploded,
                    distance: Number(
                      Math.expm1((e.target.valueAsNumber / 600) * Math.log1p(1000)).toFixed(2),
                    ),
                  })
                }
              />
              <NumberField
                label="Distance (mm)"
                value={distance}
                min={0}
                max={1000}
                active={canExplode && explosionOn}
                onCommit={(distance) => onExplodedChange({ ...exploded, distance })}
              />
            </div>
          </div>
          {tab === 'Objects' && (
            <div className="model-visibility-list">
              {visibilityRows.map(
                ({ label, ariaLabel, checked, color, icon, disabled, onChange }) => (
                  <label className="editor-visibility-row" key={ariaLabel}>
                    <span className="editor-visibility-name">
                      {icon ?? (
                        <span
                          className="editor-visibility-swatch"
                          style={{ background: color }}
                          aria-hidden
                        />
                      )}
                      <span>{label}</span>
                    </span>
                    <span
                      className="editor-visibility-toggle"
                      aria-description={`${checked ? 'Hide' : 'Show'} ${label.toLowerCase()}`}
                    >
                      {checked ? <Eye size={15} aria-hidden /> : <EyeOff size={15} aria-hidden />}
                      <input
                        type="checkbox"
                        aria-label={ariaLabel}
                        checked={checked}
                        disabled={disabled}
                        onChange={(event) => onChange(event.target.checked)}
                        onKeyDown={(event) => {
                          if (event.nativeEvent.isComposing || event.keyCode === 229) {
                            event.preventDefault();
                            event.stopPropagation();
                          }
                        }}
                      />
                    </span>
                  </label>
                ),
              )}
            </div>
          )}
        </VisualizationTabs>
      </EditorDisplayDrawer>
      <EditorDisplayDrawer label="Selection" className="editor-filters-drawer" defaultOpen>
        <div className="editor-filter-grid">
          <label>
            <input
              type="checkbox"
              aria-label="All items"
              disabled={selectionDisabled}
              checked={allItemsChecked}
              ref={(input) => {
                if (input) input.indeterminate = someItemsChecked && !allItemsChecked;
              }}
              onChange={(event) => {
                const checked = event.target.checked;
                onFiltersChange({
                  bodies: checked,
                  faces: checked,
                  edges: checked,
                  lines: checked,
                });
              }}
            />
            <span>All items</span>
          </label>
          {filterCategories.map(([key, label]) => (
            <label key={key}>
              <input
                type="checkbox"
                aria-label={label}
                disabled={selectionDisabled}
                checked={filters[key]}
                onChange={(event) => onFiltersChange({ ...filters, [key]: event.target.checked })}
              />
              <span>{label}</span>
            </label>
          ))}
        </div>
      </EditorDisplayDrawer>
    </div>
  );
}
