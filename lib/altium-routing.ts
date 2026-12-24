import type { Point } from './circuit';
import { uid } from './circuit';
import type { CopperLayer, PCB, Footprint, Pad } from './pcb';
import { padPosition } from './pcb-layout';
import { padCopperLayers, type Airwire } from './pcb-connectivity';
import { preparePCBRoute } from './pcb-route-edit';
import { createPCBViaValidator } from './pcb-via-routing';
import {
  adFootprintTarget,
  adDimensions,
  adLayerAllowed,
  adMM,
  adTarget,
  yesAD,
  type AdRules,
  type AdRule,
} from './altium-rules';

const round = (v: number) => Number(v.toFixed(6));
export function adPriority(rules: AdRules, net: string) {
  return +(rules.find('RoutingPriority', { type: 'net', net })?.ROUTINGPRIORITY || 0);
}
// Each airwire is an actual outstanding pad-group connection. Prefer the
// highest-priority net before considering the cost within that net.
export function adRouteQueue(board: PCB, rules: AdRules, edges: readonly Airwire[]) {
  const nets = new Map(board.nets.map((n) => [n.id, n.name]));
  const queue = edges.map((edge) => {
    const name = nets.get(edge.netId) ?? '';
    const topology =
      rules.find('RoutingTopology', { type: 'net', net: name })?.TOPOLOGY ?? 'Native';
    const dx = Math.abs(edge.start.x - edge.end.x),
      dy = Math.abs(edge.start.y - edge.end.y);
    const cost =
      topology === 'Native'
        ? 0
        : Math.hypot(dx, dy) +
          (/^horizontal$/i.test(topology) ? dy : /^vertical$/i.test(topology) ? dx : 0);
    return { edge, name, topology, priority: adPriority(rules, name), cost };
  });
  return queue.sort(
    (a, b) => b.priority - a.priority || a.cost - b.cost || a.name.localeCompare(b.name),
  );
}
type Plan = { board: PCB; points: Point[]; layer: CopperLayer; caption: string };

export function adCornerPath(a: Point, b: Point, rule: AdRule | undefined, flip = false) {
  const dx = b.x - a.x,
    dy = b.y - a.y,
    reach = Math.min(Math.abs(dx), Math.abs(dy));
  if (!dx || !dy) return [a, b];
  const is90 = rule?.CORNERSTYLE.startsWith('90');
  const min = adMM(rule?.MINSETBACK),
    max = adMM(rule?.MAXSETBACK, reach);
  if (!is90 && (reach + 1e-6 < min || max < min)) {
    if (Math.abs(Math.abs(dx) - Math.abs(dy)) < 1e-6) return [a, b];
    throw new Error('Not enough straight track for the AD minimum corner setback.');
  }
  const inset = is90 ? 0 : Math.min(reach, max);
  const x = Math.sign(dx) * inset,
    y = Math.sign(dy) * inset;
  const raw = flip
    ? [a, { x: a.x, y: b.y - y }, { x: a.x + x, y: b.y }, b]
    : [a, { x: b.x - x, y: a.y }, { x: b.x, y: a.y + y }, b];
  return raw
    .map((p) => ({ x: round(p.x), y: round(p.y) }))
    .filter((p, i, r) => !i || p.x !== r[i - 1].x || p.y !== r[i - 1].y);
}

