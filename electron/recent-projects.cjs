const fs = require('node:fs/promises');
const path = require('node:path');
const { createHash } = require('node:crypto');

const limit = 32;
const normalize = (file) =>
  process.platform === 'win32' ? path.resolve(file).toLowerCase() : path.resolve(file);
const validFile = (file) =>
  typeof file === 'string' &&
  file.length <= 4096 &&
  !/[\x00-\x1f]/.test(file) &&
  path.isAbsolute(file) &&
  /\.kicad_(?:pro|sch|pcb)$/i.test(file);
const key = (file) => `recent:${createHash('sha256').update(normalize(file)).digest('hex')}`;

// Paths come only from successful native opens/saves, never renderer arguments.
// This private index stores no grants, document contents or workspace recovery.
class RecentProjects {
  constructor(dataDir, atomicWrite, defaults = []) {
    this.directory = dataDir;
    this.file = path.join(dataDir, 'recent-projects.json');
    this.pinsFile = path.join(dataDir, 'recent-pins.json');
    this.defaults = defaults;
    this.atomicWrite = atomicWrite;
    this.queue = Promise.resolve();
    this.warning = '';
  }

  ordered(action) {
    const result = this.queue.then(action);
    this.queue = result.catch(() => {});
    return result;
  }

  async check(file = this.file) {
    const directory = await fs.lstat(this.directory);
    // The data directory may live under an ancestor symlink. A link at the directory itself is rejected.
    if (!directory.isDirectory() || directory.isSymbolicLink())
      throw new Error('Recent projects require an unlinked application data directory.');
    try {
      const info = await fs.lstat(file);
      if (!info.isFile() || info.isSymbolicLink() || info.size > 1024 * 1024)
        throw new Error('Invalid recent projects file.');
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }

  async read() {
    await this.check();
    let content;
    try {
      content = await fs.readFile(this.file, 'utf8');
    } catch (error) {
      if (error.code === 'ENOENT') return null;
      throw error;
    }
    const data = JSON.parse(content);
    if (
      !data ||
      Object.keys(data).sort().join(',') !== 'files,version' ||
      data.version !== 1 ||
      !Array.isArray(data.files) ||
      data.files.length > limit ||
      !data.files.every(validFile) ||
      new Set(data.files.map(normalize)).size !== data.files.length
    )
      throw new Error('Invalid recent projects file.');
    return data.files;
  }

  async readPins() {
    await this.check(this.pinsFile);
    let content;
    try {
      content = await fs.readFile(this.pinsFile, 'utf8');
    } catch (error) {
      if (error.code === 'ENOENT') return { version: 1, files: [], defaultPinned: false };
      throw error;
    }
    const data = JSON.parse(content);
    if (
      !data ||
      Object.keys(data).sort().join(',') !== 'defaultPinned,files,version' ||
      data.version !== 1 ||
      typeof data.defaultPinned !== 'boolean' ||
      !Array.isArray(data.files) ||
      data.files.length + Number(data.defaultPinned) > limit ||
      !data.files.every(validFile) ||
      new Set(data.files.map(normalize)).size !== data.files.length ||
      (data.defaultPinned && data.files.some((file) => this.defaultFor(file)))
    )
      throw new Error('Invalid recent pins file.');
    return data;
  }

  defaultFor(file) {
    return this.defaults.find((item) => normalize(item.file) === normalize(file));
  }

  // The boolean selects the bundled group. After individual changes, the
  // same native pin index describes the user's exact selection.
  defaultPins(pins) {
    if (pins.defaultPinned) return this.defaults.slice(0, limit - pins.files.length);
    return this.defaults.filter((item) =>
      pins.files.some((file) => normalize(file) === normalize(item.file)),
    );
  }

  entries(files, pins) {
    const defaults = this.defaultPins(pins);
    const pinned = pins.files.filter((file) => !this.defaultFor(file));
    const selected = new Set([...defaults.map((item) => item.file), ...pinned].map(normalize));
    const ordinary = (files ?? []).filter((file) => !selected.has(normalize(file)));
    return [
      ...defaults.map((item) => ({
        id: item.id,
        title: item.title,
        description: item.file,
        pinned: true,
      })),
      ...[...pinned, ...ordinary].map((file) => ({
        id: key(file),
        title: path.basename(file),
        description: file,
        pinned: selected.has(normalize(file)),
      })),
    ].slice(0, limit);
  }

  updatedHistory(files, pins, file) {
    const candidates = [
      path.resolve(file),
      ...files.filter((item) => normalize(item) !== normalize(file)),
    ];
    let remaining = limit - pins.files.length;
    return candidates.filter(
      (item) =>
        pins.files.some((pinned) => normalize(pinned) === normalize(item)) || remaining-- > 0,
    );
  }

  setPinned(id, pinned) {
    return this.ordered(async () => {
      if (typeof pinned !== 'boolean') throw new Error('Invalid Recent pin state.');
      const files = await this.read();
      const pins = await this.readPins();
      const shortcut = this.defaults.find((item) => id === 'default:' + item.id);
      const entry = this.entries(files, pins).find((entry) => entry.id === id);
      if (!shortcut && (!entry || !id.startsWith('recent:')))
        throw new Error('The recent project is no longer listed. Refresh Recent.');
      const file = shortcut?.file ?? entry.description;
      const bundled = this.defaultFor(file);
      if (bundled && pins.defaultPinned) {
        pins.files.push(...this.defaultPins(pins).map((item) => item.file));
        pins.defaultPinned = false;
      }
      pins.files = pins.files.filter((item) => normalize(item) !== normalize(file));
      if (pinned) pins.files.push(file);
      else if (!bundled && entry.pinned) {
        const next = this.updatedHistory(files ?? [], pins, file);
        await this.atomicWrite(this.file, JSON.stringify({ version: 1, files: next }), () =>
          this.check(),
        );
      }
      if (pins.files.length + (pins.defaultPinned ? this.defaults.length : 0) > limit)
        throw new Error('Recent supports at most 32 pinned projects.');
      await this.atomicWrite(this.pinsFile, JSON.stringify(pins), () => this.check(this.pinsFile));
      this.warning = '';
    });
  }

  // A history failure must not turn a completed native open/save into a failure.
  remember(file, renamedFrom) {
    return this.ordered(async () => {
      try {
        if (!validFile(file)) throw new Error('Invalid recent project location.');
        let files = (await this.read()) ?? [];
        const pins = await this.readPins();
        if (renamedFrom) {
          const previous = normalize(renamedFrom);
          files = files.filter((item) => normalize(item) !== previous);
          if (pins.files.some((item) => normalize(item) === previous)) {
            pins.files = pins.files
              .filter((item) => normalize(item) !== normalize(file))
              .map((item) => normalize(item) === previous ? file : item);
            await this.atomicWrite(this.pinsFile, JSON.stringify(pins), () => this.check(this.pinsFile));
          }
        }
        const next = this.updatedHistory(files, pins, file);
        await this.atomicWrite(this.file, JSON.stringify({ version: 1, files: next }), () =>
          this.check(),
        );
        this.warning = '';
      } catch (error) {
        this.warning = `Could not update Recent: ${error.message}`;
      }
    });
  }

  list() {
    return this.ordered(async () => {
      const files = await this.read();
      const pins = await this.readPins();
      return {
        initialized: files !== null,
        entries: this.entries(files, pins),
        warnings: this.warning ? [this.warning] : [],
      };
    });
  }

  remove(id) {
    return this.ordered(async () => {
      const files = await this.read();
      const pins = await this.readPins();
      if (
        this.defaultPins(pins).some((item) => id === 'default:' + item.id) ||
        this.entries(files, pins).some((entry) => entry.id === id && entry.pinned)
      )
        throw new Error('Unpin the project before removing it from Recent.');
      if (typeof id !== 'string' || !files?.some((file) => key(file) === id)) {
        throw new Error('The recent project is no longer listed. Refresh Recent.');
      }
      const next = (files ?? []).filter((file) => key(file) !== id);
      await this.atomicWrite(this.file, JSON.stringify({ version: 1, files: next }), () =>
        this.check(),
      );
      this.warning = '';
    });
  }

  resolve(id) {
    return this.ordered(async () => {
      if (typeof id !== 'string' || !/^recent:[a-f0-9]{64}$/.test(id))
        throw new Error('Unknown recent project.');
      const entry = this.entries(await this.read(), await this.readPins()).find(
        (item) => item.id === id,
      );
      if (!entry) throw new Error('The recent project is no longer listed. Refresh Recent.');
      return entry.description;
    });
  }
}

module.exports = { RecentProjects, recentKey: key };
