import { type ReactNode, useState } from 'react';
import type { LayoutParasiticsNetwork } from '../domain/network';
import {
  simplifyCopperConnections,
  type CopperConnectionValues,
} from './connection-simplification';
import { padLabel } from './terminal-labels';

type Branch = LayoutParasiticsNetwork['branches'][number];
type DisplayedEdge = CopperConnectionValues & { from: string; to: string };
type NamedPad = { id: string; name: string };
type Island = {
  id: number;
  pads: NamedPad[];
  nodeIds: string[];
  branches: Branch[];
};

const diagramWidth = 264;
const padOrder = new Intl.Collator('en', { numeric: true });
const branchValueFormat = new Intl.NumberFormat('en', { maximumSignificantDigits: 4 });

function groupPads(network: LayoutParasiticsNetwork) {
  const islands = network.islands.map<Island>(({ id }) => ({
    id,
    pads: [],
    nodeIds: [],
    branches: [],
  }));
  const byId = new Map(islands.map((island) => [island.id, island]));
  const byNode = new Map<string, Island>();
  const names = new Map<string, string>();
  const nameCounts = new Map<string, number>();
  for (const { id, pad } of network.nodes) {
    if (!pad) continue;
    const name = padLabel(pad.reference, pad.number);
    names.set(id, name);
    nameCounts.set(name, (nameCounts.get(name) ?? 0) + 1);
  }

  const lands = new Map<string, number>();
  const isolatedPads: NamedPad[] = [];
  for (const node of network.nodes) {
    const island = node.island === null ? undefined : byId.get(node.island);
    if (island) {
      island.nodeIds.push(node.id);
      byNode.set(node.id, island);
    }
    const name = names.get(node.id);
    if (!name) continue;
    let label = name;
    if (nameCounts.get(name)! > 1) {
      const land = (lands.get(name) ?? 0) + 1;
      lands.set(name, land);
      label = `${name} (land ${land})`;
    }
    (island?.pads ?? isolatedPads).push({ id: node.id, name: label });
  }
  for (const branch of network.branches) byNode.get(branch.from)?.branches.push(branch);
  const byName = (a: NamedPad, b: NamedPad) => padOrder.compare(a.name, b.name);
  for (const { pads } of islands) pads.sort(byName);
  isolatedPads.sort(byName);
  const connected = islands.filter(({ pads }) => pads.length);
  return { connected, isolatedPads, padlessCount: islands.length - connected.length };
}

function topology(island: Island, frequencyHz: number) {
  const { pads, nodeIds, branches } = island;
  if (pads.length < 2 || pads.length > 18) return;
  const neighbors = simplifyCopperConnections(
    nodeIds,
    branches,
    pads.map(({ id }) => id),
    frequencyHz,
  );
  if (neighbors.size > 18) return;
  const root = pads.reduce(
    (best, { id }) => (neighbors.get(id)!.size > neighbors.get(best)!.size ? id : best),
    pads[0].id,
  );
  const seen = new Set([root]);
  const levels = [[root]];
  for (const level of levels) {
    const next: string[] = [];
    for (const id of level)
      for (const other of neighbors.get(id)?.keys() ?? []) {
        if (seen.has(other)) continue;
        seen.add(other);
        next.push(other);
      }
    if (next.length) levels.push(next);
  }
  if (seen.size !== neighbors.size) return;
  const orderedNodes = levels.flat();
  const order = new Map(orderedNodes.map((id, index) => [id, index]));
  const edges = orderedNodes.flatMap((from, index) =>
    [...(neighbors.get(from) ?? [])]
      .filter(([to]) => order.get(to)! > index)
      .sort(([a], [b]) => order.get(a)! - order.get(b)!)
      .map(([to, values]) => ({ from, to, ...values })),
  );
  if (edges.length > 26) return;
  const labels = new Map(pads.map(({ id, name }) => [id, name]));
  const diagram = arrangeConnectionNodes(levels, labels);
  if (diagram) return { diagram, edges, labels };
}

