import type { PCB } from '../../../lib/pcb';
import {
  parasiticsGeometry,
  prepareCopperGraph,
  type CopperGraph,
  type ParasiticsGeometry,
} from './analysis';
import { seriesPartialInductanceNh } from './path-inductance';

export type ParasiticsMeasurementInput = ParasiticsGeometry & { startId: string; endId: string };

export type ParasiticsMeasurement = Required<ParasiticsGeometry> & {
  netId: string;
  netName: string;
  startLayer: string;
  endLayer: string;
  equivalentResistanceOhm: number;
  shortestLengthMm: number;
  shortestResistanceOhm: number;
  routeSelfInductanceNh: number;
};

export type ParasiticsTerminalResult = ParasiticsMeasurement & { spice: string };

const disconnected = 'The selected terminals are disconnected in the copper model.';
const solveLimit = 'The terminal impedance solve exceeded its numerical or work limit.';
const maxSolveWork = 40_000_000;
const residualToleranceSquared = 1e-18;

function terminalNetId(board: PCB, id: string) {
  const via = board.vias.find((item) => item.id === id);
  if (via) return via.netId;
  for (const { pads } of board.footprints) {
    const pad = pads.find((item) => item.id === id);
    if (pad) return pad.netId;
  }
  throw new Error('The selected terminal no longer exists on the PCB.');
}

function connectedIsland(graph: CopperGraph, start: number, end: number) {
  const nodes = [start];
  const seen = new Uint8Array(graph.length);
  seen[start] = 1;
  let degreeSum = 0;
  for (const node of nodes) {
    degreeSum += graph[node].length;
    for (const { to } of graph[node]) {
      if (seen[to]) continue;
      seen[to] = 1;
      nodes.push(to);
    }
  }
  if (!seen[end]) throw new Error(disconnected);
  return { nodes, isTree: degreeSum === 2 * (nodes.length - 1) };
}

function shortestRoute(
  graph: CopperGraph,
  nodes: number[],
  start: number,
  end: number,
  frequencyHz: number,
) {
  const settled = new Uint8Array(graph.length);
  const length = new Float64Array(graph.length).fill(Infinity);
  const previous: ({ node: number; edge: CopperGraph[number][number] } | undefined)[] = new Array(
    graph.length,
  );
  length[start] = 0;
  // The copper graph admits at most 4,096 nodes. Use a bounded scan to keep
  // equal-length path selection deterministic in graph order.
  for (let pass = 0; pass < nodes.length; pass++) {
    let current = -1;
    let nearest = Infinity;
    for (const node of nodes) {
      if (settled[node] || length[node] >= nearest) continue;
      current = node;
      nearest = length[node];
    }
    if (current === -1) break;
    if (current === end) {
      const route: CopperGraph[number] = [];
      for (let node = end; node !== start;) {
        const step = previous[node];
        if (!step) throw new Error('The shortest copper route could not be reconstructed.');
        route.push(step.edge);
        node = step.node;
      }
      route.reverse();
      const shortestResistanceOhm = route.reduce((sum, edge) => sum + edge.resistance, 0);
      if (!Number.isFinite(shortestResistanceOhm))
        throw new Error('The shortest copper route exceeds its numerical range.');
      return {
        shortestLengthMm: nearest,
        shortestResistanceOhm,
        routeSelfInductanceNh: seriesPartialInductanceNh(route, frequencyHz),
      };
    }
    settled[current] = 1;
    for (const edge of graph[current]) {
      const candidate = nearest + edge.length;
      if (candidate >= length[edge.to]) continue;
      length[edge.to] = candidate;
      previous[edge.to] = { node: current, edge };
    }
  }
  throw new Error('The shortest copper route exceeds its numerical range.');
}

/** Divide complex scalars after normalizing the denominator to avoid squaring
 * its magnitude at the extremes of the numerical range. */
function divideComplex(a: number, b: number, c: number, d: number) {
  const magnitude = Math.hypot(c, d);
  if (!Number.isFinite(magnitude) || magnitude === 0) throw new Error(solveLimit);
  const re = c / magnitude;
  const im = d / magnitude;
  return [(a * re + b * im) / magnitude, (b * re - a * im) / magnitude];
}

