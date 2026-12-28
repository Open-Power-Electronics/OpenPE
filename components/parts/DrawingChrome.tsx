import { useId, useRef, type ReactNode } from 'react';
import { Eye, EyeOff, Redo2, Undo2, type LucideIcon } from 'lucide-react';
import EditorDisplayDrawer from '../EditorDisplayDrawer';
import EditorStatusBar from '../EditorStatusBar';
import { bindToolbarWheel } from '../toolbar-scroll';
import InspectorResize, { editorDockResizeBounds, type InspectorSizing } from '../InspectorResize';
import PropertiesEmptyState from '../PropertiesEmptyState';
import useCanvasBrightness from '../useCanvasBrightness';
import type { DrawingPresentation } from './component-drawing-presentation';
import styles from './ComponentDrawingEditor.module.css';

export type DrawingDockSizing = InspectorSizing & { minWidth: number };
export type DrawingDrawers = DrawingPresentation['symbol']['drawers'];

export function DrawingWorkspace({
  notice,
  children,
  inspector,
  label,
  header,
  propertyContext,
  toolbar,
  toolbarNotice,
  actions,
  coordinates,
  grid,
  propertiesVisible,
  dockSizing,
  emptyIcon,
  drawers,
  onDrawerChange,
  visualization,
  featureTools,
  sketchDetails,
  sketching = false,
}: {
  children: ReactNode;
  notice: ReactNode;
  inspector?: ReactNode;
  header?: ReactNode;
  propertyContext?: ReactNode;
  label: string;
  toolbar: ReactNode;
  toolbarNotice?: ReactNode;
  actions: ReactNode;
  coordinates: ReactNode;
  grid?: ReactNode;
  propertiesVisible: boolean;
  dockSizing?: DrawingDockSizing;
  emptyIcon: LucideIcon;
  drawers: DrawingDrawers;
  onDrawerChange: (drawer: keyof DrawingDrawers, open: boolean) => void;
  visualization: ReactNode;
  featureTools?: boolean;
  sketchDetails?: ReactNode;
  sketching?: boolean;
}) {
  const workspace = useRef<HTMLDivElement>(null);
  const dock = useRef<HTMLElement>(null);
  const canvasFrame = useRef<HTMLDivElement>(null);
  const darkCanvas = useCanvasBrightness(canvasFrame);

  return (
    <div
      ref={workspace}
      className={styles.workspace}
      data-pcb-palette
      data-pcb-theme={darkCanvas ? 'dark' : 'light'}
      data-properties-visible={propertiesVisible}
      data-shared-properties={dockSizing ? true : undefined}
    >
      <div
        className={`editor-drawing-region ${styles.drawingRegion}${featureTools ? ' model-drawing-region' : ''}`}
      >
        {featureTools ? (
          <div
            className="editor-toolbar pcb-object-toolbar"
            data-sketch-tools={sketching || undefined}
            data-feature-tools={!sketching || undefined}
            role="group"
            aria-label="3D model tools"
          >
            {toolbar}
          </div>
        ) : (
          <div className={`editor-toolbar ${styles.toolbarRegion}`} data-drawing-toolbar>
            {toolbarNotice && <div className={styles.toolbarNotice}>{toolbarNotice}</div>}
            <div ref={bindToolbarWheel} className="editor-tool-scroll">
              <div className={styles.toolbar}>{toolbar}</div>
            </div>
          </div>
        )}
        <div ref={canvasFrame} className={styles.canvasFrame}>
          {children}
          {notice}
        </div>
        <EditorStatusBar
          mode="Component drawing"
          className={styles.statusBar}
          status=""
          coordinates={coordinates}
          centerCoordinates
          leadingActions={actions}
          controls={grid}
        />
      </div>
      <div
        className={styles.inspectorTrack}
        inert={!propertiesVisible}
        aria-hidden={!propertiesVisible}
      >
        <div className={styles.inspectorGroup}>
          {dockSizing && (
            <InspectorResize
              target={dock}
              size={dockSizing.size}
              onResize={dockSizing.onResize}
              label="drawing properties"
              axes={['width']}
              gutter
              minWidth={dockSizing.minWidth}
              bounds={() => editorDockResizeBounds(workspace.current)}
            />
          )}
          <aside
            ref={dock}
            className={`editor-sidebar-sections drawing-properties ${styles.inspector}`}
            aria-label={label}
          >
            <EditorDisplayDrawer
              label="Properties"
              className="editor-properties-drawer"
              headerActions={propertyContext}
              open={drawers.properties}
              onOpenChange={(open) => onDrawerChange('properties', open)}
            >
              <div className={styles.inspectorContent}>
                {header && <div className={styles.inspectorHeader}>{header}</div>}
                {inspector ? (
                  <div className={styles.inspectorFields}>{inspector}</div>
                ) : (
                  <PropertiesEmptyState icon={emptyIcon}>
                    Select an object to view its properties.
                  </PropertiesEmptyState>
                )}
              </div>
            </EditorDisplayDrawer>
            {sketchDetails}
            {!sketching && (
              <div className="editor-display-drawers model-display-panel">
                <EditorDisplayDrawer
                  label="Visualization"
                  className="editor-visualization-drawer"
                  open={drawers.visualization}
                  onOpenChange={(open) => onDrawerChange('visualization', open)}
                >
                  {visualization}
                </EditorDisplayDrawer>
              </div>
            )}
          </aside>
        </div>
      </div>
    </div>
  );
}

