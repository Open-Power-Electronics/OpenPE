import { createPluginScope } from '../../runtime/capabilities';
import manifest from '../manifest.json';
import type { PluginManifest } from '../../../api/plugins';
import { workbenchPluginLifecycle } from '../../../lib/workbench-plugins';
import {
  emptyCapabilityInput,
  type CapabilityActor,
  type CapabilityHost,
} from '../../../api/capabilities';
import type { ProbeTarget, TransientConfig } from '../domain/spice';

export type SimulationNumericKey = 'voltage' | 'frequency' | 'duty' | 'stop' | 'step';
export type SimulationSelectionKey = 'inputId' | 'pwmId' | 'outputId' | 'switchId' | 'currentId';
export type SimulationConfigurationInput = {
  keepFullWaveforms?: boolean;
  /** Numeric settings use V, Hz, percent, seconds and seconds respectively. */
  config?: Partial<Pick<TransientConfig, SimulationNumericKey | SimulationSelectionKey>>;
  /** Text drafts use the units displayed in the settings card and may be incomplete. */
  drafts?: Partial<Record<SimulationNumericKey, string>>;
};
export type SimulationProbesInput = { target?: ProbeTarget | null; selected?: string[] };
export type SimulationCapabilityAdapter = {
  available: () => boolean | string;
  canRun: () => boolean | string;
  read: () => unknown;
  configure: (input: SimulationConfigurationInput, signal: AbortSignal) => Promise<unknown>;
  probes: (input: SimulationProbesInput, signal: AbortSignal) => Promise<unknown>;
  run: (signal: AbortSignal, actor: CapabilityActor) => Promise<unknown>;
  cancel: () => unknown;
};

const spiceProbeTargetSchema = {
  type: 'object',
  required: ['kind', 'id'],
  properties: {
    kind: { enum: ['voltage', 'current'] },
    id: { type: 'string', minLength: 1, maxLength: 128 },
    pin: { type: 'number' },
  },
  additionalProperties: false,
};
const numericProperties = {
  voltage: { type: 'number' },
  frequency: { type: 'number' },
  duty: { type: 'number' },
  stop: { type: 'number', exclusiveMinimum: 0 },
  step: { type: 'number', exclusiveMinimum: 0 },
};
const selectionProperties = Object.fromEntries(
  ['inputId', 'pwmId', 'outputId', 'switchId', 'currentId'].map((key) => [
    key,
    { type: 'string', maxLength: 128 },
  ]),
);

/** Bundled plugin adapter: human controls and Agent commands share these handlers. */
export function registerSimulationCapabilities(
  host: CapabilityHost,
  adapter: SimulationCapabilityAdapter,
) {
  const scope = createPluginScope(
    host,
    manifest as PluginManifest,
    workbenchPluginLifecycle('spice-simulation@openpe'),
  );
  const shared = { plugin: 'spice-simulation@openpe', available: () => adapter.available() };
  const disposers = [
    scope.register({
      owner: 'plugin',
      ...shared,
      id: 'simulation.status',
      kind: 'query',
      description: 'Read simulation settings, support errors, waveform traces and reduced curves.',
      inputSchema: emptyCapabilityInput,
      handler: () => adapter.read(),
    }),
    scope.register<SimulationConfigurationInput>({
      owner: 'plugin',
      ...shared,
      id: 'simulation.configure',
      kind: 'command',
      description:
        'Update transient settings or retain full samples for Power Integrity on the next Run. Numeric config uses V, Hz, percent and seconds. Drafts use the visible card units.',
      mutation: 'session',
      review: 'none',
      inputSchema: {
        type: 'object',
        minProperties: 1,
        properties: {
          keepFullWaveforms: { type: 'boolean' },
          config: {
            type: 'object',
            minProperties: 1,
            properties: { ...numericProperties, ...selectionProperties },
            additionalProperties: false,
          },
          drafts: {
            type: 'object',
            minProperties: 1,
            properties: Object.fromEntries(
              Object.keys(numericProperties).map((key) => [
                key,
                { type: 'string', maxLength: 128 },
              ]),
            ),
            additionalProperties: false,
          },
        },
        additionalProperties: false,
      },
      handler: (input, { signal }) => adapter.configure(input, signal),
    }),
    scope.register<SimulationProbesInput>({
      owner: 'plugin',
      ...shared,
      id: 'simulation.probes',
      kind: 'command',
      description:
        'Probe a current or voltage target, clear the probe, or select visible waveform vectors.',
      mutation: 'session',
      review: 'none',
      inputSchema: {
        type: 'object',
        minProperties: 1,
        properties: {
          target: {
            anyOf: [{ type: 'null' }, spiceProbeTargetSchema],
          },
          selected: {
            type: 'array',
            maxItems: 256,
            uniqueItems: true,
            items: { type: 'string', maxLength: 256 },
          },
        },
        additionalProperties: false,
      },
      handler: (input, { signal }) => adapter.probes(input, signal),
    }),
    scope.register({
      owner: 'plugin',
      ...shared,
      id: 'simulation.run',
      kind: 'command',
      description:
        'Run the supported transient to completion with current settings, recording newly verified model references in the project. Open SPICE first. Hiding it cancels the run.',
      mutation: 'document',
      review: 'optional',
      available: () => (adapter.available() === true ? adapter.canRun() : adapter.available()),
      inputSchema: emptyCapabilityInput,
      handler: (_input, { signal, actor }) => adapter.run(signal, actor),
    }),
    scope.register({
      owner: 'plugin',
      ...shared,
      id: 'simulation.cancel',
      kind: 'command',
      revision: 'independent',
      description:
        'Stop the active transient. A waveform Run retains its received samples as a partial result.',
      mutation: 'session',
      review: 'none',
      inputSchema: emptyCapabilityInput,
      handler: () => adapter.cancel(),
    }),
  ];
  host.emit('simulation.ready', { plugin: shared.plugin });
  return () => {
    scope.dispose();
    for (const dispose of disposers.reverse()) dispose();
  };
}
