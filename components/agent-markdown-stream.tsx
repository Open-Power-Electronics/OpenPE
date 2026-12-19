import {
  Children,
  cloneElement,
  isValidElement,
  useLayoutEffect,
  useRef,
  type ReactElement,
  type ReactNode,
} from 'react';
import type { Element, ElementContent, Root } from 'hast';
import type { Root as Markdown, RootContent } from 'mdast';
import type { Plugin } from 'unified';
import { normalizeAgentMath, streamingAgentMath } from '@/lib/agent-math';

type Rendered = { tag: string; element: ReactElement };
type Block = Rendered | RootContent;
type Break = { end: number; checked: number; count: number };
type Prefix = { text: string; breaks: Break[]; blocks: Block[] };
type Frame = Prefix & { commit: (prefix: Prefix) => void };
type Article = Element & { data?: { frame?: Frame } };

// Each break records how much lookahead proved it safe. A replacement can
// invalidate several breaks without invalidating the rest of the reply.
function matchingPrefix(previous: Prefix | undefined, text: string): Prefix {
  const last = previous?.breaks.at(-1);
  if (!previous || !last) return { text, blocks: [], breaks: [] };
  if (text.startsWith(previous.text.slice(0, last.checked))) return { ...previous, text };
  let common = 0;
  while (common < text.length && text[common] === previous.text[common]) common++;
  const index = previous.breaks.findLastIndex((point) => point.checked <= common);
  return {
    text,
    breaks: previous.breaks.slice(0, index + 1),
    blocks: previous.blocks.slice(0, previous.breaks[index]?.count ?? 0),
  };
}

function streamBreaks(
  prefix: Prefix,
  tree: Markdown,
  { source, originalOffset }: ReturnType<typeof streamingAgentMath>,
) {
  const breaks = prefix.breaks.slice();
  const base = breaks.at(-1)?.end ?? 0;
  for (let i = 1; i < tree.children.length; i++) {
    const previous = tree.children[i - 1];
    const current = tree.children[i];
    const start = current.position?.start;
    const prior = previous.position?.start.offset;
    if (!previous.position || prior === undefined || start?.offset === undefined) continue;
    const line = start.offset - start.column + 1;
    const relative = originalOffset(line);
    // A single LaTeX conversion can span multiple apparent Markdown blocks.
    if (!relative) continue;
    const end = base + relative;
    const adjacent = previous.position.end.line === start.line - 1;
    const unfinished = start.line === tree.position?.end.line;
    const indented = previous.type === 'code' && /[ \t]/.test(source[prior]);
    const fenced = previous.type === 'code' && !indented;
    const continuation = indented || previous.type === 'list';
    const letter = continuation && !adjacent && prefix.text.slice(end).match(/^\p{L}/u)?.[0];
    // An interrupting line can still rejoin a paragraph. Even across a blank
    // line, a number or a provisional rule ("* **") can continue a list.
    if (unfinished && !fenced && (adjacent || (previous.type === 'list' && !letter))) continue;
    // Indented code can suppress a list start even after a blank line. A
    // paragraph starting with that marker cannot be parsed in isolation.
    if (
      indented &&
      current.type === 'paragraph' &&
      /^[ \t]*(?:\d{1,9}(?:[.)](?=\s|$)|$)|[*+-](?=\s|$))/.test(source.slice(line))
    )
      continue;
    // A footnote can continue across blank lines. Keep a link definition
    // with an adjacent line or a reference that needs it during tokenization.
    if (previous.type === 'footnoteDefinition') continue;
    if (
      previous.type === 'definition' &&
      (adjacent || ('children' in current && current.children.some(dependsOnDocument)))
    )
      continue;
    let checked = end;
    if (letter) checked += letter.length;
    else if (!fenced && (adjacent || continuation)) {
      const newline = prefix.text.indexOf('\n', end);
      checked = newline < 0 ? prefix.text.length : newline + 1;
    }
    breaks.push({ end, checked, count: prefix.blocks.length + i });
  }
  return breaks;
}

function dependsOnDocument(node: RootContent): boolean {
  return (
    node.type === 'definition' ||
    node.type === 'linkReference' ||
    node.type === 'imageReference' ||
    node.type === 'footnoteDefinition' ||
    node.type === 'footnoteReference' ||
    ('children' in node && node.children.some(dependsOnDocument))
  );
}

