import type { Point } from './circuit';
import type { PCB, CopperLayer } from './pcb';
import type { PCBDesignRuleConfig, RuleCheckIssue } from './design-rule-checks';
import {
  adFootprintTarget,
  adPadTarget,
  adTrackTarget,
  adViaTarget,
  adTrackLimits,
  adViaLimits,
  adLayerAllowed,
  adMM,
  adTarget,
  yesAD,
  type Target,
  type TestSide,
  type TestKind,
  type AdRule,
  type AdRules,
} from './altium-rules';
import { padPosition } from './pcb-layout';
import { pcbViaCopperLayers } from './pcb-native-via';
import { pcbPadOnLayer } from './pcb-padstack';
import { pcbArc } from './pcb-geometry';
import { padHasMaskOpening } from './pcb-solder-mask';
import { defaultPCBDisplay, pcbFootprintBodyBounds } from './pcb-display';
import { insidePolygon, pointSegmentDistance } from './pcb-collision';
import { padPolygon, worldZones } from './pcb-polygons';

type Issue = (
  rule: string,
  message: string,
  ids: string[],
  point?: Point,
  severity?: RuleCheckIssue['severity'],
) => void;
export type ProbeSite = {
  id: string;
  side: TestSide;
  at: Point;
  target: Target;
  netId: string;
  label: string;
  size: number;
  hole: number;
  exposed: boolean;
  under: boolean;
  owner?: string;
};
const sides = ['front', 'back'] as const;
const layerFor = (side: TestSide) => (side === 'front' ? 'F.Cu' : 'B.Cu');
const tol = 0.000002;
export function probeSites(board: PCB, rules: AdRules) {
  const sites: ProbeSite[] = [];
  const bounds = board.footprints.map((f) => ({
    side: f.side,
    b: pcbFootprintBodyBounds(board, f, defaultPCBDisplay()),
  }));
  function add(site: ProbeSite) {
    site.under = bounds.some(
      ({ side, b }) =>
        side === site.side &&
        b &&
        site.at.x >= b.minX &&
        site.at.x <= b.maxX &&
        site.at.y >= b.minY &&
        site.at.y <= b.maxY,
    );
    sites.push(site);
  }
  for (const fp of board.footprints) {
    const ref = adFootprintTarget(rules, fp).ref || fp.libraryId;
    for (const pad of fp.pads)
      if (pad.netId)
        for (const side of sides) {
          const layer = layerFor(side);
          const copper = pad.layers
            ? pad.layers.includes(layer) || pad.layers.includes('*.Cu')
            : pad.type !== 'smd' || fp.side === side;
          if (!copper) continue;
          const land = pcbPadOnLayer(pad, layer);
          add({
            id: pad.id,
            owner: fp.id,
            netId: pad.netId,
            side,
            at: padPosition(fp, pad),
            label: ref + ' · ' + pad.number,
            target: adPadTarget(rules, board, fp, pad, layer),
            size: Math.min(land.size.x, land.size.y),
            hole: pad.drill || 0,
            under: false,
            exposed: padHasMaskOpening(fp, pad, side),
          });
        }
  }
  for (const via of board.vias)
    if (via.netId)
      for (const side of sides) {
        const layer = layerFor(side);
        if (!pcbViaCopperLayers(board.layers, via).includes(layer)) continue;
        add({
          id: via.id,
          netId: via.netId,
          side,
          at: via,
          label: `Via ${via.x}, ${via.y}`,
          target: adViaTarget(rules, board, via, layer),
          size: via.diameter,
          hole: via.drill,
          under: false,
          exposed: !via.tenting?.[side],
        });
      }
  return sites;
}
export const usageMode = (r?: AdRule) =>
  !r || r.VALID == null
    ? 'optional'
    : /^(0|required)$/i.test(r.VALID)
      ? 'required'
      : /^(1|invalid|prohibited)$/i.test(r.VALID)
        ? 'prohibited'
        : 'optional';
