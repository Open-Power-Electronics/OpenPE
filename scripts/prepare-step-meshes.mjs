import assert from 'node:assert/strict';
import { lstat, mkdir, readFile, realpath } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { brotliCompressSync, constants } from 'node:zlib';
import library from '../resources/example-catalog/footprints/manifest.json' with { type: 'json' };
import portable from '../server/portable-example-assets.mjs';
import emc from '../resources/example-catalog/emc-flyback-assets.json' with { type: 'json' };
import { exampleModelBytes } from '../server/example-footprints.mjs';
import { createStepParserPool } from '../server/library/service.mjs';
import {
  previewDigest,
  readPreparedStep,
  stepPreviewDirectory,
  stepPreviewLock,
  stepPreviewLockFile,
} from '../server/step-previews.mjs';
import { writeGeneratedFile } from './write-generated-file.mjs';
import { prepareTasks } from './prepare-tasks.mjs';

export async function stepPreviewProducerDigest() {
  const sources = await Promise.all(
    [
      'server/step-worker.mjs',
      'server/step-appearance.mjs',
      'node_modules/occt-import-js/dist/occt-import-js.js',
      'node_modules/occt-import-js/dist/occt-import-js.wasm',
    ].map(async (relative) => {
      const bytes = await readFile(new URL('../' + relative, import.meta.url));
      return previewDigest(
        relative.endsWith('.wasm') ? bytes : bytes.toString('utf8').replaceAll('\r\n', '\n'),
      );
    }),
  );
  return previewDigest(sources.join(''));
}

export function encodeStepPreview(meshes) {
  // Standard JSON round-trips the parser's doubles except for negative zero.
  return Buffer.from(
    JSON.stringify(meshes, (_, value) => (Object.is(value, -0) ? JSON.rawJSON('-0') : value)),
  );
}

/** The build can only resolve catalogue component links. A project path,
 * local model or editable document never becomes a preparation input. */
export async function prepareStepPreviews({ refreshLock = false, verify = false } = {}) {
  const producer = await stepPreviewProducerDigest();
  const lock = refreshLock ? null : await stepPreviewLock();
  if (lock && lock.producer !== producer)
    throw new Error(
      'The STEP tessellator differs from the preview lock. Regenerate the lock from the pinned models.',
    );
  const folder = path.resolve(stepPreviewDirectory);
  const resources = path.dirname(folder);
  if (path.relative(resources, await realpath(resources)) !== '')
    throw new Error('Invalid STEP resource directory.');
  await mkdir(folder, { recursive: true });
  const directory = await lstat(folder);
  if (
    directory.isSymbolicLink() ||
    !directory.isDirectory() ||
    path.relative(folder, await realpath(folder)) !== ''
  )
    throw new Error('Invalid STEP preview directory.');

  const assets = {};
  const seen = new Set();
  const pool = createStepParserPool({ timeoutMs: 180_000 });
  try {
    const entries = [...library.footprints, ...emc.footprints, ...portable.footprints];
    await prepareTasks(entries, 2, async (entry) => {
      for (const model of entry.models) {
        const reference = typeof model === 'string' ? model : model.path;
        const source = await exampleModelBytes(entry.id, reference);
        if (!source) throw new Error('No pinned STEP model for ' + entry.id);
        const key = previewDigest(source);
        // Claim the digest before awaiting the cache or the second parser.
        if (seen.has(key)) continue;
        seen.add(key);
        const expected = lock?.assets[key];
        if (lock && expected?.sourceBytes !== source.byteLength)
          throw new Error('Unrecognized pinned STEP preview for ' + entry.id);
        const existing = expected && (await readPreparedStep(expected, folder));
        if (existing && !verify) {
          assets[key] = expected;
          continue;
        }
        // This call always uses the unaccelerated converter, including both
        // appearance reads for the four explicitly recognized assemblies.
        const { meshes } = await pool.run(source);
        const bytes = encodeStepPreview(meshes);
        const record = {
          sourceBytes: source.byteLength,
          bytes: bytes.length,
          sha256: previewDigest(bytes),
        };
        if (expected)
          assert.deepEqual(record, expected, 'Changed STEP tessellation for ' + entry.id);
        const target = path.join(folder, record.sha256 + '.br');
        if (!existing) {
          const file = await lstat(target).catch((error) => {
            if (error.code !== 'ENOENT') throw error;
          });
          if (file) {
            if (!(await readPreparedStep(record, folder)))
              throw new Error('Preserved a damaged STEP preview. Check ' + target);
          } else {
            if (verify) throw new Error('Missing prepared STEP preview for ' + entry.id);
            const compressed = brotliCompressSync(bytes, {
              params: { [constants.BROTLI_PARAM_QUALITY]: 3 },
            });
            await writeGeneratedFile(target, compressed);
          }
        }
        assert.deepEqual(
          existing ?? (await readPreparedStep(record, folder)),
          meshes,
          'Lossy STEP preview for ' + entry.id,
        );
        assets[key] = record;
      }
    });
  } finally {
    pool.close();
  }
  if (refreshLock) {
    const ordered = Object.fromEntries(
      Object.keys(assets)
        .sort()
        .map((key) => [key, assets[key]]),
    );
    await writeGeneratedFile(
      stepPreviewLockFile,
      JSON.stringify({ producer, assets: ordered }, null, 2) + '\n',
    );
  } else
    assert.deepEqual(
      assets,
      lock.assets,
      'The STEP preview lock must match the pinned component models.',
    );
  return Object.keys(assets).length;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [mode, ...extra] = process.argv.slice(2);
  if (extra.length || !['--verify', '--refresh-lock'].includes(mode))
    throw new Error('Use --verify or --refresh-lock.');
  const count = await prepareStepPreviews({
    refreshLock: mode === '--refresh-lock',
    verify: mode === '--verify',
  });
  console.log(`Matched ${count} lossless STEP previews to the bundled converter.`);
}
