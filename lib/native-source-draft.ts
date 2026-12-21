import type { KiCadProjectFile, KiCadProjectFiles } from './kicad-project';
import {
  MAX_NATIVE_PCB_BYTES,
  MAX_NATIVE_PCB_SNAPSHOT_BYTES,
  MAX_PROJECT_BYTES,
} from './project-size-limits';
import { exceedsUtf8ByteLimit } from '../api/utf8-byte-limit';

type NativeEdit = { name: string; source: string };

export function assertSourceDraft(draft: unknown): asserts draft is string | null {
  if (
    draft !== null &&
    (typeof draft !== 'string' || exceedsUtf8ByteLimit(draft, MAX_NATIVE_PCB_SNAPSHOT_BYTES))
  )
    throw new Error('Source drafts must be text no larger than 48 MB.');
}

export function nativeSourceEdits(draft: unknown): NativeEdit[] | undefined {
  if (!draft || typeof draft !== 'object' || !('edits' in draft)) return;
  const { edits } = draft;
  if (
    Object.keys(draft).length !== 1 ||
    !Array.isArray(edits) ||
    !edits.length ||
    edits.length > 128
  )
    throw new Error('Invalid native Source edits.');
  const names = new Set<string>();
  for (const edit of edits) {
    if (
      !edit ||
      typeof edit !== 'object' ||
      Object.keys(edit).length !== 2 ||
      typeof edit.name !== 'string' ||
      typeof edit.source !== 'string' ||
      names.has(edit.name)
    )
      throw new Error('Invalid or duplicate native Source edit.');
    names.add(edit.name);
  }
  return edits;
}

export function applyNativeSourceEdits(
  base: KiCadProjectFiles,
  edits: NativeEdit[],
): KiCadProjectFiles {
  const pending = new Map(edits.map(({ name, source }) => [name, source]));
  const files = base.files.map((file) => {
    const source = pending.get(file.name);
    if (source === undefined) return file;
    if (file.encoding === 'fcstd') throw new Error('Edit the FreeCAD document in Assembly.');
    pending.delete(file.name);
    return { ...file, source };
  });
  if (pending.size) throw new Error('A file in the Source draft is no longer in the project.');
  return { entry: base.entry, files };
}

export function assertNativeSourceEdit(name: string, source: string, encoding?: KiCadProjectFile['encoding']) {
  if (encoding === 'fcstd' || /\.fcstd$/i.test(name))
    throw new Error('Edit the FreeCAD document in Assembly.');
  const limit = /\.kicad_pcb$/i.test(name) ? MAX_NATIVE_PCB_BYTES : MAX_PROJECT_BYTES;
  if (encoding === 'latin1' ? source.length > limit : exceedsUtf8ByteLimit(source, limit))
    throw new Error(`${name} exceeds the ${limit / 1_000_000} MB draft limit.`);
}