export function evaluateProbe(rules: AdRules, method: TestKind, site: ProbeSite) {
  const style = rules.find(method + 'Testpoint', site.target);
  const usage = rules.find(method + 'TestPointUsage', { ...site.target, type: 'net' });
  let reason = '';
  if (usageMode(usage) === 'prohibited') reason = 'testpoints prohibited on this net';
  else if (!site.exposed) reason = 'no exposed pad or via opening';
  else if (style) {
    const side = style[site.side === 'front' ? 'ALLOWSIDETOP' : 'ALLOWSIDEBOTTOM'];
    const mask = site.side === 'front' ? 1 : 2;
    if (side != null ? !yesAD(side) : style.SIDE != null && !(Number(style.SIDE) & mask))
      reason = 'side not permitted';
    else if (
      site.size + tol < adMM(style.MINSIZE) ||
      site.size > adMM(style.MAXSIZE, Infinity) + tol
    )
      reason = 'land size outside limits';
    else if (
      site.hole + tol < adMM(style.MINHOLESIZE) ||
      site.hole > adMM(style.MAXHOLESIZE, Infinity) + tol
    )
      reason = 'hole size outside limits';
    else if (
      style.TESTPOINTUNDERCOMPONENT != null &&
      !yesAD(style.TESTPOINTUNDERCOMPONENT) &&
      site.under
    )
      reason = 'under a component';
    else if (yesAD(style.USEGRID)) {
      const grid = adMM(style.TESTPOINTGRID),
        tolerance = adMM(style.GRIDTOLERANCE);
      const deviation = (x: number) => Math.abs(x - Math.round(x / grid) * grid);
      if (
        grid > 0 &&
        Math.max(
          deviation(site.at.x - rules.doc.origin.x - adMM(style.GRIDORIGINX)),
          deviation(site.at.y - rules.doc.origin.y + adMM(style.GRIDORIGINY)),
        ) >
          tolerance + tol
      )
        reason = 'off the test grid';
    }
  }
  const score = style
    ? Math.abs(adMM(style.PREFEREDSIZE, site.size) - site.size) +
      Math.abs(adMM(style.PREFEREDHOLESIZE, site.hole) - site.hole)
    : 0;
  return { style, usage, score, reason };
}
export function adTestpointChecks(board: PCB, rules: AdRules, issue: Issue) {
  const sites = probeSites(board, rules);
  for (const method of ['assembly', 'fabrication'] as const) {
    if (!rules.has(method + 'Testpoint') && !rules.has(method + 'TestPointUsage')) continue;
    const selected = new Map<string, ProbeSite[]>(),
      seen = new Set<string>();
    for (const site of sites) {
      if (!rules.doc.testpoints[site.id]?.[method]?.includes(site.side)) continue;
      seen.add(site.id + site.side);
      const { style, usage, reason } = evaluateProbe(rules, method, site);
      const title = usageMode(usage) === 'prohibited' ? usage?.NAME : style?.NAME;
      if (reason)
        issue(
          'ad.' + method + '-testpoint',
          `${title || method}: ${site.label} (${site.side}) — ${reason}.`,
          [site.id],
          site.at,
        );
      if (!selected.has(site.netId)) selected.set(site.netId, []);
      selected.get(site.netId)!.push(site);
    }
    for (const [id, assignment] of Object.entries(rules.doc.testpoints))
      for (const side of assignment[method] ?? [])
        if (!seen.has(id + side))
          issue(
            'ad.' + method + '-testpoint',
            `${method} testpoint no longer has a net or land on the chosen side.`,
            [id],
          );
    for (const net of board.nets) {
      const rule = rules.find(method + 'TestPointUsage', { type: 'net', net: net.name });
      if (!rule || usageMode(rule) !== 'required') continue;
      const marked = selected.get(net.id) ?? [];
      const first = sites.find((s) => s.netId === net.id);
      if (!marked.length)
        issue(
          'ad.' + method + '-coverage',
          `${rule.NAME}: ${net.name} requires a ${method} testpoint.`,
          [first?.id ?? net.id],
          first?.at,
        );
      else if (!yesAD(rule.ALLOWMULTIPLE) && new Set(marked.map((m) => m.id)).size > 1)
        issue(
          'ad.' + method + '-coverage',
          `${rule.NAME}: ${net.name} permits one ${method} testpoint.`,
          marked.map((m) => m.id),
          marked[0].at,
        );
    }
  }
}

