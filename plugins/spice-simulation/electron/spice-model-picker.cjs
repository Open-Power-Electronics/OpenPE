const fs = require('node:fs/promises');
const path = require('node:path');
const {
  modelByteLimit,
  importedModelPath,
  inspectSpiceModelLibrary,
} = require('../host/spice-model-declarations.cjs');
const { createProjectDirectoryReader } = require('../../../electron/project-directory.cjs');
const { assertContainedPath, canonicalDirectory } = require('../../../server/host-path.cjs');

const projectModelDirectory = 'models';
const extensions = ['lib', 'mod', 'cir', 'sp', 'spice'];
const packageExtensions = [...extensions, 'zip', 'spi', 'sub', 'prm', 'txt', 'sp2', 'sp3'];
const normalize = (file) =>
  process.platform === 'win32' ? path.resolve(file).toLowerCase() : path.resolve(file);

function modelPickerDefaultPath(currentLibrary, location) {
  if (currentLibrary === undefined) return location ? path.dirname(location) : undefined;
  if (
    typeof currentLibrary !== 'string' ||
    !currentLibrary.length ||
    currentLibrary.length > 4096 ||
    /[\0\r\n]/.test(currentLibrary) ||
    !extensions.includes(path.extname(currentLibrary).slice(1).toLowerCase()) ||
    /^(?:\\\\|\/\/)/.test(currentLibrary)
  )
    throw new Error('Invalid current SPICE model path.');
  if (path.isAbsolute(currentLibrary)) {
    if (process.platform === 'win32' && !/^[A-Za-z]:[\\/]/.test(currentLibrary))
      throw new Error('Invalid current SPICE model path.');
    return path.resolve(currentLibrary);
  }
  const segments = currentLibrary.split(/[\\/]/);
  if (
    segments.some(
      (segment) => !segment || segment === '.' || segment === '..' || segment.includes(':'),
    )
  )
    throw new Error('Invalid current SPICE model path.');
  return location ? path.resolve(path.dirname(location), ...segments) : undefined;
}

const sameFile = (before, after) =>
  ['dev', 'ino', 'size', 'mtimeNs', 'ctimeNs', 'birthtimeNs'].every(
    (key) => before[key] === after[key],
  );

async function readSelectedBytes(file, fileSystem, limit) {
  const before = await fileSystem.lstat(file, { bigint: true });
  if (!before.isFile() || before.isSymbolicLink())
    throw new Error('Choose a regular SPICE model file without links.');
  const rooted = await canonicalDirectory(path.dirname(file), {
    message: 'Choose a regular SPICE model file without links.',
  });
  await assertContainedPath(rooted, file, {
    message: 'Choose a regular SPICE model file without links.',
    kind: 'file',
  });
  if (!before.size || before.size > BigInt(limit))
    throw new Error(`Choose a nonempty SPICE file up to ${limit / 1024 / 1024} MiB.`);
  const handle = await fileSystem.open(file, 'r');
  try {
    if (!sameFile(before, await handle.stat({ bigint: true })))
      throw new Error('The model file changed. Choose it again.');
    const first = Buffer.alloc(Number(before.size) + 1);
    let length = 0;
    while (length < first.length) {
      const { bytesRead } = await handle.read(first, length, first.length - length, length);
      if (!bytesRead) break;
      length += bytesRead;
    }
    if (BigInt(length) !== before.size) throw new Error('The model file changed. Choose it again.');
    const verify = Buffer.alloc(length);
    let checked = 0;
    while (checked < length) {
      const { bytesRead } = await handle.read(verify, checked, length - checked, checked);
      if (!bytesRead) break;
      checked += bytesRead;
    }
    const after = await handle.stat({ bigint: true });
    const pathAfter = await fileSystem.lstat(file, { bigint: true });
    if (
      checked !== length ||
      !first.subarray(0, length).equals(verify) ||
      !sameFile(before, after) ||
      !sameFile(before, pathAfter) ||
      pathAfter.isSymbolicLink() ||
      normalize(await fileSystem.realpath(file)) !==
        normalize(path.join(rooted.canonical, path.basename(file)))
    )
      throw new Error('The model file changed. Choose it again.');
    return first.subarray(0, length);
  } finally {
    await handle.close();
  }
}

async function readSpiceModelFile(file, fileSystem = fs, library) {
  const bytes = await readSelectedBytes(file, fileSystem, modelByteLimit(library));
  return inspectSpiceModelLibrary(bytes, library);
}

