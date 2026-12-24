const path = require('node:path');
const fs = require('node:fs/promises');
const { Worker } = require('node:worker_threads');
const { decode } = require('./records.cjs');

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
  const ini = data.readUInt16LE(0) === 0xfeff ? data.toString('utf16le') : decode(data);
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
  return paths;
}
async function prepareAltium(selected) {
  const project = selected.length === 1 && kind(selected[0]) === 'prjpcb';
  const files = project ? await projectMembers(selected[0]) : selected;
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
  }
  // No paths, grants or commands enter the conversion worker.
  return new Promise((resolve, reject) => {
    const worker = new Worker(path.join(__dirname, 'worker.cjs'), {
      workerData: { stem: projectName, documents },
      transferList: documents.map((d) => d.bytes.buffer),
      resourceLimits: { maxOldGenerationSizeMb: 384, stackSizeMb: 6 },
    });
    const timer = setTimeout(() => {
      reject(new Error('Altium conversion timed out.'));
      void worker.terminate();
    }, 45000);
    worker.once('message', (result) => {
      clearTimeout(timer);
      if (result.error) reject(new Error(result.error));
      else resolve(result);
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
}
function summary({ stats: s, warnings }) {
  const detail = [];
  if (s.sheets)
    detail.push(
      `${s.sheets} sheet(s) · ${s.symbols} symbols · ${s.pins} pins · ${s.wires} wire segments`,
    );
  if (s.layers)
    detail.push(
      `${s.layers} copper layers · ${s.nets} nets · ${s.footprints} footprints\n${s.pads} pads · ${s.tracks} tracks · ${s.vias} vias · ${s.zones} zones`,
    );
  if (s.sheets && s.layers)
    detail.push(`${s.linked} of ${s.footprints} footprints matched by reference.`);
  detail.push('', 'A new KiCad project folder will be created. AD originals stay unchanged.');
  if (warnings.length) detail.push('', ...warnings.map((s) => '• ' + s));
  detail.push(
    '',
    'Review connectivity and geometry before use. AD rules, 3D models, cached copper and some graphics are not transferred.',
  );
  return detail.join('\n');
}
// Publish only native text into an exclusively created child directory. Never
// replace an earlier conversion or write through a reference from the design.
async function publishAltium(parent, bundle, authorize) {
  const dir = await folder(parent);
  const base = stem(bundle.entry) + '-OpenPE';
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
  const written = [];
  try {
    for (const { name, source } of bundle.files) {
      if (!safePart(name) || name.includes('/') || !/\.kicad_(?:pro|sch|pcb)$/i.test(name))
        throw new Error('Invalid Altium output name.');
      if ((await folder(output)) !== output) throw new Error('Import destination changed.');
      authorize();
      const file = path.join(output, name);
      const handle = await fs.open(file, 'wx');
      written.push(file);
      try {
        await handle.writeFile(source, 'utf8');
      } finally {
        await handle.close();
      }
    }
    authorize();
    return path.join(output, bundle.entry);
  } catch (error) {
    if ((await folder(output).catch(() => null)) === output) {
      for (const file of written) await fs.unlink(file).catch(() => {});
      await fs.rmdir(output).catch(() => {});
    }
    throw error;
  }
}
module.exports = { prepareAltium, summary, publishAltium };
