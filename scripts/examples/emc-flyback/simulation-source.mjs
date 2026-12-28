import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import manifest from '../../../resources/example-catalog/sources/emc-flyback/source-manifest.json' with { type: 'json' };

export async function simulationSource(file) {
  if (
    manifest.commit !== 'e1b9a64ac9ac306647fa30094932fb792d17e373' ||
    manifest.license !== 'CC-BY-4.0'
  )
    throw new Error('Review and pin the EMC Flyback source revision before changing its simulation.');
  const bytes = await readFile('resources/example-catalog/sources/emc-flyback/' + file);
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  if (manifest.files.find((entry) => entry.path === file)?.sha256 !== sha256)
    throw new Error(`EMC Flyback pinned source differs: ${file}`);
  return { bytes, sha256, commit: manifest.commit, license: manifest.license };
}

export const controlSource = () => simulationSource('simulation/EMC_flyback_control.lib');