/** Ground the end terminal and inject 1 A at the start. The real part of the
 * driving-point voltage is the equivalent resistance. */
function solveResistance(
  graph: CopperGraph,
  nodes: number[],
  start: number,
  end: number,
  frequencyHz: number,
) {
  const angularFrequencyPerNh = 2 * Math.PI * frequencyHz * 1e-9;
  const unknowns = nodes.filter((node) => node !== end);
  const rows = new Int32Array(graph.length).fill(-1);
  unknowns.forEach((node, index) => (rows[node] = index));
  const source = rows[start];
  let scale = Infinity;
  let entries = 0;
  for (const node of unknowns) {
    entries += graph[node].length;
    for (const { resistance, inductanceNh } of graph[node])
      scale = Math.min(scale, Math.hypot(resistance, angularFrequencyPerNh * inductanceNh));
  }
  const count = unknowns.length;
  const offsets = new Uint32Array(count + 1);
  const columns = new Int32Array(entries);
  const conductances = new Float64Array(entries);
  const susceptances = new Float64Array(entries);
  const diagonal = new Float64Array(count);
  for (let row = 0; row < count; row++) {
    let offset = offsets[row];
    let diagonalRe = 0;
    let diagonalIm = 0;
    for (const { to, resistance, inductanceNh } of graph[unknowns[row]]) {
      const reactance = angularFrequencyPerNh * inductanceNh;
      const magnitude = Math.hypot(resistance, reactance);
      const weight = scale / magnitude;
      const conductance = weight * (resistance / magnitude);
      const susceptance = -weight * (reactance / magnitude);
      if (!(conductance > 0)) throw new Error(solveLimit);
      columns[offset] = rows[to];
      conductances[offset] = conductance;
      susceptances[offset++] = susceptance;
      diagonalRe += conductance;
      diagonalIm += susceptance;
    }
    diagonal[row] = Math.hypot(diagonalRe, diagonalIm);
    offsets[row + 1] = offset;
  }

  const voltages = new Float64Array(2 * count);
  const residual = new Float64Array(2 * count);
  const direction = new Float64Array(2 * count);
  const product = new Float64Array(2 * count);
  let work = 0;
  function multiply(vector: Float64Array) {
    work += entries + count;
    if (work > maxSolveWork) throw new Error(solveLimit);
    for (let row = 0; row < count; row++) {
      let currentRe = 0;
      let currentIm = 0;
      for (let edge = offsets[row]; edge < offsets[row + 1]; edge++) {
        const column = columns[edge];
        const deltaRe = vector[row] - (column < 0 ? 0 : vector[column]);
        const deltaIm = vector[row + count] - (column < 0 ? 0 : vector[column + count]);
        currentRe += conductances[edge] * deltaRe - susceptances[edge] * deltaIm;
        currentIm += conductances[edge] * deltaIm + susceptances[edge] * deltaRe;
      }
      product[row] = currentRe;
      product[row + count] = currentIm;
    }
  }

  // The grounded admittance Laplacian is complex symmetric. Use conjugate
  // orthogonal CG with an ordinary transpose and real Jacobi scaling. At DC
  // this is the real positive definite conductance solve.
  residual[source] = 1;
  let previousRe = 0;
  let previousIm = 0;
  while (true) {
    work += 4 * count;
    let weightedRe = 0;
    let weightedIm = 0;
    for (let row = 0; row < count; row++) {
      const re = residual[row];
      const im = residual[row + count];
      weightedRe += (re ** 2 - im ** 2) / diagonal[row];
      weightedIm += (2 * re * im) / diagonal[row];
    }
    if (
      !Number.isFinite(weightedRe) ||
      !Number.isFinite(weightedIm) ||
      (weightedRe === 0 && weightedIm === 0)
    )
      throw new Error(solveLimit);
    const [betaRe, betaIm] =
      previousRe === 0 && previousIm === 0
        ? [0, 0]
        : divideComplex(weightedRe, weightedIm, previousRe, previousIm);
    for (let row = 0; row < count; row++) {
      const re = direction[row];
      const im = direction[row + count];
      direction[row] = residual[row] / diagonal[row] + betaRe * re - betaIm * im;
      direction[row + count] = residual[row + count] / diagonal[row] + betaRe * im + betaIm * re;
    }
    multiply(direction);
    let curvatureRe = 0;
    let curvatureIm = 0;
    for (let row = 0; row < count; row++) {
      curvatureRe += direction[row] * product[row] - direction[row + count] * product[row + count];
      curvatureIm += direction[row] * product[row + count] + direction[row + count] * product[row];
    }
    const [alphaRe, alphaIm] = divideComplex(weightedRe, weightedIm, curvatureRe, curvatureIm);
    let normSquared = 0;
    for (let row = 0; row < count; row++) {
      voltages[row] += alphaRe * direction[row] - alphaIm * direction[row + count];
      voltages[row + count] += alphaRe * direction[row + count] + alphaIm * direction[row];
      residual[row] -= alphaRe * product[row] - alphaIm * product[row + count];
      residual[row + count] -= alphaRe * product[row + count] + alphaIm * product[row];
      normSquared += residual[row] ** 2 + residual[row + count] ** 2;
    }
    previousRe = weightedRe;
    previousIm = weightedIm;
    if (normSquared > residualToleranceSquared) continue;

    // Verify convergence against the actual equations, rather than the
    // accumulated iterative residual. Restart after a roundoff discrepancy.
    multiply(voltages);
    normSquared = 0;
    for (let row = 0; row < 2 * count; row++) {
      residual[row] = Number(row === source) - product[row];
      normSquared += residual[row] ** 2;
    }
    if (normSquared <= residualToleranceSquared) {
      const resistance = voltages[source] * scale;
      if (!Number.isFinite(resistance) || resistance <= 0) throw new Error(solveLimit);
      return resistance;
    }
    previousRe = 0;
    previousIm = 0;
  }
}

