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
import type { Construct, Extension, ParseContext } from 'micromark-util-types';
import type { Plugin } from 'unified';
import { normalizeAgentMath, streamingAgentMath } from '@/lib/agent-math';

type Rendered = { tag: string; element: ReactElement };
type Block = Rendered | RootContent;
type Break = { end: number; count: number };
type Prefix = { text: string; breaks: Break[]; blocks: Block[] };
type Frame = Prefix & { commit: (prefix: Prefix) => void };
type Article = Element & { data?: { frame?: Frame } };

// The blank line belongs to the saved prefix. A correction that removes it
// must also invalidate the preceding block.
function matchingPrefix(previous: Prefix | undefined, text: string): Prefix {
  const last = previous?.breaks.at(-1);
  if (!previous || !last) return { text, blocks: [], breaks: [] };
  if (text.startsWith(previous.text.slice(0, last.end))) return { ...previous, text };
  let common = 0;
  while (common < text.length && text[common] === previous.text[common]) common++;
  const index = previous.breaks.findLastIndex((point) => point.end <= common);
  return {
    text,
    breaks: previous.breaks.slice(0, index + 1),
    blocks: previous.blocks.slice(0, previous.breaks[index]?.count ?? 0),
  };
}

// Only restart after a top-level block that a blank line actually terminates.
// A following sibling proves a code or math fence has closed. Keep containers
// and indented code with their possible continuations until the next such break.
function canEndSection(block: RootContent, source: string) {
  switch (block.type) {
    case 'paragraph':
    case 'heading':
    case 'table':
    case 'math':
      return true;
    case 'code': {
      const offset = block.position?.start.offset;
      return offset !== undefined && (source[offset] === '~' || source[offset] === '`');
    }
    default:
      return false;
  }
}

function followsBlankLine(text: string, end: number) {
  let i = end - 1;
  if (text[i] !== '\n' && text[i] !== '\r') return false;
  if (text[i] === '\n' && text[i - 1] === '\r') i--;
  i--;
  while (text[i] === ' ' || text[i] === '\t') i--;
  return text[i] === '\n' || text[i] === '\r';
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
    const start = tree.children[i].position?.start;
    if (
      !previous.position ||
      start?.offset === undefined ||
      start.line <= previous.position.end.line + 1 ||
      !canEndSection(previous, source)
    )
      continue;
    const line = start.offset - start.column + 1;
    const relative = originalOffset(line);
    // Normalizing LaTeX can insert newlines or span several apparent blocks.
    const end = base + relative;
    if (relative && followsBlankLine(prefix.text, end))
      breaks.push({ end, count: prefix.blocks.length + i });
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

// Micromark needs the normalized identifiers before it tokenizes a reference.
// Seed each parser at its first bracket, then let its own link, image and
// footnote rules consume the input. No synthetic Markdown shifts the offsets.
function prefixDefinitions(nodes: RootContent[]): Extension {
  let seeded: ParseContext | undefined;
  const seed: Construct = {
    partial: true,
    tokenize(_effects, _ok, next) {
      const { parser } = this;
      if (seeded !== parser) {
        seeded = parser;
        const collect = (node: RootContent) => {
          if (node.type === 'definition') parser.defined.push(node.identifier.toUpperCase());
          if (node.type === 'footnoteDefinition')
            (parser.gfmFootnotes ??= []).push(node.identifier.toUpperCase());
          if ('children' in node) node.children.forEach(collect);
        };
        nodes.forEach(collect);
      }
      return next;
    },
  };
  // An image consumes "![" together, so its first standalone bracket is "]".
  return { text: { ['['.charCodeAt(0)]: seed, [']'.charCodeAt(0)]: seed } };
}

// Missing link definitions already revert to literal text. Do the same for
// deleted footnotes and URLs guessed by GFM inside as yet unresolved labels.
function resolveReferences(nodes: RootContent[]) {
  const defined = new Set<string>();
  const collect = (node: RootContent) => {
    if (node.type === 'footnoteDefinition') defined.add(node.identifier);
    if ('children' in node) node.children.forEach(collect);
  };
  nodes.forEach(collect);
  function resolve(node: RootContent) {
    if (!('children' in node)) return;
    for (const [index, child] of node.children.entries()) {
      const previous = node.children[index - 1];
      if (child.type === 'footnoteReference' && !defined.has(child.identifier))
        node.children[index] = { type: 'text', value: '[^' + child.label + ']' };
      else if (
        child.type === 'link' &&
        // GFM's automatic links inferred from text have no source position.
        !child.position &&
        previous?.type === 'text' &&
        previous.value.lastIndexOf('[') > previous.value.lastIndexOf(']') &&
        child.children.length === 1 &&
        child.children[0].type === 'text'
      )
        node.children[index] = child.children[0];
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
  const references = prefix.blocks.filter(
    (block): block is RootContent => !('element' in block) && block.type !== 'html',
  );
  const definitions = references.length ? prefixDefinitions(references) : undefined;
  const math = streamingAgentMath(text.slice(prefix.breaks.at(-1)?.end), definitions);
  const prepare: Plugin<[], Markdown> = function () {
    if (definitions) (this.data().micromarkExtensions ??= []).push(definitions);
    return (tree, file) => {
      const breaks = streamBreaks(prefix, tree, math);
      const blocks = prefix.blocks.concat(tree.children);
      // Resolve actual targets and footnote numbers in document order without
      // mutating the saved syntax or revisiting independent rendered blocks.
      if (references.length) tree.children = structuredClone(references).concat(tree.children);
      resolveReferences(tree.children);
      file.data.frame = {
        text,
        breaks,
        blocks,
        commit: (next) => {
          cache.current = next;
        },
      } satisfies Frame;
    };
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
