'use client';

import { Aperture, Eye, EyeOff, Grid3X3, Layers } from 'lucide-react';
import { TagVisualization, VisualizationTabs } from '../tags/TagVisualization';
import type { PCB } from '@/lib/pcb/board';
import type { AssemblyRoutes } from './useAssemblyRoutes';
import ModelRenderControls from './render/ModelRenderControls';
import ModelViewRuler from './ModelViewRuler';
import ModelNetList from './ModelNetList';
import { createPCBPresentationAnalysis } from '../layout/pcb-presentation-analysis';
import { guardButtonActivation } from '../button-activation';
import { useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import type { ModelCadSelectionFilters } from './cad/model-cad-selection';
import {
  componentModelEstimateColor,
  modelBoardDisplayLayers,
  type ModelBoardDisplay,
} from './model-board-display';
import EditorDisplayDrawer from '../EditorDisplayDrawer';
import type { ModelExplodedView } from './model-exploded-view';
import { ModelViewPresets, ModelProjectionToggle, type ModelView } from './ModelViewControls';
import { NumberField } from '../layout/LayoutPropertyFields';

const filterCategories = [
  ['bodies', 'Solids', 'Whole solids, components and board'],
  ['faces', 'Faces', 'Surface of an untreated CAD solid'],
  ['edges', 'Edges', 'Straight edges, arcs and circular rims'],
] as const;
const visualizationTabs = [
  ['Views', 'Views'],
  ['Objects', 'Objects'],
  ['Nets', 'Nets'],
  ['Tags', 'Tags'],
] as const;

export default function ModelDisplayPanel({
  ready,
  modeling,
  board,
  routes,
  orthographic,
  onOrthographicChange,
  renderEnabled,
  renderLoading,
  renderDisabled,
  onRenderChange,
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
  modeling: boolean;
  board: PCB;
  routes: AssemblyRoutes;
  orthographic: boolean;
  onOrthographicChange: (value: boolean) => void;
  renderEnabled: boolean;
  renderLoading: boolean;
  renderDisabled: boolean;
  onRenderChange: (enabled: boolean) => void;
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
  type Tab = (typeof visualizationTabs)[number][0];
  const [assemblyTab, setAssemblyTab] = useState<Tab>('Views');
  const [modelTab, setModelTab] = useState<Tab>('Views');
  const tab = modeling ? modelTab : assemblyTab;
  const setTab = modeling ? setModelTab : setAssemblyTab;
  const [search, setSearch] = useState('');
  const [analysis] = useState(createPCBPresentationAnalysis);
  const renderSettingsId = useId();
  const explosionSettingsId = useId();
  // Keep the accepted distance while collapsed, including an explicit zero.
  const [explosionOpen, setExplosionOpen] = useState(initialExplosion.distance > 0);
  const [exploded, setExploded] = useState({ distance: initialExplosion.distance || 2 });
  function onExplodedChange(next: ModelExplodedView) {
    setExploded(next);
    applyExplosion(next);
  }
  const viewButtons = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const panel = viewButtons.current?.parentElement;
    if (!panel || modeling || (!renderEnabled && !explosionOpen)) return;
    // Reveal the expanded rows inside Views without scrolling the workbench.
    panel.scrollTop = panel.scrollHeight;
    return () => {
      panel.scrollTop = 0;
    };
  }, [tab, modeling, renderEnabled, explosionOpen]);
  const canExplode = tab === 'Views' && ready && !explodedDisabled;
  const { distance } = exploded;
  const spread = Math.log1p(distance) / Math.log1p(1000);
  function toggleExplosion() {
    setExplosionOpen(!explosionOpen);
    applyExplosion(explosionOpen ? { distance: 0 } : exploded);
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
          tabs={modeling ? visualizationTabs.slice(0, 2) : visualizationTabs}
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
          {tab === 'Tags' && <TagVisualization rendering={renderEnabled} paths={routes.paths} />}
          {tab === 'Views' && (
            <>
              <ModelViewPresets ready={ready} onView={onView} />
              <div
                ref={viewButtons}
                className="model-projection-controls"
                role="group"
                aria-label="View settings"
                data-edit-action
              >
                <ModelProjectionToggle
                  ready={ready}
                  orthographic={orthographic}
                  onOrthographicChange={onOrthographicChange}
                />
                {!modeling && (
                  <>
                    <button
                      type="button"
                      className="editor-visibility-name"
                      title="Render"
                      aria-pressed={renderEnabled}
                      aria-expanded={renderEnabled}
                      aria-controls={renderSettingsId}
                      onKeyDown={guardButtonActivation}
                      aria-busy={renderLoading}
                      aria-description="Progressive path tracing with physical materials and studio lighting. Export image waits for the completed render."
                      disabled={!renderEnabled && (!ready || renderDisabled)}
                      onClick={() => onRenderChange(!renderEnabled)}
                    >
                      <Aperture size={16} aria-hidden />
                      <span>Render</span>
                    </button>
                    <button
                      type="button"
                      className="editor-visibility-name"
                      title="Explosion"
                      aria-pressed={explosionOpen}
                      aria-expanded={explosionOpen}
                      aria-controls={explosionSettingsId}
                      disabled={!canExplode}
                      onKeyDown={guardButtonActivation}
                      onClick={toggleExplosion}
                    >
                      <Layers size={16} aria-hidden />
                      <span>Explosion</span>
                    </button>
                  </>
                )}
              </div>
            </>
          )}
          <div
            id={renderSettingsId}
            hidden={modeling || tab !== 'Views' || !renderEnabled}
            className="model-render-controls"
            role="group"
            aria-label="Render settings"
            data-edit-action
          >
            {!modeling && tab === 'Views' && renderEnabled && <ModelRenderControls />}
          </div>
          <div
            id={explosionSettingsId}
            hidden={modeling || tab !== 'Views' || !explosionOpen}
            className="model-exploded-controls"
            role="group"
            aria-label="Explosion settings"
            data-edit-action
          >
            <ModelViewRuler
              label="Distance"
              divisions={23}
              majorEvery={6}
              max={600}
              value={Math.round(600 * spread)}
              disabled={!canExplode || !explosionOpen}
              aria-label="Explosion distance"
              aria-valuetext={distance + ' mm'}
              onKeyDown={guardButtonActivation}
              onChange={(e) =>
                onExplodedChange({
                  // Give small distances more travel across the full 1 m range.
                  distance: Number(
                    Math.expm1((e.target.valueAsNumber / 600) * Math.log1p(1000)).toFixed(2),
                  ),
                })
              }
              readout={
                <NumberField
                  label="Distance (mm)"
                  decimalPlaces="auto"
                  value={distance}
                  min={0}
                  max={1000}
                  active={canExplode && explosionOpen}
                  onCommit={(distance) => onExplodedChange({ distance })}
                />
              }
            />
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
                        onKeyDown={guardButtonActivation}
                        onKeyUp={guardButtonActivation}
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
        <div className="editor-filter-grid" data-edit-action="">
          <label>
            <input
              type="checkbox"
              aria-label="All items"
              onKeyDown={guardButtonActivation}
              onKeyUp={guardButtonActivation}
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
                });
              }}
            />
            <span>All items</span>
          </label>
          {filterCategories.map(([key, label, description]) => (
            <label
              key={key}
              aria-description={`${description}. Right-click to select only ${label.toLowerCase()}.`}
              onContextMenu={(event) => {
                event.preventDefault();
                if (selectionDisabled) return;
                onFiltersChange({
                  bodies: key === 'bodies',
                  faces: key === 'faces',
                  edges: key === 'edges',
                });
              }}
            >
              <input
                type="checkbox"
                aria-label={label}
                onKeyDown={guardButtonActivation}
                onKeyUp={guardButtonActivation}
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
