export const maxAgentReferences = 8;
export const maxDraftLength = 16000;

export type DesignReference = {
  kind: 'component' | 'net' | 'sheet';
  sheetId: string;
  id: string;
  label: string;
};

export type DraftReference = DesignReference & { start: number };

function bounded(value: string, limit: number) {
  return (
    typeof value === 'string' &&
    !!value &&
    value.length <= limit &&
    value.trim() === value &&
    !/[\x00-\x1f\x7f]/.test(value)
  );
}

export function validReference(ref: DesignReference) {
  return (
    ref &&
    ['component', 'net', 'sheet'].includes(ref.kind) &&
    bounded(ref.sheetId, 128) &&
    bounded(ref.id, 128) &&
    bounded(ref.label, 256) &&
    (ref.kind !== 'sheet' || ref.id === ref.sheetId)
  );
}

/** Keep ordinary prose punctuation outside a reference, but treat a suffix such
 * as -OUT, /EN or .1 as part of the name. The picker uses the same boundary. */
export function extendsReference(text: string, end: number) {
  const next = text[end];
  if (!next || /[\s,;!?…—–。，、；：！？)\]}）"'”’]/.test(next)) return false;
  if (next === '.' || next === ':') return /^[\p{L}\p{N}_]/u.test(text.slice(end + 1));
  return true;
}

function matchesToken(text: string, ref: DraftReference) {
  const end = ref.start + 1 + ref.label.length;
  return text.startsWith('@' + ref.label, ref.start) && !extendsReference(text, end);
}

/** A recovered binding may be stale, but it must still identify its exact literal span. */
export function validateDraftReferences(text: string, refs?: readonly DraftReference[]) {
  if (refs === undefined) return;
  let end = 0;
  if (
    !Array.isArray(refs) ||
    refs.length > maxAgentReferences ||
    refs.some((ref) => {
      if (
        !validReference(ref) ||
        Object.keys(ref).some(
          (key) => !['kind', 'sheetId', 'id', 'label', 'start'].includes(key),
        ) ||
        !Number.isSafeInteger(ref.start) ||
        ref.start < end ||
        !matchesToken(text, ref)
      )
        return true;
      end = ref.start + 1 + ref.label.length;
      return false;
    })
  )
    throw new Error('Invalid design references in the message.');
}

/** The selection was replaced even if the resulting text shares a prefix or
 * is identical. The caret disambiguates adjacent tokens for unselected edits. */
export function editReferences(
  refs: readonly DraftReference[],
  before: string,
  after: string,
  caret: number,
  replaced?: { start: number; end: number },
) {
  if (!refs.length || (!replaced && before === after)) return refs;
  const delta = after.length - before.length;
  let end = before.length;
  const suffix = Math.max(replaced?.end ?? 0, caret - delta);
  while (end > suffix && before[end - 1] === after[end + delta - 1]) end--;
  let start = 0;
  const prefix = Math.min(replaced?.start ?? caret, caret, end);
  while (start < prefix && before[start] === after[start]) start++;
  return refs
    .flatMap((ref) => {
      if (ref.start + 1 + ref.label.length <= start) return [ref];
      if (ref.start >= end) return [{ ...ref, start: ref.start + delta }];
      return [];
    })
    .filter((ref) => matchesToken(after, ref));
}

export function submittedReferences(text: string, refs: readonly DraftReference[]) {
  const leading = text.length - text.trimStart().length;
  const result = refs.map((ref) => ({ ...ref, start: ref.start - leading }));
  validateDraftReferences(text.trim(), result);
  return result;
}
