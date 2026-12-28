import { createHash, randomUUID } from 'node:crypto';
import { readFile, lstat, realpath, mkdir, writeFile, rename, unlink } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import manifest from '../resources/example-catalog/footprints/manifest.json' with { type: 'json' };
import portable from './portable-example-assets.mjs';
import emcManifest from '../resources/example-catalog/emc-flyback-assets.json' with { type: 'json' };
import {
  parseSExpr,
  children,
  child,
  val,
  exampleModelPath,
  modelReferenceKey,
  resolveExampleModelRelative,
  portableExampleModelSource,
} from './generated/library-format.mjs';
import {
  emcFootprintDetail,
  emcModelBytes,
  emcProjectAssets,
  verifyEmcFlybackAssets,
} from './emc-flyback-assets.mjs';
import { canonicalDirectory } from './host-path.cjs';
import { readCatalogStep } from './catalog-steps.mjs';

const root = fileURLToPath(new URL('../resources/example-catalog/footprints/', import.meta.url));
const catalogRoot = path.dirname(path.resolve(root));
const portablePackages = new Map(portable.footprints.map((item) => [item.id, item]));
function portableAsset(id, reference) {
  const model = portablePackages.get(id)?.models.find((m) => m.path === reference);
  return model && portable.models[path.basename(model.path)];
}

export function appendExampleFootprintModels(id, detail) {
  if (!detail) return detail;
  const existing = detail.models ?? [];
  const models = [...existing];
  for (const host of [emcPackages, portablePackages])
    for (const model of host.get(id)?.models ?? [])
      if (!models.some((previous) => previous.path === model.path))
        models.push(structuredClone(model));
  return models.length === existing.length ? detail : { ...detail, models };
}
const packages = new Map(manifest.footprints.map((entry) => [entry.id, entry]));
const emcPackages = new Map(emcManifest.footprints.map((entry) => [entry.id, entry]));

/** Build the searchable view without changing the official KiCad index or reading CAD. */
export function exampleFootprintSearchCatalog(official) {
  const entries = new Map(official.map((entry) => [entry.id, entry]));
  function include(record, modelPaths) {
    const original = entries.get(record.id);
    if (!original && !record.file && !record.footprint) return;
    const [library, name] = record.id.split(':');
    const filenames = new Set(modelPaths.map((model) => model.split('/').at(-1)));
    entries.set(record.id, {
      ...(original ?? {
        id: record.id,
        library,
        name,
        description: 'Bundled example footprint',
        keywords: '',
      }),
      keywords: [original?.keywords, ...filenames].filter(Boolean).join(' '),
    });
  }
  for (const entry of packages.values())
    include(
      entry,
      entry.models.flatMap((model) => [model, exampleModelPath(model)]),
    );
  for (const entry of [...emcPackages.values(), ...portablePackages.values()])
    include(
      entry,
      entry.models.map((model) => model.path),
    );
  return [...entries.values()];
}

const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');
async function readAsset(file, hash, assetRoot = root) {
  if (!file || path.isAbsolute(file) || file.split(/[\\/]/).some((p) => p === '..' || !p))
    throw new Error('Invalid bundled example asset.');
  const target = path.join(assetRoot, file);
  const relative = path.relative(await realpath(assetRoot), await realpath(target));
  const info = await lstat(target);
  if (
    relative.startsWith('..') ||
    path.isAbsolute(relative) ||
    !info.isFile() ||
    info.isSymbolicLink() ||
    info.size > 30_000_000
  )
    throw new Error('Invalid bundled example asset file.');
  const bytes = await readFile(target);
  if (hash && digest(bytes) !== hash)
    throw new Error(
      `Example footprint/model checksum mismatch: ${file}. Repair the OpenPE installation.`,
    );
  return bytes;
}

// Build-time verification covers the whole pinned subset, including assets not
// reached by the current examples. Runtime destination checks remain separate.
export async function verifyExampleFootprints(assetRoot = root) {
  const files = new Map();
  for (const entry of manifest.footprints) if (entry.file) files.set(entry.file, entry.sha256);
  for (const entry of Object.values(manifest.models)) files.set(entry.file, entry.sha256);
  for (const file of ['LICENSE.md', 'CREDITS.md', 'NOTICE.txt']) files.set(file, undefined);
  for (const [file, hash] of files) await readAsset(file, hash, assetRoot);
  await verifyEmcFlybackAssets();
  return files.size;
}