// Inspect each end against actual same-net metal, including interior T joins.
// A via without a continuing route is not sufficient to terminate a stub.
function antennae(board: PCB, ad: AdRules, issue: Issue) {
  let work = 0;
  const spend = () => {
    if (++work > 4000000) throw new Error('AD antenna check exceeds the geometry limit.');
  };
  const tracks = [...board.tracks, ...(board.arcTracks ?? [])];
  const zones = worldZones(board).filter((z) => z.filledPolygons?.length);
  const land = board.footprints.flatMap((f) =>
    f.pads.map((p) => ({ f, p, at: padPosition(f, p) })),
  );
  const arcs = new Map(board.arcTracks?.map((t) => [t.id, pcbArc(t)]));
  const touches = (point: Point, t: PCB['tracks'][number], radius: number) => {
    const arc = arcs.get(t.id);
    const gap = radius + t.width / 2 + tol;
    if (!arc) return pointSegmentDistance(point, t.start, t.end) <= gap ** 2;
    const angle = Math.atan2(point.y - arc.center.y, point.x - arc.center.x);
    const turn = ((angle - arc.start) * Math.sign(arc.delta) + Math.PI * 4) % (Math.PI * 2);
    return (
      (turn <= Math.abs(arc.delta) &&
        Math.abs(Math.hypot(point.x - arc.center.x, point.y - arc.center.y) - arc.radius) <= gap) ||
      Math.min(
        Math.hypot(point.x - t.start.x, point.y - t.start.y),
        Math.hypot(point.x - t.end.x, point.y - t.end.y),
      ) <= gap
    );
  };
  const byNet = Map.groupBy(tracks, (t) => t.netId);
  function supported(
    at: Point,
    trace: PCB['tracks'][number],
    layers: readonly CopperLayer[],
    radius: number,
  ) {
    if (
      byNet.get(trace.netId)?.some((t) => {
        spend();
        return t !== trace && layers.includes(t.layer) && touches(at, t, radius);
      })
    )
      return true;
    for (const { p, f, at: center } of land) {
      spend();
      if (
        p.netId !== trace.netId ||
        Math.hypot(center.x - at.x, center.y - at.y) > Math.max(p.size.x, p.size.y) + radius
      )
        continue;
      for (const layer of layers) {
        if (
          p.layers
            ? !p.layers.includes('*.Cu') && !p.layers.includes(layer)
            : p.type === 'smd' && layer !== layerFor(f.side)
        )
          continue;
        const poly = padPolygon(f, pcbPadOnLayer(p, layer));
        if (
          insidePolygon(at, poly, spend) ||
          poly.outer.some(
            (v, i) =>
              pointSegmentDistance(at, v, poly.outer[(i + 1) % poly.outer.length]) <=
              (radius + tol) ** 2,
          )
        )
          return true;
      }
    }
    for (const z of zones)
      if (z.netId === trace.netId && layers.includes(z.layer as CopperLayer))
        for (const ring of z.filledPolygons!)
          if (insidePolygon(at, { outer: ring.points, holes: [] }, spend)) return true;
    return false;
  }
  for (const t of tracks) {
    if (!t.netId) continue;
    const arc = arcs.get(t.id);
    const r = ad.find('NetAntennae', adTrackTarget(ad, board, t));
    if (!r) continue;
    const limit = adMM(r.NETANTENNAETOLERANCE);
    const length = arc
      ? Math.abs(arc.delta) * arc.radius
      : Math.hypot(t.start.x - t.end.x, t.start.y - t.end.y);
    if (length <= limit + tol) continue;
    for (const at of [t.start, t.end]) {
      if (supported(at, t, [t.layer], t.width / 2)) continue;
      const via = board.vias.find((v) => {
        spend();
        return (
          v.netId === t.netId &&
          Math.hypot(at.x - v.x, at.y - v.y) <= (v.diameter + t.width) / 2 + tol &&
          pcbViaCopperLayers(board.layers, v).includes(t.layer)
        );
      });
      if (via && supported(via, t, pcbViaCopperLayers(board.layers, via), via.diameter / 2))
        continue;
      issue(
        'ad.net-antennae',
        `${r.NAME}: open-ended copper longer than ${limit} mm.`,
        [t.id, ...(via ? [via.id] : [])],
        at,
      );
    }
  }
}
export function checkAD(
  board: PCB,
  settings: PCBDesignRuleConfig,
  ad: AdRules,
  issue: Issue,
  notes: string[],
  checked: string[],
) {
  const active = (scope: PCBDesignRuleConfig['scopes'][number], kind: string) => {
    if (!settings.scopes.includes(scope) || !ad.has(kind)) return false;
    checked.push('ad.' + kind);
    return true;
  };
  if (active('dimensions', 'Width'))
    for (const t of [...board.tracks, ...(board.arcTracks ?? [])]) {
      const { r, min, max } = adTrackLimits(ad, adTrackTarget(ad, board, t));
      if (!r) continue;
      if (t.width > max + tol || (t.width + tol < min && min > settings.minTrackWidth + tol))
        issue('ad.width', `${r.NAME}: ${t.width} mm outside ${min}–${max} mm.`, [t.id], t.start);
    }
  const drill = active('dimensions', 'HoleSize'),
    viaLimits = active('dimensions', 'RoutingVias');
  if (drill || viaLimits)
    for (const v of board.vias) {
      const limits = adViaLimits(ad, adViaTarget(ad, board, v));
      if (
        limits.r &&
        (v.diameter > limits.max + tol ||
          (v.diameter + tol < limits.min && limits.min > settings.minViaDiameter + tol))
      )
        issue(
          'ad.via-diameter',
          limits.r.NAME + ': via land diameter is outside limits.',
          [v.id],
          v,
        );
      if (
        v.drill > limits.maxHole + tol ||
        (v.drill + tol < limits.minHole && limits.minHole > settings.minThroughHole + tol)
      )
        issue(
          'ad.via-hole',
          (limits.r?.NAME || limits.hole?.NAME || 'Via') +
            ': via drill diameter is outside limits.',
          [v.id],
          v,
        );
    }
  if (drill)
    for (const f of board.footprints)
      for (const pad of f.pads)
        if (pad.drill) {
          const r = ad.find('HoleSize', adPadTarget(ad, board, f, pad));
          if (
            r &&
            (pad.drill > adMM(r.MAXLIMIT, Infinity) + tol ||
              (pad.drill + tol < adMM(r.MINLIMIT) &&
                adMM(r.MINLIMIT) > settings.minThroughHole + tol))
          )
            issue(
              'ad.pad-hole',
              r.NAME + ': pad drill diameter is outside limits.',
              [pad.id],
              padPosition(f, pad),
            );
        }
  if (active('connectivity', 'UnpouredPolygon'))
    for (const z of board.zones) {
      if (z.keepout || !z.layer.endsWith('.Cu')) continue;
      const meta = ad.doc.polygons[z.id];
      const r = ad.find('UnpouredPolygon', {
        ...adTarget(board, z.netId, z.layer, 'polygon'),
        polygon: meta?.name ?? '',
      });
      if (r && (z.fillEnabled === false || !z.filledPolygons?.length))
        issue(
          'ad.unpoured-polygon',
          r.NAME + ': no saved copper fill on ' + z.layer + '.',
          [z.id],
          z.outline[0],
        );
    }
  if (active('holes', 'LayerPairs')) {
    const allowed = (a: string, b: string) =>
      ad.doc.pairs.some(([x, y]) => (x === a && y === b) || (x === b && y === a));
    function check(
      id: string,
      netId: string | null,
      at: Point,
      kind: string,
      a: string,
      b: string,
    ) {
      const r = ad.find('LayerPairs', adTarget(board, netId, a, kind));
      if (!r || !yesAD(r.ENFORCE)) return;
      if (!allowed(a, b))
        issue('ad.layer-pairs', `${r.NAME}: ${a} to ${b} is not a declared drill pair.`, [id], at);
    }
    for (const v of board.vias)
      check(v.id, v.netId, v, 'via', v.span?.start ?? 'F.Cu', v.span?.end ?? 'B.Cu');
    for (const f of board.footprints)
      for (const p of f.pads)
        if (p.drill) check(p.id, p.netId, padPosition(f, p), 'pad', 'F.Cu', 'B.Cu');
  }
  if (active('placement', 'Height')) {
    for (const f of board.footprints) {
      const r = ad.find('Height', adFootprintTarget(ad, f));
      if (!r) continue;
      const h = ad.doc.components[f.id]?.height;
      if (h == null)
        issue(
          'ad.height',
          r.NAME + ': package height is unknown. Set it in AD rules.',
          [f.id],
          f,
          'warning',
        );
      else if (h + tol < adMM(r.MINHEIGHT) || h > adMM(r.MAXHEIGHT, Infinity) + tol)
        issue('ad.height', `${r.NAME}: ${h} mm outside package height limits.`, [f.id], f);
    }
  }
  if (active('dimensions', 'RoutingLayers'))
    for (const t of [...board.tracks, ...(board.arcTracks ?? [])])
      if (!adLayerAllowed(ad, board, t.netId, t.layer))
        issue(
          'ad.routing-layers',
          'Routing is disabled on ' + t.layer + ' for this net.',
          [t.id],
          t.start,
        );
  const probes = [
    'AssemblyTestpoint',
    'AssemblyTestPointUsage',
    'FabricationTestpoint',
    'FabricationTestPointUsage',
  ].filter((k) => active('connectivity', k));
  if (probes.length) {
    adTestpointChecks(board, ad, issue);
    for (const r of ad.doc.rules)
      if (/testpointusage$/i.test(r.RULEKIND) && r.VALID == null)
        notes.push(r.NAME + ': no VALID mode in source. Optional coverage until configured.');
  }
  if (active('connectivity', 'NetAntennae')) antennae(board, ad, issue);
}
