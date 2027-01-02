import { isOwnedPointList, isOwnedProjectNode } from './immutable';
import type { KiCadProjectFile } from '../kicad/project';

// Keep a few indentation variants of internally owned geometry/text packets.
// Caller-frozen data never enters this cache.
type EncodedNode = { depth: number; text: string; older?: EncodedNode };
const ownedNodeJson = new WeakMap<object, EncodedNode>();
// Only native assembly registers exact owned final file packets after its
// complete bundle checks. The one-shot closure retains merged syntax, not a PCB
// or another whole escaped string beside the ordinary file-format cache.
const ownedNativeSourceJson = new WeakMap<KiCadProjectFile, () => string>();
export function rememberNativeSourceJson(file: KiCadProjectFile, encode: () => string): void {
  if (isOwnedProjectNode(file)) ownedNativeSourceJson.set(file, encode);
}
function takeNativeSourceJson(file: object): string | undefined {
  const encode = ownedNativeSourceJson.get(file as KiCadProjectFile);
  if (!encode) return;
  // A failed optional encoder leaves the normal formatter retryable too.
  ownedNativeSourceJson.delete(file as KiCadProjectFile);
  return encode();
}

// Keep design objects easy to edit while avoiding one line per KiCad atom.
// Input has already passed project validation; JSON encoding preserves all values.
// Stop measuring a compact array as soon as it cannot fit. Large copper contours
// must not be serialized in full just to decide to serialize them again multiline.
function compactJson(value: unknown, budget: number): string | undefined {
  if (budget < 1) return undefined;
  if (value === null || typeof value !== 'object') {
    const text = JSON.stringify(value);
    return text !== undefined && text.length <= budget ? text : undefined;
  }
  const array = Array.isArray(value);
  if (array && value.length * 2 + 1 > budget) return undefined;
  const entries = array ? value : Object.entries(value).filter(([, item]) => item !== undefined);
  let text = array ? '[' : '{';
  for (let index = 0; index < entries.length; index++) {
    if (index) text += ',';
    const entry = entries[index];
    if (!array) text += JSON.stringify(entry[0]) + ':';
    const item = compactJson(array ? entry : entry[1], budget - text.length - 1);
    if (item === undefined) return undefined;
    text += item;
  }
  return text.length + 1 <= budget ? text + (array ? ']' : '}') : undefined;
}

export function formatProjectJson(document: unknown): string {
  return new ProjectJson(document).source;
}

/** Preserve the encoded chunks even if a consumer flattens the final string.
 * An inactive revision can release that string without repeating formatting. */
export class ProjectJson {
  private readonly body: string;
  private active?: string;

  constructor(document: unknown) {
    this.body = formatBody(document);
  }

  get source(): string {
    return (this.active ??= this.body + '\n');
  }

  releaseText(): void {
    this.active = undefined;
  }
}

function formatBody(document: unknown): string {
  // The same short field names occur on thousands of PCB records. Keep
  // their exact JSON spelling only while formatting this one document.
  const labels = new Map<string, string>();
  const format = (value: unknown, depth: number): string => {
    if (value === null || typeof value !== 'object') return JSON.stringify(value);
    const newest = ownedNodeJson.get(value);
    for (let entry = newest; entry; entry = entry.older) {
      if (entry.depth !== depth) continue;
      ownedNativeSourceJson.delete(value as KiCadProjectFile);
      return entry.text;
    }
    const reusable =
      newest ||
      (isOwnedProjectNode(value) &&
        (Array.isArray(value)
          ? value.length >= 8
          : Object.keys(value).length > 2 ||
            Object.values(value).some((item) => typeof item === 'string' && item.length >= 1024)));
    const text = formatValue(value, depth);
    if (reusable) {
      // Most nodes are written at one depth. Retain up to three without
      // allocating a separate Map and backing store for every record.
      if (newest?.older) newest.older.older = undefined;
      ownedNodeJson.set(value, { depth, text, older: newest });
    }
    return text;
  };
  const formatValue = (value: object, depth: number): string => {
    const indent = '  '.repeat(depth);
    const next = indent + '  ';
    if (Array.isArray(value)) {
      if (!value.length) return '[]';
      const compact = compactJson(value, 100 - indent.length);
      if (compact !== undefined) return compact;
      // Copper contours remain lossless, but one coordinate per deeply nested
      // line repeats more indentation than data. Pack adjacent points into
      // bounded rows while keeping every point a separate editable JSON object.
      const decoded = isOwnedPointList(value);
      let ordered = true;
      if (
        decoded ||
        value.every((item) => {
          if (!item || Array.isArray(item) || typeof item.x !== 'number' || typeof item.y !== 'number')
            return false;
          const keys = Object.keys(item);
          if (keys.length !== 2) return false;
          if (keys[0] !== 'x' || keys[1] !== 'y' || !Number.isFinite(item.x) || !Number.isFinite(item.y))
            ordered = false;
          return true;
        })
      ) {
        const rows: string[] = [];
        let row = '';
        for (const item of value) {
          // Finite numbers stringify identically. Preserve reversed key order
          // and any unusual item through the ordinary formatter.
          const point = ordered ? `{ "x": ${item.x}, "y": ${item.y} }` : format(item, depth + 1);
          if (row && next.length + row.length + 2 + point.length + 1 > 100) {
            rows.push(row);
            row = '';
          }
          row += (row ? ', ' : '') + point;
        }
        if (row) rows.push(row);
        return '[\n' + next + rows.join(',\n' + next) + '\n' + indent + ']';
      }
      // Keep large cached subtrees intact while building the enclosing
      // arrays and objects. Joining at each level copies whole native files.
      let text = '[\n';
      for (let i = 0; i < value.length; i++) {
        if (i) text += ',\n';
        if (i in value) text += next + format(value[i], depth + 1);
      }
      return text + '\n' + indent + ']';
    }
    const entries = Object.entries(value).filter(([, item]) => item !== undefined);
    if (!entries.length) return '{}';
    if (
      entries.length === 2 &&
      entries.every(([key, item]) => (key === 'x' || key === 'y') && typeof item === 'number')
    ) {
      const [[a, first], [b, second]] = entries;
      return `{ "${a}": ${JSON.stringify(first)}, "${b}": ${JSON.stringify(second)} }`;
    }
    let text = '{\n';
    for (let i = 0; i < entries.length; i++) {
      const [key, item] = entries[i];
      if (i) text += ',\n';
      let label = labels.get(key);
      if (!label) {
        label = JSON.stringify(key) + ': ';
        if (labels.size < 256 && key.length < 64) labels.set(key, label);
      }
      text += next + label;
      const sourceJson = key === 'source' ? takeNativeSourceJson(value) : undefined;
      text += sourceJson ?? format(item, depth + 1);
    }
    return text + '\n' + indent + '}';
  };
  return format(document, 0);
}
