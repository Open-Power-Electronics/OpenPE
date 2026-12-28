import assert from 'node:assert/strict';
import { constants, lstat, open } from 'node:fs/promises';
import path from 'node:path';

// Use the same small native fixture in the Save, history and workspace checks.
export async function nativeFilterFiles(entry) {
  const { formatTestProjectSource } = await import('./project-source.mjs');
  const { parseProject, projectNativeFiles } = await import('../../server/generated/project-format.mjs');
  const project = parseProject(formatTestProjectSource());
  for (const footprint of project.pcb.footprints) {
    const part = project.schematic.parts.find((part) => part.id === footprint.symbolId);
    (part.fields ??= {}).Footprint = footprint.libraryId;
  }
  for (const net of project.pcb.nets) {
    if (net.name === '/IN' || net.name === '/OUT') net.name = net.name.slice(1);
  }
  return Object.fromEntries(
    projectNativeFiles(project, entry).files.map(({ name, source }) => [name, source]),
  );
}

// Request write access without creating, truncating or changing the file.
export async function assertWindowsWriteBlocked(file) {
  if (process.platform !== 'win32') return;
  await assert.rejects(
    open(file, constants.O_WRONLY).then((handle) => handle.close()),
    { code: 'EBUSY' },
    file,
  );
}

// Check identity and write times while the host holds the design. Compare
// bytes after release because a separate read may be denied.
export function nativeFileState(directory, names) {
  return Promise.all(
    names.map(async (name) => {
      const { dev, ino, size, mtimeNs, ctimeNs } = await lstat(path.join(directory, name), {
        bigint: true,
      });
      return { name, dev, ino, size, mtimeNs, ctimeNs };
    }),
  );
}
