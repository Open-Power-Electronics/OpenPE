'use client';
import {
  Box,
  CircuitBoard,
  Cpu,
  Eye,
  EyeOff,
  Grid3X3,
  CircleDot,
  LockKeyhole,
  type LucideIcon,
} from 'lucide-react';
import type { ReactNode } from 'react';
import type { GridDensitySettings } from '../../GridDensityControl';
import type { ModelCadSketch } from './ModelCadSketchPanel';
import ModelViewRuler from '../ModelViewRuler';
import PropertiesEmptyState from '../../PropertiesEmptyState';
import { SketchIcon } from './ModelSketchIcons';
import EditorDisplayDrawer from '../../EditorDisplayDrawer';
import styles from './ModelFeatureWorkspace.module.css';

export const defaultSketchReferences = {
  board: true,
  components: true,
  solids: true,
  drills: true,
  gridSnap: true,
  opacity: 52,
};
export type SketchReferences = typeof defaultSketchReferences;
const assemblyVisibility = [
  ['board', 'PCB layers', CircuitBoard],
  ['components', 'Components', Cpu],
  ['solids', 'CAD solids', Box],
] as const;
const componentVisibility = [
  ['board', 'Pads', CircleDot],
  ['components', 'Imported models', Cpu],
  ['solids', 'CAD solids', Box],
] as const;

/** The tool stays on the canvas even if the user hides the properties sidebar. */
export default function ModelFeatureWorkspace({
  tools,
  settings,
  measure,
  settingsHidden,
  drawing,
}: {
  tools?: ReactNode;
  settings: ReactNode;
  measure: ReactNode;
  settingsHidden: boolean;
  drawing: boolean;
}) {
  return (
    <section
      className={'model-tool-popup editor-tool-sheet ' + styles.workspace}
      hidden={settingsHidden && !measure && !tools}
      aria-label={drawing ? 'Sketch tools' : 'Feature settings'}
    >
      {tools && (
        <div
          className={'editor-toolbar ' + styles.sheetTools}
          data-sketch-tools={drawing || undefined}
          role="group"
          aria-label={drawing ? 'Sketch commands' : 'Feature commands'}
        >
          {tools}
        </div>
      )}
      <div hidden={!!measure || settingsHidden} className={styles.content}>
        {settings}
      </div>
      {measure}
    </section>
  );
}

export function ModelPropertyReference({ name }: { name?: string }) {
  return (
    <span
      className="model-property-reference"
      title="Finish or cancel the current tool to edit properties."
    >
      {name}
      <LockKeyhole size={14} role="img" aria-label="Property edits paused" />
    </span>
  );
}

export function SketchHint({ sketch }: { sketch: ModelCadSketch | null }) {
  return (
    <PropertiesEmptyState icon={SketchIcon}>
      {sketch?.editing
        ? 'Adjust the selected profile on the canvas or enter its dimensions.'
        : sketch?.canFinish
          ? 'Choose Finish to return to 3D.'
          : 'Draw a closed profile on the sketch plane.'}
    </PropertiesEmptyState>
  );
}

function SketchVisibility({
  icon: Icon,
  label,
  checked,
  disabled,
  onChange,
}: {
  icon: LucideIcon;
  label: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label className="editor-visibility-row">
      <span className="editor-visibility-name">
        <Icon size={14} className="editor-visibility-icon" aria-hidden />
        <span>{label}</span>
      </span>
      <span className="editor-visibility-toggle">
        {checked ? <Eye size={15} aria-hidden /> : <EyeOff size={15} aria-hidden />}
        <input
          type="checkbox"
          aria-label={label + ' in sketch'}
          checked={checked}
          disabled={disabled}
          onChange={(event) => onChange(event.target.checked)}
        />
      </span>
    </label>
  );
}

export function SketchDisplayPanel({
  visible,
  grid,
  references,
  onReferences,
  component,
}: {
  visible: boolean;
  grid?: GridDensitySettings;
  references: SketchReferences;
  onReferences: (next: SketchReferences) => void;
  component?: { pads: boolean; models: boolean; solids: boolean };
}) {
  const visibility = component
    ? componentVisibility.filter(([key]) =>
        key === 'board'
          ? component.pads
          : key === 'components'
            ? component.models
            : component.solids,
      )
    : assemblyVisibility;
  const opacity = references.opacity + '%';
  return (
    <div
      className="editor-display-drawers model-display-panel"
      data-sketch-display
      hidden={!visible}
    >
      <EditorDisplayDrawer
        label="Visualization"
        className="editor-visualization-drawer"
        defaultOpen
      >
        <div className="model-visibility-list" data-edit-action>
          {grid && (
            <SketchVisibility
              icon={Grid3X3}
              label="Grid"
              checked={grid.visible}
              disabled={grid.disabled}
              onChange={(visible) => grid.onChange(visible ? grid.spacing : null)}
            />
          )}
          {visibility.map(([key, label, icon]) => (
            <SketchVisibility
              key={key}
              icon={icon}
              label={label}
              checked={references[key]}
              onChange={(checked) => onReferences({ ...references, [key]: checked })}
            />
          ))}
          {visibility.length > 0 && (
            <div className={styles.opacity}>
              <ModelViewRuler
                label="Opacity"
                aria-label="Sketch reference opacity"
                value={references.opacity}
                aria-valuetext={opacity}
                divisions={20}
                majorEvery={5}
                max={100}
                readout={
                  <span className="model-view-value" aria-hidden>
                    {opacity}
                  </span>
                }
                onChange={(event) =>
                  onReferences({ ...references, opacity: event.currentTarget.valueAsNumber })
                }
              />
            </div>
          )}
        </div>
      </EditorDisplayDrawer>
      <EditorDisplayDrawer label="Selection" className="editor-filters-drawer" defaultOpen>
        <div className="editor-filter-grid" data-edit-action>
          <label>
            <input
              type="checkbox"
              checked={references.gridSnap}
              onChange={(event) => onReferences({ ...references, gridSnap: event.target.checked })}
            />
            Grid snap
          </label>
          {(!component || component.pads) && (
            <label>
              <input
                type="checkbox"
                checked={references.drills}
                onChange={(event) => onReferences({ ...references, drills: event.target.checked })}
              />
              {component ? 'Pad snap' : 'Drill snap'}
            </label>
          )}
        </div>
      </EditorDisplayDrawer>
    </div>
  );
}
