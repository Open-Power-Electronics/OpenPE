import { createHash, randomUUID } from 'node:crypto';
import { readFile, writeFile, mkdir, rename, unlink } from 'node:fs/promises';
import path from 'node:path';
import { fetchModelResponse } from './model-download.mjs';
import models from '../resources/catalog-models-lock.json' with { type: 'json' };
import { decodeTiModel, downloadTiModelArchive, tiCatalogArchiveLimit } from './ti-models.mjs';

const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');

export function catalogSourceLimit(id) {
  return models.find((m) => m.id === id)?.archive ? tiCatalogArchiveLimit : 128 * 1024;
}

// Library recipes are code, never directives from a project or a network page.
// Retain the supplier's original parameters, comments and notices. The resulting
// sidecar has its own pinned digest and works without a runtime source lookup.
function adaptMember(model, bytes) {
  if (!model.recipe) return bytes;
  const original = bytes.toString('latin1');
  if (model.recipe === 'vishay-title-v1') {
    // A PSpice title is a statement inside an ngspice .include. Preserve
    // the text as comments, leaving the entire subcircuit byte-identical.
    const start = original.search(/^\.subckt[ \t]/im);
    if (start < 0) throw new Error('Missing Vishay subcircuit.');
    const title = original.slice(0, start).replace(/^[^\r\n]+/gm, (line) => {
      const text = line.trim();
      if (!text || text.startsWith('*')) return line;
      if (
        text !== model.family &&
        text !== 'PSpice Model of Zener Diode ' + model.family &&
        text !== '-Model is valid for room temperature-'
      )
        throw new Error('Unexpected Vishay header.');
      return '* ' + line;
    });
    return Buffer.from(title + original.slice(start), 'latin1');
  }
  if (model.recipe === 'ti-param-v1') {
    // These three-terminal TI macros omit the equals sign on six local parameters.
    let count = 0;
    const normalized = original.replace(
      /^([ \t]*\.param[ \t]+(?:ptrc[12]|pwidthP?|perimP?))([ \t]+)(?=[^\s=])/gim,
      (_match, name, spaces) => {
        count++;
        return name + '=' + spaces;
      },
    );
    if (count !== 6) throw new Error('Unexpected TI parameter declarations.');
    return Buffer.from(normalized, 'latin1');
  }

  const label = model.subcircuit;
  let ports, body;
  if (model.recipe === 'discrete-v1') {
    const declarations = [
      ...original.matchAll(/^[ \t]*\.model[ \t]+([a-z_][\w.-]*)[ \t]+(D|NPN|PNP)\b/gim),
    ];
    if (declarations.length !== 1) throw new Error('Expected one discrete device.');
    const [, device, type] = declarations[0];
    const diode = type.toUpperCase() === 'D';
    ports = diode ? 'a k' : 'c b e';
    body = (diode ? 'D1 ' : 'Q1 ') + ports + ' ' + device;
  } else if (model.recipe === 'lmx58-dual-v1') {
    // One vendor amplifier per channel, common power, no inferred cross-coupling.
    ports = 'oa ma pa vn pb mb ob vp';
    body = 'XA pa ma vp vn oa LMX58_LM2904\nXB pb mb vp vn ob LMX58_LM2904';
  } else if (model.recipe === 'ti-array-v1') {
    // One authenticated supplier instance per channel of an orderable
    // multi-channel package. Only the registry declares ports and polarity.
    const { channels, inputSupply, ground } = model.roles;
    const positions = new Set(model.pins);
    if (
      !['amp', 'logic'].includes(model.arrayKind) ||
      !/^[a-z][a-z0-9_]*$/i.test(model.element) ||
      !channels ||
      channels.length < 2 ||
      channels.length > 6 ||
      !model.pins.every((n) => /^[1-9]\d?$/.test(n))
    )
      throw new Error('Invalid array binding.');
    ports = model.pins.map((n) => 'p' + n).join(' ');
    body = channels
      .map(({ inputs, output }, i) => {
        const args =
          model.arrayKind === 'amp'
            ? [...inputs, inputSupply, ground, output]
            : [output, ...inputs, inputSupply, ground];
        if (!args.every((n) => positions.has(n))) throw new Error('Invalid array pin.');
        return ['X' + (i + 1), ...args.map((n) => 'p' + n), model.element].join(' ');
      })
      .join('\n');
  } else throw new Error('Unknown catalog library recipe.');
  const wrapper = [
    '',
    '* OpenPE terminal adapter for ' + model.recipe,
    '.subckt ' + label + ' ' + ports,
    body,
    '.ends ' + label,
    '',
  ].join('\n');
  return Buffer.concat([bytes, Buffer.from(wrapper, 'ascii')]);
}

