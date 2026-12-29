const { createHmac, randomBytes } = require('node:crypto');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { Worker } = require('node:worker_threads');
const { canonicalGrantPath } = require('../server/host-path.cjs');
const { maxEntries, privateEntry } = require('./project-directory.cjs');
const { recentKey } = require('./recent-projects.cjs');

const indexBytes = 1024 * 1024;
const queryMs = 5000;
const stateMs = 2000;
const limits = Object.freeze({
  matches: 200,
  lineCharacters: 300,
  fileBytes: 1024 * 1024,
  readLines: 400,
  readBytes: 64 * 1024,
  entries: 1000,
  documents: 4,
  gitBytes: 32 * 1024 * 1024,
  pdfBytes: 32 * 1024 * 1024,
  missingNote: 'The project folder was not found. It may have been moved, renamed or disconnected.',
});
const contains = (parent, child) => {
  const relative = path.relative(parent, child);
  return (
    relative === '' ||
    (relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative))
  );
};
const validPath = (folder) =>
  typeof folder === 'string' &&
  folder.length <= 4096 &&
  !/[\x00-\x1f]/.test(folder) &&
  path.isAbsolute(folder);

// One folder per project, for the Agent to search and read. Its path comes only
// from the native dialog and stays in this private index, outside the project
// files and workspace recovery.
class ProjectFolders {
  constructor(dataDir, atomicWrite, home = os.homedir()) {
    this.directory = dataDir;
    this.file = path.join(dataDir, 'project-folders.json');
    this.atomicWrite = atomicWrite;
    this.home = home;
    this.queue = Promise.resolve();
  }

  ordered(action) {
    const result = this.queue.then(action);
    this.queue = result.catch(() => {});
    return result;
  }

  async check() {
    const directory = await fs.lstat(this.directory);
    if (!directory.isDirectory() || directory.isSymbolicLink())
      throw new Error('Project folders require an unlinked application data directory.');
    const info = await fs.lstat(this.file).catch((error) => {
      if (error.code !== 'ENOENT') throw error;
    });
    if (info && (!info.isFile() || info.isSymbolicLink() || info.size > indexBytes))
      throw new Error('Invalid project folder list.');
  }

  async read() {
    try {
      await this.check();
      const content = await fs.readFile(this.file, 'utf8').catch((error) => {
        if (error.code !== 'ENOENT') throw error;
      });
      if (content === undefined) return new Map();
      const data = JSON.parse(content);
      const projects = Object.entries(data?.projects ?? {});
      if (
        !data ||
        Object.keys(data).sort().join(',') !== 'projects,version' ||
        data.version !== 1 ||
        Object.getPrototypeOf(data.projects) !== Object.prototype ||
        !projects.every(([id, folder]) => /^recent:[a-f0-9]{64}$/.test(id) && validPath(folder))
      )
        throw new Error('Invalid project folder list.');
      return new Map(projects);
    } catch {
      throw new Error(
        'The saved list of project folders cannot be read. OpenPE left it unchanged. Move project-folders.json out of the OpenPE data folder, then choose the folder again.',
      );
    }
  }

  async write(projects) {
    const content = JSON.stringify({ version: 1, projects: Object.fromEntries(projects) });
    if (Buffer.byteLength(content) > indexBytes)
      throw new Error(
        'Too many project folders are saved. Choose Stop using project folder in another project first.',
      );
    await this.atomicWrite(this.file, content, () => this.check());
  }

  get(file) {
    return this.ordered(async () => (await this.read()).get(recentKey(file)) ?? null);
  }

  async inspect(selected) {
    if (!validPath(selected)) throw new Error('Choose one folder.');
    const info = await fs.lstat(path.resolve(selected)).catch(() => null);
    if (!info) throw new Error('This folder is no longer available. Choose it again.');
    if (info.isSymbolicLink())
      throw new Error('A link cannot be the project folder. Choose the folder it points to.');
    if (!info.isDirectory()) throw new Error('Choose a folder.');
    const folder = await fs.realpath(path.resolve(selected));
    if (!validPath(folder)) throw new Error('This folder name is not supported.');
    const identity = canonicalGrantPath(folder);
    if (path.dirname(folder) === folder)
      throw new Error('A whole drive cannot be the project folder. Choose a folder on it.');
    if (contains(identity, canonicalGrantPath(this.home)))
      throw new Error('Your home folder cannot be the project folder. Choose a folder inside it.');
    if (privateEntry(path.basename(folder)))
      throw new Error('A hidden, cache or backup folder cannot be the project folder.');
    return folder;
  }

