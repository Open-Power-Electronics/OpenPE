// SPDX-License-Identifier: Apache-2.0

import type { CopperLayer, PCB } from '../../../lib/pcb/board';
import {
  parasiticsGeometry,
  preparePowerIntegrityGraph,
  type CopperGraph,
  type CopperGraphOptions,
} from '../../layout-parasitics/domain/analysis';
import limits from '../resources/dc-limits.json' with { type: 'json' };
import { powerIntegrityField, type PowerIntegrityField } from './field';

export const POWER_INTEGRITY_LIMITS = limits;

export type PowerIntegrityLoad = {
  supplyPadId: string;
  returnPadId: string;
  currentA: number;
  minimumVoltageV?: number;
};

export type PowerIntegrityInput = {
  sourceSupplyPadId: string;
  sourceReturnPadId: string;
  sourceVoltageV: number;
  loads: PowerIntegrityLoad[];
  copperThicknessMm?: number;
  viaPlatingMm?: number;
  meshPitchMm?: number;
};

type Conductor = { id: string; kind: 'track' | 'via'; currentA: number; lossW: number };

export type PowerIntegrityResult = {
  sourceVoltageV: number;
  totalCurrentA: number;
  copperLossW: number;
  loads: (PowerIntegrityLoad & {
    supplyVoltageV: number;
    returnVoltageV: number;
    voltageV: number;
    dropV: number;
    meetsMinimum?: boolean;
  })[];
  conductors: Conductor[];
  copperThicknessMm: number;
  viaPlatingMm: number;
  meshPitchMm: number | null;
  unmappedTrackCount: number;
  lossBreakdown: { kind: 'layer' | 'via'; id: string; lossW: number; share: number }[];
  field?: PowerIntegrityField;
  fieldUnavailable?: 'geometry-limit';
};

const solveLimit = 'The DC solve exceeded its numerical or work limit.';
const maxSolveWork = 40_000_000;

function inRange(value: number, min: number, max: number) {
  return Number.isFinite(value) && value >= min && value <= max;
}

/** Use the source pad as zero and positive loads as current injections. The
 * solution is a supply-side drop or return-side rise, directly in volts. */
function solveNodalVoltages(
  graph: CopperGraph,
  nodes: number[],
  currents: Float64Array,
  totalCurrentA: number,
) {
  const rows = new Int32Array(graph.length).fill(-1);
  nodes.forEach((node, index) => (rows[node] = index - 1));
  const count = nodes.length - 1;
  const voltages = new Float64Array(graph.length);
  if (!count) return voltages;

  const offsets = new Uint32Array(count + 1);
  for (let row = 0; row < count; row++)
    offsets[row + 1] = offsets[row] + graph[nodes[row + 1]].length;
  const columns = new Int32Array(offsets[count]);
  const conductances = new Float64Array(columns.length);
  const diagonal = new Float64Array(count);
  for (let row = 0; row < count; row++) {
    let offset = offsets[row];
    for (const { to, resistance } of graph[nodes[row + 1]]) {
      const conductance = 1 / resistance;
      if (!(conductance > 0) || !Number.isFinite(conductance)) throw new Error(solveLimit);
      columns[offset] = rows[to];
      conductances[offset++] = conductance;
      diagonal[row] += conductance;
    }
    if (!(diagonal[row] > 0) || !Number.isFinite(diagonal[row])) throw new Error(solveLimit);
  }

  const result = new Float64Array(count);
  const residual = Float64Array.from(nodes.slice(1), (node) => currents[node]);
  const direction = residual.map((current, row) => current / diagonal[row]);
  const product = new Float64Array(count);
  const smallestCurrent = residual.reduce(
    (smallest, current) => (current > 0 ? Math.min(smallest, current) : smallest),
    Infinity,
  );
  if (smallestCurrent === Infinity) return voltages;
  // A large load cannot hide an unresolved small load in the same solve.
  const tolerance = Math.max(
    1e-12,
    8 * Number.EPSILON * totalCurrentA,
    Math.min(totalCurrentA * 1e-10, smallestCurrent * 1e-8),
  );

  // The source-referenced conductance Laplacian is symmetric positive definite.
  // Jacobi-preconditioned conjugate gradients use only the sparse graph rows.
  let weightedResidual = residual.reduce((sum, current, row) => sum + current * direction[row], 0);
  let work = 0;
  while (true) {
    work += columns.length + 8 * count;
    if (work > maxSolveWork || !(weightedResidual > 0) || !Number.isFinite(weightedResidual))
      throw new Error(solveLimit);
    let curvature = 0;
    for (let row = 0; row < count; row++) {
      let net = 0;
      for (let edge = offsets[row]; edge < offsets[row + 1]; edge++) {
        const other = columns[edge];
        net += conductances[edge] * (direction[row] - (other < 0 ? 0 : direction[other]));
      }
      product[row] = net;
      curvature += direction[row] * net;
    }
    if (!(curvature > 0) || !Number.isFinite(curvature)) throw new Error(solveLimit);
    const step = weightedResidual / curvature;
    let maxResidual = 0;
    let nextWeightedResidual = 0;
    for (let row = 0; row < count; row++) {
      result[row] += step * direction[row];
      residual[row] -= step * product[row];
      maxResidual = Math.max(maxResidual, Math.abs(residual[row]));
      nextWeightedResidual += residual[row] * (residual[row] / diagonal[row]);
    }
    if (maxResidual <= tolerance) break;
    const beta = nextWeightedResidual / weightedResidual;
    for (let row = 0; row < count; row++)
      direction[row] = residual[row] / diagonal[row] + beta * direction[row];
    weightedResidual = nextWeightedResidual;
  }
  for (let row = 0; row < count; row++) voltages[nodes[row + 1]] = result[row];

  // Recompute Kirchhoff residuals from the accepted voltages rather than
  // trusting the accumulated iteration residual or displaying an unconverged pose.
  for (const node of nodes) {
    const injected = node === nodes[0] ? currents[node] - totalCurrentA : currents[node];
    const actual = graph[node].reduce(
      (sum, { to, resistance }) => sum + (voltages[node] - voltages[to]) / resistance,
      0,
    );
    if (!Number.isFinite(actual) || Math.abs(actual - injected) > 10 * tolerance)
      throw new Error(solveLimit);
  }
  return voltages;
}

