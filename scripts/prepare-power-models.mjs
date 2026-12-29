// Build-time only. Authored, auditable libraries stay separate from the
// circuit compiler and are verified by the ordinary project model store.
import { readFile, mkdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import assert from 'node:assert/strict';
import { atomicWrite } from '../server/atomic-write.mjs';
import { controlSource } from './examples/emc-flyback/simulation-source.mjs';

const projects = {};
async function library(name) {
  const contents = await readFile(
    'resources/example-catalog/simulation/benches/' + name + '.lib',
    'utf8',
  );
  assert.ok(contents.endsWith('\n') && !contents.includes('\r'));
  assert.doesNotMatch(contents, /^\s*\.(?!model |subckt |ends\b)/im);
  return Buffer.from(contents);
}
async function publish(file, content) {
  const old = await readFile(file).catch((error) => {
    if (error.code !== 'ENOENT') throw error;
  });
  if (!old?.equals(content)) await atomicWrite(file, content);
}
const common = await library('devices');
const control = await controlSource();
for (const [stem, name] of Object.entries({
  'emc-flyback': 'emc',
  'boost-pfc': 'pfc',
  'usb-c-buck-boost': 'usb',
  'bldc-inverter': 'bldc',
  'battery-balancer': 'bms',
  'llc-converter': 'llc',
  'synchronous-buck': 'buck',
  'active-clamp-forward': 'acf',
  'synchronous-sepic': 'sepic',
})) {
  // Keep the entire upstream control library byte-for-byte, including its notices.
  const content = Buffer.concat([
    name === 'emc' ? control.bytes : common,
    Buffer.from('\n'),
    await library(name),
  ]);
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
await publish(
  'resources/power-models-lock.json',
  Buffer.from(JSON.stringify({ projects }, null, 2) + '\n'),
);
