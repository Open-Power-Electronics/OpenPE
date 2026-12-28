import { lstat, mkdir, open, realpath, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pluginProjectDirectory } from '../generated/plugin-project-format.cjs';
import {
  analysisFilename,
  createAnalysisStaging,
  discardAnalysisStaging,
  publishAnalysisFiles,
  regularDirectory,
  regularFile,
  sameFile,
  withAnalysisFiles,
} from './flat-analysis-files.mjs';
import {
  validatePowerConfig,
  validatePowerResult,
  powerSummary,
} from '../../plugins/power-simulation/host/power-format.mjs';
import { sha256 } from '../../plugins/power-simulation/host/pulsim-resources.mjs';

const directoryName = pluginProjectDirectory('power-simulation@openpe');
const limit = 28 * 1024 * 1024;
const hash = (value) => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const optional = async (operation) =>
  operation.catch((error) => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });

// The entire record is one commit point. Re-encoding validates the exact
// schema, project ownership, checksum and complete grid before replacement.
export function createProjectPowerStore(resolveFile) {
  const grant = resolveFile();
  if (!grant) throw new Error('Save the project before running Pulsim.');
  const project = path.basename(grant);
  const manifestName = analysisFilename(path.parse(project).name, 'manifest.json');
  const directory = path.join(path.dirname(grant), directoryName);
  let parent;
  async function check() {
    if (resolveFile() !== grant) throw new Error('Pulsim project destination changed.');
    await regularDirectory(path.dirname(grant));
    const current = await realpath(path.dirname(grant));
    if (parent && current !== parent) throw new Error('Pulsim project folder changed.');
    parent = current;
  }
  function encode(record) {
    const { basis, solver } = record;
    if (!hash(basis) || !hash(solver)) throw new Error('Invalid Pulsim run identity.');
    const config = validatePowerConfig(record.config);
    const result = validatePowerResult(record.result, config);
    powerSummary(config, result);
    const payload = { format: 'openpe-pulsim-v1', project, basis, solver, config, result };
    const text = JSON.stringify({ ...payload, checksum: sha256(JSON.stringify(payload)) });
    if (Buffer.byteLength(text) > limit) throw new Error('Invalid Pulsim record size.');
    return text;
  }
  async function previous(signal) {
    signal.throwIfAborted();
    await check();
    if (!(await optional(lstat(directory)))) return null;
    await regularDirectory(directory);
    const file = path.join(directory, manifestName);
    const info = await optional(regularFile(file));
    if (!info) return null;
    if (info.size > limit) throw new Error('Invalid saved Pulsim record size.');
    const handle = await open(file, 'r');
    try {
      if (!sameFile(info, await handle.stat())) throw new Error('Pulsim record changed.');
      const buffer = Buffer.alloc(info.size);
      let offset = 0;
      while (offset < buffer.length) {
        signal.throwIfAborted();
        const { bytesRead } = await handle.read(buffer, offset, buffer.length - offset);
        if (!bytesRead) throw new Error('Incomplete Pulsim record.');
        offset += bytesRead;
      }
      const record = JSON.parse(buffer.toString('utf8'));
      if (!buffer.equals(Buffer.from(encode(record))) || !sameFile(info, await regularFile(file)))
        throw new Error('Saved Pulsim record failed verification.');
      await check();
      signal.throwIfAborted();
      return { record, info };
    } finally {
      await handle.close();
    }
  }
  return {
    read: (signal) =>
      withAnalysisFiles(directory, async () => (await previous(signal))?.record ?? null),
    write: (record, signal) =>
      withAnalysisFiles(directory, async () => {
        const text = encode(record);
        const old = await previous(signal);
        await check();
        signal.throwIfAborted();
        await mkdir(directory).catch((error) => {
          if (error.code !== 'EEXIST') throw error;
        });
        const staging = await createAnalysisStaging(directory);
        try {
          await writeFile(path.join(staging, manifestName), text, { flag: 'wx', signal });
          await publishAnalysisFiles({
            directory,
            staging,
            manifestName,
            signal,
            check,
            previousNames: old ? [manifestName] : [],
            previousIdentities: old ? new Map([[manifestName, old.info]]) : undefined,
            nextNames: [manifestName],
          });
        } finally {
          await discardAnalysisStaging(staging, [manifestName]);
        }
      }),
  };
}
