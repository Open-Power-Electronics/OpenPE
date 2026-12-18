import { lstat } from 'node:fs/promises';
import path from 'node:path';

// Use the same small native fixture in the Save, history and workspace checks.
export async function nativeFilterFiles(entry) {
  const { formatTestProjectSource } = await import('./format-test-project.mjs');
  const { parseProject, projectNativeFiles } = await import('../server/project-format.mjs');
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

// A second process cannot read an exclusively held design. Check identity
// and write times during the session, then compare bytes after release.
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
