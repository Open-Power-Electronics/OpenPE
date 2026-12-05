import { createPluginScope } from '../../runtime/capabilities';
import manifest from '../manifest.json';
import type { PluginManifest } from '../../../api/plugins';
import { workbenchPluginLifecycle } from '../../../lib/workbench-plugins';
import { emptyCapabilityInput, type CapabilityHost } from '../../../api/capabilities';
import type { ProbeTarget, TransientConfig } from '../domain/spice';
import {
  spiceAnalysisSchemas,
  spiceProbeTargetSchema,
  type SpiceAnalysisInputs,
} from '../domain/spice-analysis';
import type { WaveformAxis } from '../domain/waveform-view';

export type SimulationNumericKey = 'voltage' | 'frequency' | 'duty' | 'stop' | 'step';
export type SimulationSelectionKey = 'inputId' | 'pwmId' | 'outputId' | 'switchId' | 'currentId';
export type SimulationConfigurationInput = {
  /** Numeric settings use V, Hz, percent, seconds and seconds respectively. */
  config?: Partial<Pick<TransientConfig, SimulationNumericKey | SimulationSelectionKey>>;
  /** Text drafts use the units displayed in the settings card and may be incomplete. */
  drafts?: Partial<Record<SimulationNumericKey, string>>;
};
export type SimulationProbesInput = { target?: ProbeTarget | null; selected?: string[] };
export type SimulationPresentationInput = {
  layout?: string;
  linked?: boolean;
  visibleCursors?: [boolean, boolean];
  cursor?: { vector: string; which: 0 | 1; time: number };
  view?: {
    vector: string;
    range?: 'full' | 'tail';
    time?: WaveformAxis | null;
    values?: WaveformAxis | null;
    zoomMode?: boolean;
  };
  navigate?: { vector: string; direction: 'back' | 'forward' };
};
export type SimulationCapabilityAdapter = {
  available: () => boolean | string;
  canRun: () => boolean | string;
  canMeasure: (operation: keyof SpiceAnalysisInputs) => boolean | string;
  read: () => unknown;
  configure: (input: SimulationConfigurationInput, signal: AbortSignal) => Promise<unknown>;
  probes: (input: SimulationProbesInput, signal: AbortSignal) => Promise<unknown>;
  run: (signal: AbortSignal) => Promise<unknown>;
  analyze: (
    operation: keyof SpiceAnalysisInputs,
    input: SpiceAnalysisInputs[keyof SpiceAnalysisInputs],
    signal: AbortSignal,
  ) => Promise<unknown>;
  cancel: () => unknown;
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
const analyses = [
  [
    'measure',
    'simulation.measure',
    'Measure one supported schematic voltage or current at a specified time in seconds.',
  ],
  [
    'measure-batch',
    'simulation.measureBatch',
    'Measure up to 16 schematic probe/time pairs in one transient or reuse a matching completed batch. Times use seconds. See simulation.status for probes.',
  ],
  [
    'settle',
    'simulation.settle',
    'Stop at the first qualifying periodic window after startTime. Specify period in seconds, consecutive cycles and absolute mean-drift and ripple limits in the probe unit.',
  ],
  [
    'checkpoint',
    'simulation.checkpoint',
    'Pause the ideal switching Buck at a requested time in seconds and retain a private checkpoint for the selected probes. Configure Duration through the latest planned measurement.',
  ],
  [
    'resume',
    'simulation.resume',
    'Resume a matching checkpoint and measure its probes at later times in seconds within the original Duration.',
  ],
] as const;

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
      description:
        'Read simulation settings, support errors, quick-measurement probes and results, waveform traces and reduced curves.',
      inputSchema: emptyCapabilityInput,
      handler: () => adapter.read(),
    }),
    scope.register<SimulationConfigurationInput>({
      owner: 'plugin',
      ...shared,
      id: 'simulation.configure',
      kind: 'command',
      description:
        'Update transient settings. Numeric config uses V, Hz, percent and seconds; drafts use the visible card units.',
      mutation: 'session',
      review: 'none',
      inputSchema: {
        type: 'object',
        minProperties: 1,
        properties: {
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
        'Run the supported transient to completion with current settings, recording newly verified model references in the project. Opening Simulation is required; hiding it cancels the run.',
      mutation: 'document',
      review: 'optional',
      available: () => (adapter.available() === true ? adapter.canRun() : adapter.available()),
      inputSchema: emptyCapabilityInput,
      handler: (_input, { signal }) => adapter.run(signal),
    }),
    ...analyses.map(([operation, id, description]) =>
      scope.register<SpiceAnalysisInputs[typeof operation]>({
        owner: 'plugin',
        ...shared,
        id,
        kind: 'command',
        description,
        mutation: 'session',
        review: 'none',
        available: () =>
          adapter.available() === true ? adapter.canMeasure(operation) : adapter.available(),
        inputSchema: spiceAnalysisSchemas[operation],
        handler: (input, { signal }) => adapter.analyze(operation, input, signal),
      }),
    ),
    scope.register({
      owner: 'plugin',
      ...shared,
      id: 'simulation.cancel',
      kind: 'command',
      revision: 'independent',
      description:
        'Stop the active transient. A waveform Run retains its received samples as a partial result. Quick measurements and checkpoint work are cancelled.',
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

export function registerSimulationPresentationCapability(
  host: CapabilityHost,
  adapter: {
    available: () => boolean | string;
    apply: (input: SimulationPresentationInput, signal: AbortSignal) => Promise<unknown>;
  },
) {
  const scope = createPluginScope(
    host,
    manifest as PluginManifest,
    workbenchPluginLifecycle('spice-simulation@openpe'),
  );
  const axis = {
    type: 'object',
    required: ['min', 'max'],
    properties: {
      min: { type: 'number' },
      max: { type: 'number' },
      step: { type: 'number', exclusiveMinimum: 0 },
    },
    additionalProperties: false,
  };
  const vector = { type: 'string', minLength: 1, maxLength: 256 };
  scope.register<SimulationPresentationInput>({
    owner: 'plugin',
    id: 'simulation.presentation',
    kind: 'command',
    description:
      'Set waveform layout, linked/visible cursors, cursor times, per-trace time/value axes, zoom mode or view history. Times use seconds; values use the trace unit.',
    mutation: 'session',
    review: 'none',
    plugin: 'spice-simulation@openpe',
    available: adapter.available,
    inputSchema: {
      type: 'object',
      minProperties: 1,
      additionalProperties: false,
      properties: {
        layout: { type: 'string', pattern: '^(auto|[1-3]x[1-4])$' },
        linked: { type: 'boolean' },
        visibleCursors: { type: 'array', minItems: 2, maxItems: 2, items: { type: 'boolean' } },
        cursor: {
          type: 'object',
          required: ['vector', 'which', 'time'],
          properties: { vector, which: { enum: [0, 1] }, time: { type: 'number' } },
          additionalProperties: false,
        },
        view: {
          type: 'object',
          required: ['vector'],
          minProperties: 2,
          properties: {
            vector,
            range: { enum: ['full', 'tail'] },
            time: { anyOf: [axis, { type: 'null' }] },
            values: { anyOf: [axis, { type: 'null' }] },
            zoomMode: { type: 'boolean' },
          },
          additionalProperties: false,
        },
        navigate: {
          type: 'object',
          required: ['vector', 'direction'],
          properties: { vector, direction: { enum: ['back', 'forward'] } },
          additionalProperties: false,
        },
      },
    },
    handler: (input, { signal }) => adapter.apply(input, signal),
  });
  return () => scope.dispose();
}
