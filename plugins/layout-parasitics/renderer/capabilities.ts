import { projectSchematicSymbols } from '../../../lib/kicad/project';
import type { CapabilityActor, CapabilityHost } from '../../../api/capabilities';
import type { Project } from '../../../lib/project/model';
import type { PluginManifest } from '../../../api/plugins';
import manifest from '../manifest.json';
import {
  PARASITICS_DEFAULTS,
  PARASITICS_PITCH_RANGE,
  PARASITICS_FREQUENCY_RANGE,
  PARASITICS_THICKNESS_RANGE,
} from '../domain/analysis';
import {
  workbenchPluginAvailability,
  workbenchPluginLifecycle,
} from '../../../lib/workbench-plugins';
import { LAYOUT_PARASITICS_PLUGIN_ID } from '../../catalog.mjs';
import { createPluginScope } from '../../runtime/capabilities';
import {
  measureLayoutParasitics,
  type ParasiticsMeasurementInput,
  type ParasiticsTerminalResult,
} from '../domain/measurement';
import { extractLayoutParasiticsNetwork, type ParasiticsNetworkInput } from '../domain/network';
import {
  prepareParasiticsSchematicImport,
  type ParasiticsSchematicImportInput,
} from '../domain/schematic-import';
import { terminalRouteSpice } from '../domain/spice';
import { describeTerminal } from '../domain/terminal-labels';

type NetworkRequest = ParasiticsNetworkInput & { boardId: string };

