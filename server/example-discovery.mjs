import path from 'node:path';
import { createHash } from 'node:crypto';
import { opendir } from 'node:fs/promises';
import { assertContainedPath, canonicalDirectory } from './host-path.cjs';

const normalize = (value) => (process.platform === 'win32' ? value.toLowerCase() : value);
const privateFolder =
  /^(?:\.|(?:node_modules|spice|thermal|history\.git|cache|simulation-cache)$)|-backups$/i;

async function entries(directory, rooted) {
  await assertContainedPath(rooted, directory, {
    message: 'Example discovery requires a regular, unlinked directory.',
    kind: 'directory',
  });
  const result = [];
  for await (const entry of await opendir(directory)) {
    if (result.length >= 1024) throw new Error('An example directory exceeds 1024 entries.');
    result.push(entry);
  }
  return result.sort((a, b) => a.name.localeCompare(b.name));
}

/** Host-owned discovery only. Keys identify files; they are never file paths or grants. */
export async function discoverExamples(root, nativeName) {
  const rooted = await canonicalDirectory(root, {
    message: 'Example discovery requires a regular, unlinked directory.',
  });
  const top = await entries(root, rooted);
  const projects = [],
    warnings = [];
  const inspect = (items, directory) => {
    const native = items.filter(
      (entry) =>
        entry.isFile() &&
        !entry.isSymbolicLink() &&
        /\.kicad_(?:pro|sch|pcb)$/i.test(entry.name) &&
        nativeName(directory ? `${directory}/${entry.name}` : entry.name),
    );
    const projectFiles = native.filter((entry) => /\.kicad_pro$/i.test(entry.name));
    // The ordinary reader owns independent sheets and their primary board. With
    // no .pro, expose each standalone entry through that same reader.
    const schematicFiles = native.filter((entry) => /\.kicad_sch$/i.test(entry.name));
    const candidates = projectFiles.length
      ? projectFiles
      : schematicFiles.length
        ? schematicFiles
        : native;
    for (const file of candidates) {
      if (projects.length >= 256) throw new Error('Example discovery exceeds 256 projects.');
      const relative = directory ? `${directory}/${file.name}` : file.name;
      const digest = createHash('sha256')
        .update(normalize(relative))
        .digest('hex');
      projects.push({ key: `example:local-${digest}`, directory, filename: file.name });
    }
  };
  inspect(top, '');
  let directories = 0;
  // Only references/ adds a level. Never descend into project contents.
  async function inspectDirectories(items, prefix) {
    for (const entry of items) {
      const directory = prefix + entry.name;
      if (entry.isSymbolicLink()) {
        warnings.push(`Skipped linked example entry: ${directory}`);
        continue;
      }
      if (
        !entry.isDirectory() ||
        privateFolder.test(entry.name) ||
        !nativeName(`${directory}/project.kicad_pro`)
      )
        continue;
      const group = directory === 'references';
      if (!group && ++directories > 128)
        throw new Error('Example discovery exceeds 128 project directories.');
      let children;
      try {
        children = await entries(path.join(root, directory), rooted);
      } catch (error) {
        warnings.push(`Could not inspect ${directory}: ${error.message}`);
        continue;
      }
      if (group) await inspectDirectories(children, directory + '/');
      else inspect(children, directory);
    }
  }
  await inspectDirectories(top, '');
  return { projects, warnings };
}
