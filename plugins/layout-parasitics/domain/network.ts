import type { Circuit } from '../../../lib/circuit';
import type { CopperLayer, PCB } from '../../../lib/pcb';
import { parasiticsGeometry, prepareCopperGraph, type ParasiticsGeometry } from './analysis';
import type { CopperMeshLayer } from './copper-sheet';

export type ParasiticsNetworkInput = ParasiticsGeometry & { netId: string };

type CopperNode = {
  id: string;
  island: number | null;
  pad?: { id: string; reference: string; number: string };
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
};

export type LayoutParasiticsNetwork = Required<ParasiticsGeometry> & {
  netId: string;
  netName: string;
  nodes: CopperNode[];
  branches: CopperBranch[];
  islands: CopperIsland[];
  meshLayers: CopperMeshLayer[];
  spice: string;
};

const commentText = (text: string) => text.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, ' ');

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
  const { graph, padNodes, meshLayers } = prepareCopperGraph(board, net.id, settings);
  const nodes: CopperNode[] = graph.map((_, index) => ({ id: `n${index + 1}`, island: null }));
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
  const spice = [`* OpenPE copper R/L for net ${commentText(net.name)}`];
  if (settings.frequencyHz > 0) spice.push(`* R/L values evaluated at ${settings.frequencyHz} Hz`);
  for (const [seed, edges] of graph.entries()) {
    if (!edges.length || nodes[seed].island !== null) continue;
    const id = islands.length + 1;
    const subcircuit = `openpe_copper_${netIndex + 1}_${id}`;
    const queue = [seed];
    const pads: { nodeId: string; pad: NonNullable<CopperNode['pad']> }[] = [];
    const elements: string[] = [];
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
        elements.push(
          `R${index} ${node.id} rl${index} ${edge.resistance}`,
          `L${index} rl${index} ${other.id} ${edge.inductanceNh * 1e-9}`,
        );
      }
    }
    const ports = pads.length ? pads.map(({ nodeId }) => nodeId) : [nodes[seed].id];
    islands.push({ id, subcircuit, ports });
    spice.push('', `.subckt ${subcircuit} ${ports.join(' ')}`);
    for (const { nodeId, pad } of pads) {
      spice.push(
        `* ${nodeId} = ${commentText(pad.reference)} pad ${commentText(pad.number)} (${commentText(pad.id)})`,
      );
    }
    if (!pads.length) spice.push(`* ${ports[0]} = reference port for copper without pads`);
    spice.push(...elements, `.ends ${subcircuit}`);
  }
  if (!branches.length) throw new Error('The selected net has no modeled copper branches.');
  return {
    netId: net.id,
    netName: net.name,
    ...settings,
    nodes,
    branches,
    islands,
    meshLayers,
    spice: spice.join('\n') + '\n',
  };
}
