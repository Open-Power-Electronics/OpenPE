const path = require('node:path');
const fs = require('node:fs/promises');
const { createHash } = require('node:crypto');
const {
  preflightNativeProject,
  projectDigest,
  writeNativeProject,
  savedAssembly,
  nativeName,
  nativeSources,
} = require('./native-project.cjs');
const { designFile } = require('./project-locks.cjs');

function renameEntry(project) {
  const stem = project.name;
  const entry = stem + '.kicad_pro';
  if (
    typeof stem !== 'string' ||
    !stem ||
    stem.length > 120 ||
    stem.trim() !== stem ||
    /[. ]$|[\/\\\x7f]|\.kicad_(?:pro|sch|pcb)$/i.test(stem) ||
    !nativeName(entry) ||
    Buffer.byteLength(entry) > 230
  )
    throw new Error('Use a valid project filename without a path or KiCad extension.');
  return entry;
}

async function planRename(file, original, bundle, sources) {
  if (!sources?.has(original.entry))
    throw new Error('Reopen the saved project before renaming its files.');
  const directory = path.dirname(file);
  const destination = new Set(bundle.files.map((item) => item.name));
  const previous = new Set(original.files.map((item) => item.name));
  const retire = [];
  for (const name of sources.keys()) {
    if (destination.has(name)) continue;
    if (!previous.has(name) && !/\.fcstd$/i.test(name))
      throw new Error(`The rename is missing ${name}. Save the project first.`);
    retire.push(name);
  }
  // A stray companion would be picked up on the next Open even if the
  // current design does not produce that particular file.
  const stem = bundle.entry.slice(0, -'.kicad_pro'.length).toLowerCase();
  const reserved = new Set(
    ['.kicad_pro', '.kicad_sch', '.kicad_pcb', '.kicad_dru', '.kicad_sym', '.fcstd', '.pretty'].map(
      (extension) => stem + extension,
    ),
  );
  const root = await fs.lstat(directory);
  if (!root.isDirectory() || root.isSymbolicLink()) throw new Error('Invalid project directory.');
  for (const sub of ['', 'symbols', 'footprints']) {
    const parent = path.join(directory, sub);
    if (sub) {
      const info = await fs.lstat(parent).catch((error) => {
        if (error.code !== 'ENOENT') throw error;
      });
      if (!info) continue;
      if (!info.isDirectory() || info.isSymbolicLink())
        throw new Error('Invalid project library directory.');
    }
    for (const name of await fs.readdir(parent)) {
      if (!reserved.has(name.toLowerCase())) continue;
      // Prior renames leave empty library directories in place. They carry
      // no files and can safely receive the library again.
      if (name === bundle.entry.slice(0, -'.kicad_pro'.length) + '.pretty') {
        const library = path.join(parent, name);
        const info = await fs.lstat(library);
        if (info.isDirectory() && !info.isSymbolicLink() && !(await fs.readdir(library)).length)
          continue;
      }
      throw new Error(`The destination ${name} already exists. Choose a different name.`);
    }
  }
  return { sources, retire };
}

