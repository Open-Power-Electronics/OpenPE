'use client';

import { useEffect, useRef, useState } from 'react';
import { Code2, FolderOutput } from 'lucide-react';
import { EditorState, Prec, Text, type Range } from '@codemirror/state';
import { Decoration, EditorView } from '@codemirror/view';
import { sourceExtensions, sourcePresentationExtensions } from './source-extensions';
import { placeLabel, type FileCitation, type ProjectFolderDocument } from '@/lib/project/folder';
import { guardButtonActivation } from '../button-activation';
import EditorStatusBar from '../EditorStatusBar';
import { operationMessage } from '../OperationNotice';
import ProjectPdfPreview from './ProjectPdfPreview';
import WorkspaceLoading from '../WorkspaceLoading';
import type { LoadingProgress } from '@/lib/loading-progress';

const wrapped = sourcePresentationExtensions({
  lineNumbers: true,
  whitespace: true,
  wordWrap: true,
});

/** Text that can be read, selected and copied. It has no way back to a file or a draft. */
function CitedText({
  text,
  name,
  range: [start, end],
  marked,
}: {
  text: string;
  name: string;
  range: readonly [start: number, end: number];
  marked: boolean;
}) {
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // The host counts lines by line feeds only, so the editor must not count others.
    const doc = Text.of(text.split('\n'));
    const first = doc.line(Math.min(start, doc.lines)).from;
    const lines: Range<Decoration>[] = [];
    if (marked)
      for (let line = start; line <= Math.min(end, doc.lines); line++)
        lines.push(Decoration.line({ class: 'source-cited-line' }).range(doc.line(line).from));
    const view = new EditorView({
      parent: host.current!,
      doc,
      selection: { anchor: first },
      scrollTo: EditorView.scrollIntoView(first, { y: 'start', yMargin: 48 }),
      extensions: [
        Prec.highest(
          EditorView.contentAttributes.of({
            'aria-label': name,
            'aria-readonly': 'true',
            tabindex: '0',
          }),
        ),
        EditorState.readOnly.of(true),
        EditorView.editable.of(false),
        EditorView.decorations.of(Decoration.set(lines)),
        sourceExtensions(wrapped, name),
      ],
    });
    return () => view.destroy();
  }, [text, name, start, end, marked]);
  return <div className="source-editor-code" ref={host} />;
}

/** One file from the evidence of an answer, as it is now, at the place the Agent read. */
export default function ProjectFolderFile({
  fileId,
  citation,
  visible,
  reportError,
}: {
  fileId: string;
  citation: FileCitation;
  visible: boolean;
  reportError: (message: string) => void;
}) {
  const { name, folderId, version, unit, sheet, range } = citation;
  const [shown, setShown] = useState<ProjectFolderDocument>();
  const [failure, setFailure] = useState('');
  const [progress, setProgress] = useState<LoadingProgress>();

  // The host checks the folder, its rules and the file each time, also when the
  // user comes back to this window. What it refuses does not stay on screen.
  useEffect(() => {
    const bridge = window.openpe;
    if (!visible || !bridge) return;
    let latest = 0;
    const load = async () => {
      const request = ++latest;
      setProgress(undefined);
      try {
        const next = await bridge.openProjectFolderFile(fileId, {
          folderId,
          name,
          ...(sheet !== undefined && { sheet }),
        }, (value) => {
          if (request === latest) setProgress(value);
        });
        if (request !== latest) return;
        setFailure('');
        setShown((previous) => (previous?.version === next.version ? previous : next));
      } catch (error) {
        if (request !== latest) return;
        setShown(undefined);
        setFailure(operationMessage((error as Error).message));
      }
    };
    const update = () => void load();
    update();
    const unsubscribe = bridge.onProjectFolderChanged(update);
    window.addEventListener('focus', update);
    return () => {
      latest = -1;
      unsubscribe();
      window.removeEventListener('focus', update);
    };
  }, [visible, fileId, folderId, name, sheet]);

  const showInFolder = async () => {
    try {
      await window.openpe?.showProjectFolderFile(fileId, { folderId, name });
    } catch (error) {
      reportError((error as Error).message);
    }
  };
  const slash = name.lastIndexOf('/');
  const changed = shown !== undefined && shown.version !== version;
  const notices = [
    ...(changed
      ? [`This file changed after the Agent read it. The ${unit}s it read may have moved.`]
      : []),
    ...(shown?.notes ?? []),
  ];
  return (
    <section className="source-editor" aria-label="Project folder file" data-agent-private>
      <header className="source-editor-toolbar">
        <span className="source-editor-title source-cited-title" title={name}>
          <Code2 size={17} aria-hidden="true" />
          <span>
            {name.slice(slash + 1)}
            {sheet !== undefined && ` · ${sheet}`}
          </span>
          {slash > 0 && <span>{name.slice(0, slash)}</span>}
        </span>
        <div
          className="source-editor-actions"
          onKeyDown={guardButtonActivation}
          onKeyUp={guardButtonActivation}
        >
          <button
            type="button"
            className="tool-button"
            aria-label="Show in file browser"
            title="Show in file browser"
            onClick={() => void showInFolder()}
          >
            <FolderOutput size={17} aria-hidden="true" />
          </button>
        </div>
      </header>
      {notices.length > 0 && (
        <p className="source-cited-notice" role="status">
          {notices.join(' ')}
        </p>
      )}
      <div className="source-editor-content">
        {failure ? (
          <p className="source-cited-failure" role="alert">
            {failure}
          </p>
        ) : !shown ? (
          <WorkspaceLoading panel label="Opening file" progress={progress} />
        ) : 'pdf' in shown ? (
          <ProjectPdfPreview
            fileId={fileId}
            id={shown.version}
            pdf={shown.pdf}
            page={range?.[0]}
            name={name}
            visible={visible}
          />
        ) : (
          <CitedText text={shown.text} name={name} range={range ?? [1, 0]} marked={!changed} />
        )}
      </div>
      <EditorStatusBar
        mode="Source"
        active={visible}
        coordinates={placeLabel({ unit, sheet, ranges: range ? [range] : [] })}
        controls={
          shown && (
            <span className="status-format">
              {'pdf' in shown ? 'PDF' : shown.extracted ? 'Extracted text' : 'Text'}
            </span>
          )
        }
        status="Read-only file"
      />
    </section>
  );
}
