'use client';

import { ChevronRight, FileCode2, Folder, FolderOpen, LockKeyhole } from 'lucide-react';
import {
  memo,
  useCallback,
  useEffect,
  useId,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
  type Ref,
  type CSSProperties,
} from 'react';
import { Compartment, EditorSelection, EditorState, type Extension } from '@codemirror/state';
import { redo, redoDepth, undo, undoDepth } from '@codemirror/commands';
import { EditorView } from '@codemirror/view';
import { sourceExtensions, sourceLanguageForFile } from './source-extensions';
import { sourceHighlights, useSourceHighlights, type SourceLinks } from './SourceHighlights';
import type { SourceFocus } from './source-highlight';
import EditorStatusBar from '../EditorStatusBar';
import EditorHistoryButtons from '../EditorHistoryButtons';
import SidebarToggle from '../SidebarToggle';
import InspectorResize, { type InspectorSize } from '../InspectorResize';
import ProjectPdfPreview from './ProjectPdfPreview';
import SearchField from '../SearchField';
import { guardButtonActivation } from '../button-activation';

type SourceFileNode = {
  name: string;
  path: string;
  children?: SourceFileNode[];
  readOnly?: boolean;
  observation?: boolean;
};

const sourceFileNameOrder = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });

function compareSourceNodes(a: SourceFileNode, b: SourceFileNode) {
  return Number(!!b.children) - Number(!!a.children) || sourceFileNameOrder.compare(a.name, b.name);
}

