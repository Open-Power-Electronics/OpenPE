'use client';

import {
  lazy,
  memo,
  Suspense,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  type Ref,
  type ReactNode,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from 'react';
import {
  Check,
  ChevronDown,
  FileCheck2,
  FileCode2,
  GitCommitHorizontal,
  RotateCcw,
  Save,
  X,
} from 'lucide-react';
import Select from '../Select';
import type { EditorShortcut } from '../editor-shortcuts';
import { hasSchematicHierarchy } from '@/lib/schematic/hierarchy';
import WorkspaceLoading from '../WorkspaceLoading';
import CanvasModeSwitch from '../CanvasModeSwitch';
import EditorDisplayDrawer from '../EditorDisplayDrawer';
import EditorStatusBar from '../EditorStatusBar';
import type { EditorPane } from '../editor-panes';
import { CommitHistoryIcon, CompareVersionsIcon, GitIcon, RunIcon } from '../EditorIcons';
import { editorViewLabels, type EditorView as HistoryView } from '../EditorViewSwitch';
import ProjectFileComparison from './ProjectFileComparison';
import { guardButtonActivation } from '../button-activation';
import { compareProjectFiles, sameHistoryFile } from '@/lib/project/history';
import { compareModelCadVersions } from '@/lib/assembly/cad/version-diff';
import type { CapabilityHost } from '@/api/capabilities';
import { projectNativeFilesSnapshot, projectSchematicSymbols } from '@/lib/kicad/project';
import type { Project } from '@/lib/project/model';
import { isCommandModifier, projectSaveShortcut } from '@/lib/command-modifier';
import { HistoryPlayhead } from './history-playback';
import HistoryBar, { type HistoryPanel } from './HistoryBar';
import HistoryPlayer from './HistoryPlayer';
import { useHistoryFrames, worktreeId } from './useHistoryFrames';
import { reviewBoundary, type HistorySession, type ReviewBoundary, type SessionFrame } from './history-session';
import { ComparisonFrame, type ComparisonProps } from './ComparisonView';

const SchematicComparison = lazy(() => import('../schematic/SchematicComparison'));
const LayoutComparison = lazy(() => import('../layout/LayoutComparison'));
const ModelComparison = lazy(() => import('../assembly/ModelComparison'));
const changeLabel = { added: 'Added', removed: 'Deleted', changed: 'Modified' };
const changeStatus = { added: 'A', removed: 'D', changed: 'M' };
export type HistoryDisplay = Exclude<HistoryView, 'source'> | 'compare' | null;

// Keep cameras on hidden views without rebuilding their drawings for every frame.
const Drawing = memo(
  function Drawing({
    mode,
    fileId,
    ...props
  }: ComparisonProps & {
    mode: HistoryView;
    fileId?: string;
    changedFiles: ReadonlySet<string>;
  }) {
    const Preview =
      mode === 'canvas'
        ? SchematicComparison
        : mode === 'layout'
          ? LayoutComparison
          : ModelComparison;
    return (
      <Suspense
        fallback={<WorkspaceLoading panel label={`Loading ${editorViewLabels[mode]} preview`} />}
      >
        <Preview {...props} fileId={fileId} />
      </Suspense>
    );
  },
  (old, next) => !next.active && !old.active,
);

export default function ProjectHistoryView({
  visible,
  commandRef,
  onClose,
  fileId,
  project,
  source,
  sourcePending,
  onSave,
  onRewind,
  reviewTarget,
  capabilityHost,
  session,
  view,
  displayMode,
  onDisplayMode,
  activePane = 'right',
  activatePane,
  docks,
}: {
  visible: boolean;
  commandRef?: Ref<(action: EditorShortcut, close?: EditorPane) => void>;
  activePane?: EditorPane;
  activatePane?: (side: EditorPane) => void;
  docks?: Record<EditorPane, boolean>;
  onClose: () => void;
  fileId?: string;
  project: Project;
  source: string;
  sourcePending: boolean;
  onSave: () => Promise<'saved' | 'cancelled' | Error>;
  onRewind: (boundary: ReviewBoundary) => void;
  reviewTarget?: SessionFrame;
  capabilityHost: CapabilityHost;
  session?: HistorySession;
  displayMode: HistoryDisplay;
  onDisplayMode: (mode: HistoryDisplay) => void;
  view: Exclude<HistoryView, 'source'>;
}) {
  const live = useMemo(() => ({ id: worktreeId, source, project }), [source, project]);
  const history = useHistoryFrames(capabilityHost, session, live, visible);
  const { page, labels, selected, base, target, busy, error, status } = history;
  const [name, setName] = useState('');
  const [tools, setPanel] = useState<Exclude<HistoryPanel, 'timeline'> | null>(null);
  const [previewVersion, setPreviewVersion] = useState(false);
  const split = displayMode === 'compare';
  const timeline = displayMode !== null && !split;
  const panel = timeline ? 'timeline' : tools;
  const [step, setStep] = useState<string>();
  const [clock] = useState(() => new HistoryPlayhead());
  const [speed, setSpeed] = useState('1');
  const [zoom, setZoom] = useState<number | null>(null);
  const [playing, setPlaying] = useState(false);
  const [selectedFile, setSelectedFile] = useState<string | null>(null);
  const loading = busy && !history.seeking;
  const composing = useRef(false);
  const surface = useRef<HTMLElement>(null);
  const selectedRow = useRef<HTMLButtonElement>(null);
  const display = selectedFile ? 'source' : view;
  const versionsOpen = panel === 'versions';
  const versions = split || (!timeline && previewVersion);
  const frames = useMemo(
    () => history.frames.filter((frame, i) => i > 0 && frame.mark.mode !== 'source'),
    [history.frames],
  );
  const operation = frames.find((entry) => entry.id === step) ?? frames[0];
  const current = timeline ? operation : undefined;
  const previewing = visible && (versions || !!current);
  // Source edits stay off the ruler but still belong to the next edit's baseline.
  const prior = current && history.frames[history.frames.indexOf(current) - 1];
  const before = prior ?? (versions ? history.before : live);
  const after = reviewTarget ?? current ?? (versions ? history.after : live);
  const restoreTarget = versions ? history.restoreTarget : null;
  const motion = useMemo(() => {
    if (reviewTarget || !current || current.mark.mode !== view) return;
    return { clock, id: current.id };
  }, [clock, current, view, reviewTarget]);
  const previewFrame = useMemo(
    () => (previewing && display !== 'source' ? {} : null),
    [previewing, display, before.project, after.project, split],
  );
  const [preparedPreview, setPreparedPreview] = useState<object | null>(null);
  const previewReady = useCallback(
    (ready: boolean) => setPreparedPreview(ready ? previewFrame : null),
    [previewFrame],
  );
  const preparingPreview = previewFrame !== null && preparedPreview !== previewFrame;
  const [opened, setOpened] = useState<HistoryView[]>([]);
  if (previewing && display !== 'source' && !opened.includes(display))
    setOpened([...opened, display]);
  useEffect(() => {
    if (!visible) {
      setPlaying(false);
      setPanel(null);
      onDisplayMode(null);
      setSelectedFile(null);
      setStep(undefined);
      setPreviewVersion(false);
      clock.move('', 1);
    } else surface.current?.focus({ preventScroll: true });
  }, [visible, clock, onDisplayMode]);
  useEffect(() => {
    if (!current) setPlaying(false);
  }, [current]);
  useEffect(() => {
    if (error || sourcePending) setPlaying(false);
  }, [error, sourcePending]);
  useEffect(() => {
    if (visible && versionsOpen && !busy) selectedRow.current?.scrollIntoView({ block: 'nearest' });
  }, [selected.id, visible, versionsOpen, busy]);
  useEffect(() => {
    if (!visible) return;
    const stop = () => {
      if (document.hidden) setPlaying(false);
    };
    document.addEventListener('visibilitychange', stop);
    return () => document.removeEventListener('visibilitychange', stop);
  }, [visible]);

  const { changes, changedFiles, restorable } = useMemo(() => {
    if (
      !split &&
      !hasSchematicHierarchy(before.project.schematic) &&
      !hasSchematicHierarchy(after.project.schematic)
    )
      return { changes: [], changedFiles: new Set<string>(), restorable: new Set<string>() };
    const oldFiles = projectNativeFilesSnapshot(before.project);
    const newFiles = projectNativeFilesSnapshot(after.project);
    const changes = compareProjectFiles(oldFiles, newFiles);
    const liveFiles = projectNativeFilesSnapshot(project);
    const liveByName = new Map(liveFiles.files.map((file) => [file.name, file]));
    const restorable = new Set(
      changes.flatMap((change) => {
        const file = target ? change.after : change.before;
        return file && !sameHistoryFile(file, liveByName.get(file.name)) ? [file.name] : [];
      }),
    );
    return { changes, changedFiles: new Set(changes.map(({ name }) => name)), restorable };
  }, [before.project, after.project, project, target, split]);
  const activeChange = changes.find((change) => change.name === selectedFile) ?? changes[0];
  const bodyChanges = useMemo(
    () =>
      split && display === '3d' && docks?.right
        ? compareModelCadVersions(before.project, after.project)
        : [],
    [split, display, docks?.right, before.project, after.project],
  );
  const stepIndex = current ? frames.indexOf(current) : -1;
  const beforeLabel = current
    ? stepIndex
      ? 'Step ' + stepIndex
      : 'Initial state'
    : labels.get(before.id)!;
  const afterLabel = current ? 'Step ' + (stepIndex + 1) : labels.get(after.id)!;
  const restoreLabel = target ? afterLabel : beforeLabel;

  function guardAction(event: KeyboardEvent<HTMLElement>) {
    if (
      event.target instanceof HTMLButtonElement ||
      (event.target instanceof HTMLInputElement && event.target.type === 'range')
    )
      guardButtonActivation(event, composing.current);
  }
  function seek(id: string, progress = 1) {
    const mode = frames.find((frame) => frame.id === id)?.mark.mode;
    if (!mode || mode === 'source' || sourcePending) return;
    if (mode !== displayMode) onDisplayMode(mode);
    clock.move(id, progress);
    setStep(id);
  }
  function togglePlayback() {
    if (!visible || !operation || composing.current || sourcePending) return;
    if (playing) {
      setPlaying(false);
      return;
    }
    const next = frames[frames.indexOf(operation) + 1] ?? frames[0];
    if (clock.at(operation.id) >= 1) seek(next.id, 0);
    else seek(operation.id, clock.at(operation.id));
    setPlaying(true);
  }
  function restorePoint() {
    if (!current || !prior || !visible || composing.current || sourcePending || preparingPreview)
      return;
    // Animation poses are transient. Show the exact accepted boundary under review.
    const boundary = reviewBoundary(history.frames, current, clock.at(current.id));
    if (!boundary) return;
    setPlaying(false);
    clock.move(current.id, boundary.target === current ? 1 : 0);
    onRewind(boundary);
  }
  function backToTools() {
    setPlaying(false);
    if (timeline) onDisplayMode(null);
    setPanel(null);
  }
  function openTimeline() {
    if (sourcePending) return;
    setPanel(null);
    setSelectedFile(null);
    setPreviewVersion(false);
    if (operation) seek(operation.id, operation.id === step ? clock.at(operation.id) : 0);
    else onDisplayMode(view);
  }
  function toggleSplit(close?: EditorPane) {
    if (!split && !page.head) return;
    setPlaying(false);
    setSelectedFile(null);
    if (!split) history.compareWorktree();
    else if (close === 'right') history.choose(before.id);
    setPreviewVersion(split && (close === 'right' || !!target));
    onDisplayMode(split ? null : 'compare');
  }
  useLayoutEffect(() => {
    setSelectedFile(null);
    // A manual editor switch pauses on the last edit in that view. Playback
    // changes the editor and step together, so crossing a cut never pauses.
    if (!timeline || !operation || operation.mark.mode === view) return;
    setPlaying(false);
    const last = frames.findLast((entry) => entry.mark.mode === view);
    if (last) seek(last.id);
  }, [view]);
  useImperativeHandle(commandRef, () => (action, close) => {
    if (!visible || composing.current) return;
    if (action === 'split' && !loading) toggleSplit(close);
    if (action === view) setSelectedFile(null);
  });
  function createVersion() {
    if (composing.current || busy || sourcePending || !name.trim() || !page.version) return;
    setPlaying(false);
    history.write(async () => {
      await capabilityHost.execute('versions.create', { message: name }, { actor: 'human' });
      setName('');
      setPanel(null);
      setSelectedFile(null);
      setStep(undefined);
      onDisplayMode(null);
      setPreviewVersion(false);
      clock.move('', 1);
      return 'Version created.';
    }, true);
  }
  function restore(name?: string) {
    if (composing.current || busy || sourcePending || !restoreTarget) return;
    if (name ? !restorable.has(name) : restoreTarget.source === source) return;
    setPlaying(false);
    history.write(async () => {
      await capabilityHost.execute(
        'versions.restore',
        { id: restoreTarget.id, ...(name ? { file: name } : {}) },
        { actor: 'human' },
      );
      return name
        ? 'File restored. Save to write it to disk.'
        : 'Version restored. Save to write it to disk.';
    });
  }
  const saveButton = (
    <button
      className="history-commit"
      disabled={busy}
      onClick={() => {
        setPlaying(false);
        history.write(async () => {
          const result = await onSave();
          if (result instanceof Error) throw result;
          if (result === 'saved') return 'Project saved.';
        }, true);
      }}
    >
      <Save size={17} aria-hidden="true" />
      Save project
    </button>
  );
  function comparisonFrame(side: EditorPane, drawing: ReactNode) {
    const left = side === 'left';
    const title = left ? 'Before' : 'After';
    const label = left ? beforeLabel : afterLabel;
    const revision = left ? before.project : after.project;
    return (
      <div
        className="file-editor-surface history-surface"
        data-pane={side}
        data-active={activePane === side || undefined}
        onPointerDownCapture={() => activatePane?.(side)}
        onFocusCapture={() => activatePane?.(side)}
      >
        <div className="editor-drawing-region">
          <div className="editor-toolbar history-compare-controls">
            <strong>{title}</strong>
            {left && versions ? (
              <Select
                active={visible}
                label="Compare version with"
                popupClassName="history-menu"
                value={base?.id ?? worktreeId}
                disabled={busy}
                options={history.rows.map(({ id }) => ({
                  value: id,
                  label: labels.get(id)!,
                }))}
                onBeforeOpen={() => {
                  setPlaying(false);
                  return true;
                }}
                onChange={(from) => {
                  setSelectedFile(null);
                  history.choose(selected.id, from);
                }}
              />
            ) : (
              <span title={label}>{label}</span>
            )}
            {!left && restoreTarget && (
              <button
                className="tool-button"
                aria-label="Restore version"
                aria-description={`Restore ${restoreLabel} in one undoable edit. Save to write the project to disk.`}
                title="Restore version"
                disabled={busy || sourcePending || restoreTarget.source === source}
                onClick={() => restore()}
              >
                <RotateCcw size={17} aria-hidden="true" />
              </button>
            )}
          </div>
          {drawing}
          <EditorStatusBar
            mode={title + ' · ' + editorViewLabels[view]}
            status="Read-only"
            modeActions={
              <CanvasModeSwitch
                drawing={view}
                interacting={false}
                annotating={false}
                onInteraction={onClose}
                onAnnotation={onClose}
              />
            }
          />
        </div>
        {docks?.[side] && (
          <aside
            className="editor-sidebar-sections history-inspector"
            aria-label={title + ' sidebar'}
          >
            <EditorDisplayDrawer
              label="Properties"
              className="editor-properties-drawer"
              defaultOpen
            >
              <dl>
                <dt>Version</dt>
                <dd>{label}</dd>
                <dt>Components</dt>
                <dd>{projectSchematicSymbols(revision).parts.length}</dd>
                <dt>Footprints</dt>
                <dd>{revision.pcb?.footprints.length ?? 0}</dd>
                {!left && bodyChanges.length > 0 && (
                  <>
                    <dt>CAD body changes</dt>
                    {bodyChanges.map(({ kind, name, detail }, index) => (
                      <dd key={index}>
                        {changeLabel[kind]} · {name}
                        {detail && ' · ' + detail}
                      </dd>
                    ))}
                  </>
                )}
              </dl>
            </EditorDisplayDrawer>
          </aside>
        )}
      </div>
    );
  }
  const player = operation ? (
    <HistoryPlayer
      clock={clock}
      frames={frames}
      current={operation}
      playing={playing}
      speed={speed}
      zoom={zoom}
      onZoomChange={setZoom}
      onSpeedChange={setSpeed}
      onToggle={togglePlayback}
      onPlaying={setPlaying}
      onSeek={seek}
      onRewind={restorePoint}
      atTip={operation === history.frames.at(-1)}
      busy={preparingPreview}
      disabled={!visible || sourcePending}
    />
  ) : (
    <div className="history-empty-timeline" role="status">
      No edits to play since the last commit.
    </div>
  );
  return (
    <section
      ref={surface}
      hidden={!visible}
      tabIndex={-1}
      className="project-history-view"
      aria-label="Design history"
      data-previewing={previewing || undefined}
      data-playback={timeline || undefined}
      data-comparing={split || undefined}
      onKeyDown={(event) => {
        if (
          event.key === 'Escape' &&
          panel &&
          !event.defaultPrevented &&
          !composing.current &&
          !event.nativeEvent.isComposing &&
          event.nativeEvent.keyCode !== 229
        ) {
          event.preventDefault();
          event.stopPropagation();
          backToTools();
        }
      }}
      aria-busy={busy || preparingPreview}
      onKeyDownCapture={guardAction}
      onKeyUpCapture={guardAction}
      onPointerDownCapture={(event) => {
        if (composing.current && (event.target as Element).closest('button, input[type="range"]'))
          event.preventDefault();
      }}
      onClickCapture={(event) => {
        if (composing.current && (event.target as Element).closest('button')) {
          event.preventDefault();
          event.stopPropagation();
        }
      }}
    >
      <div className="history-layout" hidden={!previewing}>
        <section className="history-comparison" aria-label="Version differences">
          <div className="history-compare-stage" data-split={split}>
            <ComparisonFrame.Provider value={split ? comparisonFrame : null}>
              {opened.map((mode) => (
                <div className="history-preview" key={mode} hidden={display !== mode}>
                  <Drawing
                    mode={mode}
                    fileId={fileId}
                    changedFiles={changedFiles}
                    active={previewing && display === mode}
                    split={split}
                    before={before.project}
                    after={after.project}
                    beforeLabel={beforeLabel}
                    afterLabel={afterLabel}
                    motion={motion}
                    onReady={previewReady}
                  />
                </div>
              ))}
              {display === 'source' && (
                <div className="history-preview">
                  {activeChange ? (
                    <ProjectFileComparison
                      change={activeChange}
                      beforeLabel={beforeLabel}
                      afterLabel={afterLabel}
                    />
                  ) : (
                    <div className="history-empty-state" role="status">
                      <FileCheck2 size={32} aria-hidden="true" />
                      <strong>No file changes</strong>
                    </div>
                  )}
                </div>
              )}
            </ComparisonFrame.Provider>
          </div>
        </section>
      </div>
      <HistoryBar
        visible={visible}
        panel={panel}
        onBack={backToTools}
        notices={
          <>
            {sourcePending && (
              <p className="history-notice">
                Apply or fix Source edits before creating or restoring a version.
              </p>
            )}
            {error && (
              <p className="history-error" role="alert">
                {error}{' '}
                <button type="button" disabled={busy} onClick={history.retry}>
                  Retry history
                </button>
              </p>
            )}
            {status && (
              <span className="history-feedback" role="status">
                {status}
              </span>
            )}
          </>
        }
        tools={
          <>
            <button
              type="button"
              aria-label="Commit history"
              title="Commit history"
              data-opens="versions"
              onClick={() => setPanel('versions')}
            >
              <CommitHistoryIcon size={17} aria-hidden />
            </button>
            <button
              type="button"
              aria-label="Compare versions"
              title={
                split
                  ? 'Close comparison'
                  : page.head
                    ? 'Compare worktree with latest commit'
                    : 'Create a commit to compare changes'
              }
              aria-pressed={split}
              disabled={loading || (!split && !page.head)}
              onClick={() => toggleSplit()}
            >
              <CompareVersionsIcon size={17} aria-hidden />
            </button>
            <button
              type="button"
              aria-label="Playback timeline"
              title="Playback timeline"
              disabled={sourcePending}
              data-opens="timeline"
              onClick={openTimeline}
            >
              <RunIcon size={17} aria-hidden />
            </button>
            <button
              type="button"
              aria-label="New commit"
              title="Commit current project to local Git"
              data-opens="commit"
              onClick={() => setPanel('commit')}
            >
              <Check size={17} aria-hidden />
            </button>
            <button
              type="button"
              aria-label="Exit review"
              title="Exit review (Esc)"
              aria-keyshortcuts="Escape"
              onClick={onClose}
            >
              <X className="toolbar-exit-icon" size={17} aria-hidden />
            </button>
          </>
        }
      >
        {versionsOpen && (
          <div className="history-versions" role="group" aria-label="Commit history">
            <nav className="history-entries" aria-label="Project versions">
              {history.rows.map((row) => {
                const live = row.id === worktreeId;
                const active = selected.id === row.id;
                const details = [
                  row.message,
                  !live && row.id.slice(0, 8),
                  row.date && new Date(row.date).toLocaleString(),
                ]
                  .filter(Boolean)
                  .join(' · ');

                return (
                  <button
                    key={row.id}
                    ref={active ? selectedRow : undefined}
                    className={active ? 'selected' : ''}
                    disabled={loading}
                    aria-label={labels.get(row.id)}
                    aria-current={active ? 'true' : undefined}
                    aria-description={details}
                    title={details}
                    onClick={() => {
                      setPlaying(false);
                      setSelectedFile(null);
                      setPreviewVersion(true);
                      history.choose(row.id);
                    }}
                  >
                    {live ? (
                      <GitIcon size={16} />
                    ) : (
                      <span className="history-graph-node" aria-hidden="true">
                        <GitCommitHorizontal size={16} />
                      </span>
                    )}
                    <strong>{labels.get(row.id)}</strong>
                  </button>
                );
              })}
              {page.more && (
                <button
                  className="tool-button history-older"
                  aria-label="Load older versions"
                  disabled={busy}
                  onClick={() => {
                    setPlaying(false);
                    history.older();
                  }}
                >
                  <ChevronDown size={16} aria-hidden="true" />
                  Load older versions
                </button>
              )}
              {!page.commits.length && !busy && !error && (
                <p className="history-list-empty">No versions yet.</p>
              )}
            </nav>
            <section
              hidden={!split || !versions}
              className="history-changes"
              aria-label="Source control"
            >
              {split && versions && (
                <header className="history-section-heading">
                  <span>Changes</span>
                  <span
                    className="history-count"
                    aria-label={
                      changes.length === 1 ? '1 changed file' : changes.length + ' changed files'
                    }
                  >
                    {changes.length}
                  </span>
                </header>
              )}
              {split && versions && (
                <nav className="history-file-list" aria-label="Changed files">
                  {changes.map((change) => (
                    <div key={change.name} className="history-file-row" data-change={change.kind}>
                      <button
                        className={
                          'history-file-open' +
                          (display === 'source' && activeChange?.name === change.name
                            ? ' selected'
                            : '')
                        }
                        aria-label={changeLabel[change.kind] + ' · ' + change.name}
                        aria-current={
                          display === 'source' && activeChange?.name === change.name
                            ? 'true'
                            : undefined
                        }
                        title={change.name}
                        onClick={() => {
                          setSelectedFile(change.name);
                          setPlaying(false);
                        }}
                      >
                        <FileCode2 size={16} aria-hidden="true" />
                        <strong className="history-file-name">{change.name}</strong>
                        <span className="history-change-kind" aria-hidden="true">
                          {changeStatus[change.kind]}
                        </span>
                      </button>
                      {restoreTarget && restorable.has(change.name) && (
                        <button
                          className="tool-button history-file-restore"
                          aria-label={`Restore ${change.name}`}
                          aria-description={`Restore from ${restoreLabel}. Save to write the file to disk.`}
                          title="Restore file"
                          disabled={busy || sourcePending}
                          onClick={() => restore(change.name)}
                        >
                          <RotateCcw size={15} aria-hidden="true" />
                        </button>
                      )}
                    </div>
                  ))}
                  {!changes.length && <p className="history-list-empty">No changed files</p>}
                </nav>
              )}
            </section>
          </div>
        )}
        {panel === 'commit' && (
          <div className="history-create">
            {page.needsSave ? (
              <>
                <span className="history-limit">Save once to enable Git commits.</span>
                {saveButton}
              </>
            ) : (
              <>
                <input
                  autoFocus
                  aria-label="Commit message"
                  placeholder="Commit message"
                  aria-keyshortcuts="Control+Enter Meta+Enter"
                  maxLength={240}
                  value={name}
                  disabled={busy}
                  onFocus={() => setPlaying(false)}
                  onChange={(event) => setName(event.target.value)}
                  onCompositionStart={() => {
                    composing.current = true;
                  }}
                  onCompositionEnd={() => {
                    composing.current = false;
                  }}
                  onKeyDown={(event) => {
                    if (
                      composing.current ||
                      event.nativeEvent.isComposing ||
                      event.nativeEvent.keyCode === 229
                    ) {
                      event.stopPropagation();
                      if (
                        event.key === 'Escape' ||
                        event.key === 'Enter' ||
                        projectSaveShortcut(event)
                      )
                        event.preventDefault();
                      return;
                    }
                    if (isCommandModifier(event) && event.key === 'Enter') {
                      event.preventDefault();
                      if (!event.repeat) createVersion();
                    }
                  }}
                />
                <button
                  className="history-commit"
                  aria-description="Commit the current project and clear playback in every view. Native files stay unchanged."
                  disabled={busy || sourcePending || !name.trim() || !page.version}
                  onClick={createVersion}
                >
                  Commit
                </button>
              </>
            )}
          </div>
        )}
        {panel === 'timeline' && player}
      </HistoryBar>
    </section>
  );
}
