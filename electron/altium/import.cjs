const path = require('node:path');
const fs = require('node:fs/promises');
const { Worker } = require('node:worker_threads');
const { createHash } = require('node:crypto');
const { decode } = require('./records.cjs');
const { validateNativeFiles } = require('../native-project.cjs');

const kind = (file) => path.extname(file).slice(1).toLowerCase();
const stem = (file) => path.basename(file, path.extname(file));
const safePart = (s) =>
  s &&
  s !== '.' &&
  s !== '..' &&
  !/[<>:"\\|?*\x00-\x1f]|[. ]$/.test(s) &&
  !/^(?:CON|PRN|AUX|NUL|COM\d|LPT\d)(?:\.|$)/i.test(s);
async function folder(dir) {
  const info = await fs.lstat(dir);
  if (!info.isDirectory() || info.isSymbolicLink())
    throw new Error('Choose a regular folder, not a link.');
  return fs.realpath(dir);
}
async function read(file, limit) {
  const info = await fs.lstat(file);
  if (
    info.isSymbolicLink() ||
    !info.isFile() ||
    info.nlink !== 1 ||
    info.size < 1 ||
    info.size > limit
  )
    throw new Error('Invalid, linked or oversized Altium file: ' + path.basename(file));
  const handle = await fs.open(file, 'r');
  try {
    const current = await handle.stat();
    if (
      current.dev !== info.dev ||
      current.ino !== info.ino ||
      current.size !== info.size ||
      !current.isFile()
    )
      throw new Error('Altium file changed during import.');
    const bytes = Buffer.alloc(info.size);
    let offset = 0;
    while (offset < bytes.length) {
      const { bytesRead } = await handle.read(bytes, offset, bytes.length - offset, offset);
      if (!bytesRead) throw new Error('Incomplete Altium file.');
      offset += bytesRead;
    }
    const after = await handle.stat();
    if (after.mtimeMs !== info.mtimeMs || after.size !== info.size)
      throw new Error('Altium file changed during import.');
    return bytes;
  } finally {
    await handle.close();
  }
}
async function projectMembers(file) {
  const dir = await folder(path.dirname(file)),
    data = await read(file, 2000000);
  const ini =
    data.length >= 2 && data.readUInt16LE(0) === 0xfeff ? data.toString('utf16le') : decode(data);
  const paths = [];
  let section = false;
  for (const line of ini.replace(/^\uFEFF/, '').split(/\r\n?|\n/)) {
    if (line.trim().startsWith('[')) section = /^\[Document\d+\]$/i.test(line.trim());
    const m = section && /^\s*DocumentPath\s*=\s*(.*?)\s*$/i.exec(line);
    if (!m) continue;
    const relative = m[1]
      .replace(/^"(.*)"$/, '$1')
      .replaceAll('\\', '/')
      .replace(/^(?:\.\/)+/, '');
    if (!['schdoc', 'pcbdoc'].includes(kind(relative))) continue;
    const parts = relative.split('/');
    if (paths.length >= 32 || parts.length > 9 || !parts.every(safePart))
      throw new Error(
        'Choose the SchDoc and PcbDoc files directly. Project members must be inside the project folder.',
      );
    let parent = dir;
    for (const part of parts.slice(0, -1)) {
      parent = await folder(path.join(parent, part));
      const rel = path.relative(dir, parent);
      if (path.isAbsolute(rel) || rel.split(path.sep)[0] === '..')
        throw new Error('Altium project member outside the selected folder.');
    }
    paths.push(path.join(parent, parts.at(-1)));
  }
  return { dir, paths, data };
}
async function prepareAltium(selected) {
  const project = selected.length === 1 && kind(selected[0]) === 'prjpcb';
  const descriptor = project ? await projectMembers(selected[0]) : null;
  const files = descriptor?.paths ?? selected;
  const originals = descriptor
    ? [{ name: path.basename(selected[0]), bytes: descriptor.data }]
    : [];
  if (
    !files.length ||
    files.length > 32 ||
    files.some((file) => !['schdoc', 'pcbdoc'].includes(kind(file)))
  )
    throw new Error(
      'Choose one PrjPcb, or up to 31 SchDoc files and one PcbDoc. Do not mix KiCad and Altium files.',
    );
  if (new Set(files.map((f) => f.toLowerCase())).size !== files.length)
    throw new Error('Duplicate Altium document.');
  const projectName = stem(
    project ? selected[0] : files.find((f) => kind(f) === 'pcbdoc') || files[0],
  );
  if (!safePart(projectName) || projectName.length > 120)
    throw new Error('Choose a shorter, portable project filename.');
  const documents = [];
  let budget = 96000000;
  for (const file of files) {
    await folder(path.dirname(file));
    const bytes = await read(file, Math.min(budget, 64000000));
    budget -= bytes.length;
    documents.push({ kind: kind(file), name: stem(file), bytes });
    originals.push({
      name: descriptor
        ? path.relative(descriptor.dir, file).split(path.sep).join('/')
        : path.basename(file),
      bytes,
    });
  }
  // No paths, grants or commands enter the conversion worker.
  const imported = await new Promise((resolve, reject) => {
    const worker = new Worker(path.join(__dirname, 'worker.cjs'), {
      workerData: { stem: projectName, documents },
      // Retain the exact selected bytes in the host for publication after confirmation.
      resourceLimits: { maxOldGenerationSizeMb: 384, stackSizeMb: 6 },
    });
    const timer = setTimeout(() => {
      reject(new Error('Altium conversion timed out.'));
      void worker.terminate();
    }, 45000);
    worker.once('message', (result) => {
      clearTimeout(timer);
      if (result.error) reject(new Error(result.error));
      else resolve({ ...result, originals });
    });
    worker.once('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
    worker.once('exit', () => {
      clearTimeout(timer);
      reject(new Error('Altium converter stopped before returning a project.'));
    });
  });
  validateNativeFiles(imported.bundle);
  return imported;
}
function summary({ stats: s, warnings }) {
  const detail = [];
  if (s.sheets)
    detail.push(
      `${s.sheets} sheet(s) · ${s.symbols} symbols · ${s.pins} pins · ${s.wires} wire segments\n${s.noConnects} isolated No ERC markers mapped to no-connects`,
    );
  if (s.layers) {
    detail.push(
      `${s.layers} copper layers · ${s.nets} nets · ${s.footprints} footprints\n${s.pads} pads · ${s.tracks} tracks · ${s.vias} vias · ${s.zones} zones`,
    );
    if (s.sheets) detail.push(`${s.linked} of ${s.footprints} footprints matched by reference.`);
    if (s.zones)
      detail.push(
        `Copper fills: ${s.filledZones}/${s.zones} zones · ${s.savedFills} source contours · ${s.refilled || 0} recalculated`,
      );
    if (s.mechanicalCutouts)
      detail.push(`${s.mechanicalCutouts} mechanical cutouts preserved as layer outlines`);
    if (s.modelRecords || s.bodies)
      detail.push(`${s.assigned} of ${s.bodies} 3D bodies linked · ${s.models} unique STEP files`);
    if (s.extruded || s.bodyProfiles)
      detail.push(`${s.extruded || 0} AD extrusions · ${s.bodyProfiles || 0} flat profiles`);
    if (s.rules)
      detail.push(
        `${s.rules} AD rules retained. Settings from ${s.mappedRules} applied. Other rules are reference only. See Altium/import-report.json.`,
      );
  }
  if (warnings.length) detail.push('', ...warnings.map((message) => '• ' + message));
  detail.push(
    '',
    'Creates a new editable project and keeps a copy of the selected AD files in Altium/. The originals stay unchanged. Review rule differences, copper and geometry before fabrication.',
  );
  return detail.join('\n');
}

const digest = (data) => createHash('sha256').update(data).digest('hex');
function attachments(imported) {
  const files = [];
  let total = 0;
  for (const [hash, bytes] of imported.models) {
    if (
      !/^[a-f0-9]{64}$/.test(hash) ||
      !(bytes instanceof Uint8Array) ||
      bytes.length > 32 * 1024 * 1024 ||
      digest(bytes) !== hash
    )
      throw new Error('Invalid Altium model attachment.');
    total += bytes.length;
    if (total > 256 * 1024 * 1024) throw new Error('Altium model attachments exceed 256 MiB.');
    files.push({ name: 'models/' + hash + '.step', source: bytes });
  }
  const sources = [];
  const seen = new Set();
  for (const { name, bytes } of imported.originals) {
    if (
      !/\.(?:prjpcb|schdoc|pcbdoc)$/i.test(name) ||
      !name.split('/').every(safePart) ||
      seen.has(name.toLowerCase())
    )
      throw new Error('Invalid or duplicate AD source name.');
    seen.add(name.toLowerCase());
    files.push({ name: 'Altium/' + name, source: bytes });
    sources.push({ file: name, bytes: bytes.length, sha256: digest(bytes) });
  }
  files.push({
    name: 'Altium/import-report.json',
    source: JSON.stringify({ ...imported.report, sources }, null, 2) + '\n',
  });
  return files;
}

// Only an exclusively created directory can receive the validated native
// bundle, hashed STEP sidecars and copies of the actual picker inputs.
async function publishAltium(parent, imported, authorize) {
  const { bundle } = imported;
  const dir = await folder(parent);
  const base = stem(bundle.entry) + '-OpenPE';
  if (
    !/\.kicad_pro$/i.test(bundle.entry) ||
    bundle.files.some(
      ({ name }) =>
        !safePart(name) || name.includes('/') || !/\.kicad_(?:pro|sch|pcb)$/i.test(name),
    )
  )
    throw new Error('Invalid Altium output name.');
  const planned = [...bundle.files, ...attachments(imported)];
  let output;
  for (let i = 1; i <= 999; i++) {
    const candidate = path.join(dir, base + (i === 1 ? '' : ' (' + i + ')'));
    authorize();
    try {
      await fs.mkdir(candidate);
      output = candidate;
      break;
    } catch (e) {
      if (e.code !== 'EEXIST') throw e;
    }
  }
  if (!output) throw new Error('Choose another import destination.');
  const written = [],
    created = new Set([output]);
  try {
    for (const { name, source } of planned) {
      const parts = name.split('/'),
        filename = parts.pop();
      let current = output;
      for (const part of parts) {
        if ((await folder(current)) !== current) throw new Error('Import destination changed.');
        current = path.join(current, part);
        if (!created.has(current)) {
          authorize();
          await fs.mkdir(current);
          created.add(current);
        }
      }
      if ((await folder(current)) !== current) throw new Error('Import destination changed.');
      authorize();
      const file = path.join(current, filename);
      const handle = await fs.open(file, 'wx');
      try {
        written.push({ file, identity: await handle.stat() });
        await handle.writeFile(source);
      } finally {
        await handle.close();
      }
    }
    authorize();
    return path.join(output, bundle.entry);
  } catch (error) {
    for (const { file, identity } of written.reverse()) {
      const parent = path.dirname(file);
      if ((await folder(parent).catch(() => null)) !== parent) continue;
      const current = await fs.lstat(file).catch(() => null);
      if (current?.isFile() && current.dev === identity.dev && current.ino === identity.ino)
        await fs.unlink(file).catch(() => {});
    }
    for (const own of [...created].reverse()) {
      if ((await folder(own).catch(() => null)) === own) await fs.rmdir(own).catch(() => {});
    }
    throw error;
  }
}
module.exports = { prepareAltium, summary, publishAltium };
