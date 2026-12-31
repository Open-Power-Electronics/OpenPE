import { execFile } from 'node:child_process';
import { posix, win32 as path } from 'node:path';
import { promisify, stripVTControlCharacters } from 'node:util';

const exec = promisify(execFile);

// Read the host's PATH directly. A GUI environment need not have which, and
// decoding where.exe output as UTF-8 loses some Windows installation paths.
// Check short batches concurrently, but always yield in PATH order.
export async function* pathExecutables(platform, env, names, exists, limit, signal) {
  const windows = platform === 'win32';
  const paths = windows ? path : posix;
  const value = env.PATH ?? (windows ? env.Path : undefined) ?? '';
  const seen = new Set();
  const candidates = [];
  for (let dir of value.split(paths.delimiter, 256)) {
    if (windows) {
      dir = dir.trim();
      if (dir.startsWith('"') && dir.endsWith('"')) dir = dir.slice(1, -1);
      if (!/^[a-z]:[\\/][^:]*$/i.test(dir)) continue;
    }
    if (
      !paths.isAbsolute(dir) ||
      dir.length > 4080 ||
      /[\x00-\x1f\x7f]/.test(dir) ||
      dir.split(windows ? /[\\/]/ : '/').includes('..')
    )
      continue;
    const key = paths.normalize(windows ? dir.toLowerCase() : dir);
    if (seen.has(key)) continue;
    seen.add(key);
    for (const name of names) candidates.push(paths.join(dir, name));
  }
  for (let offset = 0; offset < candidates.length; offset += 8) {
    signal?.throwIfAborted();
    const batch = candidates.slice(offset, offset + 8);
    // Observe rejections even for unused entries. A slow or broken directory
    // later in PATH must not hold up an earlier successful match.
    const checks = batch.map(async (file) => {
      try {
        return { found: await exists(file) };
      } catch (error) {
        return { error };
      }
    });
    for (let index = 0; index < batch.length; index++) {
      const { found, error } = await checks[index];
      signal?.throwIfAborted();
      if (error && !['ENOENT', 'ENOTDIR', 'EACCES', 'EPERM', 'ELOOP'].includes(error.code))
        throw error;
      if (!found) continue;
      yield batch[index];
      if (--limit === 0) return;
    }
  }
}

// These executable names and package entry points are owned by the service.
// Renderer input never selects a program, package, path or argument.
export const agentLaunchers = {
  codex: { commands: ['codex'] },
  claude: { commands: ['claude'] },
  deepseek: { commands: ['dsh'] },
  antigravity: { commands: ['agy'] },
  pi: {
    commands: ['pi'],
    entries: [
      '@earendil-works/pi-coding-agent/dist/bundle/cli.js',
      '@earendil-works/pi-coding-agent/dist/cli.js',
      '@mariozechner/pi-coding-agent/dist/cli.js',
    ],
  },
};

const windowsCodexTargets = {
  x64: 'x86_64-pc-windows-msvc',
  arm64: 'aarch64-pc-windows-msvc',
};

export async function windowsCodexNpmLaunch(shim, exists) {
  const target = windowsCodexTargets[process.arch];
  if (!target) return;
  const modules = path.join(path.dirname(shim), 'node_modules');
  const packageRoot = path.join(modules, '@openai', 'codex');
  if (!(await exists(path.join(packageRoot, 'bin', 'codex.js')))) return;
  const executable = path.join(
    '@openai',
    `codex-win32-${process.arch}`,
    'vendor',
    target,
    'bin',
    'codex.exe',
  );
  // npm can install the platform package under Codex or hoist it into the same prefix.
  for (const directory of [path.join(packageRoot, 'node_modules'), modules]) {
    const file = path.join(directory, executable);
    if (await exists(file))
      return {
        file,
        args: [],
        env: { ...process.env, CODEX_MANAGED_BY_NPM: '1', CODEX_MANAGED_PACKAGE_ROOT: packageRoot },
      };
  }
}

export async function windowsClaudeNpmLaunch(shim, exists) {
  const file = path.join(
    path.dirname(shim),
    'node_modules',
    '@anthropic-ai',
    'claude-code',
    'bin',
    'claude.exe',
  );
  if (await exists(file)) return { file, args: [], env: process.env };
}