export function DrawingVisibilityRows<K extends string>({
  rows,
  values,
  onChange,
  disabled,
}: {
  rows: readonly { id: K; label: string; color: string }[];
  values: Record<K, boolean>;
  onChange: (values: Record<K, boolean>) => void;
  disabled: boolean;
}) {
  return (
    <div className="model-visibility-list">
      {rows.map(({ id, label, color }) => (
        <label className="editor-visibility-row" key={id}>
          <span className="editor-visibility-name">
            <span className="editor-visibility-swatch" style={{ background: color }} aria-hidden />
            <span>{label}</span>
          </span>
          <span
            className="editor-visibility-toggle"
            aria-description={values[id] ? `Hide ${label}` : `Show ${label}`}
          >
            {values[id] ? <Eye size={15} aria-hidden /> : <EyeOff size={15} aria-hidden />}
            <input
              type="checkbox"
              data-edit-action
              aria-label={label}
              checked={values[id]}
              disabled={disabled}
              onChange={(event) => onChange({ ...values, [id]: event.target.checked })}
            />
          </span>
        </label>
      ))}
    </div>
  );
}

export function DrawingVisualizationTabs<T extends string>({
  label,
  tabs,
  active,
  onChange,
  children,
}: {
  label: string;
  tabs: readonly T[];
  active: T;
  onChange: (tab: T) => void;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <>
      <div
        className="editor-dock-tabs editor-visualization-tabs model-visualization-tabs"
        role="tablist"
        aria-label={label}
      >
        {tabs.map((tab, index) => (
          <button
            key={tab}
            type="button"
            className="editor-dock-tab"
            data-edit-action
            id={`${id}-${tab}-tab`}
            role="tab"
            aria-selected={tab === active}
            aria-controls={`${id}-panel`}
            tabIndex={tab === active ? 0 : -1}
            onClick={() => onChange(tab)}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing || event.keyCode === 229) return;
              let next: number;
              if (event.key === 'ArrowRight') next = (index + 1) % tabs.length;
              else if (event.key === 'ArrowLeft') next = (index + tabs.length - 1) % tabs.length;
              else if (event.key === 'Home') next = 0;
              else if (event.key === 'End') next = tabs.length - 1;
              else return;
              event.preventDefault();
              onChange(tabs[next]);
              event.currentTarget.parentElement
                ?.querySelectorAll<HTMLButtonElement>('[role="tab"]')
                [next]?.focus();
            }}
          >
            {tab}
          </button>
        ))}
      </div>
      <div
        className="model-visualization-content"
        id={`${id}-panel`}
        role="tabpanel"
        aria-labelledby={`${id}-${active}-tab`}
      >
        {children}
      </div>
    </>
  );
}

export function DrawingHistoryTools({
  revertAction,
  onUndo,
  onRedo,
}: {
  revertAction?: ReactNode;
  onUndo?: () => void;
  onRedo?: () => void;
}) {
  return (
    <div
      className={`${styles.toolGroup} editor-history-actions`}
      role="group"
      aria-label="History"
    >
      {revertAction}
      <button
        type="button"
        className={styles.toolButton}
        aria-label="Undo drawing"
        title="Undo drawing"
        disabled={!onUndo}
        onClick={onUndo}
      >
        <Undo2 />
      </button>
      <button
        type="button"
        className={styles.toolButton}
        aria-label="Redo drawing"
        title="Redo drawing"
        disabled={!onRedo}
        onClick={onRedo}
      >
        <Redo2 />
      </button>
    </div>
  );
}

export function drawingPrecision(value: number) {
  return Math.max(2, value.toFixed(6).replace(/0+$/, '').split('.')[1]?.length ?? 0);
}
