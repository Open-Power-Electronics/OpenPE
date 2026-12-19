import {
  Children,
  cloneElement,
  createContext,
  isValidElement,
  useContext,
  useLayoutEffect,
  useRef,
  type ReactNode,
} from 'react';
import type { Element, ElementContent, Root } from 'hast';
import type { Options } from 'react-markdown';
import { normalizeAgentMath, streamingAgentMath } from '@/lib/agent-math';

type Prefix = {
  text: string;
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

export const MarkdownFrame = createContext<Frame | null>(null);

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
    streaming && cache.current && text.startsWith(cache.current.text) ? cache.current : undefined;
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

// Read parser boundaries before KaTeX replaces positioned nodes. Never cut a
// list, table or open fence on a blank line, or detach a still-changing note.
function streamBoundary(tree: Root) {
  const blocks = tree.children.filter((node) => node.type === 'element');
  const footer = blocks.at(-1)?.properties.dataFootnotes ? blocks.pop() : undefined;
  // A partial interrupting line (e.g. "#") can still rejoin the preceding paragraph.
  const startLine = blocks.at(-1)?.position?.start.line;
  const previous = blocks.at(-2);
  const partial =
    startLine &&
    startLine === tree.position?.end.line &&
    previous?.position?.end.line === startLine - 1 &&
    previous.tagName !== 'pre';
  const index = blocks.length - (partial ? 2 : 1);
  const start = blocks[index]?.position?.start;
  if (index < 1 || start?.offset === undefined) return {};
  const offset = start.offset - start.column + 1;
  if (footer) {
    const list = footer.children.find(
      (child) => child.type === 'element' && child.tagName === 'ol',
    );
    if (
      list?.type !== 'element' ||
      list.children.some(
        (child) => child.type === 'element' && (child.position?.end.offset ?? Infinity) > offset,
      ) ||
      blocks.slice(index).some(referencesNote)
    )
      return {};
  }
  return { dataTailOffset: offset, dataStableBlocks: index };
}

// The synthetic article gives MarkdownBody the sanitized React children without
// adding a DOM wrapper. Both streaming and complete renders use the same keys.
export function wrapMarkdown() {
  return (tree: Root) => {
    tree.children = [
      {
        type: 'element',
        tagName: 'article',
        properties: streamBoundary(tree),
        children: tree.children as ElementContent[],
      },
    ];
  };
}

export function MarkdownBody({ children, node }: { children?: ReactNode; node?: Element }) {
  const frame = useContext(MarkdownFrame);
  const prefix = frame?.prefix;
  const nodes = prefix?.children.slice() ?? [];
  const counts = new Map(prefix?.counts);
  const end = frame?.originalOffset(Number(node?.properties.dataTailOffset ?? 0));
  let remaining = Number(node?.properties.dataStableBlocks ?? 0);
  let stable: Prefix | undefined;
  Children.forEach(children, (child, index) => {
    const block = node?.children[index];
    if (block?.type !== 'element' || !isValidElement(child)) {
      nodes.push(child);
      return;
    }
    // Include the parser's inter-block whitespace in the cached children.
    if (frame && end && remaining === 0) {
      stable = {
        text: frame.text,
        end: (prefix?.end ?? 0) + end,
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
    if (block.properties.dataFootnotes && stable) stable.footnotes = element;
    nodes.push(element);
  });
  if (prefix?.footnotes) nodes.push('\n', prefix.footnotes);
  // A discarded render must never advance the next update's starting point.
  useLayoutEffect(() => {
    frame?.commit(stable ?? prefix);
  }, [frame, stable, prefix]);
  return nodes;
}
