import { lstat, readFile } from 'node:fs/promises';
import path from 'node:path';
import { atomicWrite } from '../atomic-write.mjs';
import { agentName, isAgentProvider } from '../generated/agent-provider-format.mjs';
import { agentLaunchers } from './provider-runtime.mjs';
import { resolveAgent, validCliPath } from './discovery.mjs';
import { detectAgent } from './service.mjs';

// Each service owns its approved launchers. This store has no HTTP write route.
export async function createAgentCliSettings(dataDir, options = {}) {
  const file = path.join(dataDir, 'agent-clis-v1.json');
  let paths = {};
  let loadError;
  try {
    const info = await lstat(file);
    if (!info.isFile() || info.size > 128 * 1024) throw new Error('Invalid CLI settings file.');
    const saved = JSON.parse(await readFile(file, 'utf8'));
    if (
      !saved ||
      typeof saved !== 'object' ||
      Array.isArray(saved) ||
      !Object.entries(saved).every(([id, value]) => validCliPath(id, value))
    )
      throw new Error('Invalid CLI settings.');
    paths = saved;
  } catch (error) {
    if (error.code !== 'ENOENT')
      loadError = new Error('Could not load Agent CLI paths. The saved file was preserved.');
  }
  let changing;
  function selection(id) {
    if (!isAgentProvider(id)) throw new Error('Unknown agent.');
    return paths[id];
  }
  return {
    selection,
    resolve(id, options = {}) {
      if (loadError) throw loadError;
      return resolveAgent(id, { selectedPath: selection(id), signal: options.signal });
    },
    describe(id) {
      if (!isAgentProvider(id)) throw new Error('Unknown agent.');
      if (loadError) throw loadError;
      return { name: agentName(id), command: agentLaunchers[id].commands[0] };
    },
    changing: (id) => changing === id,
    async change(id, selectedPath, authorize) {
      if (!isAgentProvider(id)) throw new Error('Unknown agent.');
      if (loadError) throw loadError;
      if (changing) throw new Error('Another CLI selection is in progress.');
      if (selectedPath !== null && !validCliPath(id, selectedPath))
        throw new Error(
          'Choose the ' + agentLaunchers[id].commands[0] + ' CLI for ' + agentName(id) + '.',
        );
      authorize();
      changing = id;
      try {
        const next = { ...paths };
        if (selectedPath === null) {
          delete next[id];
        } else {
          const status = await detectAgent(id, {
            resolve: () => resolveAgent(id, { selectedPath, exec: options.exec }),
            exec: options.exec,
          });
          if (!status.available) throw new Error(status.error);
          if (
            !status.version ||
            (id === 'codex' && !/\bcodex\b/i.test(status.version)) ||
            (id === 'claude' && !/\bclaude\b/i.test(status.version))
          )
            throw new Error('Could not verify the selected ' + agentName(id) + ' CLI version.');
          next[id] = selectedPath;
        }
        await atomicWrite(file, JSON.stringify(next), async () => authorize());
        paths = next;
      } finally {
        changing = undefined;
      }
    },
  };
}