function solveRail(
  board: PCB,
  padNetId: ReadonlyMap<string, string | null>,
  netId: string,
  sourcePadId: string,
  loads: { padId: string; currentA: number }[],
  totalCurrentA: number,
  settings: ReturnType<typeof parasiticsGeometry>,
  graphOptions: CopperGraphOptions,
) {
  const rail = board.nets.find((net) => net.id === netId);
  if (!rail) throw new Error('A source pad belongs to a net that is no longer on the PCB.');
  if (
    [board, ...board.footprints].some(({ zones }) =>
      zones?.some(
        (zone) =>
          zone.netId === netId &&
          board.layers.includes(zone.layer as CopperLayer) &&
          !zone.keepout &&
          zone.fillEnabled !== false &&
          zone.filledPolygons === undefined,
      ),
    )
  )
    throw new Error(`Fill the enabled copper zones on ${rail.name} before running DC analysis.`);

  const { graph, padNodes, meshLayers, fieldGeometry } = preparePowerIntegrityGraph(
    board,
    netId,
    settings,
    graphOptions,
  );
  const source = padNodes.get(sourcePadId);
  if (source === undefined) throw new Error('A source pad has no modeled copper terminal.');
  const nodes = [source];
  const seen = new Uint8Array(graph.length);
  seen[source] = 1;
  for (const node of nodes)
    for (const { to } of graph[node]) {
      if (seen[to]) continue;
      seen[to] = 1;
      nodes.push(to);
    }

  const currents = new Float64Array(graph.length);
  const loadNodes = loads.map(({ padId, currentA }, index) => {
    if (padNetId.get(padId) !== netId)
      throw new Error(`Load ${index + 1} needs a pad on ${rail.name}.`);
    const node = padNodes.get(padId);
    if (node === undefined || !seen[node])
      throw new Error(`Load ${index + 1} is disconnected from the source on ${rail.name}.`);
    currents[node] += currentA;
    return node;
  });
  const voltages = solveNodalVoltages(graph, nodes, currents, totalCurrentA);
  const conductors = new Map<string, Conductor>();
  const layerLossW = new Map<CopperLayer, number>();
  let copperLossW = 0;
  for (const node of nodes)
    for (const { to, resistance, id, kind, layers } of graph[node]) {
      if (to <= node) continue;
      const currentA = Math.abs(voltages[node] - voltages[to]) / resistance;
      const lossW = currentA ** 2 * resistance;
      if (!Number.isFinite(lossW)) throw new Error(solveLimit);
      copperLossW += lossW;
      if (kind !== 'via') layerLossW.set(layers[0], (layerLossW.get(layers[0]) ?? 0) + lossW);
      if (kind === 'zone') continue;
      const previous = conductors.get(id);
      conductors.set(id, {
        id,
        kind,
        currentA: Math.max(previous?.currentA ?? 0, currentA),
        lossW: (previous?.lossW ?? 0) + lossW,
      });
    }
  if (!Number.isFinite(copperLossW)) throw new Error(solveLimit);
  return {
    loadVoltages: loadNodes.map((node) => voltages[node]),
    conductors,
    copperLossW,
    layerLossW,
    meshLayers,
    field: fieldGeometry && powerIntegrityField(fieldGeometry, netId, seen, voltages),
  };
}

