import { unified } from 'unified';
import remarkParse from 'remark-parse';
import remarkMath from 'remark-math';
import type { Root, RootContent } from 'mdast';
import type { Extension } from 'micromark-util-types';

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

type MathStream = {
  definitions?: Extension;
  edits: { start: number; end: number; delta: number; display: boolean }[];
  pending?: number;
};

// Parser positions refer to the normalized copy. Keep an opening delimiter
// mutable even across blank lines and never split a generated display fence.
export function streamingAgentMath(text: string, definitions?: Extension) {
  const offsets: MathStream = { definitions, edits: [] };
  const source = normalizeAgentMath(text, offsets);
  function originalOffset(offset: number) {
    for (const edit of offsets.edits) {
      if (edit.start >= offset) break;
      // Only the generated newline before a display fence can be discarded.
      // Rewinding through visible text would also keep it in the earlier block.
      if (offset < edit.end) {
        if (!edit.display || offset !== edit.start + 1) return 0;
        offset = edit.start;
        break;
      }
      offset += edit.delta;
    }
    return offsets.pending !== undefined && offset > offsets.pending ? 0 : offset;
  }
  return { source, originalOffset };
}

// Normalize only a display copy. Parse positions protect code, existing dollar
// math and links, including unclosed fenced code in streamed responses.
export function normalizeAgentMath(text: string, offsets?: MathStream): string {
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
  // Protect reference labels the same way as the reply parser. Only the
  // current suffix may see the definitions belonging to this reply.
  const current = offsets?.definitions
    ? parser().data('micromarkExtensions', [offsets.definitions])
    : parser;
  collect(current.parse(text));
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
          display: block !== undefined,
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
    // A line break with spacing (\\[1ex]) must not hide an earlier opening
    // delimiter. Only the final prose range can still acquire a closing one.
    let display: number | undefined;
    let inline: number | undefined;
    for (const match of tail.matchAll(/\\[[\]()]/g)) {
      if (tail[match.index - 1] === '\\') continue;
      if (match[0] === '\\[') display ??= match.index;
      if (match[0] === '\\]') display = undefined;
      if (match[0] === '\\(') inline ??= match.index;
      if (match[0] === '\\)') inline = undefined;
    }
    if (display !== undefined || inline !== undefined)
      offsets.pending = cursor + Math.min(display ?? Infinity, inline ?? Infinity);
  }
  return result + convert(tail);
}
