import { lstatSync, readFileSync, readdirSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import nativeProject from '../electron/native-project.cjs';
import { projectFromNativeFiles } from '../server/generated/project-format.mjs';
import { prepareExampleFootprints } from '../server/example-footprints.mjs';
import { assertContainedPath, canonicalDirectory } from '../server/host-path.cjs';
import pins from '../resources/example-catalog/native-files.json' with { type: 'json' };
import { readStandardExample, sha256, standardExamples } from './standard-examples.mjs';

const message = 'Expected a fresh package directory without links.';

function fileHashes(directory, prefix = '', files = new Map()) {
  for (const item of readdirSync(directory, { withFileTypes: true })) {
    const file = path.join(directory, item.name);
    const name = prefix + item.name;
    if (item.isDirectory()) {
      const count = files.size;
      fileHashes(file, name + '/', files);
      if (count === files.size) throw new Error('Empty example directory: ' + name);
    } else {
      if (!item.isFile() || lstatSync(file).nlink !== 1) throw new Error(message);
      files.set(name, sha256(readFileSync(file)));
    }
  }
  return files;
}

// Each installed tree has a separate baseline, including generated STEP
// sidecars. A change to the packer cannot silently approve its own output.
export function checkInstalledExamples(directory) {
  if (!lstatSync(directory).isDirectory()) throw new Error(message);
  const top = readdirSync(directory, { withFileTypes: true });
  if (!top.some((item) => item.name === 'references' && item.isDirectory()))
    throw new Error('Missing packaged references directory.');
  const projects = top.filter((item) => item.name !== 'references').map((item) => item.name);
  for (const item of readdirSync(path.join(directory, 'references')))
    projects.push('references/' + item);
  const expected = new Map(standardExamples.map((entry) => [entry.directory, entry.id]));
  if (projects.length !== expected.size) throw new Error('Unexpected packaged example catalog.');
  let count = 0;
  for (const project of projects) {
    const id = expected.get(project);
    const folder = path.join(directory, project);
    if (!id || !lstatSync(folder).isDirectory())
      throw new Error('Unexpected packaged example: ' + project);
    const files = fileHashes(folder);
    const entries = [...files.keys()].sort().map((name) => [name, files.get(name)]);
    if (sha256(JSON.stringify(entries)) !== pins[id].installedSha256)
      throw new Error('Packaged native files differ from the reviewed example: ' + id);
    count += files.size;
  }
  return count;
}

// Do not let a wildcard, a local STEP file or a change after the initial
// check determine the bytes that ship. Assemble sidecars in the package only.
export async function packExamples(resources, root) {
  const inputs = standardExamples.map(({ id, directory }) => ({
    directory,
    ...readStandardExample(id, { root, support: true }),
  }));
  const parent = await canonicalDirectory(resources, { message });
  const destination = path.join(parent.canonical, 'examples-native');
  await mkdir(destination);
  const output = await canonicalDirectory(destination, { message });
  await mkdir(path.join(destination, 'references'));
  for (const { directory, entry, files, support } of inputs) {
    const projectDirectory = path.join(destination, directory);
    await assertContainedPath(output, path.dirname(projectDirectory), { message, kind: 'directory' });
    await mkdir(projectDirectory);
    for (const { name, bytes } of [...files, ...support]) {
      const file = path.join(projectDirectory, name);
      await mkdir(path.dirname(file), { recursive: true });
      await assertContainedPath(output, path.dirname(file), { message, kind: 'directory' });
      await writeFile(file, bytes, { flag: 'wx' });
    }
    const filename = path.join(projectDirectory, entry);
    const project = projectFromNativeFiles(await nativeProject.readNativeProject(filename));
    await prepareExampleFootprints(project, filename);
  }
  return checkInstalledExamples(destination);
}
