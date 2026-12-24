// Offline intake of the one release sheet containing third-party datasheet extracts.
// Only accept the exact upstream file. Preserve every byte outside the three
// top-level image records, including whitespace, pin paths and identifiers.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { atomicWrite } from '../server/atomic-write.mjs';
import manifest from '../resources/example-catalog/sources/llc-converter/manifest.json' with { type: 'json' };

const release = process.argv[2];
assert.ok(release, 'Pass a local checkout of ' + manifest.repository + ' at ' + manifest.commit);
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');
const { file, sha256, omittedImages } = manifest.originalSheet;
const bytes = await readFile(path.join(release, file));
assert.equal(hash(bytes), sha256, file);
const input = bytes.toString('utf8');
const records = /^\t\(image\r?\n[\s\S]*?^\t\)\r?\n/gm;
assert.equal(input.match(records)?.length, omittedImages);
const sheet = Buffer.from(input.replace(records, ''));
assert.equal(hash(sheet), manifest.files[file]);
const target = path.join('resources/example-catalog/sources', manifest.id, file);
const previous = await readFile(target).catch((error) => {
  if (error.code !== 'ENOENT') throw error;
  return null;
});
if (!previous?.equals(sheet)) {
  if (previous) assert.equal(hash(previous), sha256, 'Unexpected local sheet');
  await atomicWrite(target, sheet);
}