  choose(file, selected) {
    return this.ordered(async () => {
      const projects = await this.read();
      const folder = await this.inspect(selected);
      if (projects.get(recentKey(file)) === folder) return folder;
      projects.set(recentKey(file), folder);
      await this.write(projects);
      return folder;
    });
  }

  clear(file) {
    return this.ordered(async () => {
      const projects = await this.read();
      if (projects.delete(recentKey(file))) await this.write(projects);
    });
  }

  /** Save as leaves the documents behind, so the copy keeps their folder. A rename moves it along. */
  follow(from, to, renamed) {
    return this.ordered(async () => {
      const [source, target] = [recentKey(from), recentKey(to)];
      if (source === target) return;
      const projects = await this.read();
      if (!projects.has(source) && !projects.has(target)) return;
      if (projects.has(source)) projects.set(target, projects.get(source));
      else projects.delete(target);
      if (renamed) projects.delete(source);
      await this.write(projects);
    });
  }
}

const queryFields = {
  list: ['folder'],
  search: ['query', 'by', 'folder'],
  read: ['name', 'sheet', 'start', 'end'],
};
const invalid = () => {
  throw new Error('Invalid project folder request.');
};
/** A file or folder inside the project folder. */
function nameInside(value) {
  if (
    typeof value !== 'string' ||
    value.length > 1024 ||
    /[\\:\x00-\x1f\x7f]/.test(value) ||
    value.split('/').some((part) => !part || part === '.' || part === '..')
  )
    throw new Error('Use a name returned by project.folder.list, such as docs/layout.md.');
  return value;
}
function sheetName(value) {
  if (value !== undefined && (typeof value !== 'string' || !value || value.length > 100)) invalid();
  return value;
}
/** Rebuild a renderer request field by field. No path outside the folder gets through. */
function folderQuery(input) {
  const kind = input?.kind;
  if (
    typeof kind !== 'string' ||
    !Object.hasOwn(queryFields, kind) ||
    Object.keys(input).some((key) => key !== 'kind' && !queryFields[kind].includes(key))
  )
    invalid();
  const number = (value) => {
    if (value !== undefined && (!Number.isSafeInteger(value) || value < 1)) invalid();
    return value;
  };
  if (kind === 'read') {
    const [start, end] = [number(input.start), number(input.end)];
    if (end < (start ?? 1)) throw new Error('end must not be before start.');
    return { kind, name: nameInside(input.name), sheet: sheetName(input.sheet), start, end };
  }
  let { folder } = input;
  // Agents often close a folder name with a slash.
  if (folder !== undefined) folder = nameInside(folder?.replace?.(/\/$/, ''));
  if (kind === 'list') return { kind, folder };
  const { query, by = 'content' } = input;
  if (
    typeof query !== 'string' ||
    !query.trim() ||
    query.length > 200 ||
    /[\r\n]/.test(query) ||
    !['content', 'name'].includes(by)
  )
    throw new Error('Search for one phrase of up to 200 characters, by content or by name.');
  return { kind, folder, query, by };
}

/** Rebuild a request for a file that an answer lists. It names no location, only the folder's ID. */
function citedFile(input, fields) {
  if (
    !input ||
    typeof input !== 'object' ||
    Object.keys(input).some((key) => !fields.includes(key)) ||
    typeof input.folderId !== 'string' ||
    !/^[a-f0-9]{32}$/.test(input.folderId)
  )
    invalid();
  return {
    folderId: input.folderId,
    name: nameInside(input.name),
    sheet: sheetName(input.sheet),
  };
}

/** Any name that the listing of a board folder can hold. */
const boardName = (name) =>
  typeof name === 'string' &&
  name !== '' &&
  name.length <= 1024 &&
  !name.includes('\0') &&
  !path.isAbsolute(name) &&
  !name.split(/[\\/]/).includes('..');

/** Load the document parsers with the first document. Most folders are plain text. */
function documentTexts() {
  let service;
  let loading;
  return {
    known: (root) => service?.known(root) ?? new Map(),
    drop: (root) => service?.drop(root),
    async request(root, document) {
      loading ??= import('../server/document-text.mjs');
      service ??= (await loading).createDocumentTexts();
      return service.request(root, document);
    },
  };
}