// Only fixed bundled IDs/references are resolved. Project model strings never
// become filesystem paths, and these assets never trigger network downloads.
export async function exampleFootprintDetail(id) {
  const entry = packages.get(id);
  const source = portablePackages.get(id)?.footprint;
  if (!entry?.file && !source)
    return appendExampleFootprintModels(id, await emcFootprintDetail(id));
  const footprint = parseSExpr(
    source ?? portableExampleModelSource((await readAsset(entry.file, entry.sha256)).toString()),
  );
  return {
    id,
    library: id.split(':')[0],
    name: id.split(':')[1],
    keywords: '',
    description: val(child(footprint, 'descr')),
    footprint,
    pads: [
      ...new Set(
        children(footprint, 'pad')
          .map((pad) => val(pad))
          .filter(Boolean),
      ),
    ],
    models: children(footprint, 'model').map((model) => ({
      path: val(model),
      offset: child(model, 'offset'),
      scale: child(model, 'scale'),
      rotate: child(model, 'rotate'),
    })),
  };
}
function modelBytes(model, packed, folder = root) {
  return packed ? readCatalogStep(model.sha256) : readAsset(model.file, model.sha256, folder);
}

export async function exampleModelBytes(id, relative, packed = false) {
  const asset = portableAsset(
    id,
    relative.startsWith('${KIPRJMOD}/') ? relative : '${KIPRJMOD}/models/' + relative,
  );
  if (asset) return modelBytes(asset, packed, catalogRoot);
  const emc = await emcModelBytes(id, relative, packed);
  if (emc) return emc;
  relative = resolveExampleModelRelative(packages.get(id)?.models ?? [], relative);
  if (!relative) return null;
  const model = manifest.models[relative];
  if (!model) throw new Error('Missing pinned example model.');
  return modelBytes(model, packed);
}

export async function portableExampleModelBytes(id, reference, packed = false) {
  const asset = portableAsset(id, reference);
  if (asset) return modelBytes(asset, packed, catalogRoot);
  if (emcPackages.get(id)?.models.some((model) => model.path === reference))
    return emcModelBytes(id, reference, packed);
  const relative = packages
    .get(id)
    ?.models.find((item) => reference === '${KIPRJMOD}/' + exampleModelPath(item));
  if (!relative) return null;
  const model = manifest.models[relative];
  return modelBytes(model, packed);
}