function arrangeConnectionNodes(levels: string[][], labels: ReadonlyMap<string, string>) {
  const ranks = levels.map((level) =>
    level.map((id) => {
      const name = labels.get(id);
      const width = name
        ? Array.from(name).reduce(
            (sum, char) => sum + (/^[\u0020-\u00FF]$/.test(char) ? 8 : 13),
            16,
          )
        : 8;
      return { id, name, width };
    }),
  );
  const points = new Map<string, { x: number; y: number; width: number; name?: string }>();
  const rowGaps = ranks.map(
    (entries) =>
      (diagramWidth - entries.reduce((sum, { width }) => sum + width, 0)) / (entries.length + 1),
  );
  const rankHeight = 27;
  const heightFor = (rows: number) => 38 + (rows - 1) * rankHeight;
  if (ranks.length <= 8 && rowGaps.every((gap) => gap >= 6)) {
    for (const [row, entries] of ranks.entries()) {
      const gap = rowGaps[row];
      let left = gap;
      for (const { id, name, width } of entries) {
        points.set(id, { x: left + width / 2, y: 18 + row * rankHeight, width, name });
        left += width + gap;
      }
    }
    return { height: heightFor(ranks.length), points, horizontal: false };
  }

  // Lay out shallow fan-outs with siblings stacked vertically when a row
  // cannot fit their complete pad labels.
  const columns = ranks.map((entries) => Math.max(...entries.map(({ width }) => width)));
  const rows = Math.max(...ranks.map(({ length }) => length));
  const gap = (diagramWidth - columns.reduce((sum, width) => sum + width, 0)) / (ranks.length + 1);
  if (rows > 8 || gap < 6) return;
  let left = gap;
  for (const [column, entries] of ranks.entries()) {
    const x = left + columns[column] / 2;
    const top = 18 + ((rows - entries.length) * rankHeight) / 2;
    for (const [row, { id, name, width }] of entries.entries())
      points.set(id, { x, y: top + row * rankHeight, width, name });
    left += columns[column] + gap;
  }
  return { height: heightFor(rows), points, horizontal: true };
}

export function prepareCopperConnections(network: LayoutParasiticsNetwork) {
  const { connected, isolatedPads, padlessCount } = groupPads(network);
  const layouts = connected.map((island) => ({
    island,
    drawing: topology(island, network.frequencyHz),
  }));
  const displayedBranchCount = layouts.reduce(
    (count, { drawing }) => count + (drawing?.edges.length ?? 0),
    0,
  );
  return {
    layouts,
    isolatedPads,
    padlessCount,
    displayedBranchCount,
    frequencyHz: network.frequencyHz,
    showsAllIslands: padlessCount === 0 && layouts.every(({ drawing }) => !!drawing),
  };
}

type DiagramLayout = NonNullable<ReturnType<typeof arrangeConnectionNodes>>;
const edgeKey = ({ from, to }: DisplayedEdge) => `${from}:${to}`;

function ConnectionDiagram({
  diagram,
  edges,
  description,
  activeEdge,
}: {
  diagram: DiagramLayout;
  edges: DisplayedEdge[];
  description: string;
  activeEdge?: string;
}) {
  const { height, points, horizontal } = diagram;
  const edgePath = ({ from, to }: DisplayedEdge) => {
    const a = points.get(from)!;
    const b = points.get(to)!;
    if (horizontal ? a.x !== b.x : a.y !== b.y) return `M ${a.x} ${a.y} L ${b.x} ${b.y}`;
    const x = (a.x + b.x) / 2 + (horizontal ? (a.x < diagramWidth / 2 ? 24 : -24) : 0);
    const y = (a.y + b.y) / 2 - (horizontal ? 0 : 24);
    return `M ${a.x} ${a.y} Q ${x} ${y} ${b.x} ${b.y}`;
  };
  return (
    <svg
      className="layout-parasitics-topology"
      viewBox={`0 0 ${diagramWidth} ${height}`}
      role="img"
      aria-label="Copper connections"
    >
      <desc>{description}</desc>
      {edges.map((edge) => (
        <path key={edgeKey(edge)} d={edgePath(edge)} data-active={edgeKey(edge) === activeEdge} />
      ))}
      {[...points].map(([id, { name, width, x, y }]) =>
        name ? (
          <g key={id}>
            <rect x={x - width / 2} y={y - 10} width={width} height={20} rx={4} />
            <text x={x} y={y} textAnchor="middle" dominantBaseline="central">
              {name}
            </text>
          </g>
        ) : (
          <circle key={id} cx={x} cy={y} r={2.5} />
        ),
      )}
    </svg>
  );
}

