import { emptyCapabilityInput, type CapabilityHost } from '@/api/capabilities';
import type { PluginManifest } from '@/api/plugins';
import { workbenchPluginLifecycle } from '@/lib/workbench-plugins';
import { createPluginScope } from '../../runtime/capabilities';
import manifest from '../manifest.json';
import {
  powerUpdateSchema,
  powerProperties,
  displayVectorsSchema,
  type PowerConfig,
} from '../domain/power';

export type Draft<T> = T extends number
  ? number | string
  : T extends object
    ? { [K in keyof T]: Draft<T[K]> }
    : T;
export type PowerForm = Draft<PowerConfig>;
export type PowerUpdate = { config?: Partial<PowerConfig>; draft?: PowerForm; selected?: string[] };
export type PowerAdapter = {
  read: () => unknown;
  ready: (action: 'run' | 'configure' | 'measure') => boolean | string;
  configure: (input: PowerUpdate) => unknown;
  run: (signal: AbortSignal) => Promise<unknown>;
  cancel: () => unknown;
  measure: (times: number[]) => unknown;
};

// Structural edits preserve incomplete numeric fields only in the human form.
// The service and Agent always use the stricter numeric schema.
const draftSchema = JSON.parse(
  JSON.stringify({ ...powerUpdateSchema, required: Object.keys(powerProperties) }, (_, v) =>
    v?.type === 'number' || v?.type === 'integer'
      ? { type: ['string', 'number'], maxLength: 128 }
      : v,
  ),
);
export function registerPowerCapabilities(host: CapabilityHost, current: () => PowerAdapter) {
  const scope = createPluginScope(
    host,
    manifest as PluginManifest,
    workbenchPluginLifecycle(manifest.id),
  );
  const plugin = { owner: 'plugin', plugin: manifest.id } as const;
  scope.register({
    ...plugin,
    id: 'powerSimulation.status',
    kind: 'query',
    description:
      'Inspect the schematic network, nodes, gate groups, signal IDs, sampled controls, solver availability and completed measurements.',
    inputSchema: emptyCapabilityInput,
    handler: () => current().read(),
  });
  scope.register<PowerUpdate>({
    ...plugin,
    id: 'powerSimulation.configure',
    kind: 'command',
    mutation: 'session',
    review: 'none',
    description:
      'Update Pulsim settings using SI units. Arrays replace whole sections. Bind sources and differential pairs (V1–V8, signals v:V1–v:V8), PWM gate groups, ADC, PI, arithmetic, sine and recorded probes to IDs from status. Empty drive selects fixed duty. Empty reference selects a constant PI target. Phase is a fraction of a turn. Only humans can submit drafts.',
    available: () => current().ready('configure'),
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      minProperties: 1,
      properties: { config: powerUpdateSchema, draft: draftSchema, selected: displayVectorsSchema },
    },
    handler: (input, { actor }) => {
      if (input.draft && (actor !== 'human' || input.config))
        throw new Error('Send numeric Pulsim settings.');
      return current().configure(input);
    },
  });
  scope.register({
    ...plugin,
    id: 'powerSimulation.run',
    kind: 'command',
    mutation: 'external',
    review: 'optional',
    description:
      'Run the configured schematic transient with its sampled controls. The last completed Pulsim record is replaced beside a saved desktop project.',
    available: () => current().ready('run'),
    inputSchema: emptyCapabilityInput,
    handler: (_, { signal }) => current().run(signal),
  });
  scope.register({
    ...plugin,
    id: 'powerSimulation.cancel',
    kind: 'command',
    mutation: 'session',
    review: 'none',
    revision: 'independent',
    description: 'Stop the active Pulsim transient and retain the previous completed run.',
    inputSchema: emptyCapabilityInput,
    handler: () => current().cancel(),
  });
  scope.register<{ times: number[] }>({
    ...plugin,
    id: 'powerSimulation.measure',
    kind: 'query',
    description:
      'Read the nearest completed Pulsim samples at up to 32 times in seconds. Returns grid time, recorded signals and sampled control outputs. Duty and gates use percent.',
    available: () => current().ready('measure'),
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['times'],
      properties: {
        times: { type: 'array', minItems: 1, maxItems: 32, items: { type: 'number', minimum: 0 } },
      },
    },
    handler: ({ times }) => current().measure(times),
  });
  return () => scope.dispose();
}