export function solvePowerIntegrityDc(
  board: PCB,
  input: PowerIntegrityInput,
  { includeField = false }: { includeField?: boolean } = {},
): PowerIntegrityResult {
  const { loads, sourceSupplyPadId, sourceReturnPadId, sourceVoltageV, meshPitchMm } = input;
  const { voltage, current, loads: maxLoads, meshPitch } = POWER_INTEGRITY_LIMITS;
  if (!inRange(sourceVoltageV, voltage.min, voltage.max))
    throw new Error(`Source voltage must be between ${voltage.min} and ${voltage.max} V.`);
  if (!loads.length || loads.length > maxLoads)
    throw new Error(`Add between 1 and ${maxLoads} DC loads.`);
  if (meshPitchMm !== undefined && !inRange(meshPitchMm, meshPitch.min, meshPitch.max))
    throw new Error(`Mesh pitch must be between ${meshPitch.min} and ${meshPitch.max} mm.`);
  for (const [index, { currentA, minimumVoltageV }] of loads.entries()) {
    if (!inRange(currentA, current.min, current.max))
      throw new Error(
        `Load ${index + 1} current must be between ${current.min} and ${current.max} A.`,
      );
    if (minimumVoltageV !== undefined && !inRange(minimumVoltageV, 0, voltage.max))
      throw new Error(`Load ${index + 1} minimum voltage must be between 0 and ${voltage.max} V.`);
  }

  const padNetId = new Map<string, string | null>();
  for (const { pads } of board.footprints) for (const pad of pads) padNetId.set(pad.id, pad.netId);
  const supply = padNetId.get(sourceSupplyPadId);
  const returnNet = padNetId.get(sourceReturnPadId);
  if (!supply || !returnNet || supply === returnNet)
    throw new Error('Select source pads on distinct assigned supply and return nets.');

  const { copperThicknessMm, viaPlatingMm } = input;
  const settings = parasiticsGeometry({ copperThicknessMm, viaPlatingMm });
  const graphOptions = { includeFieldGeometry: includeField, meshPitchMm };
  const totalCurrentA = loads.reduce((sum, { currentA }) => sum + currentA, 0);
  const supplyRail = solveRail(
    board,
    padNetId,
    supply,
    sourceSupplyPadId,
    loads.map(({ supplyPadId: padId, currentA }) => ({ padId, currentA })),
    totalCurrentA,
    settings,
    graphOptions,
  );
  const returnRail = solveRail(
    board,
    padNetId,
    returnNet,
    sourceReturnPadId,
    loads.map(({ returnPadId: padId, currentA }) => ({ padId, currentA })),
    totalCurrentA,
    settings,
    graphOptions,
  );
  const meshLayers = [...supplyRail.meshLayers, ...returnRail.meshLayers];
  const copperLossW = supplyRail.copperLossW + returnRail.copperLossW;
  if (!Number.isFinite(copperLossW)) throw new Error(solveLimit);
  const conductors = [...supplyRail.conductors.values(), ...returnRail.conductors.values()];
  const field =
    supplyRail.field && returnRail.field
      ? {
          cells: [...supplyRail.field.cells, ...returnRail.field.cells],
          tracks: [...supplyRail.field.tracks, ...returnRail.field.tracks],
        }
      : undefined;
  const fieldLimited = supplyRail.field === null || returnRail.field === null;

  // Loss-share normalization and descending top-12 summary adapted from Firedance's
  // Apache-2.0 kicad-irdrop solver.py at f1dc4b63ee128876d9d0b257dada8aa996031322:
  // https://github.com/firedanceio/kicad-irdrop/blob/f1dc4b63ee128876d9d0b257dada8aa996031322/src/kicad_irdrop/solver.py
  // Group OpenPE's two rails by copper layer or native via ID instead of coordinate bins.
  const lossBreakdown =
    copperLossW > 0
      ? [
          ...board.layers.map((id) => ({
            kind: 'layer' as const,
            id,
            lossW: (supplyRail.layerLossW.get(id) ?? 0) + (returnRail.layerLossW.get(id) ?? 0),
          })),
          ...conductors.flatMap(({ id, kind, lossW }) =>
            kind === 'via' ? [{ id, kind, lossW }] : [],
          ),
        ]
          .filter(({ lossW }) => lossW > 0)
          .map((entry) => ({ ...entry, share: entry.lossW / copperLossW }))
          .sort((a, b) => b.share - a.share)
          .slice(0, 12)
      : [];

  return {
    sourceVoltageV,
    totalCurrentA,
    copperLossW,
    loads: loads.map((load, index) => {
      const supplyDropV = supplyRail.loadVoltages[index];
      const returnVoltageV = returnRail.loadVoltages[index];
      const supplyVoltageV = sourceVoltageV - supplyDropV;
      const dropV = supplyDropV + returnVoltageV;
      const voltageV = sourceVoltageV - dropV;
      if (![supplyVoltageV, returnVoltageV, dropV, voltageV].every(Number.isFinite))
        throw new Error(solveLimit);
      return {
        ...load,
        supplyVoltageV,
        returnVoltageV,
        voltageV,
        dropV,
        ...(load.minimumVoltageV !== undefined && {
          meetsMinimum: voltageV >= load.minimumVoltageV,
        }),
      };
    }),
    conductors,
    copperThicknessMm: settings.copperThicknessMm,
    viaPlatingMm: settings.viaPlatingMm,
    meshPitchMm: meshLayers.length ? Math.max(...meshLayers.map(({ pitchMm }) => pitchMm)) : null,
    unmappedTrackCount: new Set(meshLayers.flatMap(({ trackIds }) => trackIds)).size,
    lossBreakdown,
    ...(field && { field }),
    ...(fieldLimited && { fieldUnavailable: 'geometry-limit' }),
  };
}
