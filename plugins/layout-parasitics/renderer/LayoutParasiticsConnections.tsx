import { type ReactNode, useMemo, useState } from 'react';
import type { LayoutParasiticsNetwork } from '../domain/network';
import {
  type reduceCopperNetwork,
  type CopperConnectionBranch,
  type CopperConnectionValues,
} from '../domain/connection-simplification';
import { padLabel } from '../domain/terminal-labels';
import type { Point } from '../../../lib/circuit';
import type { PCB } from '../../../lib/pcb/board';
import { padPosition } from '../../../lib/pcb/layout';
import {
  arrangeConnectionNodes,
  connectionPath,
  diagramWidth,
  type EndpointLabel,
} from './connection-diagram';

type NamedEndpoint = EndpointLabel & { id: string };
type Island = {
  id: number;
  pads: NamedEndpoint[];
};

const padOrder = new Intl.Collator('en', { numeric: true });
const branchValueFormat = new Intl.NumberFormat('en', { maximumSignificantDigits: 4 });
const coordinateFormat = new Intl.NumberFormat('en', {
  maximumFractionDigits: 4,
  useGrouping: false,
});

function groupPads(board: PCB, network: LayoutParasiticsNetwork) {
  const padIds = new Set(network.nodes.flatMap(({ pad }) => (pad ? [pad.id] : [])));
  const positions = new Map<string, Point>();
  for (const footprint of board.footprints)
    for (const pad of footprint.pads)
      if (padIds.has(pad.id)) positions.set(pad.id, padPosition(footprint, pad));
  const islands = network.islands.map<Island>(({ id }) => ({
    id,
    pads: [],
  }));
  const byId = new Map(islands.map((island) => [island.id, island]));
  const names = new Map<string, string>();
  const nameCounts = new Map<string, number>();
  for (const { id, pad } of network.nodes) {
    if (!pad) continue;
    const name = padLabel(pad.reference, pad.number);
    names.set(id, name);
    nameCounts.set(name, (nameCounts.get(name) ?? 0) + 1);
  }

  const lands = new Map<string, number>();
  const isolatedPads: NamedEndpoint[] = [];
  for (const node of network.nodes) {
    const island = node.island === null ? undefined : byId.get(node.island);
    const name = names.get(node.id);
    if (!name || !node.pad) continue;
    let label = name;
    if (nameCounts.get(name)! > 1) {
      const land = (lands.get(name) ?? 0) + 1;
      lands.set(name, land);
      label = `${name} (land ${land})`;
    }
    (island?.pads ?? isolatedPads).push({
      id: node.id,
      name: label,
      position: positions.get(node.pad.id)!,
    });
  }
  const byName = (a: NamedEndpoint, b: NamedEndpoint) => padOrder.compare(a.name, b.name);
  for (const { pads } of islands) pads.sort(byName);
  isolatedPads.sort(byName);
  const connected = islands.filter(({ pads }) => pads.length);
  return { connected, isolatedPads, padlessCount: islands.length - connected.length };
}

function topology(
  endpoints: NamedEndpoint[],
  neighbors: Map<string, Map<string, CopperConnectionValues>>,
) {
  if (neighbors.size > 18) return;
  const root = endpoints.reduce(
    (best, { id }) => (neighbors.get(id)!.size > neighbors.get(best)!.size ? id : best),
    endpoints[0].id,
  );
  const seen = new Set([root]);
  for (const id of seen) for (const other of neighbors.get(id)?.keys() ?? []) seen.add(other);
  if (seen.size !== neighbors.size) return;
  const orderedNodes = [...seen];
  const order = new Map(orderedNodes.map((id, index) => [id, index]));
  const edges = orderedNodes.flatMap((from, index) =>
    [...(neighbors.get(from) ?? [])]
      .filter(([to]) => order.get(to)! > index)
      .sort(([a], [b]) => order.get(a)! - order.get(b)!)
      .map(([to, values]) => ({ from, to, ...values })),
  );
  if (edges.length > 26) return;
  const labels = new Map(endpoints.map((endpoint) => [endpoint.id, endpoint]));
  const diagram = arrangeConnectionNodes(labels, edges);
  if (diagram) return { diagram, edges, labels };
}

