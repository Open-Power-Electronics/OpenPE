const path = require('node:path');
const { createHash } = require('node:crypto');
const fs = require('node:fs/promises');
const { isUtf8 } = require('node:buffer');
const { isPluginProjectData } = require('../server/generated/plugin-project-format.cjs');
const { designFile } = require('./project-locks.cjs');
const { readFileBytes, sameFile } = require('./file-read.cjs');
const { canonicalGrantPath } = require('../server/host-path.cjs');

// Only a validated native read can authorize this transition. A picker
// preview, failed parse or unaccepted open never holds any project handles.
const observations = new WeakMap();
const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');
// Design files have exclusive handles. Retain small fingerprints for the
// unlocked library and rule files before allowing an in-place rename.
function nativeSources(bundle) {
  return new Map(
    bundle.files.map(({ name, source, encoding }) => [
      name,
      designFile(name) ? null : digest(Buffer.from(source, encoding ?? 'utf8')),
    ]),
  );
}
function acceptNativeProject(grants, id, bundle) {
  const observation = observations.get(bundle);
  if (!observation) throw new Error('Reopen the original project files.');
  const { entry, files, designs } = observation;
  const location = grants.location(id);
  if (!location || canonicalGrantPath(location) !== canonicalGrantPath(entry))
    throw new Error('The project location changed. Reopen the project.');
  const locks = grants.locks(id);
  locks.begin();
  try {
    for (const file of files) {
      if (!designFile(file)) continue;
      const { info, hash } = designs.get(file);
      locks.claim(file, info);
      if (digest(locks.read(file, info)) !== hash)
        throw new Error('The project changed while opening. Reopen it.');
    }
    grants.setProjectFiles(id, files, savedAssembly(bundle), nativeSources(bundle));
    locks.commit(files);
  } finally {
    locks.cancel();
  }
}

/** Identifies the exact files a project was read from or last written to. */
async function projectDigest(bundle) {
  const hash = createHash('sha256');
  const files = [...bundle.files].sort((a, b) => (a.name < b.name ? -1 : 1));
  for (const { name, source, encoding } of files) {
    const bytes = isAssembly(name)
      ? new Uint8Array(await savedAssembly(bundle).archive.arrayBuffer())
      : Buffer.from(source, encoding ?? 'utf8');
    hash.update(`${name}\0${bytes.length}\0`).update(bytes);
  }
  return hash.digest('hex');
}
// The bytes are enough to compare files. Importing an Assembly from FreeCAD can take seconds.
async function readProjectDigest(file, locks) {
  return projectDigest(await readNativeProject(file, undefined, locks, { assemblySource: async () => '' }));
}
// A recovered project leads back to its files only while their digest is the same.
async function checkRecovered(grants, bundle, checkOrigin) {
  const savedDigest = await projectDigest(bundle);
  checkOrigin?.();
  grants.dropChanged(observations.get(bundle).files, savedDigest);
  return savedDigest;
}

const maxFiles = 128;
const maxFileBytes = 8_000_000;
const maxPCBBytes = 20_000_000;
const maxAssemblyBytes = 32_000_000;
const maxProjectBytes = 96_000_000;
const maxDepth = 8;
// Only an archive read from disk or published by this host may be reused.
// The immutable snapshot stays with the grant. It never enters the packet,
// renderer, history or recovery, and a renamed Save as can reuse it verbatim.
const assemblyOrigins = new WeakMap();
function rememberAssembly(bundle, item, bytes) {
  assemblyOrigins.set(
    bundle,
    Object.freeze({
      name: item.name,
      source: item.source,
      archive: new Blob([bytes]),
    }),
  );
}
function savedAssembly(bundle) {
  return assemblyOrigins.get(bundle);
}
const isAssembly = (name) => /\.fcstd$/i.test(name);
const assemblyName = (entry) => entry.replace(/\.kicad_(?:pro|sch|pcb)$/i, '.FCStd');
const sourceSizeLimit = (name) =>
  isAssembly(name) ? maxAssemblyBytes : /\.kicad_pcb$/i.test(name) ? maxPCBBytes : maxFileBytes;
