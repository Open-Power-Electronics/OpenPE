import { createHash } from 'node:crypto';
import { lstatSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import manifest from '../resources/example-catalog/home-manifest.json' with { type: 'json' };
import pins from '../resources/example-catalog/native-files.json' with { type: 'json' };
import references from '../resources/example-catalog/manifest.json' with { type: 'json' };
import audits from '../resources/example-catalog/conversion-audit.json' with { type: 'json' };
import flyback from '../resources/example-catalog/emc-flyback-provenance.json' with { type: 'json' };

const workspace = fileURLToPath(new URL('../', import.meta.url));
export const standardExamples = [...manifest.examples, ...manifest.references];
const entries = new Map(standardExamples.map((entry) => [entry.id, entry]));
const slug = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const referencePrefix = 'references/';
if (
  entries.size !== standardExamples.length ||
  entries.size !== Object.keys(pins).length ||
  manifest.examples.some(
    ({ directory, file, title }) =>
      directory !== file ||
      file !== title.toLowerCase().replaceAll(' ', '-') ||
      directory === 'references',
  ) ||
  manifest.references.some(
    ({ directory }) =>
      !directory.startsWith(referencePrefix) || !slug.test(directory.slice(referencePrefix.length)),
  ) ||
  new Set(standardExamples.map(({ directory }) => directory)).size !== entries.size ||
  standardExamples.some(
    ({ id, file, root }) =>
      !slug.test(id) ||
      !slug.test(file) ||
      root !== 'examples' ||
      manifest.sourceRoots.examples !== 'examples' ||
      !Object.hasOwn(pins, id) ||
      !Object.hasOwn(pins[id].native, file + '.kicad_pro') ||
      !Object.hasOwn(pins[id].native, file + '.kicad_sch') ||
      !Object.hasOwn(pins[id].native, file + '.kicad_pcb'),
  )
)
  throw new Error('The Home catalog and reviewed native file list disagree.');

export const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

// Only this license is also distributed with CRLF by the upstream library.
// Design files and binary assets are always checked byte for byte.
function reviewedBytes(root, name, expected) {
  let target = root;
  for (const part of name.split('/')) {
    if (!part || part === '.' || part === '..' || /[\\:\x00-\x1f]/.test(part))
      throw new Error('Invalid reviewed example path: ' + name);
    target = path.join(target, part);
    if (lstatSync(target).isSymbolicLink())
      throw new Error('Example files cannot use links: ' + target);
  }
  const stat = lstatSync(target);
  if (!stat.isFile() || stat.nlink !== 1 || stat.size > 32_000_000)
    throw new Error('Expected a bounded regular example file: ' + target);
  const bytes = readFileSync(target);
  if (sha256(bytes) === expected) return bytes;
  if (name === 'LICENSES/KICAD-LIBRARIES.txt') {
    const lf = Buffer.from(bytes.toString('utf8').replaceAll('\r\n', '\n'));
    if (
      sha256(lf) === expected &&
      bytes.equals(Buffer.from(lf.toString('utf8').replaceAll('\n', '\r\n')))
    )
      return lf;
  }
  throw new Error(
    'Unreviewed example content: ' +
      target +
      '. Keep local changes in a separate project before building.',
  );
}

// Use explicit, reviewed paths even when extra projects or private files are
// present in the checkout. Never discover product inputs by walking examples/.
export function readStandardExample(id, { root = workspace, support = false } = {}) {
  const item = entries.get(id);
  if (!item) throw new Error('Unknown example project.');
  let directory = path.resolve(root);
  for (const part of ['examples', ...item.directory.split('/')]) {
    directory = path.join(directory, part);
    if (!lstatSync(directory).isDirectory())
      throw new Error('Invalid example directory: ' + directory);
  }
  const seen = new Set();
  const read = (files) =>
    Object.entries(files).map(([name, hash]) => {
      const key = name.toLowerCase();
      if (seen.has(key)) throw new Error('Duplicate example file: ' + name);
      seen.add(key);
      return { name, bytes: reviewedBytes(directory, name, hash) };
    });
  const files = read(pins[id].native);
  return {
    entry: item.file + '.kicad_pro',
    files,
    support: support ? read(pins[id].support) : [],
  };
}

// Provenance cannot be recovered from KiCad. Assembly, bindings, hierarchy
// and design data are reconstructed exclusively from the native files.
export function exampleProvenance(id) {
  if (id === flyback.id) return { 'org.openpe.emc-flyback-example': structuredClone(flyback) };
  const entry = references.examples.find((item) => item.id === id);
  if (!entry) return {};
  const { source, topology, package: packageName } = entry;
  const audit = audits.find((item) => item.id === id);
  if (!audit?.changes || !audit.simulation)
    throw new Error('Missing reference conversion history: ' + id);
  return {
    'org.openpe.reference-example': structuredClone({
      id,
      source,
      topology,
      package: packageName,
      changes: audit.changes,
      simulation: audit.simulation,
    }),
  };
}
