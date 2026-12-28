import type { PCB } from '../../../lib/pcb/board';
import {
  parasiticsGeometry,
  prepareCopperGraph,
  type CopperGraph,
  type ParasiticsGeometry,
  type ParasiticsSettings,
} from './analysis';
import { meshPeec } from './peec';
import { seriesPartialInductanceNh } from './path-inductance';

export type ParasiticsMeasurementInput = ParasiticsGeometry & { startId: string; endId: string };

export type ParasiticsMeasurement = ParasiticsSettings & {
  netId: string;
  netName: string;
  startLayer: string;
  endLayer: string;
  equivalentResistanceOhm: number;
  equivalentInductanceNh: number;
  shortestLengthMm: number;
  shortestResistanceOhm: number;
  routeSelfInductanceNh: number;
};

export type ParasiticsTerminalResult = ParasiticsMeasurement & { spice: string };

const disconnected = 'The selected terminals are disconnected in the copper model.';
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

  for (const node of nodes) {
    for (const { to } of graph[node]) {
      if (seen[to]) continue;
      seen[to] = 1;
      nodes.push(to);
    }
  }
  if (!seen[end]) throw new Error(disconnected);
  return nodes;
}

function shortestRoute(
  graph: CopperGraph,
  nodes: number[],
  start: number,
  end: number,
  frequencyHz: number,
) {
  const rank = new Uint32Array(graph.length);
  for (const [index, node] of nodes.entries()) rank[node] = index;
  const frontier = new Set([start]);
  const length = new Float64Array(graph.length).fill(Infinity);
  const resistance = new Float64Array(graph.length).fill(Infinity);
  resistance[start] = 0;
  const previous: ({ node: number; edge: CopperGraph[number][number] } | undefined)[] = new Array(
    graph.length,
  );
  length[start] = 0;
  // Scan only the active front. Break ties in the original island order.
  while (frontier.size) {
    let current = -1;
    let nearest = Infinity;
    for (const node of frontier) {
      if (
        length[node] > nearest ||
        (length[node] === nearest &&
          current !== -1 &&
          (resistance[node] > resistance[current] ||
            (resistance[node] === resistance[current] && rank[node] > rank[current])))
      )
        continue;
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
    frontier.delete(current);
    for (const edge of graph[current]) {
      const candidate = nearest + edge.length;
      // Many mesh routes have equal length. Prefer the one with wider copper.
      const cost = resistance[current] + edge.resistance;
      if (
        candidate > length[edge.to] ||
        (candidate === length[edge.to] && cost >= resistance[edge.to])
      )
        continue;
      frontier.add(edge.to);
      resistance[edge.to] = cost;
      length[edge.to] = candidate;
      previous[edge.to] = { node: current, edge };
    }
  }
  throw new Error('The shortest copper route exceeds its numerical range.');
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
  const { graph, anchorNodes, padNodes, meshLayers } = prepareCopperGraph(board, net.id, settings);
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
  const nodes = connectedIsland(graph, from, to);
  const equivalent = meshPeec(graph, nodes).terminal(from, to, settings.frequencyHz);
  const route = shortestRoute(graph, nodes, from, to, settings.frequencyHz);
  return {
    netId: net.id,
    netName: net.name,
    startLayer: [...startLayers.keys()].slice(0, padNodes.has(startId) ? undefined : 1).join(', '),
    endLayer: [...endLayers.keys()].slice(0, padNodes.has(endId) ? undefined : 1).join(', '),
    ...settings,
    ...route,
    meshPitchMm: meshLayers[0]?.pitchMm,
    equivalentResistanceOhm: equivalent.resistanceOhm,
    equivalentInductanceNh: equivalent.inductanceNh,
  };
}
