import { createHash } from 'node:crypto';
import { opendir, realpath } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { readPluginFile } from './plugin-metadata.mjs';

const catalogLimit = 2000;
const packageName = /^(?:@[a-z\d][a-z\d._-]*\/)?[a-z\d][a-z\d._-]*$/i;

function configuredPackage(id, name, scope, marketplace) {
  return {
    id,
    name,
    scope,
    marketplace,
    description: '',
    version: '',
    origin: 'agent',
    installed: true,
    enabled: null,
    managed: true,
  };
}

function piPackage(source) {
  const npm = /^npm:((?:@[a-z\d][a-z\d._-]*\/)?[a-z\d][a-z\d._-]*)(?:@.+)?$/i.exec(source);
  if (npm) return configuredPackage(npm[1], npm[1], 'user', 'npm');
  const git = /^(?:git:|(?:https?|ssh):\/\/)/i.test(source);
  const base = git
    ? source
        .replace(/^git:(?!\/\/)/, '')
        .trimStart()
        .split(/[?#]/, 1)[0]
        .replace(/^(?:[a-z]+:\/\/[^/]*|git@[^:]+:)/i, '')
    : source;
  const leaf = git
    ? path.posix
        .basename(base)
        .split('@', 1)[0]
        .replace(/\.git$/, '')
    : path.win32.basename(base);
  const label = git ? 'Git package' : 'Local package';
  const name = /^[\p{L}\p{N}][\p{L}\p{N} ._-]{0,159}$/u.test(leaf) ? leaf : label;
  // Never send file paths, remote URLs, credentials or pinned source specs to the renderer.
  const id = createHash('sha256').update(source).digest('hex');
  return configuredPackage(id, name, 'user', label);
}

export function readPiPluginList(stdout) {
  const lines = stdout.trimEnd().split(/\r?\n/);
  if (lines.length === 1 && lines[0] === 'No packages installed.') return [];
  const unsupported = new Error('Pi returned an unsupported package list. Update Pi and refresh.');
  if (lines.shift() !== 'User packages:' || !lines.length) throw unsupported;
  const plugins = new Map();
  for (const line of lines) {
    if (/^ {4}/.test(line)) continue; // Native list may include a resolved installation path.
    const source = /^ {2}(\S[^\x00-\x1f\x7f]*?)\s*(?: \(filtered\))?$/.exec(line)?.[1];
    if (!source || source.length > 1024 || plugins.size >= catalogLimit) throw unsupported;
    const plugin = piPackage(source);
    plugins.set(plugin.id, plugin);
  }
  if (!plugins.size) throw unsupported;
  return [...plugins.values()];
}

export async function readDeepSeekPluginBundles(
  signal,
  home = process.env.DSH_HOME?.trim() ? process.env.DSH_HOME : path.join(os.homedir(), '.dsh'),
) {
  const plugins = [];
  let profiles;
  let directory;
  try {
    const expandedHome = /^~(?:[/\\]|$)/.test(home) ? path.join(os.homedir(), home.slice(2)) : home;
    profiles = path.join(await realpath(expandedHome), 'profiles');
    if (path.relative(profiles, await realpath(profiles)))
      throw new Error('Profiles must be inside the Harness home.');
    directory = await opendir(profiles);
  } catch (error) {
    if (error.code === 'ENOENT') return { plugins, warning: '' };
    throw new Error('Could not read the DeepSeek Harness profiles directory.');
  }
  let inspected = 0;
  let readable = 0;
  let unreadable = 0;
  let limited = false;
  for await (const entry of directory) {
    if (signal.aborted) throw new Error('Plugin operation cancelled.');
    if (++inspected > 128) {
      limited = true;
      break;
    }
    if (!entry.isDirectory() || entry.name.startsWith('.') || entry.name === 'node_modules')
      continue;
    try {
      const root = path.join(profiles, entry.name);
      const bytes = await readPluginFile(root, 'package.json', { limit: 128_000, signal });
      const manifest = JSON.parse(bytes.toString('utf8'));
      const bundles = manifest?.dsh?.profile?.bundles;
      const dependencies = manifest?.dependencies ?? {};
      if (
        typeof dependencies !== 'object' ||
        Array.isArray(dependencies) ||
        !Array.isArray(bundles) ||
        bundles.length > catalogLimit ||
        bundles.some(
          (bundle) =>
            typeof bundle !== 'string' || bundle.length > 160 || !packageName.test(bundle),
        )
      )
        throw new Error('Invalid profile bundle declarations.');
      readable++;
      for (const bundle of new Set(bundles)) {
        if (!Object.hasOwn(dependencies, bundle) || typeof dependencies[bundle] !== 'string')
          continue;
        if (plugins.length === catalogLimit) {
          limited = true;
          break;
        }
        plugins.push(configuredPackage(bundle, bundle, entry.name, `${entry.name} profile`));
      }
      if (limited) break;
    } catch (error) {
      if (error.code !== 'ENOENT') unreadable++;
    }
  }
  if (unreadable && !readable)
    throw new Error('Could not read the DeepSeek Harness profile manifests.');
  const warning = [
    unreadable ? 'Some DeepSeek Harness profile manifests could not be read.' : '',
    limited ? 'The DeepSeek Harness inventory exceeded the supported size.' : '',
  ]
    .filter(Boolean)
    .join(' ');
  return { plugins, warning };
}
