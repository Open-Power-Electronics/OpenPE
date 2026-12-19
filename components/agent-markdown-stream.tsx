import {
  Children,
  cloneElement,
  isValidElement,
  useLayoutEffect,
  useRef,
  type ReactNode,
} from 'react';
import type { Element, ElementContent, Root } from 'hast';
import type { Options } from 'react-markdown';
import { normalizeAgentMath, streamingAgentMath } from '@/lib/agent-math';

type Prefix = {
  checkedText: string;
  end: number;
  children: ReactNode[];
  counts: Map<string, number>;
  footnotes?: ReactNode;
};

type Frame = {
  prefix?: Prefix;
  text: string;
  originalOffset: (offset: number) => number;
  commit: (prefix?: Prefix) => void;
};

type Article = Element & {
  data?: { frame?: Frame | null; boundary?: ReturnType<typeof streamBoundary> };
};

// Once a footer is mounted, defer further notes to the final document pass.
// Two independently numbered footers would share IDs and navigation targets.
const deferFootnotes: Options['remarkRehypeOptions'] = {
  handlers: {
    footnoteReference: (_, node) => ({ type: 'text', value: '[^' + node.label + ']' }),
  },
};

export function useMarkdownStream(text: string, streaming: boolean) {
  const cache = useRef<Prefix | undefined>(undefined);
  const prefix =
    streaming && cache.current && text.startsWith(cache.current.checkedText)
      ? cache.current
      : undefined;
  useLayoutEffect(() => {
    if (!streaming) cache.current = undefined;
  }, [streaming]);
  if (!streaming) return { source: normalizeAgentMath(text), frame: null };
  const { source, originalOffset } = streamingAgentMath(text.slice(prefix?.end));
  const frame: Frame = {
    text,
    prefix,
    originalOffset,
    commit: (next) => {
      cache.current = next;
    },
  };
  return { source, frame, options: prefix?.footnotes ? deferFootnotes : undefined };
}

function referencesNote(node: Element): boolean {
  return (
    Boolean(node.properties.dataFootnoteRef) ||
    node.children.some((child) => child.type === 'element' && referencesNote(child))
  );
}

function lineOffset(block: Element) {
  const start = block.position?.start;
  return start?.offset === undefined ? 0 : start.offset - start.column + 1;
}

function checkedText(frame: Frame, end: number, previous: Element) {
  const { text, prefix } = frame;
  // An adjacent line can change the previous block. Require the original
  // lookahead unless the source itself proves a break before the new tail.
  if (!/\n[ \t]*\r?\n$/.test(text.slice(prefix?.end ?? 0, end))) return text;
  // Lists and indented code can continue across blank lines. An unindented
  // letter rules that out, so a correction later in the sentence is safe.
  if (['ol', 'ul', 'pre'].includes(previous.tagName)) {
    const letter = text.slice(end).match(/^\p{L}/u)?.[0];
    if (!letter) return text;
    return text.slice(0, end + letter.length);
  }
  return text.slice(0, end);
}

// Read parser boundaries before KaTeX replaces positioned nodes. Never cut a
// list, table or open fence on a blank line, or detach a still-changing note.
function streamBoundary(tree: Root, frame: Frame) {
  const blocks = tree.children.filter((node) => node.type === 'element');
  const footer = blocks.at(-1)?.properties.dataFootnotes ? blocks.pop() : undefined;
  const last = blocks.at(-1);
  const previous = blocks.at(-2);
  if (!last || !previous) return;
  // A partial interrupting line (e.g. "#") can still rejoin the preceding paragraph.
  // The digits of a list marker can continue a list even after a blank line.
  const startLine = last.position?.start.line;
  const marker = last.children[0];
  const partial =
    startLine &&
    startLine === tree.position?.end.line &&
    ((previous.position?.end.line === startLine - 1 && previous.tagName !== 'pre') ||
      (previous.tagName === 'ol' &&
        last.tagName === 'p' &&
        marker?.type === 'text' &&
        /^\d{1,9}$/.test(marker.value)));
  let index = blocks.length - (partial ? 2 : 1);
  // An unclosed LaTeX delimiter can span several apparent Markdown blocks.
  while (index > 0 && !frame.originalOffset(lineOffset(blocks[index]))) index--;
  if (!index) return;
  let offset = lineOffset(blocks[index]);
  let keepFooter = false;
  if (footer) {
    const list = footer.children.find(
      (child) => child.type === 'element' && child.tagName === 'ol',
    );
    if (list?.type !== 'element') return;
    const notes = list.children.filter((child) => child.type === 'element');
    keepFooter =
      notes.every((note) => (note.position?.end.offset ?? Infinity) <= offset) &&
      !blocks.slice(index).some(referencesNote);
    if (!keepFooter) {
      // Keep all references and definitions of a changing footer in one parse.
      // A definition can precede its reference and has no body element.
      const first = blocks.find(referencesNote);
      if (!first) return;
      offset = Math.min(offset, lineOffset(first));
      for (const note of notes) offset = Math.min(offset, lineOffset(note));
      while (index > 0 && (blocks[index - 1].position?.end.offset ?? Infinity) > offset) {
        index--;
        offset = Math.min(offset, lineOffset(blocks[index]));
      }
    }
  }
  const relative = frame.originalOffset(offset);
  if (!index || !relative) return;
  const end = (frame.prefix?.end ?? 0) + relative;
  return { end, checkedText: checkedText(frame, end, blocks[index - 1]), index, keepFooter };
}

// The synthetic article gives MarkdownBody the sanitized React children without
// adding a DOM wrapper. Both streaming and complete renders use the same keys.
export function wrapMarkdown(frame: Frame | null) {
  return () => (tree: Root) => {
    const article: Article = {
      type: 'element',
      tagName: 'article',
      properties: {},
      data: { frame, boundary: frame ? streamBoundary(tree, frame) : undefined },
      children: tree.children as ElementContent[],
    };
    tree.children = [article];
  };
}

export function MarkdownBody({ children, node }: { children?: ReactNode; node?: Article }) {
  const { frame, boundary } = node?.data ?? {};
  const prefix = frame?.prefix;
  const nodes = prefix?.children.slice() ?? [];
  const counts = new Map(prefix?.counts);
  let remaining = boundary?.index ?? 0;
  let stable: Prefix | undefined;
  Children.forEach(children, (child, index) => {
    const block = node?.children[index];
    if (block?.type !== 'element' || !isValidElement(child)) {
      nodes.push(child);
      return;
    }
    // Include the parser's inter-block whitespace in the cached children.
    if (boundary && remaining === 0) {
      stable = {
        checkedText: boundary.checkedText,
        end: boundary.end,
        children: nodes.slice(),
        counts: new Map(counts),
        footnotes: prefix?.footnotes,
      };
    }
    remaining--;
    // Number each tag across the whole reply, including the retained siblings.
    const count = counts.get(block.tagName) ?? 0;
    counts.set(block.tagName, count + 1);
    const element = cloneElement(child, { key: block.tagName + '-' + count });
    if (block.properties.dataFootnotes && stable && boundary?.keepFooter)
      stable.footnotes = element;
    nodes.push(element);
  });
  if (prefix?.footnotes) nodes.push('\n', prefix.footnotes);
  // A discarded render must never advance the next update's starting point.
  useLayoutEffect(() => {
    frame?.commit(stable ?? prefix);
  }, [frame, stable, prefix]);
  return nodes;
}