// Browse prepares a project copy. Only Import publishes to the local index.
function registerSpiceModelPicker({
  ipcMain,
  authorize,
  grants,
  dialog,
  getWindow,
  readPrepared,
  library,
  openPage,
}) {
  let picking = false;
  ipcMain.handle('openpe:list-spice-models', (event, fileId) => {
    authorize(event);
    return library.list(fileId, () => authorize(event));
  });
  ipcMain.handle('openpe:open-spice-model-page', (event, fileId, options) => {
    authorize(event);
    return library.openPage(fileId, options, () => authorize(event), openPage);
  });
  ipcMain.handle('openpe:import-spice-model', (event, fileId) => {
    authorize(event);
    return library.importPackage(
      fileId,
      () => authorize(event),
      async (check) => {
        if (picking) throw new Error('A SPICE model picker is already open.');
        picking = true;
        try {
          const result = await dialog.showOpenDialog(getWindow(), {
            title: 'Add a downloaded SPICE file',
            buttonLabel: 'Import',
            filters: [{ name: 'SPICE library or ZIP', extensions: packageExtensions }],
            properties: ['openFile'],
          });
          await check();
          if (result.canceled) return null;
          const file = result.filePaths?.[0];
          if (
            !Array.isArray(result.filePaths) ||
            result.filePaths.length !== 1 ||
            typeof file !== 'string' ||
            !path.isAbsolute(file) ||
            file.length > 4096 ||
            /[\0\r\n]/.test(file) ||
            !packageExtensions.includes(path.extname(file).slice(1).toLowerCase())
          )
            throw new Error('Select one SPICE library or ZIP archive.');
          const limit = /\.zip$/i.test(file)
            ? 8 * 1024 * 1024
            : modelByteLimit(`models/${path.basename(file)}`);
          return { filename: path.basename(file), bytes: await readSelectedBytes(file, fs, limit) };
        } finally {
          picking = false;
        }
      },
    );
  });
  ipcMain.handle('openpe:inspect-spice-model', async (event, fileId, library) => {
    authorize(event);
    if (typeof library !== 'string') throw new Error('Invalid current SPICE model path.');
    const location = grants.location(fileId);
    modelPickerDefaultPath(library, location);
    // Automatic inspection uses only a fresh, bounded observation inside this
    // project's grant. An absolute reference still requires native selection.
    if (path.isAbsolute(library)) return null;
    const name = library.split(/[\\/]/).join('/');
    const reader = createProjectDirectoryReader(grants);
    const listing = location ? await reader.list(fileId) : null;
    const entry = listing?.entries.find(
      (entry) => entry.kind === 'file' && normalize(entry.name) === normalize(name),
    );
    const bytes = entry ? null : await readPrepared?.(name);
    const result = entry
      ? await reader.spice(fileId, entry.id)
      : bytes && inspectSpiceModelLibrary(bytes, name);
    authorize(event);
    if (grants.location(fileId) !== location)
      throw new Error('The project location changed. Choose the model again.');
    if (result) return { path: library, ...result };
    if (!location) return null;
    throw new Error(
      'The model library is not available in the project directory. Choose the file again.',
    );
  });
  ipcMain.handle('openpe:choose-spice-model', async (event, fileId, currentLibrary) => {
    authorize(event);
    const location = grants.location(fileId);
    // A lexical dialog hint grants no access. Only the later native selection
    // authorizes file inspection, even when this hint names an existing model.
    const defaultPath = modelPickerDefaultPath(currentLibrary, location);
    const current = () => {
      authorize(event);
      if (grants.location(fileId) !== location)
        throw new Error('The project location changed. Choose the model again.');
    };
    if (picking) throw new Error('A SPICE model picker is already open.');
    picking = true;
    try {
      const result = await dialog.showOpenDialog(getWindow(), {
        title: 'Choose SPICE model',
        buttonLabel: 'Select',
        ...(defaultPath ? { defaultPath } : {}),
        filters: [{ name: 'SPICE model', extensions }],
        properties: ['openFile'],
      });
      current();
      if (result.canceled) return null;
      if (!Array.isArray(result.filePaths) || result.filePaths.length !== 1)
        throw new Error('Select one SPICE model file.');
      const file = result.filePaths[0];
      if (
        typeof file !== 'string' ||
        !path.isAbsolute(file) ||
        file.length > 4096 ||
        /[\0\r\n]/.test(file) ||
        !extensions.includes(path.extname(file).slice(1).toLowerCase())
      )
        throw new Error('Select a .lib, .mod, .cir, .sp or .spice model file.');
      const projectModels = location && path.join(path.dirname(location), projectModelDirectory);
      const filename = path.basename(file);
      const relative =
        projectModels && `models/${path.relative(projectModels, file).split(path.sep).join('/')}`;
      if (
        relative &&
        (normalize(path.dirname(file)) === normalize(projectModels) || importedModelPath(relative))
      ) {
        const declarations = await readSpiceModelFile(file, fs, relative);
        current();
        return { ...declarations, path: relative };
      }
      const bytes = await readSelectedBytes(file, fs, modelByteLimit(`models/${filename}`));
      current();
      return await library.prepareFile(fileId, current, filename, bytes);
    } finally {
      picking = false;
    }
  });
}

module.exports = { registerSpiceModelPicker, readSpiceModelFile };
