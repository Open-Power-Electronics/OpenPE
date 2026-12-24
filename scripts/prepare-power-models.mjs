// Build-time only. Authored, auditable libraries stay separate from the
// circuit compiler and are verified by the ordinary project model store.
import { readFile, mkdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import assert from 'node:assert/strict';
import { atomicWrite } from '../server/atomic-write.mjs';

const projects = {};
async function library(name) {
  const contents = await readFile(
    'resources/example-catalog/simulation/benches/' + name + '.lib',
    'utf8',
  );
  assert.ok(contents.endsWith('\n') && !contents.includes('\r'));
  assert.doesNotMatch(contents, /^\s*\.(?!model |subckt |ends\b)/im);
  return contents;
}
async function publish(file, content) {
  const old = await readFile(file, 'utf8').catch((error) => {
    if (error.code !== 'ENOENT') throw error;
  });
  if (content !== old) await atomicWrite(file, Buffer.from(content));
}
const common = await library('devices');
for (const [stem, name] of Object.entries({
  'pfc-boost-stm32': 'pfc',
  'usb-c-buck-boost': 'usb',
  'bldc-inverter': 'bldc',
  'battery-balancer': 'bms',
  'llc-converter': 'llc',
})) {
  const content = common + '\n' + (await library(name));
  const file = 'models/OpenPE_' + name.toUpperCase() + '.lib';
  const destination = path.join('examples', stem, file);
  await mkdir(path.dirname(destination), { recursive: true });
  await publish(destination, content);
  projects[stem] = {
    id: 'openpe-' + name,
    sha256: createHash('sha256').update(content).digest('hex'),
    file,
  };
}
await publish('resources/power-models-lock.json', JSON.stringify({ projects }, null, 2) + '\n');