function SourceFileList({
  files,
  activeFile,
  onSelectFile,
  directories,
}: {
  files: readonly { name: string; readOnly?: boolean; observation?: boolean }[];
  directories: readonly string[];
  activeFile: string;
  onSelectFile?: (name: string) => void;
}) {
  const tree = useMemo(() => {
    const roots: SourceFileNode[] = [];
    const folders = new Map<string, SourceFileNode>();
    for (const file of [
      ...directories.map((name) => ({ name, directory: true, readOnly: true, observation: true })),
      ...files,
    ]) {
      const directory = 'directory' in file;
      const segments = file.name.split('/');
      let children = roots;
      for (let index = 0; index < segments.length - (directory ? 0 : 1); index++) {
        const path = segments.slice(0, index + 1).join('/');
        let folder = folders.get(path);
        if (!folder) {
          folder = { name: segments[index], path, children: [] };
          folders.set(path, folder);
          children.push(folder);
        }
        children = folder.children!;
        folder.readOnly = (folder.readOnly ?? true) && !!file.readOnly;
        folder.observation = (folder.observation ?? true) && !!file.observation;
      }
      if (!directory)
        children.push({
          name: segments.at(-1)!,
          path: file.name,
          readOnly: 'readOnly' in file && file.readOnly,
          observation: file.observation,
        });
    }
    roots.sort(compareSourceNodes);
    for (const folder of folders.values()) folder.children!.sort(compareSourceNodes);
    return { roots, folders };
  }, [files, directories]);
  const [expandedFolders, setExpandedFolders] = useState<ReadonlySet<string>>(() => new Set());
  const previousActiveFile = useRef(activeFile);
  const [filter, setFilter] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const composing = useRef(false);
  const list = useRef<HTMLUListElement>(null);
  const query = filter.trim().toLowerCase();
  const matches = useMemo(() => {
    if (!query) return null;
    const results: SourceFileNode[] = [];
    function collect(nodes: SourceFileNode[]) {
      for (const node of nodes) {
        if (node.children) collect(node.children);
        else if (node.path.toLowerCase().includes(query)) results.push(node);
      }
    }
    collect(tree.roots);
    return results;
  }, [tree, query]);

  useLayoutEffect(() => {
    if (list.current && query) list.current.scrollTop = 0;
  }, [query]);

  function navigate(event: KeyboardEvent<HTMLElement>) {
    if (composing.current || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) {
      event.stopPropagation();
      if (event.target !== input.current) event.preventDefault();
      return;
    }
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const fromInput = event.target === input.current;
    if (event.key === 'Escape' && filter) {
      event.preventDefault();
      event.stopPropagation();
      setFilter('');
      input.current?.focus({ preventScroll: true });
      return;
    }
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    if (fromInput && event.key === 'ArrowUp') return;
    const rows = Array.from(
      event.currentTarget.querySelectorAll<HTMLButtonElement>(
        '.source-editor-file:not([hidden] *)',
      ),
    );
    const index = rows.findIndex((row) => row === event.target);
    if (!fromInput && index === -1) return;
    event.preventDefault();
    event.stopPropagation();
    if (index === 0 && event.key === 'ArrowUp') input.current?.focus({ preventScroll: true });
    else rows[index + (event.key === 'ArrowDown' ? 1 : -1)]?.focus();
  }

  useEffect(() => {
    setExpandedFolders((current) => {
      const retained = new Set([...current].filter((path) => tree.folders.has(path)));
      return retained.size === current.size ? current : retained;
    });
  }, [tree]);

  useEffect(() => {
    if (previousActiveFile.current === activeFile) return;
    previousActiveFile.current = activeFile;
    setExpandedFolders((current) => {
      const next = new Set(current);
      const segments = activeFile.split('/');
      for (let index = 1; index < segments.length; index++)
        next.add(segments.slice(0, index).join('/'));
      return next.size === current.size ? current : next;
    });
  }, [activeFile]);

  const renderNodes = (nodes: SourceFileNode[]): ReactNode =>
    nodes.map((node) => {
      if (!node.children) {
        const folder = matches && node.path.slice(0, -node.name.length);
        return (
          <li key={node.path} data-agent-private={node.readOnly || node.observation || undefined}>
            <button
              type="button"
              className={`source-editor-file${node.path === activeFile ? ' is-active' : ''}`}
              data-source-file={node.path}
              data-source-member={!node.observation && /\.fcstd$/i.test(node.path) ? 'Document.xml' : undefined}
              data-agent-private={node.readOnly || node.observation || undefined}
              aria-label={node.path}
              aria-description={node.readOnly ? `${node.path} (read-only)` : node.path}
              aria-current={node.path === activeFile ? 'page' : undefined}
              onClick={() => onSelectFile?.(node.path)}
            >
              {node.readOnly ? (
                <LockKeyhole size={15} aria-hidden="true" />
              ) : (
                <FileCode2 size={15} aria-hidden="true" />
              )}
              <span>
                {node.name}
                {folder && <span className="source-result-path">{folder}</span>}
              </span>
            </button>
          </li>
        );
      }
      const expanded = expandedFolders.has(node.path);
      const FolderIcon = expanded ? FolderOpen : Folder;
      return (
        <li key={node.path} data-agent-private={node.readOnly || node.observation || undefined}>
          <button
            type="button"
            className="source-editor-file source-editor-folder"
            data-source-folder={node.path}
            aria-label={node.path}
            aria-expanded={expanded}
            onClick={() =>
              setExpandedFolders((current) => {
                const next = new Set(current);
                if (next.has(node.path)) next.delete(node.path);
                else next.add(node.path);
                return next;
              })
            }
          >
            <ChevronRight className="source-editor-folder-chevron" size={12} aria-hidden="true" />
            <FolderIcon size={15} aria-hidden="true" />
            <span>{node.name}</span>
          </button>
          <ul className="source-editor-tree-children" hidden={!expanded}>
            {renderNodes(node.children)}
          </ul>
        </li>
      );
    });

  return (
    <nav aria-label="Project files" onKeyDown={navigate}>
      <div data-agent-private>
        <SearchField
          className="source-files-filter"
          aria-label="Filter project files"
          placeholder="Filter files"
          clearLabel="Clear file filter"
          inputRef={input}
          composing={composing}
          value={filter}
          onChange={setFilter}
        />
      </div>
      {matches?.length === 0 ? (
        <p className="source-files-empty" role="status" data-agent-private>
          No matching files
        </p>
      ) : (
        <ul
          ref={list}
          className="source-editor-tree"
          data-filtered={matches ? true : undefined}
          data-agent-private={matches ? true : undefined}
        >
          {renderNodes(matches ?? tree.roots)}
        </ul>
      )}
    </nav>
  );
}

