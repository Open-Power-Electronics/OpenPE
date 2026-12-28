const fs = require('node:fs/promises');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');
const { readProjectDigest } = require('./native-project.cjs');
const { recentKey } = require('./recent-projects.cjs');

const defaultLimits = {
  projects: 64,
  projectBytes: 32 * 1024 * 1024,
  totalBytes: 256 * 1024 * 1024,
};
const keptName = /^([0-9a-f]{64})(?:\.[0-9a-f-]{36})?\.json$/;
const unreadable =
  'Some earlier conversations of this project could not be read. Their file was kept. Reopen the project to try again.';
const changedFiles =
  'The project files changed on disk. This version has your unsaved changes. Open the project from Recent to see the new files.';
const unopenedFiles =
  'This is the version from your last session. The project files on disk could not be opened.';
const allowMissing = (error) => {
  if (error.code !== 'ENOENT') throw error;
};
// The generated validator is shared with workspace recovery.
const format = () => import('../server/generated/workspace-format.mjs');

function identity(key) {
  const match = typeof key === 'string' && /^recent:([0-9a-f]{64})$/.exec(key);
  if (!match) throw new Error('Unknown project identity.');
  return match[1];
}

// Conversations of closed projects, one file for each project identity. Workspace
// recovery holds those of open projects. A project moves between the two by writing
// the new place first, so an interruption can leave two copies but never none.
class ProjectConversations {
  constructor(dataDir, atomicWrite, { isOpen = () => false, limits = defaultLimits } = {}) {
    this.directory = path.join(dataDir, 'project-conversations-v1');
    this.atomicWrite = atomicWrite;
    this.isOpen = isOpen;
    this.limits = limits;
    this.queue = Promise.resolve();
    // Files whose content an open project has as well, with the file grant of that project.
    // Any other file can be the only copy. Closing never replaces it, only the limits remove it.
    this.holders = new Map();
  }

  ordered(action) {
    const result = this.queue.then(action);
    this.queue = result.catch(() => {});
    return result;
  }

  async check() {
    const info = await fs.lstat(this.directory);
    if (!info.isDirectory() || info.isSymbolicLink())
      throw new Error('Stored conversations require an unlinked folder.');
  }

  /** Oldest first, for one identity or for all of them. */
  async files(id) {
    let names;
    try {
      await this.check();
      names = await fs.readdir(this.directory);
    } catch (error) {
      allowMissing(error);
      return [];
    }
    const files = [];
    for (const name of names) {
      const match = keptName.exec(name);
      if (!match || (id && match[1] !== id)) continue;
      const file = path.join(this.directory, name);
      const info = await fs.lstat(file).catch(allowMissing);
      if (info) files.push({ file, info });
    }
    // Older stores can have ties. Read the original before additional copies,
    // and never let directory enumeration decide which session becomes active.
    return files.sort(
      (a, b) =>
        a.info.mtimeMs - b.info.mtimeMs ||
        a.file.length - b.file.length ||
        (a.file < b.file ? -1 : a.file > b.file ? 1 : 0),
    );
  }

  async read({ file, info }) {
    if (!info.isFile() || info.size > this.limits.projectBytes)
      throw new Error('Invalid conversation file.');
    const { restoreKeptConversations } = await format();
    return restoreKeptConversations(JSON.parse(await fs.readFile(file, 'utf8')));
  }

  open(key, holder) {
    const id = identity(key);
    return this.ordered(async () => {
      const conversations = [];
      let warning;
      try {
        for (const entry of await this.files(id)) {
          const current = this.holders.get(entry.file);
          if (current !== undefined && current !== holder && this.isOpen(current)) continue;
          try {
            conversations.push(await this.read(entry));
            this.holders.set(entry.file, holder);
          } catch {
            warning = unreadable;
          }
        }
      } catch {
        warning = unreadable;
      }
      return { conversations, ...(warning && { warning }) };
    });
  }

  keep(key, holder, content) {
    const id = identity(key);
    return this.ordered(async () => {
      if (content !== null) await this.validate(content);
      const held = [...this.holders].flatMap(([file, value]) => (value === holder ? [file] : []));
      let target;
      await this.stored(async () => {
        if (content !== null) {
          await fs.mkdir(this.directory).catch((error) => {
            if (error.code !== 'EEXIST') throw error;
          });
          await this.check();
          const first = path.join(this.directory, `${id}.json`);
          target = held.find((file) => path.basename(file).startsWith(id)) ?? first;
          // This project never had what is stored there. Both are read when it opens next.
          if (!held.includes(target) && (await fs.lstat(target).catch(allowMissing)))
            target = path.join(this.directory, `${id}.${randomUUID()}.json`);
          // Include the previous target on rewrites. The queue serializes this
          // comparison and publication even when NTFS returns the same time.
          const latest = (await this.files(id)).filter(({ info }) => info.isFile()).at(-1);
          await this.atomicWrite(
            target,
            content,
            () => this.check(),
            latest ? { afterMtimeMs: latest.info.mtimeMs } : undefined,
          );
          this.holders.set(target, holder);
          // Recovery drops the project next. Its conversations must be on disk by then.
          const handle = await fs.open(target, 'r+');
          try {
            await handle.sync();
          } finally {
            await handle.close();
          }
        }
        // The rest is in the new copy, or was deleted while the project was open.
        for (const file of held) if (file !== target) await this.retire(file);
      });
      // This copy is safe. Projects left over the limits are trimmed with the next one.
      if (target) await this.trim(target).catch(() => {});
    });
  }