export function prepareADConnection(
  board: PCB,
  rules: AdRules,
  edge: Airwire,
  preferred: CopperLayer,
): Plan {
  const terminals = [edge.startPadId, edge.endPadId].map((id) => {
    for (const f of board.footprints) {
      const pad = f.pads.find((p) => p.id === id);
      if (pad) return padCopperLayers(board, f, pad);
    }
    throw new Error('The connection has changed. Select an open connection again.');
  });
  let message = 'No allowed common copper layer. Route manually with a layer change.';
  const layers = [preferred, ...board.layers.filter((l) => l !== preferred)];
  for (const layer of layers) {
    if (
      terminals.some((ls) => !ls.includes(layer)) ||
      !adLayerAllowed(rules, board, edge.netId, layer)
    )
      continue;
    const target = adTarget(board, edge.netId, layer);
    const rule = rules.find('RoutingCorners', target);
    const vertical = rules.find('RoutingTopology', target)?.TOPOLOGY.toLowerCase() === 'vertical';
    for (const flip of [vertical, !vertical]) {
      try {
        const points = adCornerPath(edge.start, edge.end, rule, flip);
        const proposed = preparePCBRoute(
          board,
          { netId: edge.netId, ...adDimensions(rules, board, edge.netId, layer) },
          [{ layer, points }],
        );
        if (!proposed.trackIds.length) throw new Error('No track to add.');
        return {
          board: proposed.board,
          layer,
          points,
          caption: `${target.net} · ${layer} · ${rule?.CORNERSTYLE || '45°'} · ${proposed.trackIds.length} segment(s)`,
        };
      } catch (e) {
        message = (e as Error).message;
      }
    }
  }
  throw new Error(message);
}
export function adFanoutRule(rules: AdRules, f: Footprint) {
  return rules.find('FanoutControl', adFootprintTarget(rules, f));
}
export function fanoutCandidates(board: PCB, rules: AdRules, f: Footprint, pad: Pad) {
  const rule = adFanoutRule(rules, f);
  if (!rule || pad.type !== 'smd' || !pad.netId)
    throw new Error('Choose an assigned SMT pad with a matching fanout rule.');
  const layer = f.side === 'front' ? 'F.Cu' : 'B.Cu';
  if (!adLayerAllowed(rules, board, pad.netId, layer))
    throw new Error('The AD routing layer is disabled.');
  const via = adDimensions(rules, board, pad.netId, layer),
    grid = adMM(rule.VIAGRID);
  const snap = (v: number, origin: number) =>
    round(grid > 0 ? origin + Math.round((v - origin) / grid) * grid : v);
  const start = padPosition(f, pad);
  const { x, y } = pad;
  const family = adFootprintTarget(rules, f).family?.toUpperCase();
  const bga = family === 'BGA';
  const radial = family === 'LCC' || bga || /^toward/i.test(rule.FANOUTSTYLE);
  const horiz = Math.abs(x) >= Math.abs(y);
  const alternating = /alternat/i.test(rule.FANOUTDIRECTION);
  const odd = f.pads.indexOf(pad) % 2 !== 0;
  const dx = Math.sign(x) || 1,
    dy = Math.sign(y) || 1;
  const inward = bga
    ? /^in$/i.test(rule.BGADIR)
    : /^in/i.test(rule.FANOUTDIRECTION) ||
      (alternating && odd) ||
      /^toward/i.test(rule.FANOUTSTYLE);
  const sign = inward ? -1 : 1;
  const gap = Math.max(pad.size.x, pad.size.y) / 2 + via.clearance + via.diameter / 2;
  const pitch = (key: 'x' | 'y') =>
    f.pads.reduce((min, p) => {
      const d = Math.abs(p[key] - pad[key]);
      return d > 1e-5 ? Math.min(min, d) : min;
    }, Infinity);
  const centered = bga && /^center/i.test(rule.BGAVIAMODE);
  const px = centered ? pitch('x') / 2 : Infinity,
    py = centered ? pitch('y') / 2 : Infinity;
  const options: Point[] = [];
  const angle = (-f.rotation * Math.PI) / 180;
  const push = (u: number, v: number) => {
    const at = {
      x: snap(start.x + u * Math.cos(angle) - v * Math.sin(angle), rules.doc.origin.x),
      y: snap(start.y + v * Math.cos(angle) + u * Math.sin(angle), rules.doc.origin.y),
    };
    if (Math.hypot(at.x - start.x, at.y - start.y) > 0.0001) options.push(at);
  };
  for (const s of /^(in|out)$/i.test(rule.FANOUTDIRECTION) ? [sign] : [sign, -sign]) {
    for (const step of centered ? [1] : [1, 1.4, 1.8]) {
      const distance =
        (/^stagger/i.test(rule.FANOUTSTYLE) && odd ? gap + via.diameter + via.clearance : gap) *
        step;
      if (radial) {
        const u = s * dx * (Number.isFinite(px) ? px : distance / Math.SQRT2);
        const v = s * dy * (Number.isFinite(py) ? py : distance / Math.SQRT2);
        push(u, v);
        push(u, -v);
        push(-u, v);
      } else push(horiz ? s * dx * distance : 0, horiz ? 0 : s * dy * distance);
    }
  }
  return { rule, options, start, layer: layer as CopperLayer };
}
export function prepareADFanout(board: PCB, rules: AdRules, f: Footprint, pad: Pad): Plan {
  if (!board.footprints.includes(f) || !f.pads.includes(pad) || f.locked || pad.locked)
    throw new Error('Select a current, unlocked SMT pad.');
  const { rule, options, start, layer } = fanoutCandidates(board, rules, f, pad);
  const netId = pad.netId!;
  const { width, diameter, drill, clearance } = adDimensions(rules, board, netId, layer);
  if (
    rules.has('LayerPairs') &&
    !rules.doc.pairs.some((p) => p.includes('F.Cu') && p.includes('B.Cu')) &&
    yesAD(rules.find('LayerPairs', adTarget(board, netId, layer, 'via'))?.ENFORCE)
  )
    throw new Error('No F.Cu to B.Cu drill pair is allowed.');
  const validator = createPCBViaValidator(board, { netId, diameter, drill, clearance, ad: rules });
  let message = 'No legal via position under this fanout policy.';
  for (const at of options) {
    if (
      board.vias.some(
        (v) => Math.hypot(v.x - at.x, v.y - at.y) < (diameter + v.diameter) / 2 + clearance,
      )
    )
      continue;
    const issue = validator.validate(at);
    if (issue) {
      message = issue;
      continue;
    }
    try {
      const points = [start, at];
      const proposal = preparePCBRoute(board, { netId, width, clearance, ad: rules }, [
        { points, layer },
      ]);
      const via = { ...at, id: uid(), diameter, drill, netId };
      return {
        points,
        layer,
        board: { ...proposal.board, vias: [...board.vias, via] },
        caption: `${rule.NAME} · ${layer} · via Ø${diameter} mm, drill ${drill} mm`,
      };
    } catch (e) {
      message = (e as Error).message;
    }
  }
  throw new Error(message);
}
