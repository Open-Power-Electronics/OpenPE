import { uid, type Point } from './circuit';
import type { PCB, CopperLayer } from './pcb';
import { analyzePCBConnectivity, padCopperLayers, type Airwire } from './pcb-connectivity';
import { createPCBRouter } from './pcb-routing';
import { createPCBViaValidator } from './pcb-via-routing';
import { adCornerPath, adRouteQueue } from './altium-routing';
import {
  adDimensions,
  adTarget,
  adLayerAllowed,
  decodeAD,
  encodeAD,
  type AdRules,
  type AdRule,
  type AdDocument,
} from './altium-rules';
import { padPosition } from './pcb-layout';
import { refreshPCBFill, boardPolygons, padPolygon } from './pcb-polygons';
import { insidePolygon } from './pcb-collision';
import { pcbPadOnLayer } from './pcb-padstack';
import { type PCBFillRuleContext, readPCBDesignRuleSourceTexts } from './pcb-clearance-sources';
import { runPCBDesignRules } from './pcb-drc';
import {
  loadKiCadPCBDesignRuleLimits,
  workbenchPCBDesignRules,
  type PCBDesignRuleThresholds,
} from './design-rule-checks';

export type WholeBoardInput = {
  board: PCB;
  profile?: AdDocument;
  preferred: CopperLayer;
  allowVias: boolean;
  fill?: PCBFillRuleContext;
  thresholds?: PCBDesignRuleThresholds;
};
export type RoutingProgress = { done: number; total: number; net: string };
export type BoardRouteResult = {
  tracks: PCB['tracks'];
  vias: PCB['vias'];
  initial: number;
  remaining: number;
  connected: number;
  length: number;
  skipped: { name: string; reason: string }[];
  order: string[];
  notes: string[];
};
type Leg = { points: Point[]; layer: CopperLayer };
type Station = {
  router: ReturnType<typeof createPCBRouter>;
  rule?: AdRule;
  width: number;
  clearance: number;
};
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
const same = (a: Point, b: Point) => distance(a, b) < 1e-6;
const round = (v: number) => Number(v.toFixed(6));

const message = (e: unknown) => (e instanceof Error ? e.message : 'No legal routing path.');
function defaultRules(input: WholeBoardInput, limits: PCBDesignRuleThresholds): AdRules {
  const via = {
    width: Math.max(limits.minTrackWidth, 0.25),
    diameter: Math.max(limits.minViaDiameter, 0.7),
    drill: Math.max(limits.minThroughHole, 0.3),
    gap: Math.max(0.05, limits.clearance),
  };
  return decodeAD(
    encodeAD(
      input.profile ?? {
        version: 1,
        components: {},
        testpoints: {},
        polygons: {},
        classes: {},
        layerNames: {},
        pairs: [],
        rules: [],
        origin: { x: 0, y: 0 },
        via,
      },
    ),
  );
}

// The search uses exact pad centres, with extra grid lines spanning the
// board. A node is a position AND a copper layer. Only cleared segments
// and legally drilled transitions are inserted into the open set.
type Node = {
  x: number;
  y: number;
  layer: CopperLayer;
  cost: number;
  score: number;
  prev?: Node;
  turn: number;
  drills: number;
};
class Frontier {
  private data: Node[] = [];
  add(item: Node) {
    const q = this.data;
    let i = q.length;
    q.push(item);
    while (i && item.score < q[(i - 1) >> 1].score) {
      q[i] = q[(i - 1) >> 1];
      i = (i - 1) >> 1;
    }
    q[i] = item;
  }
  take() {
    const q = this.data;
    if (!q.length) return;
    const first = q[0],
      last = q.pop()!;
    if (q.length) {
      let i = 0;
      while (i * 2 + 1 < q.length) {
        let child = i * 2 + 1;
        if (child + 1 < q.length && q[child + 1].score < q[child].score) child++;
        if (last.score <= q[child].score) break;
        q[i] = q[child];
        i = child;
      }
      q[i] = last;
    }
    return first;
  }
}

function simplify(points: Point[], rule?: AdRule) {
  const raw: Point[] = [];
  for (const c of points) {
    if (raw.length && same(raw.at(-1)!, c)) continue;
    if (raw.length >= 2) {
      const a = raw.at(-2)!,
        b = raw.at(-1)!;
      if ((a.x === b.x && b.x === c.x) || (a.y === b.y && b.y === c.y)) raw.pop();
    }
    raw.push(c);
  }
  if (raw.length < 3 || rule?.CORNERSTYLE.startsWith('90')) return raw;
  const output = [raw[0]];
  for (let i = 1; i < raw.length - 1; i++) {
    const a = output.at(-1)!,
      b = raw[i],
      c = raw[i + 1];
    const bend = adCornerPath(a, c, rule, a.x === b.x);
    output.push(...bend.slice(1, -1));
  }
  output.push(raw.at(-1)!);
  return output.filter((v, i, l) => !i || !same(v, l[i - 1]));
}
function axis(a: number, b: number, step: number, pad: number) {
  const lo = Math.min(a, b) - pad,
    hi = Math.max(a, b) + pad;
  const lines = new Set([a, b]);
  const count = Math.min(100, Math.ceil((hi - lo) / step));
  for (let i = 0; i <= count; i++) lines.add(round(lo + ((hi - lo) * i) / count));
  return [...lines].sort((x, y) => x - y);
}