export function measureLayoutParasitics(
  board: PCB,
  input: ParasiticsMeasurementInput,
): ParasiticsMeasurement {
  const { startId, endId } = input;
  if (startId === endId) throw new Error('Choose two distinct terminals.');
  const netId = terminalNetId(board, startId);
  const endNetId = terminalNetId(board, endId);
  const net = board.nets.find(({ id }) => id === netId && id === endNetId);
  if (!net) throw new Error('Choose two terminals on the same assigned net.');

  const settings = parasiticsGeometry(input);
  const { graph, anchorNodes, padNodes } = prepareCopperGraph(board, net.id, settings);
  const startLayers = anchorNodes.get(startId);
  const endLayers = anchorNodes.get(endId);
  // Ideal pads use the same node on all layers. A via remains a barrel with
  // distinct layer nodes and is addressed at its front-most annulus.
  const start = startLayers?.values().next().value;
  const end = endLayers?.values().next().value;
  if (!startLayers || !endLayers || start === undefined || end === undefined)
    throw new Error('Choose two terminals with modeled copper on the assigned net.');
  if (start === end) throw new Error('The selected terminals share a modeled copper node.');

  // Use one orientation for ties and floating-point accumulation. Endpoint
  // descriptions still follow the order in which the terminals were picked.
  const from = Math.min(start, end);
  const to = Math.max(start, end);
  const { nodes, isTree } = connectedIsland(graph, from, to);
  const route = shortestRoute(graph, nodes, from, to, settings.frequencyHz);
  return {
    netId: net.id,
    netName: net.name,
    startLayer: [...startLayers.keys()].slice(0, padNodes.has(startId) ? undefined : 1).join(', '),
    endLayer: [...endLayers.keys()].slice(0, padNodes.has(endId) ? undefined : 1).join(', '),
    ...settings,
    ...route,
    equivalentResistanceOhm: isTree
      ? route.shortestResistanceOhm
      : solveResistance(graph, nodes, from, to, settings.frequencyHz),
  };
}
