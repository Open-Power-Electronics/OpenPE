import { decodeKiCadString } from '@/lib/kicad/sexpr';
import type { PCB } from '@/lib/pcb/board';
import type { SheetPage } from '@/lib/schematic/hierarchy';
import type { DrawingOrigin, SourceTarget } from '../parts/component-highlight';

type Span = { from: number; to: number };
export type SourceRecord = Span & {
  id: string;
  kind: SourceTarget['kind'];
  label: Span;
};
export type SourceFocus = { file: string; record: SourceRecord; request: number; revision: number };

// Offsets in CodeMirror's LF-normalized document. The file is already validated
// by Core. Only direct children of the native root own component identities.
export function sourceRecords(text: string): SourceRecord[] {
  const records: SourceRecord[] = [];
  let depth = 0;
  let start = 0;
  let field = '';
  let root = '';
  let slot = 0;
  let record: SourceRecord | undefined;
  for (let i = 0; i < text.length;) {
    const from = i;
    const ch = text[i++];
    if (ch === '(') {
      depth++;
      slot = 0;
      if (depth === 2) start = from;
      continue;
    }
    if (ch === ')') {
      if (depth === 2 && record) {
        if (record.id) records.push({ ...record, to: i });
        record = undefined;
      }
      if (--depth < 0) return [];
      continue;
    }
    if (/\s/.test(ch)) continue;
    if (ch === '"') {
      while (i < text.length) {
        const c = text[i++];
        if (c === '"') break;
        if (c === '\\') i++;
      }
    } else {
      while (i < text.length && !/[\s()]/.test(text[i])) i++;
    }
    if (depth > 3) continue;
    const token = text.slice(from, i);
    if (depth === 1 && slot === 0) root = token;
    if (
      depth === 2 &&
      slot === 0 &&
      ((root === 'kicad_sch' && (token === 'symbol' || token === 'sheet')) ||
        (root === 'kicad_pcb' && token === 'footprint'))
    ) {
      record = { from: start, to: i, kind: token, id: '', label: { from, to: i } };
    }
    if (depth === 3 && record) {
      if (slot === 0) field = token;
      if (slot === 1 && field === 'uuid') record.id = ch === '"' ? decodeKiCadString(token) : token;
      if (
        slot === 1 &&
        field === 'property' &&
        token === (record.kind === 'sheet' ? '"Sheetname"' : '"Reference"')
      )
        field = 'label';
      if (slot === 2 && field === 'label') record.label = { from, to: i };
    }
    slot++;
  }
  return depth === 0 ? records : [];
}

export function locateSourceRecord(
  files: readonly { name: string; source: string }[],
  target: SourceTarget,
) {
  const extension = target.kind === 'footprint' ? '.kicad_pcb' : '.kicad_sch';
  const filesInView = files.filter(({ name }) =>
    target.fileName ? name === target.fileName : name.toLowerCase().endsWith(extension),
  );
  if (filesInView.length !== 1) throw new Error('The native file is missing or ambiguous.');
  const { name, source } = filesInView[0];
  const matches = sourceRecords(source.replace(/\r\n?/g, '\n')).filter(
    ({ kind, id }) => kind === target.kind && id === target.id,
  );
  if (matches.length !== 1) throw new Error('The native component record is missing or ambiguous.');
  return { file: name, record: matches[0] };
}

// Repeated sheets share a drawing. A tag can mark their shared record, but a
// reverse jump requires a unique instance, never a guess from the caption.
export function sourceMembers(file: string, pages: readonly SheetPage[], board?: PCB | null) {
  const members = new Map<string, { origin?: DrawingOrigin; symbols: string[] }>();
  if (/\.kicad_pcb$/i.test(file)) {
    for (const { id, symbolId } of board?.footprints ?? [])
      members.set(id, { origin: { view: 'layout', id }, symbols: symbolId ? [symbolId] : [] });
  } else if (/\.kicad_sch$/i.test(file)) {
    for (const { fileName, circuit, nativeIds } of pages) {
      if (fileName && fileName !== file) continue;
      for (const { id } of circuit.parts) {
        const uuid = nativeIds?.get(id) ?? id;
        const previous = members.get(uuid);
        if (previous) {
          previous.symbols.push(id);
          previous.origin = undefined;
        } else {
          members.set(uuid, { origin: { view: 'canvas', sheetId: circuit.id, id }, symbols: [id] });
        }
      }
    }
  }
  return members;
}
