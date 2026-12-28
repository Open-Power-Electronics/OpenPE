import { execFile } from 'node:child_process';
import { constants, statSync } from 'node:fs';
import { access, lstat, opendir } from 'node:fs/promises';
import os from 'node:os';
import { join, posix, win32 } from 'node:path';
import { promisify } from 'node:util';
import { agentName, isAgentProvider } from '../generated/agent-provider-format.mjs';
import {
  agentLaunchers,
  windowsClaudeNpmLaunch,
  windowsCodexNpmLaunch,
  windowsDeepSeekDesktopLaunch,
  windowsDeepSeekNpmLaunch,
} from './provider-runtime.mjs';

const exec = promisify(execFile);
const regular = (file) => statSync(file, { throwIfNoEntry: false })?.isFile() === true;
const version = /^\d{1,8}(?:\.\d{1,8}){1,3}(?:-[a-zA-Z0-9.-]{1,48})?$/;
const hash = /^[a-f0-9]{16,64}$/i;
const nodeVersion = /^v\d{1,4}\.\d{1,4}\.\d{1,4}$/;

// Inspect one bounded level only. A hash is a build key, never a version number.
export async function versionFolders(root, kind) {
  const found = [];
  try {
    if (!(await lstat(root)).isDirectory()) return [];
    let visited = 0;
    for await (const entry of await opendir(root)) {
      if (++visited > 128) break;
      if (!entry.isDirectory()) continue;
      const name = entry.name;
      if (
        kind === 'node'
          ? !nodeVersion.test(name)
          : !version.test(name) && !(kind === 'codex' && hash.test(name))
      )
        continue;
      const meta = await lstat(join(root, name)).catch((error) => {
        if (error.code !== 'ENOENT') throw error;
      });
      if (meta?.isDirectory()) found.push({ name, time: meta.mtimeMs });
    }
  } catch (error) {
    if (!['ENOENT', 'ENOTDIR', 'EACCES', 'EPERM'].includes(error.code)) throw error;
  }
  return found
    .sort((a, b) => {
      if (hash.test(a.name) !== hash.test(b.name)) return hash.test(a.name) ? 1 : -1;
      if (hash.test(a.name)) return b.time - a.time || a.name.localeCompare(b.name);
      return b.name.localeCompare(a.name, 'en', { numeric: true });
    })
    .map((item) => item.name);
}

export function validCliPath(id, file, platform = process.platform) {
  if (
    !isAgentProvider(id) ||
    typeof file !== 'string' ||
    file.length > 4096 ||
    /[\x00-\x1f\x7f]/.test(file)
  )
    return false;
  const windows = platform === 'win32';
  const path = windows ? win32 : posix;
  if (!path.isAbsolute(file) || path.normalize(file) !== file) return false;
  if (windows && !/^[a-z]:\\[^:]+$/i.test(file)) return false;
  const name = path.basename(file);
  return agentLaunchers[id].commands.some((command) =>
    windows
      ? name.toLowerCase() === command + '.exe' ||
        (id !== 'antigravity' && name.toLowerCase() === command + '.cmd')
      : name === command,
  );
}

// GUI sessions may omit the Node installation needed by #!/usr/bin/env node.
// Preserve existing priorities and extend only the child's PATH.
function posixEnv(platform, home, env, file) {
  const dirs = new Set((env.PATH || '/usr/bin:/bin').split(':'));
  const bin = posix.dirname(file);
  if (bin.startsWith(posix.join(home, '.nvm/versions/node/')) && !bin.includes(':')) dirs.add(bin);
  dirs.add(posix.join(home, '.local/bin'));
  dirs.add('/usr/local/bin');
  dirs.add(platform === 'darwin' ? '/opt/homebrew/bin' : '/home/linuxbrew/.linuxbrew/bin');
  return { ...env, PATH: [...dirs].join(':') };
}