function search(
  board: PCB,
  ad: AdRules,
  edge: Airwire,
  preferred: CopperLayer,
  allowVias: boolean,
  limits: PCBDesignRuleThresholds,
  alternate: boolean,
) {
  const { netId, start, end } = edge;
  const anchors = [edge.startPadId, edge.endPadId].map((id) => {
    for (const f of board.footprints) {
      const pad = f.pads.find((p) => p.id === id);
      if (pad) return { f, pad };
    }
    throw new Error('A routing anchor is no longer available.');
  });
  const ends = anchors.map(({ f, pad }) => padCopperLayers(board, f, pad));
  const layers = [preferred, ...board.layers.filter((l) => l !== preferred)].filter((l) =>
    adLayerAllowed(ad, board, netId, l),
  );
  if (alternate) layers.reverse();
  const starts = layers.filter((l) => ends[0].includes(l)),
    goals = layers.filter((l) => ends[1].includes(l));
  if (!starts.length || !goals.length)
    throw new Error('AD layer policy leaves a terminal without an allowed routing layer.');
  const stations = new Map<CopperLayer, Station>();
  const station = (layer: CopperLayer) => {
    let result = stations.get(layer);
    if (!result) {
      const params = adDimensions(ad, board, netId, layer);
      const clearance = Math.max(
        params.clearance,
        limits.clearance,
        limits.copperToEdge,
        limits.copperToHole,
      );
      const width = Math.max(params.width, limits.minTrackWidth);
      result = {
        width,
        clearance,
        rule: ad.find('RoutingCorners', adTarget(board, netId, layer)),
        router: createPCBRouter(board, { netId, layer, width, clearance, ad }),
      };
      stations.set(layer, result);
    }
    return result;
  };
  const viaSize = adDimensions(ad, board, netId, starts[0]);
  const diameter = Math.max(
    viaSize.diameter,
    limits.minViaDiameter,
    viaSize.drill + 2 * limits.minAnnularRing,
  );
  const drill = viaSize.drill,
    clearance = Math.max(
      viaSize.clearance,
      limits.clearance,
      limits.copperToEdge,
      limits.copperToHole,
    );
  let viaCheck: ReturnType<typeof createPCBViaValidator> | undefined;
  const clearVia = (at: Point) => {
    if (!allowVias || drill < limits.minThroughHole) return false;
    viaCheck ??= createPCBViaValidator(board, { ad, netId, diameter, drill, clearance });
    if (viaCheck.validate(at)) return false;
    // Never drill a new via in an existing electrical land, even on the same net.
    return !board.footprints.some((f) =>
      f.pads.some(
        (p) =>
          p.netId === netId &&
          distance(padPosition(f, p), at) < Math.hypot(p.size.x, p.size.y) / 2 + diameter / 2,
      ),
    );
  };
  const finish = (path: Leg[]) => {
    const tracks: PCB['tracks'] = [],
      vias: PCB['vias'] = [];
    for (const [i, leg] of path.entries()) {
      const { points, layer } = leg,
        { router, width } = station(layer);
      const issue = router.validate(points);
      if (issue) throw new Error(issue);
      for (let j = 1; j < points.length; j++)
        if (!same(points[j - 1], points[j])) {
          const start = points[j - 1],
            end = points[j];
          tracks.push({
            id: uid(),
            start: { x: start.x, y: start.y },
            end: { x: end.x, y: end.y },
            netId,
            layer,
            width,
          });
        }
      if (i < path.length - 1) {
        const at = points.at(-1)!;
        if (
          !same(at, path[i + 1].points[0]) ||
          !clearVia(at) ||
          vias.some((v) => distance(at, v) < diameter + clearance)
        )
          throw new Error('No legal through-via site for this path.');
        vias.push({ id: uid(), x: at.x, y: at.y, netId, diameter, drill });
      }
    }
    if (!tracks.length) throw new Error('No new copper would be created.');
    return { ...board, tracks: [...board.tracks, ...tracks], vias: [...board.vias, ...vias] };
  };
  let reason = 'No collision-free path found within the search limits.';
  for (const layer of starts) {
    if (!goals.includes(layer)) continue;
    const { router, rule } = station(layer);
    const vertical =
      ad.find('RoutingTopology', adTarget(board, netId, layer))?.TOPOLOGY.toLowerCase() ===
      'vertical';
    for (const flip of [vertical, !vertical]) {
      try {
        return finish([{ layer, points: adCornerPath(start, end, rule, flip) }]);
      } catch (e) {
        reason = message(e);
      }
    }
    // When the projected copper spans overlap there may be a straight path
    // even if the two centres are offset. Test the true land polygons; never
    // manufacture an undersized bend to satisfy a short fanout.
    const lands = anchors.map(({ f, pad }) => padPolygon(f, pcbPadOnLayer(pad, layer)));
    for (const axis of ['x', 'y'] as const) {
      const intervals = lands.map((land) =>
        land.outer.reduce(
          ([lo, hi], p) => [Math.min(lo, p[axis]), Math.max(hi, p[axis])],
          [Infinity, -Infinity],
        ),
      );
      const low = Math.max(intervals[0][0], intervals[1][0]),
        high = Math.min(intervals[0][1], intervals[1][1]);
      if (high - low < 0.00001) continue;
      for (const value of [(low + high) / 2, start[axis], end[axis]]) {
        const line = [start, end].map((pos) => ({ ...pos, [axis]: round(value) }));
        if (!line.every((p, i) => insidePolygon(p, lands[i]))) continue;
        try {
          return finish([{ layer, points: line }]);
        } catch (error) {
          reason = message(error);
        }
      }
    }
    if (!rule) {
      const leg = router.route(start, end, '45', alternate);
      if (!leg.blocked) return finish([{ layer, points: leg.points }]);
    }
  }
  const pitch = Math.max(0.25, Math.min(2, viaSize.width + clearance));
  const extra = alternate ? Math.max(24, distance(start, end) / 2) : Math.max(7, pitch * 5);
  const xs = axis(start.x, end.x, pitch, extra),
    ys = axis(start.y, end.y, pitch, extra);
  const at = (x: number, y: number) => ({ x: xs[x], y: ys[y] });
  const queue = new Frontier(),
    seen = new Map<number, number>();
  const key = (x: number, y: number, l: CopperLayer) =>
    (board.layers.indexOf(l) * ys.length + y) * xs.length + x;
  function visit(x: number, y: number, l: CopperLayer, cost: number, turn: number, prev?: Node) {
    const k = key(x, y, l);
    if ((seen.get(k) ?? Infinity) <= cost + 1e-9) return;
    const position = at(x, y),
      h = Math.abs(end.x - position.x) + Math.abs(end.y - position.y);
    seen.set(k, cost);
    queue.add({
      x,
      y,
      layer: l,
      cost,
      turn,
      score: cost + h + (goals.includes(l) ? 0 : 4),
      prev,
      drills: (prev?.drills ?? 0) + (prev && prev.layer !== l ? 1 : 0),
    });
  }
  for (const l of starts) visit(xs.indexOf(start.x), ys.indexOf(start.y), l, 0, 0);
  const viaSites = new Map<number, boolean>();
  const directions = [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
  ];
  let iterations = 0;
  for (let node = queue.take(); node; node = queue.take()) {
    if (++iterations > 18000) break;
    const { x, y, layer, cost } = node;
    if (cost > seen.get(key(x, y, layer))!) continue;
    const here = at(x, y);
    if (same(here, end) && goals.includes(layer)) {
      const path: Leg[] = [];
      for (let n: Node | undefined = node; n; n = n.prev) {
        if (path.at(-1)?.layer !== n.layer) path.push({ layer: n.layer, points: [] });
        path.at(-1)!.points.push(at(n.x, n.y));
      }
      path.reverse();
      for (const leg of path) leg.points = simplify(leg.points.reverse(), station(leg.layer).rule);
      return finish(path);
    }
    const { router } = station(layer);
    for (const [dx, dy] of directions) {
      const u = x + dx,
        v = y + dy;
      if (u < 0 || v < 0 || u >= xs.length || v >= ys.length) continue;
      const next = at(u, v),
        turn = dx ? 1 : 2;
      const nextCost =
        cost + distance(here, next) + (node.turn && node.turn !== turn ? pitch * 1.6 : 0);
      if ((seen.get(key(u, v, layer)) ?? Infinity) <= nextCost || router.validate([here, next]))
        continue;
      visit(u, v, layer, nextCost, turn, node);
    }
    if (allowVias && layers.length > 1 && node.drills < 4 && node.turn !== 0 && !same(here, end)) {
      const id = y * xs.length + x;
      if (!viaSites.has(id)) viaSites.set(id, clearVia(here));
      if (viaSites.get(id))
        for (const l of layers) if (l !== layer) visit(x, y, l, cost + 4, 0, node);
    }
  }
  throw new Error(reason);
}

