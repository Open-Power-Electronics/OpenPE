import { readFile } from 'node:fs/promises';
import { buildRendererFixture } from '../../test-support/renderer.mjs';

// Observe only hosts created by this in-memory fixture. Leave the production
// workspace entry, registration rules and mounted host implementations intact.
export function buildThermalWorkspace({ browserExamples = false } = {}) {
  return buildRendererFixture({
    browserExamples,
    plugins: [
      {
        name: 'isolated-capability-observer',
        setup(builder) {
          builder.onLoad({ filter: /[\\/]api[\\/]capabilities\.ts$/ }, async ({ path }) => {
            const source = await readFile(path, 'utf8');
            const start = 'export function createCapabilityHost(';
            if (!source.includes(start)) throw new Error('Expected the capability host factory.');
            return {
              loader: 'ts',
              contents:
                source.replace(start, 'function originalCreateCapabilityHost(') +
                `
              const observedHosts = [];
              window.thermalWorkbenchHost = () =>
                observedHosts.findLast(host => host.catalog().some(entry => entry.id === 'workbench.state'));
              export function createCapabilityHost(options) {
                const host = originalCreateCapabilityHost(options);
                observedHosts.push(host);
                return host;
              }
            `,
            };
          });
        },
      },
    ],
  });
}

export function thermalBaseline(page) {
  return page.evaluate(async () => ({
    source: await window.thermalWorkbenchHost().query('project.source'),
    history: await window.thermalWorkbenchHost().query('history.get'),
    dirty: (await window.thermalWorkbenchHost().query('workbench.state')).ui.dirty,
  }));
}