const checkSourceSize = (name, size) => {
  const limit = sourceSizeLimit(name);
  if (size > limit)
    throw new Error(`The KiCad source file ${name} exceeds ${limit / 1_000_000} MB.`);
};
const privateDirectory = (name) =>
  [
    '.git',
    'history.git',
    'node_modules',
    '.cache',
    'cache',
    'simulation-cache',
    'spice',
    'thermal',
    'upstream',
  ].includes(name.toLowerCase()) || /-backups$/i.test(name);
const safeSegment = (name) =>
  typeof name === 'string' &&
  name.length > 0 &&
  name.length <= 160 &&
  name !== '.' &&
  name !== '..' &&
  !/[<>:"/\\|?*\x00-\x1f]/.test(name) &&
  !/[. ]$/.test(name) &&
  !/^(con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)/i.test(name);
const nativeName = (name) =>
  typeof name === 'string' &&
  name.length <= 240 &&
  name.split('/').length <= maxDepth + 1 &&
  name.split('/').every(safeSegment) &&
  !name.split('/').slice(0, -1).some(privateDirectory) &&
  !isPluginProjectData(name) &&
  (isAssembly(name) ||
    /\.kicad_(?:pro|sch|pcb|dru|wks|sym|mod|jobset)$/i.test(name) ||
    /\.(?:lib|cir|spice|dcm)$/i.test(name) ||
    ['sym-lib-table', 'fp-lib-table'].includes(path.posix.basename(name)));

async function regularDirectory(directory) {
  const info = await fs.lstat(directory);
  // Ancestor symlinks are outside this folder. A link at the folder itself is rejected.
  if (info.isSymbolicLink()) throw new Error('Linked KiCad project folders are not supported.');
  if (!info.isDirectory()) throw new Error('The KiCad project location must be a regular folder.');
}

function validateNativeFiles(bundle) {
  if (
    !bundle ||
    typeof bundle !== 'object' ||
    !nativeName(bundle.entry) ||
    !/\.kicad_(?:pro|sch|pcb)$/i.test(bundle.entry) ||
    !Array.isArray(bundle.files) ||
    !bundle.files.length ||
    bundle.files.length > maxFiles
  )
    throw new Error('Invalid KiCad project files.');
  const seen = new Set();
  let bytes = 0;
  for (const file of bundle.files) {
    if (
      !file ||
      typeof file !== 'object' ||
      Object.keys(file).some((key) => !['name', 'source', 'encoding'].includes(key)) ||
      !nativeName(file.name) ||
      typeof file.source !== 'string' ||
      file.source.includes('\0') ||
      (file.encoding !== undefined && file.encoding !== 'latin1' && file.encoding !== 'fcstd') ||
      (file.encoding === 'fcstd') !== isAssembly(file.name) ||
      (isAssembly(file.name) &&
        file.name.toLowerCase() !== assemblyName(bundle.entry).toLowerCase()) ||
      (file.encoding === 'latin1' &&
        (/\.kicad_(?:pro|sch|pcb)$/i.test(file.name) || /[^\u0000-\u00ff]/.test(file.source))) ||
      seen.has(file.name.toLowerCase())
    )
      throw new Error('Invalid or duplicate KiCad project filename.');
    seen.add(file.name.toLowerCase());
    const size = Buffer.byteLength(file.source, file.encoding === 'latin1' ? 'latin1' : 'utf8');
    checkSourceSize(file.name, size);
    bytes += size;
    if (bytes > maxProjectBytes) throw new Error('The KiCad project exceeds 96 MB.');
  }
  if (!bundle.files.some((file) => file.name === bundle.entry))
    throw new Error('The KiCad project entry file is missing.');
  if (
    bundle.files.some((item) => isAssembly(item.name)) &&
    !bundle.files.some((item) => /\.kicad_pcb$/i.test(item.name))
  )
    throw new Error('Assembly .FCStd requires its PCB layout.');
  return bundle;
}

async function importAssembly(content, resourceRoot) {
  const { importAssemblyArchive } = await import('../server/assembly/freecad/reader.mjs');
  return importAssemblyArchive(content, undefined, resourceRoot);
}

// A native picker grants the chosen project folder's bounded KiCad source files.
// Names come from disk, never a renderer-provided directory or absolute path.
async function readNativeProject(
  file, resourceRoot, locks, { assemblySource = importAssembly, onProgress } = {},
) {
  const directory = path.dirname(file);
  let entry = path.basename(file);
  if (!nativeName(entry) || !/\.kicad_(?:pro|sch|pcb)$/i.test(entry))
    throw new Error('Choose a KiCad project, schematic or PCB file.');
  await regularDirectory(directory);
  const listing = await fs.readdir(directory, { withFileTypes: true });
  const matchingProject = entry.replace(/\.kicad_(?:sch|pcb)$/i, '.kicad_pro');
  const projectEntry = listing.find(
    (item) => item.name.toLowerCase() === matchingProject.toLowerCase(),
  );
  if (projectEntry) entry = projectEntry.name;
  const entryStem = entry.replace(/\.kicad_(?:pro|sch|pcb)$/i, '').toLowerCase();
  const otherProjects = new Set(
    listing
      .filter((item) => /\.kicad_pro$/i.test(item.name))
      .map((item) => item.name.replace(/\.kicad_pro$/i, '').toLowerCase())
      .filter((name) => name !== entryStem),
  );
  const belongsToOtherProject = (name) =>
    otherProjects.has(name.replace(/\.kicad_(?:sch|pcb|dru|wks|jobset)$/i, '').toLowerCase());
  const rootSchematics = listing.filter(
    (item) => /\.kicad_sch$/i.test(item.name) && !belongsToOtherProject(item.name),
  );
  const rootBoards = listing.filter(
    (item) => /\.kicad_pcb$/i.test(item.name) && !belongsToOtherProject(item.name),
  );
  const primaryBoard =
    rootBoards.find((item) => item.name.replace(/\.kicad_pcb$/i, '').toLowerCase() === entryStem) ??
    (rootBoards.length === 1 ? rootBoards[0] : undefined);
  if (!primaryBoard && rootBoards.length > 1)
    throw new Error(
      'Several PCB layouts have no matching KiCad project name. Open the intended .kicad_pcb file directly.',
    );
  const files = [];
  let bytes = 0;
  const sources = new Map();
  const designs = new Map();
  let assemblyBytes;
  const readSource = async (name) => {
    if (sources.has(name)) return sources.get(name);
    if (sources.size >= maxFiles)
      throw new Error('The KiCad project has too many source files (maximum 128).');
    const segments = name.split('/');
    let parent = directory;
    for (const segment of segments.slice(0, -1)) {
      parent = path.join(parent, segment);
      await regularDirectory(parent);
    }
    const location = path.join(parent, segments.at(-1));
    const info = await fs.lstat(location);
    if (!info.isFile() || info.isSymbolicLink())
      throw new Error(`The KiCad source file ${name} must be a regular file.`);
    checkSourceSize(name, info.size);
    bytes += info.size;
    if (bytes > maxProjectBytes) throw new Error('The KiCad project exceeds 96 MB.');
    let content = locks?.read(location, info);
    if (!content) {
      try {
        const handle = await fs.open(location, 'r');
        try {
          if (!sameFile(await handle.stat(), info))
            throw new Error(`The KiCad source file ${name} changed during open.`);
          content = await readFileBytes(handle, info.size, onProgress);
          const current = await fs.lstat(location);
          if (current.isSymbolicLink() || !sameFile(current, info) || !sameFile(await handle.stat(), info))
            throw new Error(`The KiCad source file ${name} changed during open.`);
        } finally {
          await handle.close();
        }
      } catch (error) {
        if (error.code === 'EBUSY')
          throw new Error(`"${name}" is in use. Close it in the other editor and try again.`);
        throw error;
      }
    }
    if (designFile(name)) designs.set(path.resolve(location), { info, hash: digest(content) });
    if (isAssembly(name)) {
      if (content.length !== info.size) throw new Error('The Assembly .FCStd changed during open.');
      const file = { source: await assemblySource(content, resourceRoot), encoding: 'fcstd' };
      assemblyBytes = content;
      sources.set(name, file);
      return file;
    }
    if (content.length !== info.size || content.includes(0))
      throw new Error(`The KiCad source file ${name} must contain bounded text without NUL bytes.`);
    const utf8 = isUtf8(content);
    if (!utf8 && /\.kicad_(?:pro|sch|pcb)$/i.test(name))
      throw new Error(`The KiCad source file ${name} must contain valid UTF-8 text.`);
    const file = {
      source: content.toString(utf8 ? 'utf8' : 'latin1'),
      ...(!utf8 ? { encoding: 'latin1' } : {}),
    };
    sources.set(name, file);
    return file;
  };
  const { readKiCadProjectRoot, resolveSheetFile } =
    await import('../server/generated/project-format.mjs');
  let declaredRoot;
  if (/\.kicad_pro$/i.test(entry)) {
    declaredRoot = readKiCadProjectRoot((await readSource(entry)).source);
    if (declaredRoot && !nativeName(declaredRoot))
      throw new Error('The top-level schematic must stay inside its project folder.');
  }
  const rootName = declaredRoot ?? `${entryStem}.kicad_sch`;
  const primarySchematic =
    rootSchematics.find(({ name }) => name.toLowerCase() === rootName.toLowerCase())?.name ??
    declaredRoot;
  const references = primarySchematic ? [primarySchematic] : rootSchematics.map(({ name }) => name);
  const schematicNames = new Set(references.map((name) => name.toLowerCase()));
  for (let next = 0; next < references.length; next++) {
    const name = references[next];
    const { source } = await readSource(name);
    for (const match of source.matchAll(/\(\s*property\s+"Sheetfile"\s+("(?:[^"\\]|\\.)*")/gi)) {
      let reference;
      try {
        reference = JSON.parse(match[1]);
      } catch {
        throw new Error(`Invalid Sheetfile reference in ${name}.`);
      }
      const target = resolveSheetFile(entry, name, reference);
      if (!target || !nativeName(target))
        throw new Error(`The Sheetfile reference in ${name} must stay inside its project folder.`);
      if (!schematicNames.has(target.toLowerCase())) {
        schematicNames.add(target.toLowerCase());
        references.push(target);
      }
    }
  }
  const walk = async (current, relative = '', depth = 0) => {
    const items = relative ? await fs.opendir(current) : listing;
    for await (const item of items) {
      if (!safeSegment(item.name) || privateDirectory(item.name)) continue;
      const location = path.join(current, item.name);
      const name = relative ? `${relative}/${item.name}` : item.name;
      if (!relative && isPluginProjectData(item.name)) continue;
      if (isAssembly(name)) {
        if (relative || name.toLowerCase() !== entryStem + '.fcstd') continue;
        if (!item.isFile()) throw new Error('The Assembly .FCStd must be a regular file.');
      }
      if (item.isDirectory()) {
        if (depth >= maxDepth) continue;
        await regularDirectory(location);
        await walk(location, name, depth + 1);
        continue;
      }
      if (item.isSymbolicLink())
        throw new Error('Linked files and folders inside KiCad projects are not supported.');
      if (!nativeName(name) || (/\.kicad_pro$/i.test(name) && name !== entry)) continue;
      if (
        /\.kicad_sch$/i.test(name) &&
        (!schematicNames.has(name.toLowerCase()) || (!relative && belongsToOtherProject(item.name)))
      )
        continue;
      if (/\.kicad_pcb$/i.test(name) && (relative || item.name !== primaryBoard?.name)) continue;
      if (
        !relative &&
        /\.kicad_(?:dru|wks|jobset)$/i.test(name) &&
        belongsToOtherProject(item.name)
      )
        continue;
      files.push({ name, ...(await readSource(name)) });
    }
  };
  await walk(directory);
  files.sort((a, b) => a.name.localeCompare(b.name));
  const bundle = validateNativeFiles({ entry, files });
  observations.set(bundle, {
    entry: path.resolve(directory, entry),
    files: files.map(({ name }) => path.resolve(directory, name)),
    designs,
  });
  if (assemblyBytes)
    rememberAssembly(
      bundle,
      files.find((item) => isAssembly(item.name)),
      assemblyBytes,
    );
  return bundle;
}

async function nativeTargetInfo(target, name) {
  const info = await fs.lstat(target).catch((error) => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });
  if (info && (!info.isFile() || info.isSymbolicLink() || info.size > sourceSizeLimit(name)))
    throw new Error(`The KiCad destination ${name} is not a regular bounded file.`);
  return info;
}

async function sameArchive(expected, bytes) {
  return (
    expected.archive.size === bytes.length &&
    bytes.equals(new Uint8Array(await expected.archive.arrayBuffer()))
  );
}

function readTarget(options, file, info) {
  return options.locks?.read(file, info) ?? fs.readFile(file);
}

async function preflightNativeProject(file, bundle, options = {}) {
  validateNativeFiles(bundle);
  if (path.basename(file) !== bundle.entry)
    throw new Error('The KiCad project entry does not match the selected filename.');
  const directory = path.dirname(file);
  await regularDirectory(directory);
  const checked = new Set([directory]);
  const targets = [];
  const assembly = bundle.files.find((item) => isAssembly(item.name));
  const matches = (await fs.readdir(directory)).filter(
    (name) => name.toLowerCase() === assemblyName(bundle.entry).toLowerCase(),
  );
  if (matches.length > 1 || (assembly && matches.length && matches[0] !== assembly.name))
    throw new Error('Conflicting Assembly .FCStd filenames. Choose a different destination.');
  const retiring = new Set(options.rename?.retire);
  const items = [...bundle.files, ...Array.from(retiring, (name) => ({ name }))];
  const obsolete = !assembly && matches.length ? { name: matches[0] } : null;
  if (obsolete) items.push(obsolete);
  if (options.expectedAssembly && !matches.length)
    throw new Error(
      'The Assembly .FCStd was removed outside OpenPE. Reopen the project or Save as.',
    );
  for (const item of items) {
    const target = path.resolve(directory, ...item.name.split('/'));
    const relative = path.relative(directory, target);
    if (relative.startsWith(`..${path.sep}`) || relative === '..' || path.isAbsolute(relative))
      throw new Error('Invalid KiCad project destination.');
    let parent = directory;
    for (const segment of item.name.split('/').slice(0, -1)) {
      parent = path.join(parent, segment);
      if (checked.has(parent)) continue;
      try {
        await regularDirectory(parent);
        checked.add(parent);
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
        break;
      }
    }
    const info = await nativeTargetInfo(target, item.name);
    if (options.rename) {
      const { sources } = options.rename;
      if (info && !sources.has(item.name))
        throw new Error(`The destination ${item.name} already exists. Choose a different name.`);
      if (sources.has(item.name) && (!info || info.nlink !== 1))
        throw new Error(`The original ${item.name} is missing or linked. Reopen the project.`);
    }
    options.locks?.claim(target, info);
    const record = { item, target, info, remove: item === obsolete || retiring.has(item.name) };
    if (isAssembly(item.name)) {
      const { assemblyModel } = await import('../server/generated/project-format.mjs');
      if (!record.remove) record.model = assemblyModel(item.source);
      const expected = retiring.has(item.name)
        ? options.originalAssembly
        : options.expectedAssembly;
      if (info) {
        record.previous = await readTarget(options, target, info);
        // An existing companion, including one being removed, belongs to the
        // open project only when it is still the exact archive from its grant.
        if (
          !expected ||
          expected.name !== item.name ||
          !(await sameArchive(expected, record.previous))
        )
          throw new Error(
            expected && expected.name === item.name
              ? 'The .FCStd changed. Close and reopen the project or use Save as.'
              : 'This .FCStd belongs to another project. Choose a different destination.',
          );
        if (expected.source === item.source) record.source = record.previous;
      } else {
        if (expected || record.remove) throw new Error('The Assembly .FCStd changed during Save.');
        record.previous = null;
      }
    }
    targets.push(record);
  }
  return targets;
}

// Capture the previous native files before publishing, then roll back written
// siblings if a later write fails.
async function writeNativeProject(file, bundle, atomicWrite, checkGrant = () => {}, options = {}) {
  const targets = await preflightNativeProject(file, bundle, options);
  const directory = path.dirname(file);
  let bytes = 0;
  for (const target of targets) {
    if (options.rename && !isAssembly(target.item.name)) {
      target.previous = target.info ? await readTarget(options, target.target, target.info) : null;
      const hash = options.rename.sources.get(target.item.name);
      if (hash && digest(target.previous) !== hash)
        throw new Error(`The original ${target.item.name} changed on disk. Reopen the project.`);
    }
    if (target.remove) continue;
    if (target.model) {
      if (!target.source && options.originalAssembly?.source === target.item.source)
        target.source = Buffer.from(await options.originalAssembly.archive.arrayBuffer());
      if (!target.source) {
        await checkGrant(target);
        const { createAssemblyArchive } = await import('../server/model-cad-kernel.mjs');
        target.source = Buffer.from(
          await createAssemblyArchive(target.model, undefined, options.resourceRoot),
        );
      }
    } else {
      target.source = Buffer.from(target.item.source, target.item.encoding ?? 'utf8');
      if (!options.rename)
        target.previous = target.info
          ? await readTarget(options, target.target, target.info)
          : null;
    }
    bytes += target.source.length;
    if (bytes > maxProjectBytes) throw new Error('The project exceeds 96 MB.');
  }
  // Publish all replacements before retiring original files, old entry last.
  const order = ({ item, remove }) =>
    remove && options.rename
      ? 2 + Number(/\.kicad_pro$/i.test(item.name))
      : Number(item.name === bundle.entry);
  targets.sort((a, b) => order(a) - order(b));
  const written = [];
  async function publish(target, content, check, record) {
    const file = target.target;
    if (options.locks && designFile(file)) {
      const replace = (temp) => options.locks.publish(file, temp, record);
      if (content === null) replace(null);
      else await atomicWrite(file, content, check, { publish: replace });
    } else {
      if (content === null) await fs.unlink(file);
      else await atomicWrite(file, content, check);
      record();
    }
  }
  try {
    for (const target of targets) {
      if (!target.remove && target.previous?.equals(target.source)) continue;
      await checkGrant(target);
      let parent = directory;
      for (const segment of target.item.name.split('/').slice(0, -1)) {
        await regularDirectory(parent);
        parent = path.join(parent, segment);
        await fs.mkdir(parent).catch((error) => {
          if (error.code !== 'EEXIST') throw error;
        });
      }
      const check = async () => {
        await regularDirectory(parent);
        const info = await nativeTargetInfo(target.target, target.item.name);
        if (
          (options.rename || isAssembly(target.item.name)) &&
          (Boolean(info) !== Boolean(target.previous) ||
            (info && !(await readTarget(options, target.target, info)).equals(target.previous)))
        )
          throw new Error(
            options.rename
              ? `${target.item.name} changed during rename.`
              : 'The Assembly .FCStd changed during Save.',
          );
        await checkGrant(target);
      };
      await check();
      await publish(target, target.remove ? null : target.source, check, () =>
        written.push(target),
      );
    }
    const saved = targets.find((target) => target.model);
    // Recheck even when an unchanged archive skipped publication, or the
    // project has no Assembly and a file appeared during another write.
    await regularDirectory(directory);
    const names = (await fs.readdir(directory)).filter(
      (name) => name.toLowerCase() === assemblyName(bundle.entry).toLowerCase(),
    );
    const savedInfo = saved && (await nativeTargetInfo(saved.target, saved.item.name));
    if (
      saved
        ? names.length !== 1 ||
          names[0] !== saved.item.name ||
          !savedInfo ||
          !(await readTarget(options, saved.target, savedInfo)).equals(saved.source)
        : names.length
    )
      throw new Error('The Assembly .FCStd changed during Save.');
    await checkGrant();
    // A failed handoff (for example a busy original marker on Save as)
    // is still part of the write and must roll back published siblings.
    options.locks?.commit(targets.filter((item) => !item.remove).map((item) => item.target));
    if (saved) rememberAssembly(bundle, saved.item, saved.source);
    else assemblyOrigins.delete(bundle);
  } catch (error) {
    const failures = [];
    for (const target of written.reverse()) {
      try {
        await regularDirectory(path.dirname(target.target));
        // A sibling may have failed after another application replaced the
        // companion. Only roll back the file (or absence) we published.
        const checkRollback = async () => {
          if (!options.rename && !designFile(target.item.name)) return;
          await regularDirectory(directory);
          const info = await nativeTargetInfo(target.target, target.item.name);
          const unchanged = target.remove
            ? !info
            : info && (await readTarget(options, target.target, info)).equals(target.source);
          if (!unchanged)
            throw new Error(
              `The ${isAssembly(target.item.name) ? 'Assembly .FCStd' : 'KiCad file'} changed externally and was left untouched.`,
            );
        };
        await checkRollback();
        await publish(target, target.previous, checkRollback, () => {});
      } catch (rollbackError) {
        failures.push(rollbackError.message);
      }
    }
    if (failures.length)
      throw new Error(
        `${error.message} Could not restore all KiCad project files: ${failures.join(' ')}`,
      );
    throw error;
  }
}

module.exports = {
  nativeSources,
  acceptNativeProject,
  projectDigest,
  readProjectDigest,
  checkRecovered,
  readNativeProject,
  savedAssembly,
  writeNativeProject,
  preflightNativeProject,
  validateNativeFiles,
  nativeName,
};