function geometryIssues(
  board: PCB,
  limits: PCBDesignRuleThresholds,
  rules: AdRules,
  fill?: PCBFillRuleContext,
) {
  const sources = readPCBDesignRuleSourceTexts(board, fill?.projectSource, fill?.rulesSource);
  const report = runPCBDesignRules(
    board,
    {
      ...limits,
      severities: {},
      clearanceOverrides: [],
      scopes: ['dimensions', 'clearance', 'holes', 'edge', 'keepouts'],
      useKiCadClearance: true,
      useZoneClearance: true,
    },
    undefined,
    { ...sources, ad: rules },
  );
  if (
    report.truncated ||
    report.issues.some(
      (i) =>
        i.ruleId === 'pcb.geometry-limit' ||
        i.ruleId === 'pcb.coverage' ||
        i.ruleId === 'pcb.unsupported-clearance-rule',
    )
  )
    throw new Error(
      'Routing checks could not cover this board. Inspect the DRC report before routing.',
    );
  return new Map(
    report.issues
      .filter((i) => i.severity === 'error')
      .map((i) => [i.ruleId + ':' + i.objectIds.slice().sort().join(':'), i.message]),
  );
}
export function routeWholeBoard(
  input: WholeBoardInput,
  progress?: (p: RoutingProgress) => void,
): BoardRouteResult {
  const { board, preferred, allowVias, fill } = input;
  if (!board.layers.includes(preferred)) throw new Error('Select an active copper layer.');
  const limits =
    input.thresholds ?? loadKiCadPCBDesignRuleLimits(fill?.projectSource, workbenchPCBDesignRules);
  const rules = defaultRules(input, limits);
  if (rules.doc.routingBlocks?.length)
    throw new Error(
      'Resolve unsupported AD routing constraints first: ' +
        rules.doc.routingBlocks.slice(0, 3).join(' · '),
    );
  const initial = analyzePCBConnectivity(board);
  const queue = adRouteQueue(board, rules, initial.edges);
  const result: BoardRouteResult = {
    tracks: [],
    vias: [],
    initial: queue.length,
    remaining: queue.length,
    connected: 0,
    length: 0,
    skipped: [],
    order: [],
    notes: [...initial.warnings],
  };
  if (!queue.length) return result;
  if (!boardPolygons(board).length) throw new Error('Close the board outline before routing.');
  const baseline = geometryIssues(board, limits, rules, fill);
  const baselineCount = Map.groupBy(initial.edges, (e) => e.netId);
  let current = board;
  const failures = new Map<string, string>();
  let tried = 0;
  for (const [i, { edge, name }] of queue.entries()) {
    progress?.({ done: i, total: queue.length, net: name });
    result.order.push(name);
    if (++tried > 2000) {
      result.notes.push('Stopped at the 2,000 connection planning limit.');
      break;
    }
    try {
      if (current !== board && current.tracks.length + current.vias.length > 15000)
        throw new Error('Board object limit reached.');
      const candidate = search(current, rules, edge, preferred, allowVias, limits, false);
      current = candidate;
    } catch (e) {
      failures.set(edge.id, message(e));
      try {
        current = search(current, rules, edge, preferred, allowVias, limits, true);
      } catch (second) {
        failures.set(edge.id, message(second));
      }
    }
  }
  if (current !== board) {
    current = refreshPCBFill(board, current, false, fill);
    const after = geometryIssues(current, limits, rules, fill);
    for (const [key, problem] of after)
      if (!baseline.has(key))
        throw new Error('New rule violation. The plan was discarded. ' + problem);
  }
  const open = analyzePCBConnectivity(current);
  for (const [net, edges] of Map.groupBy(open.edges, (e) => e.netId)) {
    if (edges.length > (baselineCount.get(net)?.length ?? 0))
      throw new Error('A previous connection would be lost after refill. Plan discarded.');
  }
  result.remaining = open.edges.length;
  result.connected = result.initial - result.remaining;
  result.skipped = open.edges.map((edge) => ({
    name: board.nets.find((n) => n.id === edge.netId)?.name ?? edge.netId,
    reason: failures.get(edge.id) ?? 'Still disconnected after the final connectivity check.',
  }));
  if (result.connected > 0) {
    result.tracks = current.tracks.slice(board.tracks.length);
    result.vias = current.vias.slice(board.vias.length);
    result.length = result.tracks.reduce((sum, t) => sum + distance(t.start, t.end), 0);
  }
  progress?.({ done: result.initial, total: result.initial, net: '' });
  return result;
}