function createNativeSave({
  parseProject,
  projectNativeFiles,
  resourceRoot,
  fileGrants,
  exampleRoots = [],
  showSaveDialog,
  prepareModelSources,
  prepareProjectFiles,
  atomicWrite,
}) {
  return async ({ source, name, saveAs, fileId, renameFiles = false }) => {
    if (typeof source !== 'string') throw new Error('Invalid project.');
    if (typeof renameFiles !== 'boolean' || (renameFiles && saveAs))
      throw new Error('Invalid project rename request.');
    const savedProject = parseProject(source);
    const sourceFile = fileGrants.get(fileId);
    let file = sourceFile && /\.kicad_pro$/i.test(sourceFile) ? sourceFile : null;
    const inExamples = (candidate) =>
      exampleRoots.some((root) => {
        const relative = path.relative(root, candidate);
        return (
          relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative)
        );
      });
    const entry = renameFiles ? renameEntry(savedProject) : undefined;
    const rename = renameFiles && file && !inExamples(file) && !fileGrants.isLocalExample(fileId);
    if (rename) {
      if (savedProject.nativeFiles?.entry !== path.basename(file))
        throw new Error('The project destination changed. Reopen the project.');
      file = path.join(path.dirname(file), entry);
    } else if (!file || saveAs || renameFiles) {
      const result = await showSaveDialog({
        title: 'Save KiCad project',
        buttonLabel: 'Save project',
        defaultPath:
          entry ??
          `${String(name || savedProject.name || 'project')
            .replace(/\.kicad_(?:pro|sch|pcb)$/i, '')
            .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')}.kicad_pro`,
        filters: [{ name: 'KiCad Project', extensions: ['kicad_pro'] }],
      });
      if (result.canceled || !result.filePath) return null;
      file = result.filePath;
      if (!file.toLowerCase().endsWith('.kicad_pro')) file += '.kicad_pro';
      // Existing grants may save their own example. Pickers cannot target any
      // application-owned example folder, including another example's assets.
      if (inExamples(file))
        throw new Error('Choose a save location outside the bundled example folders.');
    }
    const owner = fileGrants.find(file);
    if (owner && owner !== fileId)
      throw new Error('This file is open in another project. Choose a different filename.');
    const bundle = projectNativeFiles(savedProject, path.basename(file));
    const originalAssembly = fileGrants.assembly(fileId);
    const locks = fileGrants.locks(fileId);
    locks.begin();
    try {
      const options = {
        locks,
        resourceRoot,
        originalAssembly,
        expectedAssembly: owner === fileId ? originalAssembly : undefined,
      };
      if (rename && sourceFile !== file)
        options.rename = await planRename(
          file,
          projectNativeFiles(savedProject, path.basename(sourceFile)),
          bundle,
          fileGrants.nativeSources(fileId),
        );
      const planned = await preflightNativeProject(file, bundle, options);
      const originalFileCount = bundle.files.length;
      await prepareModelSources?.(savedProject, bundle, file, sourceFile);
      if (bundle.files.length !== originalFileCount)
        await preflightNativeProject(file, bundle, options);
      for (const model of savedProject.simulationModels ?? []) {
        const source = bundle.files.find(
          (item) => item.name.toLowerCase() === model.file.toLowerCase(),
        );
        if (
          source &&
          createHash('sha256')
            .update(Buffer.from(source.source, source.encoding ?? 'utf8'))
            .digest('hex') !== model.sha256
        )
          throw new Error(
            `The source for pinned simulation model ${model.id} does not match its verified SHA-256. Restore the original model bytes before saving.`,
          );
      }
      const nativeFiles = bundle.files.map((item) => path.resolve(path.dirname(file), item.name));
      const targets = bundle.files.map((item, index) => ({
        target: nativeFiles[index],
        source:
          item.encoding === 'fcstd' ? undefined : Buffer.from(item.source, item.encoding ?? 'utf8'),
      }));
      for (const { remove, target } of planned) if (remove) targets.push({ target });
      const checkOwners = async (only) => {
        if (
          fileGrants.get(fileId) !== sourceFile ||
          fileGrants.assembly(fileId) !== originalAssembly
        )
          throw new Error('The project destination changed. Try saving again.');
        for (const { target, source } of only ? [only] : targets) {
          const shared = fileGrants.owners(target).some((owner) => owner !== fileId);
          if (!shared) continue;
          if (designFile(target) || source === undefined)
            throw new Error(
              'A KiCad project file is open in another project. Choose a different folder.',
            );
          const info = await fs.lstat(target).catch(() => null);
          if (
            !info?.isFile() ||
            info.isSymbolicLink() ||
            info.size !== source.length ||
            !(await fs.readFile(target)).equals(source)
          )
            throw new Error(
              'A shared KiCad source file is open in another project. Close that project before changing the shared file.',
            );
        }
        if (
          fileGrants.get(fileId) !== sourceFile ||
          fileGrants.assembly(fileId) !== originalAssembly
        )
          throw new Error('The project destination changed. Try saving again.');
      };
      await checkOwners();
      await prepareProjectFiles(savedProject, file, sourceFile);
      await checkOwners();
      await writeNativeProject(file, bundle, atomicWrite, checkOwners, options);
      fileGrants.assign(fileId, file);
      fileGrants.setProjectFiles(fileId, nativeFiles, savedAssembly(bundle), nativeSources(bundle));
      return {
        ...(options.rename ? { renamedFrom: sourceFile } : {}),
        name: path.basename(file),
        path: file,
        localExample: fileGrants.isLocalExample(fileId),
        savedDigest: await projectDigest(bundle),
      };
    } finally {
      locks.cancel();
    }
  };
}

module.exports = { createNativeSave };
