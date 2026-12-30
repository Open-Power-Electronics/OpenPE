import { useEffect, useRef, useState, type RefObject } from 'react';
import { StateEffect, StateField, type Range } from '@codemirror/state';
import { foldedRanges, unfoldEffect } from '@codemirror/language';
import { Decoration, EditorView, type DecorationSet } from '@codemirror/view';
import CanvasContextMenu, { type CanvasMenuAction } from '../CanvasContextMenu';
import type { ComponentHighlightOrigin, DrawingOrigin } from '../parts/component-highlight';
import { useTagColors } from '../tags/TagVisualization';
import {
  sourceMembers,
  sourceRecords,
  type SourceFocus,
  type SourceRecord,
} from './source-highlight';

export type SourceLinks = {
  pages: Parameters<typeof sourceMembers>[1];
  board: Parameters<typeof sourceMembers>[2];
  componentActions: (origin: ComponentHighlightOrigin) => CanvasMenuAction[];
  reportError: (message: string) => void;
};

const paint = StateEffect.define<DecorationSet>();
export const sourceHighlights = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(value, transaction) {
    if (transaction.docChanged) return Decoration.none;
    for (const effect of transaction.effects) if (effect.is(paint)) return effect.value;
    return value;
  },
  provide: (field) => EditorView.decorations.from(field),
});

export function useSourceHighlights(
  editor: RefObject<EditorView | null>,
  file: string,
  value: string,
  active: boolean,
  visible: boolean,
  links?: SourceLinks,
  focus?: SourceFocus | null,
) {
  const colors = useTagColors();
  const handled = useRef<number | null>(null);
  const content = useRef<HTMLElement | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; origin: DrawingOrigin }>();
  const pages = links?.pages;
  const board = links?.board;
  useEffect(() => {
    const view = editor.current;
    if (!view || !visible) return;
    const marks: Range<Decoration>[] = [];
    const effects: StateEffect<unknown>[] = [];
    const selected = pages && focus?.file === file ? focus.record : undefined;
    const doc = view.state.doc;
    function mark(record: SourceRecord, color: string) {
      const { from, to } = record.label;
      const attributes = { style: '--source-highlight: ' + color };
      marks.push(
        Decoration.line({ class: 'source-highlight-line', attributes }).range(
          doc.lineAt(from).from,
        ),
      );
      marks.push(Decoration.mark({ class: 'source-highlight-label', attributes }).range(from, to));
    }
    if (pages && colors.size) {
      const members = sourceMembers(file, pages, board);
      if (members.size) {
        for (const record of sourceRecords(doc.toString())) {
          if (record.kind === 'sheet' || selected?.from === record.from) continue;
          const symbol = members.get(record.id)?.symbols.find((id) => colors.has(id));
          if (symbol) mark(record, colors.get(symbol)!);
        }
      }
    }
    if (selected && focus && selected.to <= doc.length) {
      mark(selected, 'var(--profile-accent)');
      if (active && handled.current !== focus.request && !view.compositionStarted) {
        handled.current = focus.request;
        const pos = selected.label.from;
        foldedRanges(view.state).between(pos, pos, (from, to) => {
          effects.push(unfoldEffect.of({ from, to }));
        });
        view.focus();
        effects.push(EditorView.scrollIntoView(pos, { y: 'center', x: 'nearest' }));
      }
    }
    if (marks.length || view.state.field(sourceHighlights).size)
      effects.push(paint.of(Decoration.set(marks, true)));
    if (effects.length) view.dispatch({ effects });
  }, [editor, file, value, active, visible, pages, board, colors, focus]);

  useEffect(() => {
    setMenu(undefined);
    const view = editor.current;
    if (!active || !pages || !view || !/\.kicad_(pcb|sch)$/i.test(file)) return;
    const node = view.contentDOM;
    content.current = node;
    function open(event: MouseEvent | KeyboardEvent) {
      if (!view || view.compositionStarted || !view.state.selection.main.empty) return;
      const pointer = event instanceof MouseEvent && event.button === 2;
      const pos = pointer
        ? view.posAtCoords({ x: event.clientX, y: event.clientY })
        : view.state.selection.main.head;
      if (pos == null) return;
      const record = sourceRecords(view.state.doc.toString()).find(
        (r) => r.from <= pos && pos < r.to,
      );
      if (!record || record.kind === 'sheet') return;
      const origin = sourceMembers(file, pages!, board).get(record.id)?.origin;
      if (!origin) return;
      const rect = view.coordsAtPos(pos);
      if (!rect) return;
      event.preventDefault();
      event.stopPropagation();
      setMenu({
        origin,
        x: pointer ? event.clientX : rect.left,
        y: pointer ? event.clientY : rect.bottom,
      });
    }
    function key(event: KeyboardEvent) {
      if (event.isComposing || event.keyCode === 229 || event.repeat) return;
      if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) open(event);
    }
    node.addEventListener('contextmenu', open);
    node.addEventListener('keydown', key, true);
    return () => {
      node.removeEventListener('contextmenu', open);
      node.removeEventListener('keydown', key, true);
    };
  }, [active, editor, file, pages, board, value]);

  return (
    menu &&
    links && (
      <CanvasContextMenu
        target={content}
        active={active}
        identity={pages}
        initialPosition={menu}
        label="Source actions"
        actions={links.componentActions({ view: 'source', record: menu.origin })}
        onDismiss={() => setMenu(undefined)}
        onError={links.reportError}
      />
    )
  );
}
