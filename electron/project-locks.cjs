const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { canonicalGrantPath } = require('../server/host-path.cjs');

const designFile = (name) => /\.(?:kicad_(?:pro|sch|pcb)|fcstd)$/i.test(name);
const markerName = (file) => path.join(path.dirname(file), '~' + path.basename(file) + '.lck');
const changed = (file) =>
  new Error(`"${path.basename(file)}" changed on disk. Reopen the project or use Save as.`);
const busy = (file) =>
  new Error(`"${path.basename(file)}" is in use. Close it in the other editor and try again.`);

// libuv's UV_FS_O_EXLOCK is not exported by node:fs. On Windows it opens
// with dwShareMode = 0, including no deletion or replacement by another app.
// Darwin O_EXLOCK is advisory. Never block the main process on a held lock.
// https://docs.libuv.org/en/v1.x/fs.html#c.UV_FS_O_EXLOCK
const readFlags =
  fs.constants.O_RDONLY |
  (process.platform === 'win32' ? 0 : fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
const exclusiveFlags =
  readFlags |
  (process.platform === 'win32' ? 0x10000000 : process.platform === 'darwin' ? 0x20 : 0);

function sameFile(a, b) {
  return (
    !!a &&
    !!b &&
    b.isFile() &&
    !b.isSymbolicLink() &&
    a.dev === b.dev &&
    a.ino === b.ino &&
    a.size === b.size &&
    a.mtimeMs === b.mtimeMs &&
    a.ctimeMs === b.ctimeMs
  );
}

function parentOf(file) {
  const parent = path.dirname(file);
  const info = fs.lstatSync(parent, { throwIfNoEntry: false });
  if (!info) return;
  if (!info.isDirectory() || info.isSymbolicLink()) throw changed(file);
  return { dev: info.dev, ino: info.ino };
}

function sameParent(file, expected) {
  const parent = parentOf(file);
  return parent && parent.dev === expected.dev && parent.ino === expected.ino;
}

function checkFile(file, before, now) {
  if (!sameFile(before, now)) throw changed(file);
}

function readAt(fd, size) {
  const data = Buffer.alloc(size);
  let offset = 0;
  while (offset < size) {
    const n = fs.readSync(fd, data, offset, size - offset, offset);
    if (!n) throw new Error('The project file changed while being read.');
    offset += n;
  }
  return data;
}

function openVerified(file, info, flags = exclusiveFlags) {
  let fd;
  try {
    fd = fs.openSync(file, flags);
    checkFile(file, info, fs.fstatSync(fd));
    return fd;
  } catch (error) {
    if (fd !== undefined) fs.closeSync(fd);
    if (['EBUSY', 'EAGAIN', 'EWOULDBLOCK'].includes(error.code)) throw busy(file);
    throw error;
  }
}

// KiCad reads ~<filename>.lck before reading the design. Keep the marker
// readable so it can name the owner, even on a mandatory-locking volume.
// A token and file identity protect a replacement by another editor.
function makeMarker(file) {
  const name = markerName(file);
  const bytes = Buffer.from(
    JSON.stringify({
      username: 'OpenPE',
      hostname: os.hostname(),
      openpe: randomUUID(),
    }),
  );
  let fd;
  try {
    fd = fs.openSync(name, 'wx', 0o600);
  } catch (error) {
    if (error.code === 'EEXIST' || fs.lstatSync(name, { throwIfNoEntry: false })) throw busy(file);
    // Installed examples can live on a read-only volume.
    if (['EROFS', 'EACCES', 'EPERM'].includes(error.code)) return null;
    throw error;
  }
  try {
    fs.writeFileSync(fd, bytes);
    return { name, bytes, info: fs.fstatSync(fd) };
  } catch (error) {
    const current = fs.lstatSync(name, { throwIfNoEntry: false });
    if (sameFile(fs.fstatSync(fd), current)) fs.unlinkSync(name);
    throw error;
  } finally {
    fs.closeSync(fd);
  }
}

function ownsMarker({ name, info, bytes }) {
  if (!sameFile(info, fs.lstatSync(name, { throwIfNoEntry: false }))) return false;
  const fd = fs.openSync(name, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0));
  try {
    return (
      sameFile(info, fs.fstatSync(fd)) &&
      readAt(fd, bytes.length).equals(bytes) &&
      sameFile(info, fs.lstatSync(name, { throwIfNoEntry: false }))
    );
  } finally {
    fs.closeSync(fd);
  }
}

// One set per live desktop grant. During Save as keep both sets until
// publication succeeds. A cancelled operation drops only new reservations.
class ProjectLocks {
  #exclusive;
  #entries = new Map();
  #published = new Set();
  #original;
  #cancelPending = false;
  #closed = false;

  constructor(exclusive = true) {
    this.#exclusive = exclusive;
  }

