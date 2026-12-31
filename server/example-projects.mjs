import path from 'node:path';
import { createHash } from 'node:crypto';
import { prepareExampleSnapshot } from './project-history.mjs';
import nativeProject from '../electron/native-project.cjs';
import homeManifest from '../resources/example-catalog/home-manifest.json' with { type: 'json' };
import { discoverExamples } from './example-discovery.mjs';
import { assertContainedPath, canonicalDirectory } from './host-path.cjs';

const { checkRecovered, readNativeProject } = nativeProject;
const catalog = [...homeManifest.examples, ...homeManifest.references];
export const defaultExampleId = (key) => {
  const hash = createHash('sha256').update(`openpe-example-v1:${key}`).digest('hex');
  return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-5${hash.slice(13, 16)}-a${hash.slice(17, 20)}-${hash.slice(20, 32)}`;
};

// Catalog keys resolve only original host-owned example folders. The directory
// grant exposes the same native and supporting files used by ordinary projects.
export class ExampleProjects {
  #available = 3;
  #waiting = [];

  constructor(examplesRoot, grants, history, resourceRoot) {
    if (typeof examplesRoot !== 'string' || !path.isAbsolute(examplesRoot))
      throw new Error('The original example root must be an absolute host directory.');
    this.root = path.resolve(examplesRoot);
    this.resourceRoot = resourceRoot;
    this.grants = grants;
    this.history = history;
    this.busy = new Map();
    this.catalog = new Map(
      catalog.map((entry) => [
        `example:${entry.id}`,
        {
          id: defaultExampleId(`example:${entry.id}`),
          filename: `${entry.file}.kicad_pro`,
          directory: entry.directory,
        },
      ]),
    );
    this.fixedCatalog = new Map(this.catalog);
  }

  list() {
    if (this.listing) return this.listing;
    this.listing = this.#discover().finally(() => {
      this.listing = undefined;
    });
    return this.listing;
  }

  async #discover() {
    const { projects, warnings } = await discoverExamples(this.root, nativeProject.nativeName);
    const next = new Map(this.fixedCatalog);
    const entries = projects.map((project) => {
      const fixed = catalog.find(
        (entry) =>
          project.directory === entry.directory && project.filename === `${entry.file}.kicad_pro`,
      );
      const key = fixed ? `example:${fixed.id}` : project.key;
      next.set(key, { ...project, id: defaultExampleId(key) });
      return {
        id: key.slice('example:'.length),
        title: fixed?.title ?? project.filename.replace(/\.kicad_(?:pro|sch|pcb)$/i, ''),
        description: fixed?.description ?? 'Native KiCad project',
        section: 'examples',
      };
    });
    this.catalog = next;
    return { entries, warnings };
  }

  openDefault(key, { generation, checkOrigin, onProgress, onSnapshot } = {}) {
    if (
      typeof key !== 'string' ||
      (!this.fixedCatalog.has(key) && !/^example:local-[a-f0-9]{64}$/.test(key))
    )
      throw new Error('Unknown default example.');
    const pending = this.busy.get(key);
    if (pending && pending.generation === generation) return pending.opening;
    // A replacement renderer must wait for the old grant and Git operation
    // to settle, then read the current files under its own authority.
    const start = () => this.#open(key, checkOrigin, onProgress, onSnapshot);
    const request = pending ? pending.opening.then(start, start) : start();
    const opening = request.finally(() => {
      if (this.busy.get(key)?.opening === opening) this.busy.delete(key);
    });
    this.busy.set(key, { generation, opening });
    return opening;
  }

  async resolvePreview(id) {
    if (typeof id !== 'string' || !/^local-[a-f0-9]{64}$/.test(id))
      throw new Error('Unknown example project.');
    const entry = this.catalog.get(`example:${id}`);
    if (!entry) throw new Error('The example is no longer listed. Refresh Example.');
    return this.#file(entry);
  }

  async #file(entry) {
    const root = this.root;
    const message = 'Examples require a regular, unlinked project file.';
    const directory = await canonicalDirectory(root, { message });
    return assertContainedPath(directory, path.join(root, entry.directory, entry.filename), {
      kind: 'file',
      message,
    });
  }

  async #open(key, checkOrigin, onProgress, onSnapshot) {
    // Only opaque local keys need discovery. A fixed project can open even
    // when an unrelated folder is missing or the discovery limit is exceeded.
    if (!this.fixedCatalog.has(key)) {
      checkOrigin?.();
      await this.list();
    }
    const entry = this.catalog.get(key);
    if (!entry) throw new Error('The example is unavailable. Refresh the examples directory.');
    // Bound concurrent opens during recovery and pass each slot directly to
    // the next request. No queued request holds a grant or a design lock.
    if (this.#available) this.#available--;
    else await new Promise((resume) => this.#waiting.push(resume));
    try {
      checkOrigin?.();
      const file = await this.#file(entry);
      checkOrigin?.();
      return await this.#openProject(entry, file, checkOrigin, onProgress, onSnapshot);
    } finally {
      const resume = this.#waiting.shift();
      if (resume) resume();
      else this.#available++;
    }
  }

  async #openProject(entry, file, checkOrigin, onProgress, onSnapshot) {
    const existingGrant = this.grants.find(file);
    // A recovered project can already show this example. Opening it again leads back there,
    // unless the example has changed since.
    if (!existingGrant && this.grants.findOpen(file)) {
      const bundle = await readNativeProject(file, this.resourceRoot, undefined, { onProgress });
      await checkRecovered(this.grants, bundle, checkOrigin);
      checkOrigin?.();
      const recovered = this.grants.findOpen(file);
      if (recovered)
        return {
          id: entry.id,
          source: prepareExampleSnapshot(bundle).source,
          fileId: recovered,
          filename: entry.filename,
        };
    }
    let fileId;
    try {
      fileId = this.grants.create(file);
      const bundle = await readNativeProject(
        file, this.resourceRoot, this.grants.locks(fileId), { onProgress },
      );
      checkOrigin?.();
      const snapshot = prepareExampleSnapshot(bundle);
      if (this.grants.get(fileId) !== file)
        throw new Error('The example location changed. Reopen the example.');
      nativeProject.acceptNativeProject(this.grants, fileId, bundle);
      this.grants.markLocalExample(fileId);
      // Only the validated snapshot can overlap history. The grant, project
      // key and permission to publish remain with the final open response.
      checkOrigin?.();
      onSnapshot?.(snapshot.source);
      let warning;
      try {
        await this.history.ensureExampleInitial(fileId, snapshot);
      } catch (error) {
        warning = `The example is open, but Git history is unavailable. ${error.message}`;
      }
      checkOrigin?.();
      if (this.grants.get(fileId) !== file)
        throw new Error('The example location changed. Reopen the example.');
      return { id: entry.id, source: snapshot.source, fileId, filename: entry.filename, warning };
    } catch (error) {
      if (fileId && !existingGrant) this.grants.release(fileId, true);
      throw error;
    }
  }
}
