import { createHash } from 'node:crypto';
import path from 'node:path';
import { crc32 } from 'node:zlib';
import yauzl from 'yauzl';
import reviewedLibraries from '../resources/reviewed-libraries.json' with { type: 'json' };
import {
  MAX_MODEL_BYTES,
  modelByteLimit,
  modelLimit,
  importedModelPath,
  inspectSpiceModelLibrary,
} from './spice-model-declarations.cjs';

export const archiveLimit = 8 * 1024 * 1024;
const safeMember =
  /^([A-Za-z0-9][A-Za-z0-9_. -]{0,95})\.(?:lib|mod|cir|sp|spi|spice|sub|prm|txt|sp2|sp3)$/i;

export class EncryptedModelError extends Error {
  constructor(source) {
    super('This package contains encrypted models. Choose an unencrypted package.');
    this.code = source === 'ti' ? 'OPENPE_TI_MODEL_ENCRYPTED' : 'OPENPE_SPICE_MODEL_ENCRYPTED';
  }
}
const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');
function tiZipDirectory(bytes) {
  const end = bytes.length - 23;
  // Some TI archives append 0xff after an otherwise complete ZIP directory.
  if (
    end >= 0 &&
    bytes.at(-1) === 0xff &&
    bytes.readUInt32LE(end) === 0x06054b50 &&
    bytes.readUInt16LE(end + 20) === 0 &&
    bytes.readUInt32LE(end + 12) + bytes.readUInt32LE(end + 16) === end
  )
    return bytes.subarray(0, -1);
  return bytes;
}

async function readZipMember(zip, entry, signal, maximum) {
  const stream = await zip.openReadStreamPromise(entry);
  const abort = () => stream.destroy(signal.reason);
  signal.addEventListener('abort', abort, { once: true });
  try {
    signal.throwIfAborted();
    const chunks = [];
    let size = 0;
    for await (const chunk of stream) {
      size += chunk.length;
      if (size > maximum) throw new Error('A SPICE library exceeds its size limit.');
      chunks.push(chunk);
    }
    const bytes = Buffer.concat(chunks);
    if (bytes.length !== entry.uncompressedSize || crc32(bytes) !== entry.crc32)
      throw new Error('A SPICE library failed its ZIP integrity check.');
    return bytes;
  } finally {
    signal.removeEventListener('abort', abort);
    stream.destroy();
  }
}

// An archive is only a container. Do not follow includes or unpack paths to disk.
// Retain each accepted library byte-for-byte, including its original notices.
export async function inspectModelPackage(source, filename, bytes, signal) {
  signal.throwIfAborted();
  if (!Buffer.isBuffer(bytes) || !bytes.length || bytes.length > archiveLimit)
    throw new Error('Choose a nonempty model package up to 8 MiB.');
  const files = new Map();
  let encrypted = false;
  let expanded = 0;
  let declarations = 0;
  function inspect(leaf, model) {
    const text = model.toString('latin1').replace(/^\xef\xbb\xbf/, '');
    if (/^[ \t]*(?:\$CDNENC(?:START|END)\b|\.(?:protect|unprotect|encrypted)\b)/im.test(text)) {
      encrypted = true;
      return;
    }
    if (/^[ \t]*\.(?:include|inc|lib|control|shell|exec|load|osdi|pre_osdi)\b/im.test(text)) return;
    // The two Würth formats often use the same member name for different models.
    const variant = source === 'wurth' ? filename.split('_')[0] + '_' : '';
    const name = variant + leaf[1].replace(/ +/g, '_');
    const hash = digest(model);
    const reviewed = reviewedLibraries.find(
      (entry) => entry.sha256 === hash && (source === entry.source || source === 'local'),
    );
    const file = reviewed?.file ?? `models/${source}/${hash}/${name}.lib`;
    const key = file.toLowerCase();
    if ((!reviewed && !importedModelPath(file)) || files.has(key)) return;
    let catalog;
    try {
      catalog = inspectSpiceModelLibrary(model, file);
    } catch {
      return;
    }
    if (!catalog.models.length) return;
    const limit = modelLimit(reviewed?.source ?? (source === 'coilcraft' ? 'local' : source));
    declarations += catalog.models.length;
    if (files.size >= 16 || declarations > limit)
      throw new Error(`A package may contain up to 16 libraries and ${limit} model choices.`);
    files.set(key, { path: file, bytes: model, ...catalog });
  }
  if (/\.zip$/i.test(filename)) {
    const zip = await yauzl
      .fromBufferPromise(source === 'ti' ? tiZipDirectory(bytes) : bytes, { strictFileNames: true })
      .catch(() => {
        throw new Error(
          'No supported ZIP archive was received. Check the manufacturer’s download page.',
        );
      });
    try {
      if (zip.entryCount > 1024) throw new Error('The model ZIP archive has too many entries.');
      for await (const entry of zip.eachEntry()) {
        signal.throwIfAborted();
        const leaf = safeMember.exec(path.posix.basename(entry.fileName));
        // Keep only the relevant generation from the multi-generation 80 V archive.
        if (
          source === 'infineon' &&
          filename ===
            'infineon-optimos-powermosfet-pspice-80v-n-channel-simulationmodels-en.zip' &&
          !entry.fileName.startsWith('OptiMOS5/OptiMOS5_80V_')
        )
          continue;
        const maximum =
          source === 'coilcraft' || source === 'local'
            ? modelByteLimit(`models/${entry.fileName}`)
            : MAX_MODEL_BYTES;
        const fileType = (entry.externalFileAttributes >>> 16) & 0xf000;
        if (
          !leaf ||
          entry.fileName.endsWith('/') ||
          (fileType && fileType !== 0x8000) ||
          !entry.uncompressedSize ||
          entry.uncompressedSize > maximum
        )
          continue;
        if (entry.isEncrypted()) {
          encrypted = true;
          continue;
        }
        expanded += entry.uncompressedSize;
        if (expanded > archiveLimit) throw new Error('The ZIP exceeds 8 MiB of model data.');
        inspect(leaf, await readZipMember(zip, entry, signal, maximum));
      }
    } finally {
      zip.close();
    }
  } else {
    const leaf = safeMember.exec(filename);
    if (!leaf || bytes.length > modelByteLimit(`models/${filename}`))
      throw new Error('Choose a standalone SPICE library up to 2 MiB.');
    inspect(leaf, bytes);
  }
  if (!files.size) {
    if (encrypted) throw new EncryptedModelError(source);
    throw new Error('No supported standalone unencrypted SPICE library was found.');
  }
  return [...files.values()];
}