// Accept only a registry ID and the exact supplier file. In particular, never
// use remote filenames as paths. Both source and result are authenticated.
export function prepareCatalogLibrary(id, source) {
  const model = models.find((m) => m.id === id);
  if (
    !model ||
    model.bundled ||
    !Buffer.isBuffer(source) ||
    source.length > catalogSourceLimit(id) ||
    hash(source) !== model.sha256
  )
    throw new Error('Manufacturer source digest differs for ' + id);
  const member = model.archive
    ? decodeTiModel(source, { ...model, modelSha256: model.memberSha256 ?? model.modelSha256 })
    : source;
  const bytes = adaptMember(model, member);
  if (bytes.length > 128 * 1024 || hash(bytes) !== model.modelSha256)
    throw new Error('Manufacturer model digest differs for ' + id);
  return bytes;
}

// Host-only access to the original file, for repeatable offline preparation.
export async function downloadCatalogSource(id, signal, fetcher = fetch) {
  const model = models.find((m) => m.id === id);
  if (!model || model.bundled) throw new Error('Unknown manufacturer model ' + id);
  const bounded = AbortSignal.any([signal, AbortSignal.timeout(30000)]);
  let bytes;
  if (model.archive)
    bytes = await downloadTiModelArchive(model.archive, bounded, fetcher, catalogSourceLimit(id));
  else {
    const source = new URL(model.source);
    let target = source,
      response;
    for (let redirect = 0; redirect < 5; redirect++) {
      if (
        target.origin !== source.origin ||
        target.protocol !== 'https:' ||
        target.username ||
        target.password
      )
        throw new Error(id + ' model redirect left its approved manufacturer origin.');
      response = await fetchModelResponse(
        fetcher,
        target.href,
        {
          signal: bounded,
          redirect: 'manual',
          credentials: 'omit',
          headers: { 'User-Agent': 'OpenPE model compatibility check' },
        },
        model.manufacturer,
      );
      if (response.status < 300 || response.status >= 400) break;
      const location = response.headers.get('location');
      await response.body?.cancel();
      if (!location) throw new Error(id + ' model redirect is missing its target.');
      target = new URL(location, target);
    }
    if (!response?.ok || !response.body) {
      await response?.body?.cancel();
      throw new Error(id + ' model HTTP ' + response?.status);
    }
    const chunks = [];
    let size = 0;
    for await (const block of response.body) {
      size += block.length;
      if (size > 128 * 1024) throw new Error('Oversized catalog model');
      chunks.push(block);
    }
    bytes = Buffer.concat(chunks);
  }
  bounded.throwIfAborted();
  if (hash(bytes) !== model.sha256) throw new Error('Manufacturer source digest differs for ' + id);
  return bytes;
}

export async function readCatalogModel(id, directory, signal, fetcher = fetch, download = true) {
  const model = models.find((m) => m.id === id);
  if (!model) throw new Error('Unknown catalog model ' + id);
  if (model.bundled) {
    const bytes = await readFile(
      new URL('../resources/catalog-compact-models/' + model.file, import.meta.url),
      { signal },
    );
    if (hash(bytes) !== model.modelSha256)
      throw new Error('Bundled catalog model integrity failure at ' + id);
    return bytes;
  }
  if (!directory) return null;
  const filename = path.join(directory, 'catalog-models', model.modelSha256 + '.lib');
  try {
    const bytes = await readFile(filename, { signal });
    if (hash(bytes) !== model.modelSha256) throw new Error('Invalid cached catalog model ' + id);
    return bytes;
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  if (!download) return null;
  const source = await downloadCatalogSource(id, signal, fetcher);
  const bytes = prepareCatalogLibrary(id, source);
  signal.throwIfAborted();
  await mkdir(path.dirname(filename), { recursive: true });
  const temporary = filename + '.' + randomUUID();
  try {
    await writeFile(temporary, bytes, { flag: 'wx' });
    signal.throwIfAborted();
    await rename(temporary, filename);
  } finally {
    await unlink(temporary).catch(() => {});
  }
  return bytes;
}