/**
 * Answer one query in its own worker, so reading never holds the main process.
 * A search returns what it has when its time is up.
 */
async function queryFolder(
  query,
  folder,
  { signal, hooksPath, git = 'git', milliseconds = queryMs, documents = documentTexts(), onProgress },
) {
  const deadline = Number(process.hrtime.bigint() / 1_000_000n) + milliseconds;
  const root = await fs.realpath(folder).catch(() => folder);
  signal.throwIfAborted();
  const seconds = milliseconds / 1000;
  const subject = query.kind === 'board' ? 'board folder' : 'project folder';
  const unreadable = `The ${subject} could not be read. Try again.`;
  const lateNote =
    query.kind === 'search'
      ? `Stopped after ${seconds} seconds. Some files were not checked. Search a smaller folder.`
      : `The ${subject} did not answer in ${seconds} seconds. Ask again in a moment.`;
  const matches = [];
  const answer = (result) => ({
    matches: matches.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0)),
    ...result,
  });
  const requests = new Set();
  let ended = '';
  /** A document that is already open is finished for the next search, unless this one was cancelled. */
  const leave = (request) => request.leave(ended === 'cancelled');
  return new Promise((resolve, reject) => {
    const cancelled = new Int32Array(new SharedArrayBuffer(Int32Array.BYTES_PER_ELEMENT));
    const worker = new Worker(path.join(__dirname, 'project-folder-worker.cjs'), {
      workerData: {
        query,
        folder,
        git,
        hooksPath,
        cancelled,
        reportRead: query.kind === 'open' && !!onProgress,
        known: documents.known(root),
        // The worker reports by itself, a little before the main process stops waiting.
        deadline: deadline - Math.min(250, milliseconds / 10),
        limits: { ...limits, seconds, lateNote },
      },
      execArgv: [],
      resourceLimits: { maxOldGenerationSizeMb: 512 },
    });
    const end = (how, settle, value) => {
      if (ended) return;
      ended = how;
      clearTimeout(timer);
      signal.removeEventListener('abort', abort);
      requests.forEach(leave);
      settle(value);
      if (how === 'answered') return void worker.terminate();
      // The flag ends a busy loop. The message ends a Git process. A read that
      // hangs on a lost drive answers to neither.
      Atomics.store(cancelled, 0, 1);
      worker.postMessage('stop');
      const force = setTimeout(() => void worker.terminate(), 500);
      worker.once('exit', () => clearTimeout(force));
    };
    const abort = () => end('cancelled', reject, signal.reason);
    const timer = setTimeout(() => {
      if (query.kind !== 'search') end('late', reject, new Error(lateNote));
      else end('late', resolve, answer({ complete: false, notes: [lateNote] }));
    }, milliseconds);
    signal.addEventListener('abort', abort, { once: true });
    const open = async (id, document) => {
      let text;
      try {
        const request = await documents.request(root, document);
        requests.add(request);
        if (ended) leave(request);
        text = await request.text;
      } catch {
        // The worker reports a document that changed or cannot be opened.
      }
      worker.postMessage({ id, text });
    };
    worker.on('message', ({ match, result, error, withheld, id, document, progress }) => {
      if (ended) return;
      if (progress) {
        try {
          onProgress(progress);
        } catch (reason) {
          end('cancelled', reject, reason);
        }
      } else if (match) matches.push(match);
      else if (document) void open(id, document);
      else if (error) end('answered', reject, Object.assign(new Error(error), { withheld }));
      else end('answered', resolve, query.kind === 'search' ? answer(result) : result);
    });
    worker.once('error', () => end('answered', reject, new Error(unreadable)));
    worker.once('exit', () => end('answered', reject, new Error(unreadable)));
  });
}

