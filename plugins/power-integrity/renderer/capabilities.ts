import type { CapabilityHost } from '../../../api/capabilities';
import type { PluginManifest } from '../../../api/plugins';
import type { ProjectCore } from '../../../core/project-core';
import { api } from '../../../lib/bridge';
import { workbenchPluginLifecycle } from '../../../lib/workbench-plugins';
import { POWER_INTEGRITY_PLUGIN_ID, SPICE_PLUGIN_ID } from '../../catalog.mjs';
import { PARASITICS_THICKNESS_RANGE } from '../../layout-parasitics/domain/analysis';
import { createPluginScope } from '../../runtime/capabilities';
import {
  POWER_INTEGRITY_LIMITS,
  type PowerIntegrityInput,
  type PowerIntegrityResult,
} from '../domain/dc';
import type {
  SpiceImportCatalog,
  SpiceImportedInputs,
  SpiceImportSelection,
} from '../domain/spice-import';
import manifest from '../manifest.json';
import type {
  PowerIntegrityWorkerRequest,
  PowerIntegrityWorkerResponse,
} from './power-integrity.worker';

export type PowerIntegrityRequest = PowerIntegrityInput & {
  boardId: string;
  includeField?: boolean;
};
export type PowerIntegrityResponse = {
  boardId: string;
  revision: number;
  result: PowerIntegrityResult;
};

const { voltage, current, loads, meshPitch } = POWER_INTEGRITY_LIMITS;
const id = { type: 'string', minLength: 1, maxLength: 200 };
const thickness = {
  type: 'number',
  minimum: PARASITICS_THICKNESS_RANGE.min,
  maximum: PARASITICS_THICKNESS_RANGE.max,
};
const inputSchema = {
  type: 'object',
  required: ['boardId', 'sourceSupplyPadId', 'sourceReturnPadId', 'sourceVoltageV', 'loads'],
  properties: {
    boardId: id,
    sourceSupplyPadId: id,
    sourceReturnPadId: id,
    sourceVoltageV: { type: 'number', minimum: voltage.min, maximum: voltage.max },
    loads: {
      type: 'array',
      minItems: 1,
      maxItems: loads,
      items: {
        type: 'object',
        required: ['supplyPadId', 'returnPadId', 'currentA'],
        properties: {
          supplyPadId: id,
          returnPadId: id,
          currentA: { type: 'number', minimum: current.min, maximum: current.max },
          minimumVoltageV: { type: 'number', minimum: 0, maximum: voltage.max },
        },
        additionalProperties: false,
      },
    },
    copperThicknessMm: thickness,
    viaPlatingMm: thickness,
    meshPitchMm: { type: 'number', minimum: meshPitch.min, maximum: meshPitch.max },
    includeField: { type: 'boolean' },
  },
  additionalProperties: false,
};

const spiceVector = { type: 'string', minLength: 1, maxLength: 256 };
const spiceInputsSchema = {
  type: 'object',
  properties: {
    selection: {
      type: 'object',
      required: ['resultId', 'startS', 'endS', 'positive', 'negative', 'loads'],
      properties: {
        resultId: { type: 'string', pattern: '^[a-f0-9]{64}$' },
        startS: { type: 'number', minimum: 0 },
        endS: { type: 'number', exclusiveMinimum: 0 },
        positive: spiceVector,
        negative: { oneOf: [spiceVector, { type: 'null' }] },
        loads: {
          type: 'array',
          minItems: 1,
          maxItems: loads,
          items: {
            type: 'object',
            required: ['index', 'vector', 'reverse'],
            properties: {
              index: { type: 'integer', minimum: 0, maximum: loads - 1 },
              vector: spiceVector,
              reverse: { type: 'boolean' },
            },
            additionalProperties: false,
          },
        },
      },
      additionalProperties: false,
    },
  },
  additionalProperties: false,
};

function runWorker(request: PowerIntegrityWorkerRequest, signal: AbortSignal) {
  return new Promise<PowerIntegrityResult>((resolve, reject) => {
    signal.throwIfAborted();
    const worker = new Worker(new URL('./power-integrity.worker.ts', import.meta.url), {
      type: 'module',
      name: 'OpenPE DC power integrity',
    });
    const cleanup = () => {
      signal.removeEventListener('abort', abort);
      worker.terminate();
    };
    const abort = () => {
      cleanup();
      reject(signal.reason);
    };
    const fail = () => {
      cleanup();
      reject(new Error('The Power Integrity worker failed. Retry the analysis.'));
    };
    worker.onmessage = ({ data }: MessageEvent<PowerIntegrityWorkerResponse>) => {
      cleanup();
      if ('error' in data) reject(new Error(data.error));
      else resolve(data.result);
    };
    worker.onerror = fail;
    worker.onmessageerror = fail;
    signal.addEventListener('abort', abort, { once: true });
    try {
      worker.postMessage(request);
    } catch (error) {
      cleanup();
      reject(error);
    }
  });
}

