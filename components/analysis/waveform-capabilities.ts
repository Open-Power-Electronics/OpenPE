import type { PluginManifest } from '@/api/plugins';
import type { CapabilityHost } from '@/api/capabilities';
import type { WaveformAxis } from '@/lib/simulation/waveform-view';
import { workbenchPluginLifecycle } from '@/lib/workbench-plugins';
import { createPluginScope } from '@/plugins/runtime/capabilities';

export type WaveformOwner = {
  manifest: PluginManifest;
  id: 'simulation.presentation' | 'powerSimulation.presentation';
};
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

export function registerSimulationPresentationCapability(
  host: CapabilityHost,
  owner: WaveformOwner,
  adapter: {
    available: () => boolean | string;
    apply: (input: SimulationPresentationInput, signal: AbortSignal) => Promise<unknown>;
  },
) {
  const scope = createPluginScope(
    host,
    owner.manifest,
    workbenchPluginLifecycle(owner.manifest.id),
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
    id: owner.id,
    kind: 'command',
    description:
      'Set waveform layout, linked/visible cursors, cursor times, per-trace time/value axes, zoom mode or view history. Times use seconds; values use the trace unit.',
    mutation: 'session',
    review: 'none',
    plugin: owner.manifest.id,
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