// Mirror the vendor's resources/runtime/cli/bin/dsh.cmd without running a shell.
// Only this distribution uses the vendor's Electron, never OpenPE's executable.
export async function windowsDeepSeekDesktopLaunch(shim, exists) {
  const resources = path.resolve(path.dirname(shim), '../../..');
  if (
    path.basename(resources).toLowerCase() !== 'resources' ||
    path.join(resources, 'runtime/cli/bin/dsh.cmd').toLowerCase() !== shim.toLowerCase()
  )
    return;
  const file = path.join(resources, '..', 'DeepSeek Harness.exe');
  const archive = path.join(resources, 'app.asar');
  const entry = path.join(archive, 'dsh/node_modules/@deepseek-ai/dsh-desktop-host/lib/cli.js');
  if (!(await exists(file)) || !((await exists(archive)) || (await exists(entry)))) return;
  return {
    file,
    selectedPath: shim,
    args: ['--expose-internals', entry],
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
  };
}

/**
 * @param {string} shim
 * @param {(file: string) => boolean | Promise<boolean>} exists
 * @param {(file: string, args: string[], options: {env?: NodeJS.ProcessEnv, windowsHide?: boolean, timeout?: number, maxBuffer?: number, signal?: AbortSignal}) => Promise<{stdout: string}>} [run]
 * @param {Partial<NodeJS.ProcessEnv>} [host]
 * @param {AbortSignal} [signal]
 */
export async function windowsDeepSeekNpmLaunch(
  shim,
  exists,
  run = exec,
  host = process.env,
  signal,
) {
  if (!path.isAbsolute(shim)) return;
  const directory = path.dirname(shim);
  const entry = path.join(directory, 'node_modules', '@deepseek-ai', 'dsh', 'lib', 'bin.js');
  if (!(await exists(entry))) return;
  const env = { ...process.env };
  for (const key of Object.keys(env))
    if (key.toUpperCase() === 'ELECTRON_RUN_AS_NODE') delete env[key];
  // Harness native loader support follows its external Node installation, not
  // the Electron version hosting OpenPE. Never substitute process.execPath.
  // Keep discovery within ten seconds, with at most eight PATH candidates.
  const deadline = performance.now() + 10000;
  const remainingTimeout = () =>
    Math.max(0, Math.min(5000, Math.ceil(deadline - performance.now())));
  const inspected = new Set();
  async function inspect(file, found = false) {
    signal?.throwIfAborted();
    if (!/^[a-z]:\\[^:]+$/i.test(file) || path.basename(file).toLowerCase() !== 'node.exe') return;
    const identity = file.toLowerCase();
    if (inspected.has(identity) || (!found && !(await exists(file)))) return;
    signal?.throwIfAborted();
    inspected.add(identity);
    const timeout = remainingTimeout();
    if (!timeout) return;
    try {
      const { stdout } = await run(
        file,
        [
          '--eval',
          'process.stdout.write(JSON.stringify({node:process.versions.node,electron:process.versions.electron??null}))',
        ],
        {
          // A misidentified Electron executable must stay headless for this
          // probe, then be rejected by its runtime metadata.
          env: { ...env, ELECTRON_RUN_AS_NODE: '1' },
          windowsHide: true,
          timeout,
          signal,
          maxBuffer: 4096,
        },
      );
      const metadata = JSON.parse(stdout);
      if (
        typeof metadata?.node !== 'string' ||
        !/^\d+\.\d+\.\d+$/.test(metadata.node) ||
        metadata.electron !== null
      )
        return;
      // Current DeepSeek Harness requires Node >=24.9.0.
      const [major, minor] = metadata.node.split('.').map(Number);
      if (major < 24 || (major === 24 && minor < 9)) return;
      return { file, args: [entry], env };
    } catch {
      signal?.throwIfAborted();
      // Continue only to another discovered Node executable, never Electron.
    }
  }
  const sibling = await inspect(path.join(directory, 'node.exe'));
  if (sibling) return sibling;
  for await (const file of pathExecutables('win32', host, ['node.exe'], exists, 8, signal)) {
    if (!remainingTimeout()) break;
    const launch = await inspect(file, true);
    if (launch) return launch;
  }
  const programFiles = host.ProgramFiles;
  if (programFiles && path.isAbsolute(programFiles)) {
    const installed = await inspect(path.join(programFiles, 'nodejs', 'node.exe'));
    if (installed) return installed;
  }
  throw Object.assign(
    new Error(
      'DeepSeek Harness requires an external Node.js 24.9.0 or newer executable. Install Node.js on PATH and restart OpenPE.',
    ),
    { code: 'OPENPE_DEEPSEEK_NODE' },
  );
}