function SourceEditor({
  componentFocus,
  links,
  toggleFilesRef,
  value,
  pending,
  error,
  onChange,
  editingBlocked = false,
  status,
  revertAction,
  projectHistory,
  ruleStatus,
  rulePanel,
  active = true,
  visible = true,
  files,
  activeFile,
  onSelectFile,
  directories = [],
  fileError = '',
}: {
  toggleFilesRef?: Ref<() => void>;
  componentFocus?: SourceFocus | null;
  links?: SourceLinks;
  value: string;
  pending: boolean;
  error: string;
  onChange: (value: string) => void;
  editingBlocked?: boolean;
  status?: string;
  revertAction?: ReactNode;
  projectHistory?: ReactNode;
  ruleStatus?: ReactNode;
  rulePanel?: ReactNode;
  active?: boolean;
  visible?: boolean;
  files?: readonly {
    name: string;
    source: string;
    encoding?: 'latin1' | 'fcstd';
    readOnly?: boolean;
    observation?: boolean;
    pdf?: { fileId: string; id: string };
    previewStatus?: string;
  }[];
  directories?: readonly string[];
  fileError?: string;
  activeFile?: string;
  onSelectFile?: (name: string) => void;
}) {
  const fileName = activeFile ?? files?.[0]?.name ?? '';
  const selectedFile = files?.find((file) => file.name === fileName);
  const isObservation = selectedFile?.observation;
  const readOnly = !!selectedFile?.readOnly;
  const pdf = selectedFile?.pdf;
  const language = sourceLanguageForFile(fileName);
  const format = pdf
    ? 'PDF'
    : selectedFile?.encoding === 'fcstd'
      ? 'FreeCAD'
    : language === 'json'
      ? 'JSON'
      : language === 'sexpr'
        ? 'KiCad S-expression'
        : language === 'scad'
          ? 'OpenSCAD'
          : 'Text';
  const encoding =
    files?.find((file) => file.name === fileName)?.encoding === 'latin1' ? 'ISO-8859-1' : 'UTF-8';
  const errorId = useId();
  const host = useRef<HTMLDivElement>(null);
  const sourceContent = useRef<HTMLDivElement>(null);
  const fileList = useRef<HTMLDivElement>(null);
  const [fileListVisible, setFileListVisible] = useState(true);
  const toggleFiles = useCallback(() => setFileListVisible((shown) => !shown), []);
  useImperativeHandle(toggleFilesRef, () => toggleFiles, [toggleFiles]);
  const [fileListSize, setFileListSize] = useState<InspectorSize>({});
  const editor = useRef<EditorView | null>(null);
  const props = useRef({ value, onChange, fileName, readOnly });
  props.current = { value, onChange, fileName, readOnly };
  const displayedFile = useRef(fileName);
  const fileEditors = useRef(
    new Map<string, { state: EditorState; scroll: ReturnType<EditorView['scrollSnapshot']> }>(),
  );
  const accessibility = useRef(new Compartment());
  const extensions = useRef<(name: string) => Extension[]>(() => []);
  const [cursor, setCursor] = useState({ line: 1, column: 1, canUndo: false, canRedo: false });
  function updateCursor(state: EditorState) {
    const head = state.selection.main.head;
    const line = state.doc.lineAt(head);
    setCursor({
      line: line.number,
      column: head - line.from + 1,
      canUndo: undoDepth(state) > 0,
      canRedo: redoDepth(state) > 0,
    });
  }

  useEffect(() => {
    extensions.current = (name) => [
      sourceExtensions(undefined, name),
      sourceHighlights,
      accessibility.current.of([]),
      EditorView.updateListener.of((update) => {
        if (update.docChanged && !props.current.readOnly)
          props.current.onChange(update.state.doc.toString());
        if (update.docChanged || update.selectionSet) updateCursor(update.state);
      }),
    ];
    const view = new EditorView({
      doc: props.current.value,
      parent: host.current!,
      extensions: extensions.current(props.current.fileName),
    });
    editor.current = view;
    return () => {
      view.destroy();
      editor.current = null;
      fileEditors.current.clear();
    };
  }, []);

  useLayoutEffect(() => {
    if (!visible) return;
    const view = editor.current;
    if (!view) return;
    if (displayedFile.current !== fileName) {
      fileEditors.current.set(displayedFile.current, {
        state: view.state,
        scroll: view.scrollSnapshot(),
      });
      const cached = fileEditors.current.get(fileName);
      const state =
        cached?.state.doc.toString() === value
          ? cached.state
          : EditorState.create({ doc: value, extensions: extensions.current(fileName) });
      displayedFile.current = fileName;
      view.setState(state);
      // Restore after CodeMirror measures the new viewport. Assigning raw
      // scroll pixels here can drift when virtual line heights settle.
      if (cached?.state === state) view.dispatch({ effects: cached.scroll });
      if (cached?.state !== state) {
        view.scrollDOM.scrollTop = 0;
        view.scrollDOM.scrollLeft = 0;
      }
      updateCursor(state);
      return;
    }
    if (view.state.doc.toString() === value) return;
    // Project Apply/Undo/Redo replaces the editor baseline. Typing echoes never
    // reset the editor or its local history, selection, composition, or scroll.
    const head = Math.min(view.state.selection.main.head, value.length);
    const state = EditorState.create({
      doc: value,
      selection: EditorSelection.cursor(head),
      extensions: extensions.current(fileName),
    });
    view.setState(state);
    updateCursor(state);
  }, [value, fileName, visible]);

  useEffect(() => {
    if (!files) return;
    const names = new Set(files.map((file) => file.name));
    for (const name of fileEditors.current.keys()) {
      if (!names.has(name)) fileEditors.current.delete(name);
    }
    const observations = [...fileEditors.current.keys()].filter((name) =>
      files.some((file) => file.name === name && file.observation),
    );
    for (const name of observations.slice(0, -8)) fileEditors.current.delete(name);
  }, [files]);

  useEffect(() => {
    editor.current?.dispatch({
      effects: accessibility.current.reconfigure([
        EditorState.readOnly.of(readOnly),
        EditorView.editable.of(!readOnly),
        EditorView.contentAttributes.of({
          'aria-invalid': String(Boolean(error)),
          ...(error ? { 'aria-describedby': errorId } : {}),
        }),
      ]),
    });
  }, [error, value, fileName, errorId, readOnly]);

  const highlightMenu = useSourceHighlights(
    editor, fileName, value, active, visible, isObservation || readOnly ? undefined : links, componentFocus,
  );
  // Undoing the last draft clears pending, but its redo still belongs to this file.
  const fileHistory = isObservation || pending || cursor.canRedo;
  const canEdit = !editingBlocked && !readOnly;
  function editHistory(command: typeof undo) {
    const view = editor.current;
    if (!view || view.compositionStarted || !canEdit) return;
    command(view);
    view.focus();
  }

  return (
    <section
      className="source-editor"
      aria-label="Project source"
      aria-description={fileName}
      data-agent-private={readOnly || isObservation || undefined}
    >
      <header className="editor-toolbar source-tools" role="group" aria-label="Source tools">
        <div className="editor-tool-group">
          <SidebarToggle
            side="left"
            label="Toggle Source file list"
            shortcut={active ? 'sourceFiles' : undefined}
            visible={fileListVisible}
            onToggle={toggleFiles}
          />
        </div>
        <div
          className="editor-tool-group editor-history-actions"
          role="group"
          aria-label="History"
          onKeyDown={guardButtonActivation}
          onKeyUp={guardButtonActivation}
          onPointerDownCapture={(event) => {
            if (editor.current?.compositionStarted) event.preventDefault();
          }}
          onClickCapture={(event) => {
            if (editor.current?.compositionStarted) event.stopPropagation();
          }}
        >
          {revertAction}
          {fileHistory ? (
            <EditorHistoryButtons
              onUndo={canEdit && cursor.canUndo ? () => editHistory(undo) : undefined}
              onRedo={canEdit && cursor.canRedo ? () => editHistory(redo) : undefined}
            />
          ) : projectHistory}
        </div>
      </header>
      <div
        className="source-editor-content"
        ref={sourceContent}
        style={
          {
            '--source-files-width': fileListSize.width ? fileListSize.width + 'px' : undefined,
          } as CSSProperties
        }
      >
        {files && files.length > 0 && (
          <div className="source-editor-files" ref={fileList} hidden={!fileListVisible}>
            <SourceFileList
              files={files}
              directories={directories}
              activeFile={fileName}
              onSelectFile={onSelectFile}
            />
          </div>
        )}
        {files && files.length > 0 && (
          <InspectorResize
            target={fileList}
            hidden={!fileListVisible}
            size={fileListSize}
            onResize={setFileListSize}
            label="Source file list"
            minWidth={144}
            axes={['width']}
            horizontalAnchor="left"
            bounds={() => ({
              width: Math.max(0, (sourceContent.current?.clientWidth ?? 0) - 160),
              height: 0,
            })}
          />
        )}
        <div className="source-editor-code" ref={host} hidden={!!pdf} />
        {highlightMenu}
        {pdf && (
          <ProjectPdfPreview fileId={pdf.fileId} id={pdf.id} name={fileName} visible={visible} />
        )}
      </div>
      {error && (
        <p id={errorId} className="source-editor-error" role="alert" data-agent-private>
          {error}
        </p>
      )}
      {fileError && (
        <p className="source-editor-error" role="alert" data-agent-private>
          {fileError}
        </p>
      )}
      {rulePanel}
      <EditorStatusBar
        ruleStatus={ruleStatus}
        mode="Source"
        active={active && visible}
        coordinates={
          pdf ? undefined : (
            <>
              Ln {cursor.line}, Col {cursor.column}
            </>
          )
        }
        controls={
          pdf ? (
            <span className="status-format">PDF</span>
          ) : (
            <span className="status-format">
              {format} <span aria-hidden="true">·</span> {encoding}
            </span>
          )
        }
        status={
          readOnly
            ? `${pdf ? 'PDF' : 'Read-only file'}${selectedFile?.previewStatus ? ' · ' + selectedFile.previewStatus : ''}${pending ? ' · Native edits pending' : ''}`
            : status
        }
      />
    </section>
  );
}

// The first hide still dismisses active controls. On reveal, the latest native
// files are synchronized before paint without rebuilding hidden CodeMirror state.
export default memo(
  SourceEditor,
  (previous, next) => previous.visible === false && next.visible === false,
);