function ConnectionView({
  diagram,
  description,
  edges,
  labels,
  frequencyHz,
}: {
  diagram?: DiagramLayout;
  description: string;
  edges: DisplayedEdge[];
  labels: ReadonlyMap<string, string>;
  frequencyHz?: number;
}) {
  const [hoveredEdge, setHoveredEdge] = useState<string>();
  const [focusedEdge, setFocusedEdge] = useState<string>();
  const activeEdge = hoveredEdge ?? focusedEdge;
  return (
    <>
      {diagram && (
        <ConnectionDiagram
          diagram={diagram}
          edges={edges}
          description={description}
          activeEdge={activeEdge}
        />
      )}
      <table className="layout-parasitics-branch-values" aria-label="Connection values">
        <thead>
          <tr>
            <th scope="col">Connection</th>
            <th scope="col">R (mΩ)</th>
            <th scope="col">L (nH)</th>
          </tr>
        </thead>
        <tbody>
          {edges.map((edge) => {
            const id = edgeKey(edge);
            const from = labels.get(edge.from) ?? 'Junction';
            const to = labels.get(edge.to) ?? 'Junction';
            const highlight = diagram && {
              tabIndex: 0,
              'data-active': id === activeEdge,
              onFocus: () => setFocusedEdge(id),
              onBlur: () => setFocusedEdge(undefined),
              onPointerEnter: () => setHoveredEdge(id),
              onPointerLeave: () => setHoveredEdge(undefined),
            };
            return (
              <tr key={id} {...highlight}>
                <th scope="row">
                  <span className="layout-parasitics-branch-path">
                    {from} ↔ {to}
                  </span>
                  {edge.parallelEquivalent && <small>Parallel</small>}
                </th>
                <td>{branchValueFormat.format(edge.resistanceOhm * 1e3)}</td>
                <td>{branchValueFormat.format(edge.inductanceNh)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {frequencyHz === 0 && edges.some(({ parallelEquivalent }) => parallelEquivalent) && (
        <p className="layout-parasitics-parallel-note">
          Parallel rows show DC R and low-frequency L.
        </p>
      )}
    </>
  );
}

function Connections({ children }: { children: ReactNode }) {
  return (
    <section className="layout-parasitics-connections" aria-label="Connections">
      <h3>Connections</h3>
      {children}
    </section>
  );
}

export function TerminalConnection({
  start,
  end,
  resistanceOhm,
  inductanceNh,
}: {
  start: string;
  end: string;
  resistanceOhm: number;
  inductanceNh: number;
}) {
  const labels = new Map([
    ['1', start],
    ['2', end],
  ]);
  const edges = [{ from: '1', to: '2', resistanceOhm, inductanceNh, parallelEquivalent: false }];
  return (
    <Connections>
      <div className="layout-parasitics-pad-group">
        <ConnectionView
          diagram={arrangeConnectionNodes([['1'], ['2']], labels)}
          description={`Shortest copper route from ${start} to ${end}.`}
          edges={edges}
          labels={labels}
        />
      </div>
    </Connections>
  );
}

function PadList({
  pads,
  label,
  connected = false,
}: {
  pads: NamedPad[];
  label?: string;
  connected?: boolean;
}) {
  return (
    <ul
      className="layout-parasitics-pad-list"
      role="list"
      data-connected={connected}
      aria-label={label}
    >
      {pads.map(({ id, name }) => (
        <li key={id}>{name}</li>
      ))}
    </ul>
  );
}

export default function LayoutParasiticsConnections({
  connections,
  islandCount,
}: {
  connections: ReturnType<typeof prepareCopperConnections>;
  islandCount: number;
}) {
  const { layouts, isolatedPads, padlessCount, frequencyHz } = connections;
  return (
    <Connections>
      {layouts.map(({ island, drawing }) => {
        return (
          <div className="layout-parasitics-pad-group" key={island.id}>
            {islandCount > 1 && <h4>Island {island.id}</h4>}
            {drawing ? (
              <ConnectionView
                {...drawing}
                description={`${island.pads.map(({ name }) => name).join(', ')} share a copper island.`}
                frequencyHz={frequencyHz}
              />
            ) : (
              <PadList
                pads={island.pads}
                label={island.pads.length > 1 ? 'Connected pads' : 'Pad on copper'}
                connected={island.pads.length > 1}
              />
            )}
          </div>
        );
      })}
      {padlessCount > 0 && (
        <p className="layout-parasitics-padless">
          {islandCount === 1
            ? 'No pads on this copper island.'
            : padlessCount === 1
              ? 'One copper island has no pads.'
              : `${padlessCount} copper islands have no pads.`}
        </p>
      )}
      {isolatedPads.length > 0 && (
        <section className="layout-parasitics-pad-group" aria-label="Isolated pads">
          <h4>Isolated pads</h4>
          <PadList pads={isolatedPads} />
        </section>
      )}
    </Connections>
  );
}
