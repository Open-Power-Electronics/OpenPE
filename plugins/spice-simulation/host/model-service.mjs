import { randomBytes } from 'node:crypto';
import { controllerModelSources } from '../../../server/generated/reference-model-format.mjs';
import { simulationModelDefinitions } from '../../../server/generated/simulation-model-format.mjs';
import { verifyProjectModelBytes } from '../../../server/project/model-files.mjs';
import { downloadTiModelArchive } from '../../../server/ti-models.mjs';
import sources from '../resources/model-sources.json' with { type: 'json' };
import { archiveLimit, EncryptedModelError, inspectModelPackage } from './model-import.mjs';
import { createModelLibrary } from './model-library.mjs';
import { spiceModelDeclarations } from './spice-model-declarations.cjs';
import {
  fetchVendorPackage,
  manufacturerPage,
  modelPartNumber,
  searchModelPackages,
} from './vendor-models.mjs';

const downloadRoute = (source) => `/api/simulation/${source}-model`;
export const modelRequestPaths = sources.flatMap(({ value }) => [
  downloadRoute(value),
  downloadRoute(value) + '-search',
]);
const isGrant = (fileId) =>
  typeof fileId === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(fileId);
const isArchive = (value) => typeof value === 'string' && /^[A-Z0-9]{6,16}$/.test(value);
const encryptionKey = (choice) => choice.url ?? choice.archive;