  begin() {
    if (this.#closed) throw new Error('This project is closed.');
    // A scanner may have held a destination marker during a failed Save as.
    // Finish that cleanup before reserving a new set, without joining a live Save.
    if (this.#cancelPending) this.cancel();
    if (this.#original) throw new Error('A project file operation is already in progress.');
    this.#original = new Set(this.#entries.keys());
  }

  claim(file, info) {
    if (!designFile(file)) return;
    if (!this.#original || this.#closed) throw new Error('This project is no longer open.');
    const key = canonicalGrantPath(file);
    const held = this.#entries.get(key);
    if (held) {
      this.#verify(held, info);
      return;
    }
    const record = { file, info };
    try {
      this.#verify(record, info);
      this.#entries.set(key, record);
    } catch (error) {
      if (record.fd !== undefined) fs.closeSync(record.fd);
      throw error;
    }
  }

  #verify(record, info) {
    if (record.parent && !sameParent(record.file, record.parent)) throw changed(record.file);
    // A new child sheet may need a directory that Save has not created yet.
    record.parent ??= parentOf(record.file);
    if (record.info || info) checkFile(record.file, record.info, info);
    // Development still tracks file identity and ownership through Save and rollback.
    if (!this.#exclusive) return;
    if (info && record.fd === undefined) record.fd = openVerified(record.file, info);
    // KiCad's Open Anyway can replace the warning and then remove it on
    // exit. Recreate only a missing marker. 'wx' refuses a foreign one.
    if (
      record.parent &&
      !/\.fcstd$/i.test(record.file) &&
      (!record.marker || !ownsMarker(record.marker))
    )
      record.marker = makeMarker(record.file);
  }

  read(file, info, limit = info.size) {
    if (!designFile(file)) return;
    const key = canonicalGrantPath(file);
    if (this.#closed && !this.#published.has(key)) throw new Error('This project is closed.');
    const held = this.#entries.get(key);
    if (!held) return;
    checkFile(file, held.info, info);
    const fd = held.fd ?? openVerified(file, info, this.#exclusive ? exclusiveFlags : readFlags);
    if (this.#exclusive) held.fd = fd;
    try {
      const data = readAt(fd, Math.min(held.info.size, limit));
      checkFile(file, held.info, fs.fstatSync(fd));
      return data;
    } finally {
      if (!this.#exclusive) fs.closeSync(fd);
    }
  }

  // The completed temp file is ready. Only this synchronous rename/unlink
  // needs the destination handle closed. Keep all other handles and the
  // KiCad marker throughout, and immediately cover the resulting file.
  publish(file, temp, published) {
    const key = canonicalGrantPath(file);
    const held = this.#entries.get(key);
    if (!this.#original || !held || (this.#closed && !this.#published.has(key)))
      throw changed(file);
    this.#verify(held, fs.lstatSync(file, { throwIfNoEntry: false }));
    const incoming = temp && fs.lstatSync(temp);
    if (temp && (!incoming.isFile() || incoming.isSymbolicLink())) throw changed(file);
    if (held.fd !== undefined) fs.closeSync(held.fd);
    held.fd = undefined;
    try {
      if (temp) fs.renameSync(temp, file);
      else fs.unlinkSync(file);
      this.#published.add(key);
      published();
      const result = temp ? fs.lstatSync(file) : null;
      // Renaming may update ctime. The file identity and contents must
      // still match the completed temporary file.
      if (
        temp &&
        (incoming.dev !== result.dev ||
          incoming.ino !== result.ino ||
          incoming.size !== result.size ||
          incoming.mtimeMs !== result.mtimeMs)
      )
        throw changed(file);
      held.info = result;
    } finally {
      if (this.#exclusive && held.info) held.fd = openVerified(file, held.info);
    }
  }

  #retain(keep, revoking = false) {
    // Keep every handle until marker cleanup has succeeded. A failed
    // Close must leave the entire project available for a retry.
    const removed = [];
    for (const [key, record] of this.#entries) {
      if (keep?.has(key) || !record.marker) continue;
      try {
        if (!sameParent(record.file, record.parent) || !ownsMarker(record.marker)) continue;
        fs.unlinkSync(record.marker.name);
        removed.push(record);
      } catch (error) {
        // Main-document replacement cannot keep an earlier renderer's
        // access alive. Explicit project Close, by contrast, can retry.
        if (revoking) {
          console.warn('Could not clear a KiCad lock marker on revocation.', error.code);
          continue;
        }
        for (const prior of removed) prior.marker = makeMarker(prior.file);
        throw Object.assign(
          new Error(
            `Could not release the KiCad lock for "${path.basename(record.file)}". Try again.`,
          ),
          { code: error.code },
        );
      }
    }
    for (const [key, record] of this.#entries) {
      if (keep?.has(key)) continue;
      if (record.fd !== undefined) fs.closeSync(record.fd);
      this.#entries.delete(key);
    }
  }

  commit(files) {
    if (!this.#original || this.#closed) throw new Error('This project is no longer open.');
    const keep = new Set(files.map(canonicalGrantPath));
    for (const [key, record] of this.#entries) {
      if (!keep.has(key)) continue;
      const info = fs.lstatSync(record.file, { throwIfNoEntry: false });
      if (!info) throw changed(record.file);
      this.#verify(record, info);
    }
    this.#retain(keep);
    this.#published.clear();
    this.#original = undefined;
  }

  cancel() {
    if (!this.#original) return;
    this.#published.clear();
    if (this.#closed) return this.close(true);
    this.#cancelPending = true;
    this.#retain(this.#original);
    this.#cancelPending = false;
    this.#original = undefined;
  }

  close(revoking = false) {
    if (this.#published.size) {
      if (!revoking) throw new Error('Wait for the project to finish saving.');
      // Revoke the grant immediately. Only the in-flight host transaction
      // can still verify and undo its own published siblings. Its finally
      // block releases the handles even if restoration fails.
      this.#closed = true;
      return;
    }
    this.#retain(undefined, revoking);
    this.#original = undefined;
    this.#closed = true;
  }
}

module.exports = { ProjectLocks, designFile };