export function registerLayoutParasiticsCapability(
  host: CapabilityHost,
  read: () => {
    project: Project | null;
    revision: number;
    sourceDraft: string | null;
    editingBlocked: string | null;
  },
  commit: (project: Project, actor: CapabilityActor) => boolean,
) {
  function available(state = read()) {
    const plugin = workbenchPluginAvailability(LAYOUT_PARASITICS_PLUGIN_ID);
    if (plugin !== true) return plugin;
    if (state.editingBlocked) return state.editingBlocked;
    if (state.sourceDraft !== null) return 'Apply the Source edits before using Layout Parasitics.';
    return !!state.project?.pcb || 'This project has no PCB layout.';
  }
  const scope = createPluginScope(
    host,
    manifest as PluginManifest,
    workbenchPluginLifecycle(LAYOUT_PARASITICS_PLUGIN_ID),
  );
  const identity = { type: 'string', minLength: 1, maxLength: 200 };
  const thickness = {
    type: 'number',
    minimum: PARASITICS_THICKNESS_RANGE.min,
    maximum: PARASITICS_THICKNESS_RANGE.max,
  };
  const settings = {
    copperThicknessMm: thickness,
    viaPlatingMm: thickness,
    meshPitchMm: {
      type: 'number',
      minimum: PARASITICS_PITCH_RANGE.min,
      maximum: PARASITICS_PITCH_RANGE.max,
      description: 'Nominal copper mesh pitch in mm. Omit for automatic sizing.',
    },
    frequencyHz: {
      type: 'number',
      minimum: PARASITICS_FREQUENCY_RANGE.min,
      maximum: PARASITICS_FREQUENCY_RANGE.max,
      default: PARASITICS_DEFAULTS.frequencyHz,
      description: 'Frequency in Hz, with 0 for DC.',
    },
  };
  const netSchema = {
    type: 'object',
    required: ['boardId', 'netId'],
    properties: {
      boardId: identity,
      netId: identity,
      ...settings,
    },
    additionalProperties: false,
  };
  const terminalSchema = {
    type: 'object',
    required: ['boardId', 'startId', 'endId'],
    properties: { boardId: identity, startId: identity, endId: identity, ...settings },
    additionalProperties: false,
  };
  function currentProject(
    boardId: string,
    expectedRevision: string | undefined,
    signal: AbortSignal,
  ) {
    const state = read();
    const gate = available(state);
    if (gate !== true) throw new Error(gate);
    signal.throwIfAborted();
    if (expectedRevision !== undefined && expectedRevision !== String(state.revision))
      throw new Error('The project changed. Select the current Layout objects again.');
    const project = state.project;
    const board = project?.pcb;
    if (!project || !board || board.id !== boardId)
      throw new Error('This PCB layout is no longer in the project.');
    return { board, project, revision: state.revision };
  }
  scope.register<NetworkRequest>({
    owner: 'plugin',
    plugin: LAYOUT_PARASITICS_PLUGIN_ID,
    id: 'parasitics.extractNetwork',
    kind: 'query',
    description:
      'Extract a selected PCB net’s saved copper fills, tracks and via barrels as a mesh with pad ports, disconnected islands and PEEC subcircuits. Physical routed junctions have PCB coordinates and a copper layer. Planar copper uses one mesh with pad and junction boundaries. Shared areas can produce multiport equivalent connections. A valid net with no modeled branches returns empty SPICE. SPICE projects signed mutual inductances onto resistive port currents within each island. Frequency is in Hz and defaults to DC. Thicknesses are in mm. Inspect Layout for board and net IDs.',
    inputSchema: netSchema,
    available: () => available(),
    handler: ({ boardId, ...input }, { expectedRevision, signal }) => {
      const { board, project, revision } = currentProject(boardId, expectedRevision, signal);
      return {
        boardId,
        revision,
        ...extractLayoutParasiticsNetwork(board, projectSchematicSymbols(project), input),
      };
    },
  });
  scope.register<ParasiticsMeasurementInput & { boardId: string }>({
    owner: 'plugin',
    plugin: LAYOUT_PARASITICS_PLUGIN_ID,
    id: 'parasitics.measure',
    kind: 'query',
    description:
      'Measure between two assigned pads or vias on the same PCB net at the specified frequency in Hz (default DC). Returns equivalent resistance and partial inductance from the coupled PEEC mesh and the shortest modeled route length, R/L and SPICE subcircuit. Route inductance includes mutual terms among oriented mesh and via sections. Thicknesses are in mm.',
    inputSchema: terminalSchema,
    available: () => available(),
    handler: ({ boardId, ...input }, { expectedRevision, signal }) => {
      const { board, project, revision } = currentProject(boardId, expectedRevision, signal);
      const measurement = measureLayoutParasitics(board, input);
      const start = describeTerminal(board, projectSchematicSymbols(project), input.startId);
      const end = describeTerminal(board, projectSchematicSymbols(project), input.endId);
      if (start === undefined || end === undefined)
        throw new Error('The selected terminal no longer exists on the PCB.');
      const result: ParasiticsTerminalResult = {
        ...measurement,
        spice: terminalRouteSpice(measurement, start.label, end.label),
      };
      return { boardId, revision, ...result };
    },
  });
  scope.register<ParasiticsSchematicImportInput>({
    owner: 'plugin',
    plugin: LAYOUT_PARASITICS_PLUGIN_ID,
    id: 'parasitics.importSchematic',
    kind: 'command',
    level: 'operation',
    mutation: 'document',
    review: 'optional',
    description:
      'Import reduced copper branches for netId, or the shortest copper route between startId and endId, as a new native child sheet. Specify parentSchematicId to choose its parent. The root is the default parent. Each editable virtual series R/L pair uses values at frequencyHz (default DC), rounded to two significant digits. Mutual K elements are available only in the net SPICE export. The child and parent block share one undo edit.',
    inputSchema: {
      type: 'object',
      oneOf: [netSchema, terminalSchema].map((schema) => ({
        ...schema,
        properties: { ...schema.properties, parentSchematicId: identity },
      })),
    },
    available: () => available(),
    handler: (input, { expectedRevision, signal, actor }) => {
      const { project } = currentProject(input.boardId, expectedRevision, signal);
      const { project: next, ...result } = prepareParasiticsSchematicImport(project, input);
      signal.throwIfAborted();
      if (!commit(next, actor)) throw new Error('The copper R/L sheet could not be added.');
      return { ...result, revision: read().revision };
    },
  });
  return () => scope.dispose();
}