export function registerPowerIntegrityCapability(
  host: CapabilityHost,
  core: Pick<ProjectCore, 'getSnapshot' | 'subscribe'>,
  isActive: () => boolean,
  getFileId: () => string | undefined = () => undefined,
) {
  const lifecycle = workbenchPluginLifecycle(POWER_INTEGRITY_PLUGIN_ID);
  const spiceLifecycle = workbenchPluginLifecycle(SPICE_PLUGIN_ID);
  const scope = createPluginScope(host, manifest as PluginManifest, lifecycle);
  let running: AbortController | null = null;
  let readingSpice: AbortController | null = null;
  const unsubscribeSpice = spiceLifecycle.subscribe(() => {
    if (spiceLifecycle.available() !== true) readingSpice?.abort();
  });
  function available(state = core.getSnapshot()): true | string {
    if (state.editingBlocked) return state.editingBlocked;
    if (state.sourceDraft !== null) return 'Apply the Source edits before using Power Integrity.';
    if (!isActive()) return 'Activate this project before using Power Integrity.';
    return !!state.project?.pcb || 'This project has no PCB layout.';
  }
  function spiceAvailable(state = core.getSnapshot()): true | string {
    const gate = available(state);
    if (gate !== true) return gate;
    const spice = spiceLifecycle.available();
    if (spice !== true) return spice;
    return !!getFileId() || 'Save this project before importing SPICE results.';
  }
  scope.register<PowerIntegrityRequest>({
    id: 'powerIntegrity.solveDc',
    owner: 'plugin',
    plugin: POWER_INTEGRITY_PLUGIN_ID,
    kind: 'query',
    description:
      'Solve one ideal DC source and up to 16 constant-current loads on the current accepted PCB supply and return copper. Select assigned source and load pad IDs from Layout. Optionally set meshPitchMm for the copper sheet mesh. Omit it for automatic pitch. Returns load voltage and drop in V, modeled copper currents in A and copper losses in W. Set includeField to request bounded copper geometry with voltage deviation in V and current density in A/mm².',
    inputSchema,
    available,
    async handler(
      { boardId, includeField, ...input },
      { expectedRevision, signal },
    ): Promise<PowerIntegrityResponse> {
      signal.throwIfAborted();
      const state = core.getSnapshot();
      const gate = available(state);
      if (gate !== true) throw new Error(gate);
      const board = state.project?.pcb;
      if (
        !board ||
        board.id !== boardId ||
        (expectedRevision !== undefined && expectedRevision !== String(state.revision))
      )
        throw new Error('The PCB layout changed. Select the current pads and retry.');
      if (running) throw new Error('A Power Integrity solve is already running for this project.');

      const control = new AbortController();
      const stillCurrent = (current = core.getSnapshot()) =>
        available(current) === true &&
        current.project?.pcb === board &&
        current.revision === state.revision;
      const unsubscribe = core.subscribe(({ snapshot }) => {
        if (!stillCurrent(snapshot)) control.abort();
      });
      running = control;
      const workerSignal = AbortSignal.any([signal, control.signal]);
      try {
        const result = await runWorker({ board, input, includeField }, workerSignal);
        workerSignal.throwIfAborted();
        if (!stillCurrent() || lifecycle.available() !== true)
          throw new Error('The PCB layout or plugin availability changed. Retry the analysis.');
        return { boardId, revision: state.revision, result };
      } finally {
        unsubscribe();
        running = null;
      }
    },
  });
  scope.register<{ selection?: SpiceImportSelection }>({
    id: 'powerIntegrity.spiceInputs',
    owner: 'plugin',
    plugin: POWER_INTEGRITY_PLUGIN_ID,
    kind: 'query',
    description:
      'Read voltage and current choices from a matching completed SPICE transient for the current saved PCB project. With a selection, average its native samples over the selected steady interval in seconds. Use null for the SPICE ground reference and explicitly reverse signed load currents when needed. Returns numeric values for Power Integrity without selecting PCB pads, solving again or editing the project.',
    inputSchema: spiceInputsSchema,
    available: spiceAvailable,
    async handler(
      { selection },
      { expectedRevision, signal },
    ): Promise<SpiceImportCatalog | SpiceImportedInputs> {
      signal.throwIfAborted();
      const state = core.getSnapshot();
      const gate = spiceAvailable(state);
      if (gate !== true) throw new Error(gate);
      if (expectedRevision !== undefined && expectedRevision !== String(state.revision))
        throw new Error('The project changed. Open the SPICE import again.');
      if (readingSpice) throw new Error('A Power Integrity SPICE import is already loading.');
      const fileId = getFileId();
      if (!fileId) throw new Error('Save this project before importing SPICE results.');
      const stillCurrent = (current = core.getSnapshot()) =>
        spiceAvailable(current) === true &&
        current.revision === state.revision &&
        current.source === state.source &&
        current.project?.pcb === state.project?.pcb &&
        getFileId() === fileId;
      const control = new AbortController();
      const unsubscribe = core.subscribe(({ snapshot }) => {
        if (!stillCurrent(snapshot)) control.abort();
      });
      readingSpice = control;
      const readSignal = AbortSignal.any([signal, control.signal]);
      try {
        const response = await api('power-integrity/spice-inputs', {
          method: 'POST',
          body: JSON.stringify({ source: state.source, fileId, ...(selection && { selection }) }),
          signal: readSignal,
        });
        const result = await response.json();
        readSignal.throwIfAborted();
        if (!stillCurrent() || lifecycle.available() !== true)
          throw new Error('The project changed. Open the SPICE import again.');
        return result;
      } finally {
        unsubscribe();
        readingSpice = null;
      }
    },
  });
  return {
    cancel() {
      running?.abort();
      readingSpice?.abort();
    },
    dispose() {
      unsubscribeSpice();
      scope.dispose();
    },
  };
}