async function* candidates(id, platform, env, home, run, folders) {
  const windows = platform === 'win32';
  const path = windows ? win32 : posix;
  const { LOCALAPPDATA: local, APPDATA: roaming } = env;
  const [command] = agentLaunchers[id].commands;
  const npm =
    windows && roaming && path.isAbsolute(roaming) && path.join(roaming, 'npm', command + '.cmd');
  if (npm && id === 'codex') yield npm;
  let matches = [];
  try {
    const { stdout } = await run(windows ? 'where.exe' : 'which', [command], {
      windowsHide: true,
      timeout: 5000,
      maxBuffer: 64 * 1024,
    });
    matches = stdout.trim().split(/\r?\n/).slice(0, 32);
  } catch {
    // Desktop launches often inherit an incomplete PATH.
  }
  yield* matches;
  if (windows) {
    if (npm && id !== 'antigravity' && id !== 'codex') yield npm;
    if (id === 'pi') {
      yield path.join(home, '.pi/agent/bin/pi.cmd');
      if (env.PI_CODING_AGENT_DIR && path.isAbsolute(env.PI_CODING_AGENT_DIR))
        yield path.join(env.PI_CODING_AGENT_DIR, 'bin/pi.cmd');
    }
    if (id === 'claude') yield path.join(home, '.local/bin/claude.exe');
    if (local && path.isAbsolute(local)) {
      if (id === 'codex') yield path.join(local, 'Programs/OpenAI/Codex/bin/codex.exe');
      if (id === 'antigravity') yield path.join(local, 'agy/bin/agy.exe');
      yield path.join(local, 'Microsoft/WinGet/Links', command + '.exe');
      if (id === 'codex') {
        const root = path.join(local, 'OpenAI/Codex/bin');
        for (const dir of await folders(root, id)) yield path.join(root, dir, 'codex.exe');
        yield path.join(root, 'codex.exe');
      }
      if (id === 'deepseek') {
        for (const app of ['DeepSeek Harness', 'deepseek-harness', 'dsh-desktop'])
          yield path.join(local, 'Programs', app, 'resources/runtime/cli/bin/dsh.cmd');
      }
    }
    if (id === 'antigravity') yield path.join(home, '.gemini/bin/agy.exe');
    if (id === 'claude' && roaming && path.isAbsolute(roaming)) {
      const root = path.join(roaming, 'Claude/claude-code');
      for (const dir of await folders(root, id)) yield path.join(root, dir, 'claude.exe');
    }
    return;
  }
  const mac = platform === 'darwin';
  const bins = [path.join(home, '.local/bin'), '/usr/local/bin'];
  if (mac) bins.push('/opt/homebrew/bin');
  if (id === 'pi') {
    bins.push(path.join(home, '.pi/agent/bin'));
    if (env.PI_CODING_AGENT_DIR && path.isAbsolute(env.PI_CODING_AGENT_DIR))
      bins.push(path.join(env.PI_CODING_AGENT_DIR, 'bin'));
  }
  bins.push(
    '/usr/bin',
    path.join(home, '.npm-global/bin'),
    path.join(home, '.volta/bin'),
    mac ? path.join(home, 'Library/pnpm') : path.join(home, '.local/share/pnpm'),
  );
  if (!mac) bins.push('/home/linuxbrew/.linuxbrew/bin', path.join(home, '.nix-profile/bin'));
  if (id === 'antigravity') bins.push(path.join(home, '.gemini/bin'));
  for (const bin of bins) yield path.join(bin, command);
  const nvm = path.join(home, '.nvm/versions/node');
  for (const dir of await folders(nvm, 'node')) yield path.join(nvm, dir, 'bin', command);
  if (!mac) return;
  if (id === 'claude') {
    const root = path.join(home, 'Library/Application Support/Claude/claude-code');
    for (const dir of await folders(root, id)) {
      yield path.join(root, dir, 'claude.app/Contents/MacOS/claude');
      yield path.join(root, dir, 'claude');
    }
  }
  for (const apps of ['/Applications', path.join(home, 'Applications')]) {
    if (id === 'codex') {
      for (const app of ['Codex.app', 'ChatGPT.app']) {
        const root = path.join(apps, app, 'Contents/Resources');
        yield path.join(root, 'codex-cli/bin/codex');
        yield path.join(root, 'codex-cli/CodexCLI.app/Contents/MacOS/codex');
        yield path.join(root, 'codex');
      }
    }
    if (id === 'deepseek')
      yield path.join(apps, 'DeepSeek Harness.app/Contents/Resources/runtime/cli/bin/dsh');
  }
}

async function windowsShim(id, file, exists, run, env) {
  if (id === 'codex') return windowsCodexNpmLaunch(file, exists);
  if (id === 'claude') return windowsClaudeNpmLaunch(file, exists);
  if (id === 'deepseek') {
    return (
      windowsDeepSeekDesktopLaunch(file, exists) ??
      windowsDeepSeekNpmLaunch(file, exists, run, env.ProgramFiles)
    );
  }
  if (id === 'pi') {
    const dir = win32.dirname(file);
    const entry = [
      win32.join(dir, 'pi-launcher.js'),
      ...agentLaunchers.pi.entries.map((name) => win32.join(dir, 'node_modules', name)),
    ].find(exists);
    if (entry)
      return {
        file: process.execPath,
        args: [entry],
        env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
      };
  }
}

/** @returns {Promise<{file:string, args:string[], env:NodeJS.ProcessEnv, selectedPath?:string}>} */
export async function resolveAgent(id, options = {}) {
  if (!isAgentProvider(id)) throw new Error('Unknown agent.');
  const platform = options.platform ?? process.platform;
  const windows = platform === 'win32';
  const env = options.env ?? process.env;
  const home = options.home ?? (windows ? env.USERPROFILE : undefined) ?? os.homedir();
  const run = options.exec ?? exec;
  const exists = options.exists ?? regular;
  const manual = options.selectedPath !== undefined;
  const files = manual
    ? [options.selectedPath]
    : candidates(id, platform, env, home, run, options.versionFolders ?? versionFolders);
  const seen = new Set();
  for await (const file of files) {
    if (!validCliPath(id, file, platform)) continue;
    const key = windows ? file.toLowerCase() : file;
    if (seen.has(key)) continue;
    seen.add(key);
    try {
      if (!exists(file)) continue;
      if (windows && /\.cmd$/i.test(file)) {
        const launch = await windowsShim(id, file, exists, run, env);
        if (launch) return launch;
        continue;
      }
      if (!windows && !options.exists) await access(file, constants.X_OK);
      return { file, args: [], env: windows ? process.env : posixEnv(platform, home, env, file) };
    } catch (error) {
      if (!['ENOENT', 'ENOTDIR', 'EACCES', 'EPERM', 'ELOOP'].includes(error.code)) throw error;
    }
  }
  const name = agentName(id);
  const commands = agentLaunchers[id].commands.join(' or ');
  throw new Error(
    manual
      ? `The selected ${name} CLI is unavailable. Choose a valid ${commands} launcher or use automatic detection.`
      : `Could not detect ${name} (${commands}).`,
  );
}
