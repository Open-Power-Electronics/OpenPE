import { parentPort, workerData } from 'node:worker_threads';
import { readdir, readFile, realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import {
  appendExampleFootprintModels,
  exampleFootprintDetail,
  exampleFootprintSearchCatalog,
} from '../example-footprints.mjs';
import { LibraryAssetUnavailable } from './asset-error.mjs';
import { checkedFiles, openLibraryPack } from './pack.mjs';
import { catalogPdfUrl } from './catalog-pdf-url.mjs';
import {
  parseLibrary,
  propertyValue,
  resolveSymbol,
  symbolPinCount,
  symbolUnits,
  parseSExpr,
  children,
  child,
  num,
  val,
  createProject,
  validateProject,
  createLibraryPart,
  libraryPackageQuery,
  matchesNativeFootprintPackage,
  footprintPadCount,
  searchLibrary,
} from '../generated/library-format.mjs';

function hasDatasheet(symbol) {
  const value = propertyValue(symbol, 'Datasheet').trim();
  return Boolean(catalogPdfUrl({ value }, 'kicad'));
}

const root = workerData.root;
let pack;
const catalogs = { symbols: [], footprints: [] };
let files = new Map();
const loadedTables = new Map();
const cache = new Map();
// Catalogs are immutable after indexing. Keep only the last ranked result per
// kind so scrolling pages does not rescan and sort the whole catalog.
const searches = new Map();
const libraryNames = new Map();
const symbolFacts = new Map();
const footprintFacts = new Map();
const activeScans = new Map();
let scanQueue = Promise.resolve();
const nativeReadBatch = 32;
let resolvedRoot;
async function readSafe(file, limit = 64_000_000) {
  if (pack) return pack.source(file.replaceAll('\\', '/'));
  const resolved = await realpath(path.join(root, file));
  resolvedRoot ??= await realpath(root);
  const relative = path.relative(resolvedRoot, resolved);
  if (relative.startsWith('..') || path.isAbsolute(relative))
    throw new Error('Library path escapes the bundled resource directory.');
  if ((await stat(resolved)).size > limit) throw new Error('Library file exceeds its size limit.');
  return readFile(resolved, 'utf8');
}
async function symbols(file, signal, requested) {
  if (cache.has(file)) return cache.get(file);
  let result;
  if (file.endsWith('.kicad_symdir')) {
    const names = pack
      ? pack.symbolFiles(file.replaceAll('\\', '/'), requested)
      : (await readdir(path.join(root, file)))
          .filter((name) => name.endsWith('.kicad_sym'))
          .map((name) => path.join(file, name));
    result = [];
    for (let offset = 0; offset < names.length; offset += nativeReadBatch) {
      signal?.throwIfAborted();
      const batch = await Promise.all(
        names
          .slice(offset, offset + nativeReadBatch)
          .map(async (name) => parseLibrary(await readSafe(name))),
      );
      for (const definitions of batch) result.push(...definitions);
    }
  } else result = parseLibrary(await readSafe(file));
  signal?.throwIfAborted();
  if (pack && file.endsWith('.kicad_symdir')) return result;
  if (cache.size >= 2) cache.delete(cache.keys().next().value);
  cache.set(file, result);
  return result;
}

async function nativeFootprint(file) {
  const footprint = parseSExpr(await readSafe(file, 8_000_000));
  if (footprint[0] !== 'footprint' || num(child(footprint, 'version')) > 20260206)
    throw new LibraryAssetUnavailable('Unsupported footprint version.');
  return footprint;
}

async function readFootprintFacts(id) {
  if (footprintFacts.has(id)) return footprintFacts.get(id);
  const file = files.get(`footprints:${id}`);
  let detail = await exampleFootprintDetail(id);
  if (!detail && file) {
    try {
      const footprint = await nativeFootprint(file);
      detail = {
        footprint,
        models: children(footprint, 'model').map((model) => ({ path: val(model) })),
      };
    } catch (error) {
      if (!(error instanceof LibraryAssetUnavailable)) throw error;
    }
  }
  const found = detail && appendExampleFootprintModels(id, detail);
  const facts = found && {
    count: footprintPadCount(found.footprint),
    hasModel: found.models.length > 0,
  };
  // Only catalog-backed entries are cached, including fixed bundled examples.
  if (file || found) footprintFacts.set(id, facts);
  return facts;
}

async function loadSymbolFacts(entries, signal, onProgress) {
  const groups = new Map();
  for (const entry of entries) {
    if (symbolFacts.has(entry.id)) continue;
    const file = files.get(`symbols:${entry.id}`);
    if (!file) continue;
    const group = groups.get(file);
    if (group) group.push(entry);
    else groups.set(file, [entry]);
  }
  let completed = 0;
  for (const [file, group] of groups) {
    signal.throwIfAborted();
    const loaded = await symbols(
      file,
      signal,
      group.map((entry) => entry.name),
    );
    const byName = new Map(loaded.map((symbol) => [val(symbol), symbol]));
    signal.throwIfAborted();
    for (const { id, name, library } of group) {
      let facts = null;
      try {
        const symbol = resolveSymbol(byName, name, library);
        facts = {
          count: symbolPinCount(symbol),
          footprint: propertyValue(symbol, 'Footprint').trim(),
          hasDatasheet: hasDatasheet(symbol),
        };
      } catch {
        // A definition that cannot be resolved has no verified count.
      }
      symbolFacts.set(id, facts);
    }
    completed += group.length;
    onProgress(completed);
  }
}

async function checkedFootprint(id) {
  try {
    const facts = await readFootprintFacts(id);
    if (facts) return facts.hasModel ? '2d-and-3d' : '2d';
    if (files.get(`footprints:${id}`) !== undefined) return 'unavailable';
  } catch {
    // An unreadable file stays unknown and can be retried on the next search.
  }
}

// Only small facts cross the worker boundary, even for large shared packages.
async function checkedSymbols(page, signal, report) {
  let completed = 0;
  const progress = () => report?.({ completed, total: page.length });
  if (page.length) progress();
  await loadSymbolFacts(page, signal, () => {});
  const packages = new Map();
  return Promise.all(
    page.map(async (entry) => {
      signal.throwIfAborted();
      const facts = symbolFacts.get(entry.id);
      const footprint = facts?.footprint ?? entry.footprint?.trim();
      if (footprint && !packages.has(footprint)) packages.set(footprint, checkedFootprint(footprint));
      const footprintPreview = footprint ? await packages.get(footprint) : 'unavailable';
      signal.throwIfAborted();
      if (footprintPreview) {
        completed++;
        progress();
      }
      return {
        ...entry,
        footprint,
        ...(footprintPreview && { footprintPreview }),
        hasDatasheet: facts?.hasDatasheet ?? null,
        inStock: null,
      };
    }),
  );
}

async function filterLocalSearch(search, kind, filter, signal, report) {
  const { terminalCount, matchFootprintPads, requireFootprint, requireModel, requireDatasheet } =
    filter;
  const previous = search.filtered;
  if (
    previous &&
    previous.terminalCount === terminalCount &&
    previous.matchFootprintPads === matchFootprintPads &&
    previous.requireFootprint === requireFootprint &&
    previous.requireDatasheet === requireDatasheet &&
    previous.requireModel === requireModel
  )
    return previous.matches;

  const ranked = search.matches;
  const total = ranked.length;
  let lastProgress = -1;
  const progress = (completed) => {
    if (!total || completed === lastProgress) return;
    lastProgress = completed;
    report({ completed, total });
  };
  signal.throwIfAborted();
  const matchedCount = (count) => terminalCount === undefined || count === terminalCount;
  let matches;
  progress(0);
  if (kind === 'symbols') {
    const checkPackage = matchFootprintPads || requireFootprint || requireModel;
    await loadSymbolFacts(
      ranked,
      signal,
      checkPackage ? (completed) => progress(Math.floor(completed / 2)) : progress,
    );
    matches = ranked.filter(({ id }) => {
      const facts = symbolFacts.get(id);
      return facts && matchedCount(facts.count) && (!requireDatasheet || facts.hasDatasheet);
    });
    if (checkPackage) {
      const linkedMatches = [];
      for (let offset = 0; offset < matches.length; offset += nativeReadBatch) {
        signal.throwIfAborted();
        const batch = matches.slice(offset, offset + nativeReadBatch);
        const packages = new Map();
        const accepted = await Promise.all(
          batch.map(async ({ id }) => {
            const { footprint, count } = symbolFacts.get(id);
            if (!footprint) return false;
            if (!packages.has(footprint)) packages.set(footprint, readFootprintFacts(footprint));
            const linked = await packages.get(footprint);
            return (
              linked &&
              (!matchFootprintPads || linked.count === count) &&
              (!requireModel || linked.hasModel)
            );
          }),
        );
        linkedMatches.push(...batch.filter((_, index) => accepted[index]));
        progress(total - Math.ceil((matches.length - offset - batch.length) / 2));
      }
      matches = linkedMatches;
    }
  } else {
    matches = [];
    for (let offset = 0; offset < ranked.length; offset += nativeReadBatch) {
      signal.throwIfAborted();
      const batch = ranked.slice(offset, offset + nativeReadBatch);
      const accepted = await Promise.all(
        batch.map(async ({ id }) => {
          const facts = await readFootprintFacts(id);
          return facts && matchedCount(facts.count) && (!requireModel || facts.hasModel);
        }),
      );
      matches.push(...batch.filter((_, index) => accepted[index]));
      progress(offset + batch.length);
    }
  }
  signal.throwIfAborted();
  progress(total);
  search.filtered = { ...filter, matches };
  return matches;
}

let indexed, footprintSearchCatalog;
function checkedCatalog(entries) {
  if (
    !Array.isArray(entries) ||
    entries.length > 100_000 ||
    entries.some(
      (e) =>
        !e ||
        typeof e.id !== 'string' ||
        typeof e.name !== 'string' ||
        typeof e.library !== 'string' ||
        typeof e.description !== 'string' ||
        typeof e.keywords !== 'string',
    )
  )
    throw new Error('Invalid bundled catalog.');
  return entries;
}
async function index() {
  if (workerData.packed) {
    pack = await openLibraryPack(root);
    return;
  }
  try {
    const saved = JSON.parse(await readSafe('library-index.json', 30_000_000));
    if (saved.version !== 1) throw new Error('Invalid bundled library index.');
    for (const kind of Object.keys(catalogs))
      catalogs[kind] = checkedCatalog(saved.catalogs?.[kind]);
    files = checkedFiles(saved.files);
    return;
  } catch (e) {
    if (e.code !== 'ENOENT') throw e;
  }
  for (const entry of await readdir(path.join(root, 'symbols'), { withFileTypes: true })) {
    if (
      !(entry.isFile() && entry.name.endsWith('.kicad_sym')) &&
      !(entry.isDirectory() && entry.name.endsWith('.kicad_symdir'))
    )
      continue;
    const library = entry.name.replace(/\.kicad_sym(?:dir)?$/, '');
    const relative = path.join('symbols', entry.name);
    const all = await symbols(relative);
    const byName = new Map(all.map((s) => [val(s), s]));
    const field = (s, key, seen = new Set()) => {
      const value = propertyValue(s, key);
      const parent = val(child(s, 'extends'));
      if (value || !parent || seen.has(parent) || !byName.has(parent)) return value;
      seen.add(parent);
      return field(byName.get(parent), key, seen);
    };
    for (const s of all) {
      const name = val(s),
        id = `${library}:${name}`;
      files.set(`symbols:${id}`, relative);
      catalogs.symbols.push({
        id,
        name,
        library,
        description: field(s, 'Description') || field(s, 'ki_description'),
        keywords: field(s, 'ki_keywords'),
        footprint: field(s, 'Footprint'),
      });
    }
  }
  for (const entry of await readdir(path.join(root, 'footprints'), { withFileTypes: true })) {
    if (!entry.isDirectory() || !entry.name.endsWith('.pretty')) continue;
    const library = entry.name.slice(0, -7);
    for (const f of await readdir(path.join(root, 'footprints', entry.name), {
      withFileTypes: true,
    })) {
      if (!f.isFile() || !f.name.endsWith('.kicad_mod')) continue;
      const name = f.name.slice(0, -10),
        id = `${library}:${name}`;
      const relative = path.join('footprints', entry.name, f.name);
      files.set(`footprints:${id}`, relative);
      const source = await readSafe(relative, 8_000_000);
      const field = (key) => {
        const match = source.match(new RegExp(`\\(${key}\\s+("(?:\\\\.|[^"\\\\])*")`));
        return match ? JSON.parse(match[1]) : '';
      };
      catalogs.footprints.push({
        id,
        name,
        library,
        description: field('descr'),
        keywords: field('tags'),
      });
    }
  }
  for (const entries of Object.values(catalogs)) entries.sort((a, b) => a.id.localeCompare(b.id));
}

// Concurrent searches share the first read. Publish only validated data, and
// allow a failed read to be retried without reopening the worker.
function loadTable(key) {
  if (!loadedTables.has(key)) {
    const pending = pack.table(key).then((rows) => {
      if (key === 'files') files = rows;
      else catalogs[key] = checkedCatalog(rows);
    });
    loadedTables.set(key, pending);
    pending.catch(() => loadedTables.delete(key));
  }
  return loadedTables.get(key);
}

parentPort.on(
  'message',
  async ({
    requestId,
    action,
    kind,
    query = '',
    library = '',
    id,
    offset = 0,
    includeAssetStatus = false,
    terminalCount,
    matchFootprintPads = false,
    requireFootprint = false,
    requireDatasheet = false,
    requireModel = false,
  }) => {
    if (action === 'cancel') {
      activeScans.get(requestId)?.abort();
      return;
    }
    const filtered =
      action === 'search' &&
      (terminalCount !== undefined ||
        matchFootprintPads ||
        requireFootprint ||
        requireModel ||
        requireDatasheet);
    const control = filtered || includeAssetStatus ? new AbortController() : undefined;
    if (control) activeScans.set(requestId, control);
    try {
      indexed ??= index();
      await indexed;
      const single = action === 'search' || action === 'detail';
      if (single && !Object.hasOwn(catalogs, kind)) throw new Error('Unknown library kind.');
      if (pack) {
        const keys = single ? [kind] : Object.keys(catalogs);
        if (action === 'snapshot' || action === 'detail' || filtered || includeAssetStatus)
          keys.push('files');
        await Promise.all(keys.map(loadTable));
      }
      let result;
      if (action === 'snapshot')
        result = {
          version: 1,
          catalogs,
          files: [...files],
        };
      else if (action === 'status')
        result = {
          version: '10.0.0',
          symbols: catalogs.symbols.length,
          footprints: catalogs.footprints.length,
        };
      else if (action === 'search') {
        const entries =
          kind === 'footprints'
            ? (footprintSearchCatalog ??= exampleFootprintSearchCatalog(catalogs.footprints))
            : catalogs[kind];
        let search = searches.get(kind);
        if (!search || search.query !== query || search.library !== library) {
          const packageQuery = libraryPackageQuery(query);
          const matches =
            packageQuery === undefined
              ? searchLibrary(entries, query, library, kind)
              : searchLibrary(
                  entries.filter((entry) =>
                    matchesNativeFootprintPackage(
                      kind === 'symbols' ? entry.footprint : entry.id,
                      packageQuery,
                    ),
                  ),
                  '',
                  library,
                  kind,
                );
          search = { query, library, matches };
          searches.set(kind, search);
        }
        let { matches } = search;
        if (filtered) {
          const scan = scanQueue.then(() =>
            filterLocalSearch(
              search,
              kind,
              { terminalCount, matchFootprintPads, requireFootprint, requireModel, requireDatasheet },
              control.signal,
              (progress) => parentPort.postMessage({ requestId, progress }),
            ),
          );
          scanQueue = scan.catch(() => {});
          matches = await scan;
        }
        if (!libraryNames.has(kind)) {
          const names = [...new Set(entries.map((entry) => entry.library))];
          libraryNames.set(kind, names.sort((a, b) => a.localeCompare(b)));
        }
        const page = matches.slice(offset, offset + (includeAssetStatus ? 16 : 100));
        result = {
          entries: includeAssetStatus
            ? await checkedSymbols(
                page,
                control.signal,
                filtered ? undefined : (progress) => parentPort.postMessage({ requestId, progress }),
              )
            : page,
          total: matches.length,
          libraries: libraryNames.get(kind),
        };
      } else if (action === 'detail') {
        const file = files.get(`${kind}:${id}`);
        if (!file)
          throw Object.assign(
            new Error(`Unknown library entry ${JSON.stringify(id)} in ${kind}. Search the same kind and use an exact ID from the results.`),
            { code: 'OPENPE_UNKNOWN_LIBRARY_ENTRY' },
          );
        const entry = catalogs[kind].find((e) => e.id === id);
        if (kind === 'symbols') {
          const loaded = await symbols(file, undefined, [entry.name]);
          const symbol = resolveSymbol(loaded, entry.name, entry.library);
          result = {
            ...entry,
            symbol,
            units: symbolUnits(symbol),
            footprint: propertyValue(symbol, 'Footprint').trim(),
            hasDatasheet: hasDatasheet(symbol),
          };
          try {
            const project = createProject();
            project.schematic.libraries = { [id]: symbol };
            project.schematic.parts = [createLibraryPart(project.schematic, symbol, 0, 0)];
            validateProject(project);
          } catch (e) {
            result.error = e.message;
          }
        } else {
          const footprint = await nativeFootprint(file);
          result = {
            ...entry,
            description: val(child(footprint, 'descr')),
            footprint,
            pads: [
              ...new Set(
                children(footprint, 'pad')
                  .map((p) => val(p))
                  .filter(Boolean),
              ),
            ],
            models: children(footprint, 'model').map((m) => ({
              path: val(m),
              offset: child(m, 'offset'),
              scale: child(m, 'scale'),
              rotate: child(m, 'rotate'),
            })),
          };
        }
      } else throw new Error('Unknown library operation.');
      parentPort.postMessage({ requestId, result });
    } catch (e) {
      parentPort.postMessage({
        requestId,
        code: e instanceof LibraryAssetUnavailable ? LibraryAssetUnavailable.code : e.code,
        error:
          e.code === 'ENOENT'
            ? workerData.packed
              ? 'The bundled KiCad library is missing. Reinstall OpenPE to restore it.'
              : 'Bundled KiCad libraries are missing. Run npm run libraries:download before building OpenPE.'
            : e.message,
      });
    } finally {
      activeScans.delete(requestId);
    }
  },
);
