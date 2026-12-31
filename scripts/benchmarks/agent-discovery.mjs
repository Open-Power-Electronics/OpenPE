// Explicit opt-in only. Exercise the installed CLIs through the authenticated
// service without a conversation, a project, or access to the desktop profile.
import { mkdtemp, rmdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { readAgentDetection } from '../../lib/agent/discovery.ts';
import { isAgentProvider } from '../../lib/agent/providers.ts';
import { startServer } from '../../server/index.mjs';

const [action, selected, ...extra] = process.argv.slice(2);
if (action !== '--run' || extra.length || (selected !== undefined && !isAgentProvider(selected))) {
  console.error('Usage: node --import tsx scripts/benchmarks/agent-discovery.mjs --run [provider]');
  process.exitCode = 2;
} else {
  const original = process.cwd();
  const profile = await mkdtemp(join(tmpdir(), 'openpe-agent-discovery-'));
  let server;
  try {
    process.chdir(profile);
    server = await startServer({ dataDir: profile });
    const report = await measure(server);
    console.log(JSON.stringify(report));
    if (report.agents.some((row) => row.error || (row.id === selected && !row.available)))
      process.exitCode = 1;
  } catch {
    console.error('Agent detection did not complete.');
    process.exitCode = 1;
  } finally {
    process.chdir(original);
    await server?.close();
    // On Windows a just-exited CLI can briefly retain its working directory.
    // Only remove empty directories created by this invocation.
    for (const dir of [join(profile, 'agent-workspace'), profile]) {
      for (let attempt = 0; ; attempt++) {
        try {
          await rmdir(dir);
          break;
        } catch (error) {
          if (error.code === 'ENOENT') break;
          if (attempt === 10 || !['EPERM', 'EBUSY', 'ENOTEMPTY'].includes(error.code)) {
            console.warn('Could not remove an empty temporary directory.');
            break;
          }
          await delay(100);
        }
      }
    }
  }
}

async function measure({ base, token }) {
  const rows = new Map();
  const headers = { 'X-OpenPE-Token': token };
  const start = performance.now();
  const elapsed = () => Math.round(performance.now() - start);
  let pending;
  function record(agents) {
    for (const agent of agents) {
      if (rows.has(agent.id)) continue;
      const row = {
        id: agent.id,
        available: agent.available,
        version: agent.version?.match(/\b\d+\.\d+\.\d+(?:-[\w.-]+)?\b/)?.[0],
        detectedMs: elapsed(),
      };
      rows.set(agent.id, row);
      if (row.id === selected && row.available) pending = load(row);
    }
  }
  async function load(row) {
    const before = performance.now();
    try {
      const response = await fetch(
        base + '/api/models?' + new URLSearchParams({ provider: row.id }),
        {
          headers,
          signal: AbortSignal.timeout(90000),
        },
      );
      if (!response.ok) {
        await response.body?.cancel();
        row.error = 'HTTP ' + response.status;
        return;
      }
      const { models, defaultModel } = await response.json();
      row.models = new Set(models.map(({ id }) => id)).size;
      row.nonText = models.filter(({ textInput }) => textInput === false).length;
      row.defaultListed = models.some(({ id }) => id === defaultModel);
    } catch {
      row.error = 'Catalog request failed';
    } finally {
      row.catalogMs = Math.round(performance.now() - before);
      if (selected) row.readyMs = elapsed();
    }
  }
  const signal = AbortSignal.timeout(45000);
  const response = await fetch(base + '/api/agents', {
    headers: { ...headers, Accept: 'application/x-ndjson, application/json' },
    signal,
  });
  if (!response.ok) throw new Error('Detection failed.');
  const detected = await readAgentDetection(response, signal, record);
  record(detected);
  const scanMs = elapsed();
  const agents = detected.map(({ id }) => rows.get(id));
  // Only a targeted run overlaps its catalog with the remaining probes.
  // A full inventory measures each catalog separately after detection.
  if (selected) await pending;
  else for (const row of agents) if (row.available) await load(row);
  return { scanMs, agents };
}
