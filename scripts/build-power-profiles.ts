import assert from 'node:assert/strict';
import path from 'node:path';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { readProjectModelFile } from '../server/project/model-files.mjs';
import { atomicWrite } from '../server/atomic-write.mjs';
import models from '../resources/power-models-lock.json';
import { projectFromNativeFiles, projectSchematicPages } from '../lib/kicad/project';
import { spiceCircuitForPages } from '../plugins/spice-simulation/domain/spice-circuit';
import {
  powerCircuit,
  unpackPowerProfile,
  type PowerCircuitProfile,
} from '../plugins/spice-simulation/domain/power-circuit';

const { readNativeProject } = createRequire(import.meta.url)('../electron/native-project.cjs');
const profiles: Record<string, PowerCircuitProfile<number>> = {};
const signatures = new Map<string, number>();
function pack(records: Record<string, string>) {
  return Object.fromEntries(
    Object.entries(records).map(([key, signature]) => {
      if (!signatures.has(signature)) signatures.set(signature, signatures.size);
      return [key, signatures.get(signature)!];
    }),
  );
}

for (const [stem, model] of Object.entries(models.projects)) {
  // EMC Flyback has a dedicated compiler and pin signature generator.
  if (stem === 'emc-flyback') continue;
  const entry = path.resolve('examples', stem, stem + '.kicad_pro');
  const project = projectFromNativeFiles(await readNativeProject(entry));
  assert.deepEqual(project.simulationModels, [model], stem);
  const library = await readProjectModelFile(entry, model);
  assert.ok(library, stem);
  const definitions = new Map<string, number>();
  const lines = library.toString('utf8').replace(/\n\+\s*/g, ' ');
  for (const [, name, ports] of lines.matchAll(/^\.subckt (\w+) (.+)$/gm)) {
    assert.ok(!definitions.has(name), name);
    definitions.set(name, ports.split(' params:')[0].trim().split(/\s+/).length);
  }
  const pages = projectSchematicPages(project);
  const { devices, profile } = powerCircuit(spiceCircuitForPages(pages), stem);
  for (const [ref, { part, terminals, kind, fields }] of devices) {
    assert.equal(part.unit || 1, 1, ref);
    if (kind === 'off') continue;
    assert.ok(/^[A-Za-z_]+\d+$/.test(ref), ref);
    if (kind === 'SUBCKT') {
      assert.equal(fields['Sim.Library'], model.file, ref);
      const name = fields['Sim.Name'];
      assert.match(name, /^PE_\w+$/);
      const pins = fields['Sim.Pins'].split(' ');
      assert.equal(pins.length, definitions.get(name), ref + ' ' + name);
      pins.forEach((pin, index) => {
        const [number, port] = pin.split('=');
        assert.equal(port, String(index + 1), ref);
        assert.ok(terminals.has(number), ref + ' ' + pin);
      });
    } else {
      assert.equal(kind, ref[0], ref);
      assert.deepEqual([...terminals.keys()].sort(), ['1', '2'], ref);
      assert.equal(fields['Sim.Pins'], '1=+ 2=-', ref);
    }
  }
  profiles[stem] = { ...profile, symbols: pack(profile.symbols), parts: pack(profile.parts) };
  assert.deepEqual(unpackPowerProfile(profiles[stem], [...signatures.keys()]), profile, stem);
  console.log(stem, devices.size, 'physical references,', profile.nets.length, 'pin groups');
}
const file = 'plugins/spice-simulation/domain/power-spice-profiles.json';
const bytes = Buffer.from(
  JSON.stringify({ signatures: [...signatures.keys()], profiles }, null, 2) + '\n',
);
const old = await readFile(file).catch((error: NodeJS.ErrnoException) => {
  if (error.code !== 'ENOENT') throw error;
});
if (!old?.equals(bytes)) await atomicWrite(file, bytes);
