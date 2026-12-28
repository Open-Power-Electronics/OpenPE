import { portableExampleModelSource } from '../../../lib/example-model-paths';
import { mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import {
  homeExampleNativePath,
  homeExamples,
  type HomeExampleId,
} from '../../../lib/home-examples';
import {
  projectNativeFiles,
  projectFromNativeFiles,
  validateProject,
  type Project,
} from '../../../lib/project/model';
import footprintAssets from '../../../resources/example-catalog/footprints/manifest.json';
import { prepareExampleFootprints } from '../../../server/example-footprints.mjs';
import { atomicWrite } from '../../../server/atomic-write.mjs';
import { assemblyModel } from '../../../lib/assembly/freecad/document';
import { createAssemblyArchive } from '../../../server/model-cad-kernel.mjs';
import { featuredGuides } from './featured-guides';

export async function writeExampleFile(file: string, source: string | Buffer) {
  const bytes = Buffer.isBuffer(source) ? source : Buffer.from(source);
  const previous = await readFile(file).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });
  if (!previous?.equals(bytes)) await atomicWrite(file, bytes);
}

// Custom package text belongs to the same native file set as the board.
// Logical library IDs stay stable while project-local filenames share its stem.
export async function prepareHomeExampleCustomFootprints(project: Project, id: HomeExampleId) {
  const assigned = new Set(project.pcb?.footprints.map((footprint) => footprint.libraryId));
  const custom = footprintAssets.footprints.filter((entry) => entry.file && assigned.has(entry.id));
  if (!custom.length) return project;
  const filename = path.basename(homeExampleNativePath(id));
  const stem = filename.replace(/\.kicad_pro$/, '');
  const native = projectNativeFiles(project, filename);
  for (const entry of custom) {
    const bytes = await readFile(path.join('resources/example-catalog/footprints', entry.file!));
    if (createHash('sha256').update(bytes).digest('hex') !== entry.sha256)
      throw new Error(`Example custom footprint checksum mismatch: ${entry.id}`);
    native.files.push({
      name: `footprints/${stem}.pretty/${path.basename(entry.file!)}`,
      source: portableExampleModelSource(bytes.toString('utf8')),
    });
  }
  const libraries = [...new Set(custom.map((entry) => entry.id.split(':')[0]))].sort();
  native.files.push({
    name: 'fp-lib-table',
    source:
      '(fp_lib_table\n  (version 7)\n' +
      libraries
        .map(
          (library) =>
            `  (lib (name ${JSON.stringify(library)})(type "KiCad")(uri "\${KIPRJMOD}/footprints/${stem}.pretty")(options "")(descr "Project custom packages"))\n`,
        )
        .join('') +
      ')\n',
  });
  const prepared = { ...project, nativeFiles: native };
  validateProject(prepared);
  projectFromNativeFiles(native);
  return prepared;
}

// Build-only publication; both converters use the catalog's directory and stem.
export async function writeHomeExampleNativeFiles(project: Project, id: HomeExampleId) {
  const destination = path.resolve(homeExampleNativePath(id));
  const directory = path.dirname(destination);
  const native = projectNativeFiles(project, path.basename(destination));
  const assembly = native.files.find((file) => file.encoding === 'fcstd');
  const archive =
    assembly && Buffer.from(await createAssemblyArchive(assemblyModel(assembly.source)));
  for (const file of native.files) {
    const target = path.join(directory, file.name);
    await mkdir(path.dirname(target), { recursive: true });
    await writeExampleFile(
      target,
      file.encoding === 'fcstd' ? archive! : Buffer.from(file.source, file.encoding ?? 'utf8'),
    );
  }
  await prepareExampleFootprints(project, destination);
  // EMC Flyback ships its own reviewed manufacturer and mounting records.
  const featured = homeExamples.find((item) => item.id === id);
  if (featured && id !== 'emc-flyback-demo') {
    for (const [file, text] of featuredGuides(project, featured.file, featured.title))
      await writeExampleFile(path.join(directory, file), text);
  }
}
