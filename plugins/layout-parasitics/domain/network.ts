import type { Circuit } from '../../../lib/circuit';
import type { CopperLayer, PCB } from '../../../lib/pcb/board';
import {
  parasiticsGeometry,
  prepareCopperGraph,
  type CopperJunction,
  type ParasiticsGeometry,
  type ParasiticsSettings,
} from './analysis';
import type { CopperMeshLayer } from './copper-sheet';
import { meshPeec, type PeecPorts } from './peec';
import { copperSpiceComment } from './spice';

export type ParasiticsNetworkInput = ParasiticsGeometry & { netId: string };

type CopperNode = {
  id: string;
  island: number | null;
  pad?: { id: string; reference: string; number: string };
  junction?: CopperJunction;
};

type CopperBranch = {
  id: number;
  sourceId: string | null;
  kind: 'track' | 'via' | 'zone';
  from: string;
  to: string;
  layers: [CopperLayer, CopperLayer];
  lengthMm: number;
  resistanceOhm: number;
  selfPartialInductanceNh: number;
  inductanceNh: number;
};

type CopperIsland = {
  id: number;
  subcircuit: string;
  ports: string[];
  peec: PeecPorts;
};

export type LayoutParasiticsNetwork = ParasiticsSettings & {
  netId: string;
  netName: string;
  nodes: CopperNode[];
  branches: CopperBranch[];
  islands: CopperIsland[];
  meshLayers: CopperMeshLayer[];
  spice: string;
};

/** Extract every modeled copper component, including loops and disconnected islands. */
export function extractLayoutParasiticsNetwork(
  board: PCB,
  schematic: Pick<Circuit, 'parts'>,
  input: ParasiticsNetworkInput,
): LayoutParasiticsNetwork {
  const settings = parasiticsGeometry(input);
  const netIndex = board.nets.findIndex(({ id }) => id === input.netId);
  if (netIndex < 0) throw new Error('The selected net is no longer on this PCB.');
  const net = board.nets[netIndex];
  const { graph, padNodes, junctions, meshLayers } = prepareCopperGraph(board, net.id, settings);
  const nodes: CopperNode[] = graph.map((_, index) => {
    const junction = junctions.get(index);
    return { id: `n${index + 1}`, island: null, ...(junction && { junction }) };
  });
  const references = new Map(schematic.parts.map(({ id, ref }) => [id, ref]));
  for (const footprint of board.footprints)
    for (const pad of footprint.pads) {
      const node = padNodes.get(pad.id);
      if (node !== undefined)
        nodes[node].pad = {
          id: pad.id,
          reference:
            references.get(footprint.symbolId ?? '') ?? footprint.reference ?? footprint.libraryId,
          number: pad.number,
        };
    }

  const branches: CopperBranch[] = [];
  const islands: CopperIsland[] = [];
  const spice = [`* OpenPE copper R/L for net ${copperSpiceComment(net.name)}`];
  if (settings.frequencyHz > 0) spice.push(`* R/L values evaluated at ${settings.frequencyHz} Hz`);
  for (const [seed, edges] of graph.entries()) {
    if (!edges.length || nodes[seed].island !== null) continue;
    const id = islands.length + 1;
    const subcircuit = `openpe_copper_${netIndex + 1}_${id}`;
    const queue = [seed];
    const pads: { nodeId: string; pad: NonNullable<CopperNode['pad']> }[] = [];
    const startIndex = branches.length;
    nodes[seed].island = id;
    for (const from of queue) {
      const node = nodes[from];
      if (node.pad) pads.push({ nodeId: node.id, pad: node.pad });
      for (const edge of graph[from]) {
        const other = nodes[edge.to];
        if (other.island === null) {
          other.island = id;
          queue.push(edge.to);
        }
        if (edge.to <= from) continue; // Each branch occurs in both adjacency lists.
        const index = branches.length + 1;
        branches.push({
          id: index,
          sourceId: edge.id,
          kind: edge.kind,
          from: node.id,
          to: other.id,
          layers: edge.layers,
          lengthMm: edge.length,
          resistanceOhm: edge.resistance,
          selfPartialInductanceNh: edge.selfPartialInductanceNh,
          inductanceNh: edge.inductanceNh,
        });
      }
    }
    const ports = pads.length ? pads.map(({ nodeId }) => nodeId) : [nodes[seed].id];
    // Reference the first pad. Additional internal junctions are retained
    // for the diagram but do not add external terminals to SPICE.
    const retained = queue.filter((n) => nodes[n].pad);
    if (retained.length > 1)
      retained.push(...queue.filter((n) => !nodes[n].pad && nodes[n].junction));
    const peec: PeecPorts = {
      nodes: retained.map((n) => nodes[n].id),
      inductanceNh: retained.length > 1 ? meshPeec(graph, queue).projectPorts(retained) : [],
    };
    islands.push({ id, subcircuit, ports, peec });
    spice.push('', `.subckt ${subcircuit} ${ports.join(' ')}`);
    for (const { nodeId, pad } of pads) {
      spice.push(
        `* ${nodeId} = ${copperSpiceComment(pad.reference)} pad ${copperSpiceComment(pad.number)} (${copperSpiceComment(pad.id)})`,
      );
    }
    if (!pads.length) spice.push(`* ${ports[0]} = reference port for copper without pads`);
    // Keep the original resistor graph. Insert one inductor per
    // independent port before it. This avoids singular K matrices on
    // cycles and a quadratic netlist in the number of mesh faces.
    const aliases = new Map<string, string>();
    if (pads.length > 1)
      spice.push('* PEEC projection on resistive port currents, reference ' + ports[0]);
    for (let i = 0; i < pads.length - 1; i++) {
      const port = ports[i + 1];
      const row = peec.inductanceNh[i];
      aliases.set(port, 'p' + port);
      spice.push(`L${i + 1} ${port} p${port} ${row[i] * 1e-9}`);
      for (let j = 0; j < i; j++) {
        const k = row[j] / Math.sqrt(row[i] * peec.inductanceNh[j][j]);
        if (!Number.isFinite(k) || Math.abs(k) > 1 + 1e-9)
          throw Error('Invalid PEEC port coupling.');
        if (k !== 0)
          spice.push(`K${i + 1}_${j + 1} L${i + 1} L${j + 1} ${Math.max(-1, Math.min(1, k))}`);
      }
    }
    for (const branch of branches.slice(startIndex)) {
      const { id, from, to, resistanceOhm } = branch;
      spice.push(
        ['R' + id, aliases.get(from) ?? from, aliases.get(to) ?? to, resistanceOhm].join(' '),
      );
    }
    spice.push(`.ends ${subcircuit}`);
  }
  return {
    netId: net.id,
    netName: net.name,
    ...settings,
    nodes,
    branches,
    islands,
    meshLayers,
    spice: branches.length ? spice.join('\n') + '\n' : '',
  };
}