async function writeAsset(target, bytes, label) {
  try {
    const info = await lstat(target);
    const existing =
      info.isFile() && !info.isSymbolicLink() && info.size === bytes.length
        ? await readFile(target)
        : null;
    if (!existing?.equals(bytes))
      throw new Error(
        `Existing example asset differs: ${label}. Preserved unchanged; choose another destination.`,
      );
    return;
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  const temp = `${target}.${randomUUID()}.tmp`;
  try {
    await writeFile(temp, bytes, { flag: 'wx' });
    await rename(temp, target);
  } finally {
    await unlink(temp).catch(() => {});
  }
}

// Native project destinations are supplied by Electron, never the renderer.
async function safeDirectory(dir) {
  await mkdir(dir).catch((error) => {
    if (error.code !== 'EEXIST') throw error;
  });
  await canonicalDirectory(dir, {
    message: 'The example footprints folder must be a real directory beside the project.',
  });
}

export async function prepareExampleFootprints(project, projectFile, packed = false) {
  const linked = new Map(
    (await emcProjectAssets(project, packed)).map(({ file, bytes }) => [file, bytes]),
  );
  async function linkModel(id, reference) {
    const asset = portableAsset(id, reference);
    if (!asset) return;
    const target = 'models/' + path.basename(reference);
    if (!linked.has(target)) linked.set(target, await modelBytes(asset, packed, catalogRoot));
    else if (digest(linked.get(target)) !== asset.sha256)
      throw new Error('Conflicting pinned models: ' + target);
  }
  for (const fp of project.pcb?.footprints ?? [])
    for (const model of fp.models ?? []) await linkModel(fp.libraryId, model.path);
  const nativeFiles = project.nativeFiles?.files ?? [];
  const nativeTable = nativeFiles.find((file) => file.name === 'fp-lib-table');
  const nativeLibraries = new Map(
    (nativeTable ? children(parseSExpr(nativeTable.source), 'lib') : []).map((entry) => [
      val(child(entry, 'name')),
      val(child(entry, 'uri')),
    ]),
  );
  const retainedCustomPackage = (entry) => {
    const [library, name] = entry.id.split(':');
    const uri = nativeLibraries.get(library);
    if (!uri?.startsWith('${KIPRJMOD}/')) return;
    return nativeFiles.find(
      (file) => file.name === `${uri.slice('${KIPRJMOD}/'.length)}/${name}.kicad_mod`,
    );
  };
  // Off-board connectors can be present in the schematic and the local library
  // alone. Only an exact bundled package can request its own pinned model.
  for (const entry of portablePackages.values()) {
    if (!entry.footprint || retainedCustomPackage(entry)?.source !== entry.footprint) continue;
    for (const model of children(parseSExpr(entry.footprint), 'model'))
      await linkModel(entry.id, val(model));
  }
  const entries = [
    ...new Set(
      (project.pcb?.footprints ?? [])
        .filter((fp) =>
          fp.models?.some((model) =>
            packages
              .get(fp.libraryId)
              ?.models.some(
                (relative) =>
                  model.path.startsWith('${KIPRJMOD}/') &&
                  modelReferenceKey(model.path) === modelReferenceKey(relative),
              ),
          ),
        )
        .map((fp) => fp.libraryId),
    ),
  ]
    .map((id) => packages.get(id))
    .filter(Boolean);
  if (!entries.length && !linked.size) return;
  const directory = path.dirname(projectFile);
  await safeDirectory(directory);
  const files = new Map();
  for (const entry of entries) {
    if (entry.file && !retainedCustomPackage(entry)) files.set('footprints/' + entry.file, entry);
    for (const relative of entry.models) {
      const model = manifest.models[relative];
      for (const fp of project.pcb.footprints)
        if (fp.libraryId === entry.id)
          for (const item of fp.models ?? [])
            if (
              item.path.startsWith('$' + '{KIPRJMOD}/') &&
              modelReferenceKey(item.path) === modelReferenceKey(relative)
            )
              files.set(item.path.slice('${KIPRJMOD}/'.length), model);
    }
  }
  async function writeSidecar(file, bytes) {
    let parent = directory;
    for (const part of file.split('/').slice(0, -1)) {
      parent = path.join(parent, part);
      await safeDirectory(parent);
    }
    await writeAsset(path.join(directory, file), bytes, file);
  }
  for (const [file, entry] of files) {
    if (file.endsWith('.kicad_mod')) {
      const bytes = await readAsset(entry.file, entry.sha256);
      const source = portableExampleModelSource(bytes.toString('utf8')).replace(
        /\$\{KIPRJMOD\}\/models\/[^"\r\n]+\.step/g,
        (reference) => {
          const selected = project.pcb.footprints
            .flatMap((fp) => fp.models ?? [])
            .find(
              (model) =>
                model.path.startsWith('$' + '{KIPRJMOD}/') &&
                modelReferenceKey(model.path) === modelReferenceKey(reference),
            );
          return selected?.path ?? reference;
        },
      );
      await writeSidecar(file, Buffer.from(source));
    } else await writeSidecar(file, await modelBytes(entry, packed));
  }
  for (const [file, bytes] of linked) await writeSidecar(file, bytes);
  const customLibraries = [
    ...new Set(
      entries
        .filter((entry) => entry.file && !retainedCustomPackage(entry))
        .map((entry) => entry.id.split(':')[0]),
    ),
  ];
  if (customLibraries.length) {
    const table =
      '(fp_lib_table\n  (version 7)\n' +
      customLibraries
        .map(
          (library) =>
            `  (lib (name ${JSON.stringify(library)})(type "KiCad")(uri "\${KIPRJMOD}/footprints/${library}.pretty")(options "")(descr "Reference source package"))\n`,
        )
        .join('') +
      ')\n';
    await writeAsset(
      path.join(path.dirname(projectFile), 'fp-lib-table'),
      Buffer.from(table),
      'fp-lib-table',
    );
  }
}
