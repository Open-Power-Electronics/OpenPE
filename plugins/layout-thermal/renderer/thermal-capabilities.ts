import { createPluginScope } from '../../runtime/capabilities';
import manifest from '../manifest.json';
import type { PluginManifest } from '../../../api/plugins';
import { workbenchPluginLifecycle } from '../../../lib/workbench-plugins';
import { emptyCapabilityInput, type CapabilityHost } from '../../../api/capabilities';
import { thermalConfigSchema, type ThermalConfig } from '../domain/thermal';
import type { ThermalSurface } from '../domain/thermal-view';

export type ThermalHeatInput = 'manual' | 'spice';
export type ThermalConfigurationInput = {
  config?: Partial<ThermalConfig>;
  heatInput?: ThermalHeatInput;
};
export type ThermalProbeInput = { point: { x: number; y: number; z?: number } | null };
export type ThermalPresentation = {
  surface: ThermalSurface;
  shown: boolean;
  outlinesShown: boolean;
  probing: boolean;
};
export type ThermalCapabilityAdapter = {
  available: () => boolean | string;
  canRun: () => boolean | string;
  canConfigure: () => boolean | string;
  canPresent: () => boolean | string;
  canExport: () => boolean | string;
  read: () => unknown;
  configure: (input: ThermalConfigurationInput, signal: AbortSignal) => Promise<unknown>;
  run: (signal: AbortSignal) => Promise<unknown>;
  cancel: () => unknown;
  probe: (input: ThermalProbeInput, signal: AbortSignal) => Promise<unknown>;
  present: (input: Partial<ThermalPresentation>, signal: AbortSignal) => ThermalPresentation;
  exportImage: (signal: AbortSignal) => Promise<unknown>;
  canImport?: () => boolean | string;
  importSpice?: (input: Record<string, never>, signal: AbortSignal) => Promise<unknown>;
};

/** Settings and displayed results are session state; completed runs also write host-owned records. */
export function registerThermalCapabilities(
  host: CapabilityHost,
  adapter: ThermalCapabilityAdapter,
) {
  const scope = createPluginScope(
    host,
    manifest as PluginManifest,
    workbenchPluginLifecycle('pcb-thermal@openpe'),
  );
  const shared = { plugin: 'pcb-thermal@openpe', available: () => adapter.available() };
  const remove = [
    scope.register({
      owner: 'plugin',
      ...shared,
      id: 'thermal.status',
      kind: 'query',
      description:
        'Read PCB thermal settings, Gmsh and Elmer availability, run status, board-temperature statistics and the selected real solver node.',
      inputSchema: emptyCapabilityInput,
      handler: () => adapter.read(),
    }),
    scope.register<ThermalConfigurationInput>({
      owner: 'plugin',
      ...shared,
      id: 'thermal.configure',
      kind: 'command',
      description:
        'Update session thermal settings or select manual or SPICE heat input. Units are °C, W/(m²·K), W/(m·K), mm and W into the board. Explicit manual heat sources replace the complete list. Selecting SPICE does not load heat sources or run a solver.',
      mutation: 'session',
      review: 'none',
      available: () =>
        adapter.available() === true ? adapter.canConfigure() : adapter.available(),
      inputSchema: {
        type: 'object',
        minProperties: 1,
        properties: {
          config: { ...thermalConfigSchema, required: [], minProperties: 1 },
          heatInput: { enum: ['manual', 'spice'] },
        },
        additionalProperties: false,
      },
      handler: (input, { signal }) => adapter.configure(input, signal),
    }),
    scope.register({
      owner: 'plugin',
      ...shared,
      id: 'thermal.importSpice',
      kind: 'command',
      description:
        'Load heat inputs from a verified matching completed SPICE result, using signed average terminal V·I over full-resolution native samples in the final 20% of the transient. No solver is started. Only supported dissipative paths with linked PCB footprints are included; the assumed heat into pads remains an analysis input.',
      mutation: 'session',
      review: 'none',
      available: () =>
        adapter.available() === true
          ? (adapter.canImport?.() ??
            (adapter.importSpice ? true : 'SPICE heat-source import is unavailable.'))
          : adapter.available(),
      inputSchema: emptyCapabilityInput,
      handler: (input: Record<string, never>, { signal }) => adapter.importSpice!(input, signal),
    }),
    scope.register({
      owner: 'plugin',
      ...shared,
      id: 'thermal.run',
      kind: 'command',
      description:
        'Refresh verified completed electrical losses when SPICE heat input is selected, then mesh the current PCB with Gmsh and solve steady board temperatures with Elmer. Open Layout Thermal first. Desktop projects must be saved; the latest successful run and its process files are saved beside the project, outside design content.',
      mutation: 'external',
      review: 'optional',
      available: () => (adapter.available() === true ? adapter.canRun() : adapter.available()),
      inputSchema: emptyCapabilityInput,
      handler: (_input, { signal }) => adapter.run(signal),
    }),
    scope.register({
      owner: 'plugin',
      ...shared,
      id: 'thermal.cancel',
      kind: 'command',
      description:
        'Stop the active thermal heat-source import, mesh or solver process. Incomplete temperature fields are discarded.',
      mutation: 'session',
      review: 'none',
      inputSchema: emptyCapabilityInput,
      handler: () => adapter.cancel(),
    }),
    scope.register<ThermalProbeInput>({
      owner: 'plugin',
      ...shared,
      id: 'thermal.probe',
      kind: 'command',
      description:
        'Inspect the closest real thermal solver node to a point in PCB millimetres, or clear the probe. Omitting z uses the visible board surface.',
      mutation: 'session',
      review: 'none',
      inputSchema: {
        type: 'object',
        required: ['point'],
        properties: {
          point: {
            anyOf: [
              { type: 'null' },
              {
                type: 'object',
                required: ['x', 'y'],
                properties: { x: { type: 'number' }, y: { type: 'number' }, z: { type: 'number' } },
                additionalProperties: false,
              },
            ],
          },
        },
        additionalProperties: false,
      },
      handler: (input, { signal }) => adapter.probe(input, signal),
    }),
    scope.register<Partial<ThermalPresentation>>({
      owner: 'plugin',
      ...shared,
      id: 'thermal.presentation',
      kind: 'command',
      description:
        'Change the completed temperature map surface, or control its Layout overlay, component outlines and interactive probe mode. Returns the current presentation. Hiding the overlay exits probe mode.',
      mutation: 'session',
      review: 'none',
      available: () =>
        adapter.available() === true ? adapter.canPresent() : adapter.available(),
      inputSchema: {
        type: 'object',
        minProperties: 1,
        properties: {
          surface: { enum: ['front', 'back'] },
          shown: { type: 'boolean' },
          outlinesShown: { type: 'boolean' },
          probing: { type: 'boolean' },
        },
        additionalProperties: false,
      },
      handler: (input, { signal }) => adapter.present(input, signal),
    }),
    scope.register({
      owner: 'plugin',
      ...shared,
      id: 'thermal.exportImage',
      kind: 'command',
      description:
        'Export the visible solved board-temperature map, scale and probe to PNG using the native image picker.',
      mutation: 'external',
      review: 'optional',
      available: () => adapter.available() === true ? adapter.canExport() : adapter.available(),
      inputSchema: emptyCapabilityInput,
      handler: (_input, { signal }) => adapter.exportImage(signal),
    }),
  ];
  host.emit('thermal.ready', { plugin: shared.plugin });
  return () => {
    scope.dispose();
    for (const dispose of remove.reverse()) dispose();
  };
}