export function registerModelService(app, { dataDir, fetcher, modelFiles, modelStore, plugins }) {
  const library = createModelLibrary(dataDir);
  const requests = new Map();
  const searches = new Map();
  const encrypted = new Set();
  const enabled = () => plugins?.require('spice-simulation@openpe');
  function cancel() {
    for (const { control } of requests.values()) control.abort();
    searches.clear();
  }

  function currentChoice(fileId, location, source, archive) {
    const search = searches.get(fileId);
    const choice = search?.models.find((model) => model.archive === archive);
    if (
      !choice ||
      search.source !== source ||
      search.location !== location ||
      search.expires <= Date.now()
    )
      throw new Error('Search again and select a package from the current results.');
    return choice;
  }

  async function search(fileId, source, partNumber, { signal, location, check }) {
    searches.delete(fileId);
    const results = await searchModelPackages(source, partNumber, fetcher, signal);
    const models = results.map((item) => ({
      ...item,
      archive: item.archive ?? randomBytes(8).toString('hex').toUpperCase(),
      encryption:
        !item.modelId && encrypted.has(encryptionKey(item))
          ? 'encrypted'
          : (item.encryption ?? 'unknown'),
    }));
    await check();
    searches.set(fileId, { source, partNumber, location, models, expires: Date.now() + 600000 });
    if (searches.size > 12) searches.delete(searches.keys().next().value);
    return { partNumber, models: models.map(({ url, ...metadata }) => metadata) };
  }

  async function download(fileId, source, archive, { signal, location, check }) {
    const choice = currentChoice(fileId, location, source, archive);
    if (choice.website) throw new Error('Review the download on the manufacturer site.');
    if (
      choice.encryption === 'encrypted' ||
      (!choice.modelId && encrypted.has(encryptionKey(choice)))
    )
      throw new EncryptedModelError(source);
    if (source === 'ti' && choice.modelId) {
      const pinned = controllerModelSources.find((model) => model.id === choice.modelId);
      const model = simulationModelDefinitions.find((entry) => entry.id === pinned.id);
      const bytes = (await modelFiles.read(fileId, model)) ?? (await modelStore(model.id, signal));
      signal.throwIfAborted();
      const { models, issues } = spiceModelDeclarations(verifyProjectModelBytes(model, bytes));
      const declaration = models.find(({ name }) => name === pinned.subcircuit);
      if (!declaration) throw new Error('The verified TI model declaration is unavailable.');
      return library.add(
        [{ path: model.file, bytes, models: [declaration], issues }],
        signal,
        check,
      );
    }
    const deadline = AbortSignal.any([
      signal,
      AbortSignal.timeout(source === 'coilcraft' ? 60000 : 30000),
    ]);
    try {
      const bytes =
        source === 'ti'
          ? await downloadTiModelArchive(archive, deadline, fetcher, archiveLimit)
          : await fetchVendorPackage(source, choice, fetcher, deadline);
      const files = await inspectModelPackage(
        source,
        choice.filename ?? `${archive}.zip`,
        bytes,
        deadline,
      );
      return await library.add(files, deadline, check);
    } catch (error) {
      if (error instanceof EncryptedModelError) {
        choice.encryption = 'encrypted';
        encrypted.add(encryptionKey(choice));
        if (encrypted.size > 64) encrypted.delete(encrypted.values().next().value);
      }
      if (!signal.aborted && deadline.aborted)
        throw new Error('SPICE model download timed out. Try again.');
      throw error;
    }
  }

  async function run(fileId, authorize, operation, response, key = fileId) {
    if (!isGrant(fileId) || !modelStore || !modelFiles?.location)
      throw new Error('Open a desktop project to use the SPICE model library.');
    if (requests.has(key)) throw new Error('Wait for the current SPICE model request to finish.');
    const location = modelFiles.location(fileId);
    const control = new AbortController();
    const { signal } = control;
    requests.set(key, { fileId, control });
    response?.on('close', () => control.abort());
    if (response?.destroyed) control.abort();
    async function check() {
      signal.throwIfAborted();
      await enabled();
      signal.throwIfAborted();
      authorize?.();
      if (modelFiles.location(fileId) !== location)
        throw new Error('The project location changed. Choose the model again.');
    }
    try {
      await check();
      const result = await operation({ signal, location, check });
      await check();
      return result;
    } catch (error) {
      if (signal.aborted)
        throw new Error('SPICE model request cancelled.', { cause: signal.reason });
      if (error?.path || error?.dest || error?.syscall)
        throw new Error('The local SPICE library is unavailable. Check storage and file access.');
      throw error;
    } finally {
      requests.delete(key);
    }
  }

  function route(source, field, operation) {
    return async (req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      try {
        await enabled();
      } catch (error) {
        return res.status(403).json({ error: error.message });
      }
      const { fileId, [field]: input } = req.body ?? {};
      const value =
        field === 'partNumber' ? modelPartNumber(source, input) : isArchive(input) && input;
      if (
        value === null ||
        value === false ||
        !isGrant(fileId) ||
        Object.keys(req.body).length !== 2 ||
        Object.keys(req.query).length
      )
        return res
          .status(400)
          .json({ error: 'Enter a valid product number or choose a model package.' });
      if (!modelStore || !modelFiles?.location)
        return res.status(403).json({ error: 'Use the desktop app to download SPICE models.' });
      if (requests.has(fileId))
        return res
          .status(409)
          .json({ error: 'Wait for the current SPICE model request to finish.' });
      try {
        const result = await run(
          fileId,
          null,
          (context) => operation(fileId, source, value, context),
          res,
        );
        if (!res.destroyed) res.json(result);
      } catch (error) {
        if (!res.destroyed)
          res.status(error.cause?.name === 'AbortError' ? 409 : 422).json({
            error: error.message,
            ...(error instanceof EncryptedModelError ? { code: error.code } : {}),
          });
      }
    };
  }
  for (const { value } of sources) {
    app.post(downloadRoute(value) + '-search', route(value, 'partNumber', search));
    app.post(downloadRoute(value), route(value, 'archive', download));
  }

  // Native actions are reached only through main-frame-authorized IPC.
  return {
    cancel,
    release(id) {
      searches.delete(id);
      for (const { fileId, control } of requests.values()) if (fileId === id) control.abort();
    },
    // Read-only dialog mounts can overlap, including a reopen during cancellation.
    list: (fileId, authorize) => run(fileId, authorize, library.list, undefined, Symbol()),
    openPage: (fileId, input, authorize, open) =>
      run(fileId, authorize, ({ location }) => {
        const { source, partNumber, archive } = input ?? {};
        if (
          !input ||
          typeof input !== 'object' ||
          Array.isArray(input) ||
          !Object.hasOwn(input, 'source') ||
          !Object.hasOwn(input, 'partNumber') ||
          Object.keys(input).length !== (archive === undefined ? 2 : 3) ||
          (archive !== undefined && (!Object.hasOwn(input, 'archive') || !isArchive(archive)))
        )
          throw new Error('Choose a manufacturer or model package.');
        const page = manufacturerPage(source, partNumber);
        if (archive === undefined) return open(page);
        const choice = currentChoice(fileId, location, source, archive);
        if (!choice.website || searches.get(fileId).partNumber !== partNumber)
          throw new Error('Choose a model on the manufacturer site.');
        return open(choice.url);
      }),
    prepareFile: (fileId, authorize, filename, bytes) =>
      run(fileId, authorize, ({ signal, check }) =>
        library.prepareFile(filename, bytes, signal, check),
      ),
    importPackage: (fileId, authorize, pick) =>
      run(fileId, authorize, async ({ signal, check }) => {
        const selected = await pick(check);
        if (!selected) return null;
        await check();
        const files = await inspectModelPackage('local', selected.filename, selected.bytes, signal);
        return library.add(files, signal, check);
      }),
  };
}