// The normal link handler already reverts missing definitions to literal text.
// Do the same for footnotes whose definition disappeared in a replacement.
function resolveNotes(nodes: RootContent[]) {
  const defined = new Set<string>();
  const collect = (node: RootContent) => {
    if (node.type === 'footnoteDefinition') defined.add(node.identifier);
    if ('children' in node) node.children.forEach(collect);
  };
  nodes.forEach(collect);
  function resolve(node: RootContent) {
    if (!('children' in node)) return;
    for (const [index, child] of node.children.entries()) {
      if (child.type === 'footnoteReference' && !defined.has(child.identifier))
        node.children[index] = { type: 'text', value: '[^' + child.label + ']' };
      else resolve(child);
    }
  }
  nodes.forEach(resolve);
}

export function useMarkdownStream(text: string, streaming: boolean) {
  const cache = useRef<Prefix | undefined>(undefined);
  useLayoutEffect(() => {
    if (!streaming) cache.current = undefined;
  }, [streaming]);
  if (!streaming) return { source: normalizeAgentMath(text) };
  const prefix = matchingPrefix(cache.current, text);
  const math = streamingAgentMath(text.slice(prefix.breaks.at(-1)?.end));
  const prepare: Plugin<[], Markdown> = () => (tree, file) => {
    const breaks = streamBreaks(prefix, tree, math);
    const blocks = prefix.blocks.concat(tree.children);
    // Feed only document-dependent syntax back through reference resolution.
    // Keep the saved syntax immutable when a definition is changed or removed.
    const references = prefix.blocks.filter(
      (block): block is RootContent => !('element' in block) && block.type !== 'html',
    );
    if (references.length) {
      tree.children = structuredClone(references).concat(tree.children);
      resolveNotes(tree.children);
    }
    file.data.frame = {
      text,
      breaks,
      blocks,
      commit: (next) => {
        cache.current = next;
      },
    } satisfies Frame;
  };
  return { source: math.source, prepare };
}

// Expose the sanitized React children to MarkdownBody without a DOM wrapper.
export const wrapMarkdown: Plugin<[], Root> = () => (tree, file) => {
  const article: Article = {
    type: 'element',
    tagName: 'article',
    properties: {},
    data: { frame: file.data.frame as Frame | undefined },
    children: tree.children as ElementContent[],
  };
  tree.children = [article];
};

function assemble(frame: Frame, node: Article, children: ReactNode) {
  const fresh: Rendered[] = [];
  Children.forEach(children, (child, index) => {
    const block = node.children[index];
    if (block?.type === 'element' && isValidElement(child))
      fresh.push({ tag: block.tagName, element: child });
  });
  const nodes: ReactNode[] = [];
  const counts = new Map<string, number>();
  const blocks = frame.blocks.slice(0, frame.breaks.at(-1)?.count ?? 0);
  let next = 0;
  // Rebuild the root's newline separators and per-tag keys in document order.
  // Definitions have no body, skipped HTML leaves a gap and footnotes come last.
  function append(child: ReactNode) {
    if (nodes.length) nodes.push('\n');
    nodes.push(child);
  }
  function emit(block: Rendered) {
    const count = counts.get(block.tag) ?? 0;
    counts.set(block.tag, count + 1);
    const key = block.tag + '-' + count;
    if (block.element.key !== key)
      block = { tag: block.tag, element: cloneElement(block.element, { key }) };
    append(block.element);
    return block;
  }
  for (const [index, block] of frame.blocks.entries()) {
    if ('element' in block) {
      emit(block);
    } else if (block.type === 'html') {
      append(null);
    } else if (block.type !== 'definition' && block.type !== 'footnoteDefinition') {
      const rendered = emit(fresh[next++]);
      if (index < blocks.length && !dependsOnDocument(block)) blocks[index] = rendered;
    }
  }
  while (next < fresh.length) emit(fresh[next++]);
  return { nodes, blocks };
}

export function MarkdownBody({ children, node }: { children?: ReactNode; node?: Article }) {
  const frame = node?.data?.frame;
  const result = frame && node && assemble(frame, node, children);
  // A discarded render must never advance the next update's starting point.
  useLayoutEffect(() => {
    if (frame && result)
      frame.commit({ text: frame.text, breaks: frame.breaks, blocks: result.blocks });
  }, [frame, result]);
  return result?.nodes ?? children;
}
