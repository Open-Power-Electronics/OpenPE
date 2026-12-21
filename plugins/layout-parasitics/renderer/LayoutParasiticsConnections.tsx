import { type ReactNode, useState } from 'react';
import type { LayoutParasiticsNetwork } from '../domain/network';
import {
  type reduceCopperNetwork,
  type CopperConnectionBranch,
  type CopperConnectionValues,
} from '../domain/connection-simplification';
import { padLabel } from '../domain/terminal-labels';

type EndpointLabel = { name: string; detail?: string };
type NamedEndpoint = EndpointLabel & { id: string };
type Island = {
  id: number;
  pads: NamedEndpoint[];
};

const diagramWidth = 264;
const padOrder = new Intl.Collator('en', { numeric: true });
const branchValueFormat = new Intl.NumberFormat('en', { maximumSignificantDigits: 4 });
const coordinateFormat = new Intl.NumberFormat('en', {
  maximumFractionDigits: 4,
  useGrouping: false,
});

function groupPads(network: LayoutParasiticsNetwork) {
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
    if (!name) continue;
    let label = name;
    if (nameCounts.get(name)! > 1) {
      const land = (lands.get(name) ?? 0) + 1;
      lands.set(name, land);
      label = `${name} (land ${land})`;
    }
    (island?.pads ?? isolatedPads).push({ id: node.id, name: label });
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
  const labels = new Map(endpoints.map((endpoint) => [endpoint.id, endpoint]));
  const diagram = arrangeConnectionNodes(levels, labels);
  if (diagram) return { diagram, edges, labels };
}

function arrangeConnectionNodes(levels: string[][], labels: ReadonlyMap<string, EndpointLabel>) {
  const ranks = levels.map((level) =>
    level.map((id) => {
      const label = labels.get(id)!;
      const { name } = label;
      const width = Array.from(name).reduce(
        (sum, char) => sum + (/^[\u0020-\u00FF]$/.test(char) ? 8 : 13),
        16,
      );
      return { id, ...label, width };
    }),
  );
  const points = new Map<string, EndpointLabel & { x: number; y: number; width: number }>();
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
      for (const { id, ...entry } of entries) {
        const { width } = entry;
        points.set(id, { x: left + width / 2, y: 18 + row * rankHeight, ...entry });
        left += width + gap;
      }
    }
    return { height: heightFor(ranks.length), points, horizontal: false };
  }

  // Lay out shallow fan-outs with siblings stacked vertically when a row
  // cannot fit their complete endpoint labels.
  const columns = ranks.map((entries) => Math.max(...entries.map(({ width }) => width)));
  const rows = Math.max(...ranks.map(({ length }) => length));
  const gap = (diagramWidth - columns.reduce((sum, width) => sum + width, 0)) / (ranks.length + 1);
  if (rows > 8 || gap < 6) return;
  let left = gap;
  for (const [column, entries] of ranks.entries()) {
    const x = left + columns[column] / 2;
    const top = 18 + ((rows - entries.length) * rankHeight) / 2;
    for (const [row, { id, ...entry }] of entries.entries())
      points.set(id, { x, y: top + row * rankHeight, ...entry });
    left += columns[column] + gap;
  }
  return { height: heightFor(rows), points, horizontal: true };
}

function prepareCopperConnections(
  network: LayoutParasiticsNetwork,
  reduced: ReturnType<typeof reduceCopperNetwork>,
) {
  const { connected, isolatedPads, padlessCount } = groupPads(network);
  const layouts = connected.map((island) => {
    const neighbors = reduced.byIsland.get(island.id);
    const junctions: NamedEndpoint[] = [];
    for (const id of neighbors?.keys() ?? []) {
      const junction = reduced.junctions.get(id);
      if (!junction) continue;
      const { name, layer, x, y } = junction;
      const detail = `${layer} · ${coordinateFormat.format(x)}, ${coordinateFormat.format(y)} mm`;
      junctions.push({ id, name, detail });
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
  const { height, points, horizontal } = diagram;
  const edgePath = ({ from, to }: CopperConnectionBranch) => {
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
    ['1', { name: start }],
    ['2', { name: end }],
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
  network,
  reduced,
}: {
  network: LayoutParasiticsNetwork;
  reduced: ReturnType<typeof reduceCopperNetwork>;
}) {
  const { layouts, isolatedPads, padlessCount } = prepareCopperConnections(network, reduced);
  const { frequencyHz, islands } = network;
  const islandCount = islands.length;
  return (
    <Connections>
      {reduced.approximatedIslands.size > 0 && (
        <p className="layout-parasitics-parallel-note">
          Shared copper can connect pads through equivalent branches. Inductance is shown for each
          terminal pair. Copy SPICE to retain mutual coupling.
        </p>
      )}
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