  async validate(content) {
    const { projectBytes } = this.limits;
    if (content.length > projectBytes || Buffer.byteLength(content, 'utf8') > projectBytes)
      throw new Error(
        `This project's conversations exceed ${projectBytes / 1024 / 1024} MB. Delete one you no longer need, then try again.`,
      );
    const { restoreKeptConversations } = await format();
    try {
      restoreKeptConversations(JSON.parse(content));
    } catch (error) {
      throw new Error(
        "One of this project's conversations has invalid content. Delete it, then try again.",
        { cause: error },
      );
    }
  }

  async stored(action) {
    try {
      await action();
    } catch (error) {
      throw new Error(
        `Could not store this project's conversations${error.code ? ` (${error.code})` : ''}. Check disk space and the OpenPE data folder, then try again.`,
        { cause: error },
      );
    }
  }

  async retire(file) {
    await fs.unlink(file).catch(allowMissing);
    this.holders.delete(file);
  }

  // Workspace recovery now has these open projects, so their stored copies can go.
  // One that cannot be deleted yet is tried again after the next recovery write.
  settle(holders) {
    return this.ordered(async () => {
      for (const [file, holder] of this.holders)
        if (holders.includes(holder)) await this.retire(file).catch(() => {});
    });
  }

  // Projects closed longest ago make room for the current one.
  async trim(current) {
    const files = await this.files();
    let count = files.length;
    let bytes = files.reduce((total, { info }) => total + info.size, 0);
    for (const { file, info } of files) {
      if (count <= this.limits.projects && bytes <= this.limits.totalBytes) return;
      const holder = this.holders.get(file);
      if (file === current || (holder !== undefined && this.isOpen(holder))) continue;
      await this.retire(file);
      count--;
      bytes -= info.size;
    }
  }
}

function registerProjectConversations({
  ipcMain,
  authorize,
  generation,
  dataDir,
  atomicWrite,
  grants,
  recentProjects,
  examplesRoot,
  openChanged,
  limits,
}) {
  const isOpen = (fileId) => {
    try {
      grants.get(fileId);
      return true;
    } catch {
      return false;
    }
  };
  const conversations = new ProjectConversations(dataDir, atomicWrite, { isOpen, limits });

  // An installation or update can move the bundled examples. Their place inside the
  // example folder stays the same, so it identifies them instead of the full path.
  function projectKey(file) {
    const place = path.relative(examplesRoot, file);
    if (!place || place === '..' || place.startsWith(`..${path.sep}`) || path.isAbsolute(place))
      return recentKey(file);
    const name = place.split(path.sep).join('/');
    return `recent:${createHash('sha256')
      .update(`openpe-example-file-v1:${process.platform === 'win32' ? name.toLowerCase() : name}`)
      .digest('hex')}`;
  }

  // The saved file of a project, unless it is gone or Recent no longer lists it.
  async function locate(key) {
    try {
      const { entries } = await recentProjects.list();
      const file = entries.find((entry) => projectKey(entry.description) === key)?.description;
      return file && (await fs.lstat(file)) ? file : null;
    } catch {
      return null;
    }
  }

  const checkHolder = (holder) => {
    if (typeof holder !== 'string' || !holder || holder.length > 80)
      throw new Error('Invalid file access grant.');
  };

  // A recovered project finds its files again while they are as it left them. Changed files
  // take the place of a project without unsaved edits. In any other case the project opens
  // as it was recovered, without a location.
  ipcMain.handle('openpe:recover-file', async (event, key, savedDigest, unsaved) => {
    authorize(event);
    identity(key);
    const origin = generation();
    const checkOrigin = () => {
      authorize(event);
      if (origin !== generation()) throw new Error('The window changed. Reopen the project.');
    };
    let warning;
    const file = savedDigest && (await locate(key));
    if (file)
      try {
        // A second recovered copy may name a file we already hold exclusively on Windows.
        const owner = grants.findOpen(file);
        const locks = owner && grants.locks(owner);
        const changed = (await readProjectDigest(file, locks)) !== savedDigest;
        checkOrigin();
        if (changed && !unsaved) return await openChanged(file, checkOrigin);
        // The folder can be read again. Saving still asks for a destination.
        if (!changed && !grants.findOpen(file))
          return { fileId: grants.createImport(file, savedDigest) };
        if (changed) warning = changedFiles;
      } catch (error) {
        warning = `${unopenedFiles} ${error.message}`;
      }
    checkOrigin();
    return { fileId: grants.create(), warning };
  });
  ipcMain.handle('openpe:open-conversations', (event, key, fileId) => {
    authorize(event);
    identity(key);
    checkHolder(fileId);
    // A recovered project without its location keeps what it has. Conversations stored since
    // then belong to the project that opens from disk.
    if (!grants.location(fileId)) return { conversations: [] };
    return conversations.open(key, fileId);
  });
  ipcMain.handle('openpe:keep-conversations', (event, key, fileId, content) => {
    authorize(event);
    checkHolder(fileId);
    if (content !== null && typeof content !== 'string')
      throw new Error('Conversations must be encoded JSON.');
    return conversations.keep(key, fileId, content);
  });
  ipcMain.handle('openpe:settle-conversations', (event, fileIds) => {
    authorize(event);
    if (!Array.isArray(fileIds) || fileIds.length > 12) throw new Error('Invalid open projects.');
    fileIds.forEach(checkHolder);
    return conversations.settle(fileIds);
  });
  return { projectKey };
}

module.exports = { ProjectConversations, registerProjectConversations };