export const piToolAllowlistFlag = '--tools';

// A rejected execFile includes native stderr in its message. Keep probe
// diagnostics local, and accept help on either stream only on successful exit.
export async function probeCli(launch, args, options) {
  const version = args[0] === '--version';
  const phase = version ? 'version check' : 'capability check';
  const { signal } = options;
  signal?.throwIfAborted();
  try {
    const { stdout, stderr } = await (options.exec || exec)(
      launch.file,
      [...launch.args, ...args],
      {
        env: launch.env,
        windowsHide: true,
        timeout: options.timeoutMs || 10000,
        maxBuffer: 1024 * 1024,
        signal,
      },
    );
    signal?.throwIfAborted();
    return stripVTControlCharacters(version ? stdout : [stdout, stderr].join('\n')).trim();
  } catch (error) {
    signal?.throwIfAborted();
    const reason = error.killed ? 'timed out' : 'failed';
    throw new Error(
      'The CLI ' + phase + ' ' + reason + '. Check the installation and detect again.',
    );
  }
}

function advertisesFlag(usage, flag) {
  return new RegExp('(?:^|\\s)' + flag + '(?=\\s|[,=]|$)', 'm').test(usage);
}

// Check availability and report native effort control independently. The
// actual turn still verifies isolation and the chosen model's own controls.
export async function probeCapabilities(id, launch, options) {
  if (id === 'pi') await verifyPiIsolation(launch, options);
  if (id === 'antigravity') await verifyAntigravity(launch, options);
  if (id === 'deepseek') {
    const help = await probeCli(launch, ['--help'], options);
    if (!advertisesFlag(help, '--patch') || !advertisesFlag(help, '--profile'))
      throw new Error(
        'Update DeepSeek Harness to a version with profile patch support, then detect again in Agent connections.',
      );
    return undefined;
  }
  if (id === 'claude') {
    const help = await probeCli(launch, ['--help'], options);
    if (!advertisesFlag(help, '--bare'))
      throw new Error('Update Claude Code for isolated model discovery and detect again.');
    return advertisesFlag(help, '--effort');
  }
  return true;
}

// Only the native CLI can host the named, tool-restricted ACP agent.
export async function verifyAntigravity(launch, options = {}) {
  const usage = await probeCli(launch, ['acp', '--help'], options);
  if (
    !['--agent', '--disable-telemetry', '--log-file', '--include-default-customizations'].every(
      (flag) => advertisesFlag(usage, flag),
    )
  )
    throw new Error(
      'Update Antigravity CLI to a version with custom ACP agent support and detect again.',
    );
}
export const piIsolationFlags = [
  '--no-tools',
  '--no-extensions',
  '--no-skills',
  '--no-prompt-templates',
  '--no-context-files',
  '--no-mcp',
  '--no-approve',
  '--offline',
  '--no-session',
];

export const codexIsolationArgs = [
  'features.shell_tool=false',
  'web_search="disabled"',
  'mcp_servers={}',
].flatMap((setting) => ['-c', setting]);

export const rawCodexIsolationArgs = [
  ...codexIsolationArgs,
  ...[
    'features.plugins=false',
    'features.multi_agent=false',
    'features.memories=false',
    'project_doc_max_bytes=0',
  ].flatMap((setting) => ['-c', setting]),
];

// Check the installed CLI's own flags without starting a conversation. Never
// fall back to an older invocation that leaves tools or local resources active.
export async function verifyPiIsolation(launch, options = {}) {
  const usage = await probeCli(launch, ['--help'], options);
  if ([...piIsolationFlags, piToolAllowlistFlag].some((flag) => !advertisesFlag(usage, flag)))
    throw new Error(
      'Update Pi to a version with isolated RPC support, then detect again in Agent connections.',
    );
  return {
    supportsNativeSession: ['--session-dir', '--session-id'].every((flag) =>
      advertisesFlag(usage, flag),
    ),
  };
}