function prepareCopperConnections(
  board: PCB,
  network: LayoutParasiticsNetwork,
  reduced: ReturnType<typeof reduceCopperNetwork>,
) {
  const { connected, isolatedPads, padlessCount } = groupPads(board, network);
  const layouts = connected.map((island) => {
    const neighbors = reduced.byIsland.get(island.id);
    const junctions: NamedEndpoint[] = [];
    for (const id of neighbors?.keys() ?? []) {
      const junction = reduced.junctions.get(id);
      if (!junction) continue;
      const { name, layer, x, y } = junction;
      const detail = `${layer} · ${coordinateFormat.format(x)}, ${coordinateFormat.format(y)} mm`;
      junctions.push({ id, name, detail, position: { x, y } });
    }
    const endpoints = [...island.pads, ...junctions];
    return { island, junctions, endpoints, drawing: neighbors && topology(endpoints, neighbors) };
  });
  return { layouts, isolatedPads, padlessCount };
}

type DiagramLayout = NonNullable<ReturnType<typeof arrangeConnectionNodes>>;
const edgeKey = ({ from, to }: CopperConnectionBranch) => `${from}:${to}`;

function ConnectionDiagram({
  diagram,
  edges,
  description,
  activeEdge,
}: {
  diagram: DiagramLayout;
  edges: CopperConnectionBranch[];
  description: string;
  activeEdge?: string;
}) {
  const { height, points } = diagram;
  return (
    <svg
      className="layout-parasitics-topology"
      viewBox={`0 0 ${diagramWidth} ${height}`}
      role="img"
      aria-label="Copper connections"
    >
      <desc>{description}</desc>
      {edges.map((edge) => (
        <path
          key={edgeKey(edge)}
          d={connectionPath(points, edge.from, edge.to)}
          data-active={edgeKey(edge) === activeEdge}
        />
      ))}
      {[...points].map(([id, { name, detail, width, x, y }]) => (
        <g key={id} data-copper-junction={detail ? '' : undefined}>
          {detail && <title>{`${name} · ${detail}`}</title>}
          <rect x={x - width / 2} y={y - 10} width={width} height={20} rx={4} />
          <text x={x} y={y} textAnchor="middle" dominantBaseline="central">
            {name}
          </text>
        </g>
      ))}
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
  edges: CopperConnectionBranch[];
  labels: ReadonlyMap<string, EndpointLabel>;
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
            const from = labels.get(edge.from);
            const to = labels.get(edge.to);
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
                    <span title={from?.detail}>{from?.name}</span> ↔{' '}
                    <span title={to?.detail}>{to?.name}</span>
                  </span>
                  {edge.parallelEquivalent && (
                    <span
                      className="layout-parasitics-branch-label"
                      title={
                        frequencyHz === 0 ? 'DC resistance and low-frequency inductance' : undefined
                      }
                    >
                      Parallel
                    </span>
                  )}
                </th>
                <td>{branchValueFormat.format(edge.resistanceOhm * 1e3)}</td>
                <td>{branchValueFormat.format(edge.inductanceNh)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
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
  start: EndpointLabel;
  end: EndpointLabel;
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
          diagram={arrangeConnectionNodes(labels, edges)}
          description={`Shortest copper route from ${start.name} to ${end.name}.`}
          edges={edges}
          labels={labels}
        />
      </div>
    </Connections>
  );
}

function EndpointList({
  endpoints,
  label,
  connected = false,
}: {
  endpoints: NamedEndpoint[];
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
      {endpoints.map(({ id, name, detail }) => (
        <li key={id} title={detail}>
          {name}
        </li>
      ))}
    </ul>
  );
}

export default function LayoutParasiticsConnections({
  board,
  network,
  reduced,
}: {
  board: PCB;
  network: LayoutParasiticsNetwork;
  reduced: ReturnType<typeof reduceCopperNetwork>;
}) {
  const { layouts, isolatedPads, padlessCount } = useMemo(
    () => prepareCopperConnections(board, network, reduced),
    [board, network, reduced],
  );
  const { frequencyHz, islands } = network;
  const islandCount = islands.length;
  return (
    <Connections>
      {reduced.branches.length === 0 && (
        <p className="layout-parasitics-padless">No connections between pads.</p>
      )}
      {layouts.map(({ island, junctions, endpoints, drawing }) => {
        return (
          <div className="layout-parasitics-pad-group" key={island.id}>
            {islandCount > 1 && <h4>Island {island.id}</h4>}
            {drawing ? (
              <ConnectionView
                {...drawing}
                description={`${endpoints.map(({ name, detail }) => (detail ? `${name} (${detail})` : name)).join(', ')} share a copper island.`}
                frequencyHz={frequencyHz}
              />
            ) : (
              <EndpointList
                endpoints={endpoints}
                label={
                  junctions.length
                    ? 'Connected copper endpoints'
                    : island.pads.length > 1
                      ? 'Connected pads'
                      : 'Pad on copper'
                }
                connected={endpoints.length > 1}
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
          <EndpointList endpoints={isolatedPads} />
        </section>
      )}
    </Connections>
  );
}
