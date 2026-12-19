import { unified } from 'unified';
import remarkParse from 'remark-parse';
import remarkMath from 'remark-math';
import type { Root, RootContent } from 'mdast';

const parser = unified().use(remarkParse).use(remarkMath);
const literalNodes = new Set([
  'code',
  'inlineCode',
  'math',
  'inlineMath',
  'html',
  'link',
  'linkReference',
  'image',
  'imageReference',
  'definition',
]);

type MathOffsets = {
  edits: { start: number; end: number; delta: number }[];
  pending?: number;
};

// Parser positions refer to the normalized copy. Keep an opening delimiter
// mutable even across blank lines and never split a generated display fence.
export function streamingAgentMath(text: string) {
  const offsets: MathOffsets = { edits: [] };
  const source = normalizeAgentMath(text, offsets);
  function originalOffset(offset: number) {
    for (const edit of offsets.edits) {
      if (edit.start >= offset) break;
      if (offset < edit.end) return edit.start;
      offset += edit.delta;
    }
    return offsets.pending !== undefined && offset > offsets.pending ? 0 : offset;
  }
  return { source, originalOffset };
}

// Normalize only a display copy. Parse positions protect code, existing dollar
// math and links, including unclosed fenced code in streamed responses.
export function normalizeAgentMath(text: string, offsets?: MathOffsets): string {
  if (!/\\[([]|\([^\n]*\\[a-zA-Z]/.test(text)) return text;
  const ranges: [number, number][] = [];
  function collect(node: Root | RootContent) {
    if (literalNodes.has(node.type)) {
      const start = node.position?.start.offset;
      const end = node.position?.end.offset;
      if (start !== undefined && end !== undefined) ranges.push([start, end]);
    } else if ('children' in node) {
      for (const child of node.children) collect(child);
    }
  }
  collect(parser.parse(text));
  const convert = (prose: string) =>
    prose.replace(
      /\\\(([\s\S]*?)\\\)|\\\[([\s\S]*?)\\\]|\(([^()\n]*\\[a-zA-Z]+[^()\n]*)\)/g,
      (
        match,
        inline: string | undefined,
        block: string | undefined,
        bare: string | undefined,
        offset: number,
      ) => {
        // A doubled slash escapes the delimiter rather than opening a formula.
        if (offset > 0 && prose[offset - 1] === '\\') return match;
        // Some replies omit delimiter slashes. Recognize parenthesized TeX only,
        // leaving ordinary prose and electrical names in parentheses untouched.
        const replacement =
          block !== undefined
            ? `\n$$\n${block.trim()}\n$$\n`
            : inline !== undefined
              ? `$${inline.trim()}$`
              : `($${bare}$)`;
        const start = cursor + offset;
        offsets?.edits.push({
          start,
          end: start + replacement.length,
          delta: match.length - replacement.length,
        });
        return replacement;
      },
    );
  let result = '',
    cursor = 0;
  for (const [start, end] of ranges) {
    result += convert(text.slice(cursor, start)) + text.slice(start, end);
    cursor = end;
  }
  const tail = text.slice(cursor);
  if (offsets) {
    for (const [open, close] of [
      ['\\[', '\\]'],
      ['\\(', '\\)'],
    ]) {
      const start = tail.lastIndexOf(open);
      if (start > tail.lastIndexOf(close) && tail[start - 1] !== '\\')
        offsets.pending = Math.min(offsets.pending ?? text.length, cursor + start);
    }
  }
  return result + convert(tail);
}
