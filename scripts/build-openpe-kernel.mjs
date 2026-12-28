import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstat, readFile, readdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { writeGeneratedFile } from './write-generated-file.mjs';

const crate = 'rust';
const target = 'wasm32-unknown-unknown';
const artifact = 'public/openpe-kernel.wasm';
const receipt = crate + '/target/openpe-kernel.sha256';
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
  if (!(await lstat(crate)).isDirectory() || !(await lstat('rust-toolchain.toml')).isFile())
    throw new Error('Expected local OpenPE kernel sources.');
  hash.update(await source('rust-toolchain.toml')).update('\0');
  // Cargo output shares the crate root with the domain modules. Never hash
  // a previous build or follow a linked directory while collecting sources.
  const files = ['Cargo.toml', 'Cargo.lock'];
  async function visit(prefix) {
    for (const entry of await readdir(crate + '/' + prefix, { withFileTypes: true })) {
      const path = prefix + entry.name;
      if (entry.isSymbolicLink()) throw new Error('Unexpected Rust source link ' + path);
      if (path === 'target') continue;
      if (entry.isDirectory()) await visit(path + '/');
      else if (entry.isFile() && path.endsWith('.rs')) files.push(path);
    }
  }
  await visit('');
  for (const path of files.sort()) {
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
    const stamp = await lstat(receipt);
    if (!info.isFile() || info.size > 2_000_000 || !stamp.isFile()) return false;
    const expected = key + ' ' + digest(await readFile(artifact)) + '\n';
    return stamp.size === expected.length && (await readFile(receipt, 'utf8')) === expected;
  } catch (error) {
    if (error.code === 'ENOENT') return false;
    throw error;
  }
}

export function cargoKernel(commands) {
  try {
    for (const command of commands)
      execFileSync('cargo', [...command, ...args], { stdio: 'inherit', windowsHide: true });
  } catch (error) {
    if (error.code === 'ENOENT')
      throw new Error(
        'Building the OpenPE kernel requires Cargo and the toolchain in rust-toolchain.toml. See docs/DEVELOPMENT.md.',
      );
    throw error;
  }
}

export async function buildOpenPEKernel(force = false) {
  const key = await inputs();
  if (!force && (await current(key))) return;
  cargoKernel([['build', '--release', '--target', target]]);
  const bytes = await readFile(crate + '/target/' + target + '/release/openpe_kernel.wasm');
  const module = await WebAssembly.compile(bytes);
  if (WebAssembly.Module.imports(module).length || bytes.length > 2_000_000)
    throw new Error('Unexpected OpenPE kernel.');
  if ((await inputs()) !== key)
    throw new Error('OpenPE kernel sources changed during compilation.');
  await writeGeneratedFile(artifact, bytes);
  await writeGeneratedFile(receipt, key + ' ' + digest(bytes) + '\n');
  console.log('Prepared OpenPE kernel', bytes.length, 'bytes', digest(bytes));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [, , option, ...extra] = process.argv;
  if (extra.length || ![undefined, '--force', '--verify'].includes(option))
    throw new Error('Expected at most one of --force or --verify.');
  // A release runner receives the tested artifact and must never replace it
  // with a platform-local build when a file is missing or stale.
  if (option === '--verify') {
    if (!(await current(await inputs())))
      throw new Error('The shared OpenPE kernel is missing or does not match this checkout.');
  } else await buildOpenPEKernel(option === '--force');
}
