import { execFile } from 'node:child_process';
import { win32 as path } from 'node:path';
import { promisify } from 'node:util';

const exec = promisify(execFile);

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

export function windowsCodexNpmLaunch(shim, exists) {
  const target = windowsCodexTargets[process.arch];
  if (!target) return;
  const modules = path.join(path.dirname(shim), 'node_modules');
  const packageRoot = path.join(modules, '@openai', 'codex');
  if (!exists(path.join(packageRoot, 'bin', 'codex.js'))) return;
  const executable = path.join(
    '@openai',
    `codex-win32-${process.arch}`,
    'vendor',
    target,
    'bin',
    'codex.exe',
  );
  // npm can install the platform package under Codex or hoist it into the same prefix.
  const file = [path.join(packageRoot, 'node_modules'), modules]
    .map((directory) => path.join(directory, executable))
    .find(exists);
  if (!file) return;
  // Spawn the native CLI directly so the host controls its Windows console and stdio.
  return {
    file,
    args: [],
    env: { ...process.env, CODEX_MANAGED_BY_NPM: '1', CODEX_MANAGED_PACKAGE_ROOT: packageRoot },
  };
}

export function windowsClaudeNpmLaunch(shim, exists) {
  const file = path.join(
    path.dirname(shim),
    'node_modules',
    '@anthropic-ai',
    'claude-code',
    'bin',
    'claude.exe',
  );
  if (exists(file)) return { file, args: [], env: process.env };
}

// Mirror the vendor's resources/runtime/cli/bin/dsh.cmd without running a shell.
// Only this distribution uses the vendor's Electron, never OpenPE's executable.
export function windowsDeepSeekDesktopLaunch(shim, exists) {
  const resources = path.resolve(path.dirname(shim), '../../..');
  if (
    path.basename(resources).toLowerCase() !== 'resources' ||
    path.join(resources, 'runtime/cli/bin/dsh.cmd').toLowerCase() !== shim.toLowerCase()
  )
    return;
  const file = path.join(resources, '..', 'DeepSeek Harness.exe');
  const archive = path.join(resources, 'app.asar');
  const entry = path.join(archive, 'dsh/node_modules/@deepseek-ai/dsh-desktop-host/lib/cli.js');
  if (!exists(file) || !(exists(archive) || exists(entry))) return;
  return {
    file,
    selectedPath: shim,
    args: ['--expose-internals', entry],
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
  };
}

/**
 * @param {string} shim
 * @param {(file: string) => boolean} exists
 * @param {(file: string, args: string[], options: {env?: NodeJS.ProcessEnv, windowsHide?: boolean, timeout?: number, maxBuffer?: number}) => Promise<{stdout: string}>} [run]
 * @param {string | undefined} [programFiles]
 */
export async function windowsDeepSeekNpmLaunch(
  shim,
  exists,
  run = exec,
  programFiles = process.env.ProgramFiles,
) {
  if (!path.isAbsolute(shim)) return;
  const directory = path.dirname(shim);
  const entry = path.join(directory, 'node_modules', '@deepseek-ai', 'dsh', 'lib', 'bin.js');
  if (!exists(entry)) return;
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
  async function inspect(file) {
    if (!path.isAbsolute(file) || path.basename(file).toLowerCase() !== 'node.exe') return;
    const identity = file.toLowerCase();
    if (inspected.has(identity) || !exists(file)) return;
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
      // Continue only to another discovered Node executable, never Electron.
    }
  }
  const sibling = await inspect(path.join(directory, 'node.exe'));
  if (sibling) return sibling;
  let candidates = [];
  const timeout = remainingTimeout();
  try {
    if (timeout) {
      const { stdout } = await run('where.exe', ['node.exe'], {
        windowsHide: true,
        timeout,
        maxBuffer: 64 * 1024,
      });
      candidates = stdout.trim().split(/\r?\n/).slice(0, 8);
    }
  } catch {}
  for (const file of candidates) {
    const launch = await inspect(file);
    if (launch) return launch;
  }
  if (programFiles && path.isAbsolute(programFiles)) {
    const installed = await inspect(path.join(programFiles, 'nodejs', 'node.exe'));
    if (installed) return installed;
  }
  throw new Error(
    'DeepSeek Harness requires an external Node.js 24.9.0 or newer executable. Install Node.js on PATH and restart OpenPE.',
  );
}

export const piToolAllowlistFlag = '--tools';

// Only the native CLI can host the named, tool-restricted ACP agent.
export async function verifyAntigravity(launch, options = {}) {
  const run = options.exec || exec;
  const probe = (args) =>
    run(launch.file, [...launch.args, ...args], {
      env: launch.env,
      windowsHide: true,
      timeout: options.timeoutMs || 10000,
      maxBuffer: 1024 * 1024,
      signal: options.signal,
    });
  const help = await probe(['acp', '--help']);
  const usage = [help.stdout, help.stderr].join('\n');
  if (
    !['--agent', '--disable-telemetry', '--log-file', '--include-default-customizations'].every(
      (flag) => new RegExp(`(?:^|\\s)${flag}(?=\\s|[,=]|$)`, 'm').test(usage),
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

// The CLI merges named servers from the user's configuration. Apply a
// host-only deny list *after* the empty-table override. No arbitrary CLI
// option, URL or model-supplied server name is accepted here.
export function disabledCodexServers(servers = []) {
  if (
    !Array.isArray(servers) ||
    servers.length > 128 ||
    servers.some((name) => typeof name !== 'string' || !/^[A-Za-z0-9_-]{1,96}$/.test(name)) ||
    new Set(servers).size !== servers.length
  )
    throw new Error('Invalid disabled MCP server list.');
  return servers.flatMap((name) => ['-c', 'mcp_servers.' + name + '.enabled=false']);
}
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
  const { stdout } = await (options.exec || exec)(launch.file, [...launch.args, '--help'], {
    env: launch.env,
    windowsHide: true,
    timeout: 10000,
    maxBuffer: 1024 * 1024,
  });
  if (
    [...piIsolationFlags, piToolAllowlistFlag].some(
      (flag) => !new RegExp(`${flag}\\b`).test(stdout),
    )
  )
    throw new Error(
      'Update Pi to a version with isolated RPC support, then detect again in Agent connections.',
    );
  return {
    supportsNativeSession: ['--session', '--session-dir', '--session-id'].every((flag) =>
      new RegExp(`(?:^|\\s)${flag}(?=\\s|[,=]|$)`).test(stdout),
    ),
  };
}