function registerProjectFolder({
  ipcMain,
  openProgress,
  dialog,
  shell,
  authorize,
  getWindow,
  grants,
  dataDir,
  atomicWrite,
  changed,
  home,
  git,
}) {
  const index = new ProjectFolders(dataDir, atomicWrite, home);
  const documents = documentTexts();
  const hooksPath = path.join(dataDir, 'disabled-hooks');
  const running = new Map();
  const problems = new Map();
  let picking = false;
  // Tells folders apart without telling where they are, for as long as the app runs.
  const secret = randomBytes(32);
  const idOf = (folder) => createHmac('sha256', secret).update(folder).digest('hex').slice(0, 32);

  /** Ask what a query would run into, so the conversation shows the same reason. */
  async function withheldReason(file, folder) {
    const id = Symbol('state');
    const request = { file, control: new AbortController() };
    const { signal } = request.control;
    running.set(id, request);
    try {
      const options = { signal, hooksPath, git, documents, milliseconds: stateMs };
      await queryFolder({ kind: 'status' }, folder, options);
    } catch (error) {
      return error.withheld;
    } finally {
      running.delete(id);
    }
  }
  /** Name only. The path stays in the main process. */
  async function describe(file) {
    if (!file) return { located: false, folder: null };
    const problem = problems.get(recentKey(file));
    try {
      const folder = await index.get(file);
      const info = folder && (await fs.lstat(folder).catch(() => null));
      const missing = !info?.isDirectory();
      const withheld = folder && !missing && (await withheldReason(file, folder));
      return {
        located: true,
        folder: folder && {
          name: path.basename(folder),
          missing,
          ...(withheld && { withheld }),
        },
        ...(problem && { problem }),
      };
    } catch (error) {
      return { located: true, folder: null, problem: error.message };
    }
  }
  /** What a query already found in the previous folder must not be delivered. */
  function settle(file, previous) {
    for (const request of running.values())
      if (request.file === file)
        request.control.abort(new Error('The project folder changed. Try again.'));
    if (previous) documents.drop(previous);
    problems.delete(recentKey(file));
    changed();
  }

  /** Answer one query from the project's current folder. An answer names the folder it relied on. */
  async function ask(event, fileId, id, query, folderId, onProgress) {
    const file = grants.location(fileId);
    const request = { file, control: new AbortController() };
    const { signal } = request.control;
    running.set(id, request);
    try {
      const folder = file && (await index.get(file));
      const again = folderId ? ' Choose the folder again to open this file.' : '';
      if (!folder) throw new Error(`This project has no project folder.${again}`);
      // The same name in another folder is another file.
      if (folderId && idOf(folder) !== folderId)
        throw new Error(
          'The Agent read this file in another project folder. Choose that folder again to open it.',
        );
      const result = await queryFolder(query, folder, {
        signal, hooksPath, git, documents,
        onProgress: onProgress && ((progress) => {
          signal.throwIfAborted();
          if (grants.location(fileId) !== file) throw new Error('The project folder changed. Try again.');
          onProgress(progress);
        }),
      });
      signal.throwIfAborted();
      authorize(event);
      if (grants.location(fileId) !== file || (await index.get(file)) !== folder)
        throw new Error('The project folder changed. Try again.');
      return { folder, result };
    } finally {
      running.delete(id);
    }
  }

  ipcMain.handle('openpe:project-folder', async (event, fileId) => {
    while (true) {
      authorize(event);
      const file = grants.location(fileId);
      const state = await describe(file);
      // Save as can move the project while its folder is checked.
      if (grants.location(fileId) === file) return state;
    }
  });
  ipcMain.handle('openpe:choose-project-folder', async (event, fileId, ...extra) => {
    authorize(event);
    if (extra.length) throw new Error('Choose the folder in the dialog.');
    const file = grants.location(fileId);
    if (!file) throw new Error('Save this project before choosing a project folder.');
    if (picking) throw new Error('A folder dialog is already open.');
    picking = true;
    try {
      const previous = await index.get(file);
      const result = await dialog.showOpenDialog(getWindow(), {
        title: 'Choose project folder',
        message: 'The Agent can search and read this folder. It cannot change it.',
        buttonLabel: 'Choose folder',
        // The board often sits a level or two below the folder with its documents.
        defaultPath: previous ?? path.dirname(path.dirname(file)),
        properties: ['openDirectory', 'dontAddToRecent'],
      });
      authorize(event);
      if (grants.location(fileId) !== file)
        throw new Error('The project location changed. Choose the folder again.');
      if (result.canceled) return false;
      if (result.filePaths?.length !== 1) throw new Error('Choose one folder.');
      const chosen = await index.choose(file, result.filePaths[0]);
      if (chosen !== previous) settle(file, previous);
      return true;
    } finally {
      picking = false;
    }
  });
  ipcMain.handle('openpe:show-project-folder', async (event, fileId) => {
    authorize(event);
    const file = grants.location(fileId);
    const folder = file && (await index.get(file));
    if (!folder) throw new Error('This project has no project folder.');
    const info = await fs.lstat(folder).catch(() => null);
    const current = await index.get(file);
    authorize(event);
    if (grants.location(fileId) !== file || current !== folder)
      throw new Error('The project folder changed. Try again.');
    if (!info?.isDirectory()) {
      changed();
      throw new Error(`${limits.missingNote} Choose it again.`);
    }
    if (await shell.openPath(folder))
      throw new Error('Could not open the project folder. Check that it is accessible.');
  });
  ipcMain.handle('openpe:clear-project-folder', async (event, fileId) => {
    authorize(event);
    const file = grants.location(fileId);
    if (!file) return;
    const previous = await index.get(file);
    await index.clear(file);
    settle(file, previous);
  });
  ipcMain.handle('openpe:query-project-folder', async (event, fileId, requestId, input) => {
    authorize(event);
    const query = folderQuery(input);
    if (
      typeof requestId !== 'string' ||
      !/^[a-zA-Z0-9-]{1,80}$/.test(requestId) ||
      running.has(requestId)
    )
      throw new Error('Invalid project folder request.');
    const { folder, result } = await ask(event, fileId, requestId, query);
    return query.kind === 'read' ? { ...result, folderId: idOf(folder) } : result;
  });
  // A file that an answer lists. Each request goes through the checks of a query again.
  ipcMain.handle('openpe:open-project-folder-file', async (event, fileId, input, requestId) => {
    authorize(event);
    const { folderId, name, sheet } = citedFile(input, ['folderId', 'name', 'sheet']);
    const query = { kind: 'open', name, sheet };
    const report = requestId === undefined ? undefined : openProgress(event, requestId);
    return (await ask(event, fileId, Symbol('open'), query, folderId, report)).result;
  });
  ipcMain.handle('openpe:show-project-folder-file', async (event, fileId, input) => {
    authorize(event);
    const { folderId, name } = citedFile(input, ['folderId', 'name']);
    const query = { kind: 'locate', name };
    const { folder } = await ask(event, fileId, Symbol('show'), query, folderId);
    shell.showItemInFolder(path.join(folder, ...name.split('/')));
  });
  // The older project.files capabilities reach files in the board folder. Once a
  // project has a project folder, what Git ignores stays private there as well.
  ipcMain.handle('openpe:withheld-project-files', async (event, fileId, names) => {
    authorize(event);
    const file = grants.location(fileId);
    // A damaged index counts as no folder here too, as it does for the conversation.
    if (!file || !(await index.get(file).catch(() => null))) return [];
    if (!Array.isArray(names) || names.length > maxEntries || !names.every(boardName))
      throw new Error('Invalid project file request.');
    const id = Symbol('board');
    const control = new AbortController();
    running.set(id, { control });
    try {
      const options = { signal: control.signal, hooksPath, git };
      const { withheld } = await queryFolder({ kind: 'board', names }, path.dirname(file), options);
      authorize(event);
      if (grants.location(fileId) !== file)
        throw new Error('The project location changed. Refresh project files.');
      return withheld;
    } finally {
      running.delete(id);
    }
  });
  ipcMain.handle('openpe:cancel-project-folder-query', (event, requestId) => {
    authorize(event);
    running.get(requestId)?.control.abort(new Error('The project folder request was cancelled.'));
  });

  const located = (fileId) => {
    try {
      return grants.location(fileId);
    } catch {
      return null;
    }
  };
  return {
    /** Keep the folder through Save as and rename. A failure cannot undo the save. */
    async carry(fileId, save) {
      const from = located(fileId);
      const saved = await save();
      if (!saved) return saved;
      if (from)
        try {
          await index.follow(from, saved.path, Boolean(saved.renamedFrom));
        } catch {
          problems.set(
            recentKey(saved.path),
            'The project was saved, but its project folder was not kept. Choose it again.',
          );
        }
      if (saved.path !== from) changed();
      return saved;
    },
    clear() {
      for (const { control } of running.values())
        control.abort(new Error('The originating window closed.'));
    },
  };
}

module.exports = { ProjectFolders, folderQuery, queryFolder, registerProjectFolder };
