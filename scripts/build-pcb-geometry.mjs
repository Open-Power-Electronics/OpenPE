import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstat, readFile, readdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { writeGeneratedFile } from './write-generated-file.mjs';

const crate = 'rust/pcb-geometry';
const target = 'wasm32-unknown-unknown';
const artifact = 'public/pcb-geometry.wasm';
const receipt = crate + '/target/pcb-geometry.sha256';
const args = [
  '--offline',
  '--locked',
  '--manifest-path',
  crate + '/Cargo.toml',
  '--target-dir',
  crate + '/target',
];
const digest = (data) => createHash('sha256').update(data).digest('hex');

async function inputs() {
  const hash = createHash('sha256');
  // The same module ships on all three hosts. Normalise checkout line endings
  // and directory separators when identifying the Rust inputs.
  const source = async (path) => (await readFile(path, 'utf8')).replaceAll('\r\n', '\n');
  hash.update(await source('rust-toolchain.toml')).update('\0');
  const files = (await readdir(crate + '/src', { recursive: true }))
    .filter((name) => name.endsWith('.rs'))
    .map((name) => name.replaceAll('\\', '/'))
    .sort();
  for (const path of ['Cargo.toml', 'Cargo.lock', ...files.map((name) => 'src/' + name)]) {
    hash
      .update(path)
      .update('\0')
      .update(await source(crate + '/' + path))
      .update('\0');
  }
  return hash.update(await source(fileURLToPath(import.meta.url))).digest('hex');
}

async function current(key) {
  try {
    const info = await lstat(artifact);
    if (!info.isFile() || info.size > 2_000_000) return false;
    const bytes = await readFile(artifact);
    return (await readFile(receipt, 'utf8')) === key + ' ' + digest(bytes) + '\n';
  } catch (error) {
    if (error.code === 'ENOENT') return false;
    throw error;
  }
}

export function cargoGeometry(commands) {
  try {
    for (const command of commands)
      execFileSync('cargo', [...command, ...args], { stdio: 'inherit', windowsHide: true });
  } catch (error) {
    if (error.code === 'ENOENT')
      throw new Error(
        'Building PCB geometry requires Cargo and the toolchain in rust-toolchain.toml. See docs/DEVELOPMENT.md.',
      );
    throw error;
  }
}

export async function buildPCBGeometry(force = false) {
  const key = await inputs();
  if (!force && (await current(key))) return;
  cargoGeometry([['build', '--release', '--target', target]]);
  const bytes = await readFile(crate + '/target/' + target + '/release/openpe_pcb_geometry.wasm');
  const module = await WebAssembly.compile(bytes);
  if (WebAssembly.Module.imports(module).length || bytes.length > 2_000_000)
    throw new Error('Unexpected PCB geometry module.');
  if ((await inputs()) !== key) throw new Error('PCB geometry sources changed during compilation.');
  await writeGeneratedFile(artifact, bytes);
  await writeGeneratedFile(receipt, key + ' ' + digest(bytes) + '\n');
  console.log('Prepared PCB geometry', bytes.length, 'bytes', digest(bytes));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  await buildPCBGeometry(process.argv.includes('--force'));
