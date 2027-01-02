import { loadKiCadPCBDesignRuleLimits, workbenchPCBDesignRules } from '../../design-rule-checks';
import { isOwnedProjectNode } from '../../project/immutable';
import type { BoardZone, Footprint, Pad, PCB } from '../board';
import {
  matchingPCBClearanceRule,
  type PCBFillRuleContext,
  pcbRuleNetClass,
  type PCBRuleOperand,
  readPCBDesignRuleSourceTexts,
} from '../clearance-sources';
import { insidePolygon, polygonEdges, segmentDistance } from '../collision';
import { transformPCBGraphic } from '../geometry';
import { footprintPoint } from '../layout';
import {
  circlePolygon,
  closedGraphicContours,
  mechanicalHolePolygon,
  type Polygon,
  polygonsFromContours,
  strokePolygon,
} from '../polygons';
import { pcbPadCopperClearance } from '../zone-settings';

export const defaultCopperFillClearance = 0.25;

// Broad phase only. Include clearance offsets, thermal openings and the
// guard for chord and clipping errors before the exact physical checks.
export const teardropQueryMargin = (ceiling: number, clearance: number, thermalGap: number) =>
  Math.max(ceiling, clearance, thermalGap) + 0.05;

export function projectFillClearance(context?: PCBFillRuleContext) {
  const minimum = loadKiCadPCBDesignRuleLimits(context?.projectSource).clearance;
  return minimum >= 0.0001
    ? Math.min(minimum, defaultCopperFillClearance)
    : defaultCopperFillClearance;
}

// A moving track retains these three inputs. Keep one successfully compiled
// rule set per owned net list. Never retain a caller's context, mutable
// operands, courtyard hits or the work counter of a particular evaluation.
// Check identity with has(). Creating or reading a WeakRef would keep each
// input array alive until the synchronous batch of fills has finished.
const fillRuleSources = new WeakMap<
  PCB['nets'],
  PCBFillRuleContext & {
    zones: WeakSet<PCB['zones']>;
    footprints: WeakSet<PCB['footprints']>;
    sources: ReturnType<typeof readPCBDesignRuleSourceTexts>;
  }
>();

function compileFillSources(board: PCB, context?: PCBFillRuleContext) {
  const { nets, zones, footprints } = board;
  const reusable =
    isOwnedProjectNode(nets) && isOwnedProjectNode(zones) && isOwnedProjectNode(footprints);
  const saved = reusable ? fillRuleSources.get(nets) : undefined;
  if (
    saved &&
    saved.zones.has(zones) &&
    saved.footprints.has(footprints) &&
    saved.projectSource === context?.projectSource &&
    saved.rulesSource === context?.rulesSource
  )
    return saved.sources;
  const sources = readPCBDesignRuleSourceTexts(
    board,
    context?.projectSource,
    context?.rulesSource,
    'refill',
  );
  if (sources.notes.length)
    throw new Error(`Cannot refill unsupported KiCad clearance rules: ${sources.notes.join(' ')}`);
  if (reusable)
    fillRuleSources.set(nets, {
      zones: new WeakSet([zones]),
      footprints: new WeakSet([footprints]),
      sources,
      projectSource: context?.projectSource,
      rulesSource: context?.rulesSource,
    });
  return sources;
}

/** The same native net classes, conditional precedence and board floors as DRC.
 * Only bounded rule texts cross a worker boundary; this preparation stays local. */
export function preparePCBFillRules(board: PCB, context?: PCBFillRuleContext) {
  const sources = compileFillSources(board, context);
  const externalFillets =
    context?.projectSource === undefined
      ? undefined
      : JSON.parse(context.projectSource).board?.design_settings?.zones_allow_external_fillets;
  if (externalFillets !== undefined && typeof externalFillets !== 'boolean')
    throw new Error('Invalid KiCad external zone fillet setting.');
  const limits = context
    ? loadKiCadPCBDesignRuleLimits(context.projectSource, workbenchPCBDesignRules)
    : { clearance: 0, copperToEdge: 0, copperToHole: 0 };
  const rules = sources.rules.toReversed();
  let work = 0;
  const spend = (amount = 1) => {
    work += amount;
    if (work > 2000000)
      throw new Error('Copper fill clearance rules exceed the geometry work limit.');
  };
  const courtyards = new Map<string, Polygon[]>();
  const operand = (
    type: string,
    netId: string | null,
    geometry?: () => Polygon[],
  ): PCBRuleOperand => {
    const hits = new Map<string, boolean>();
    return {
      type,
      netName: sources.netNames.get(netId ?? ''),
      netClass: pcbRuleNetClass(sources, netId),
      intersectsCourtyard(reference) {
        if (!geometry)
          throw new Error('Copper fill does not support courtyard conditions on Zone operands.');
        if (hits.has(reference)) return hits.get(reference)!;
        let target = courtyards.get(reference);
        if (!target) {
          spend(board.footprints.length);
          const footprint = board.footprints.find((item) => item.reference === reference);
          target = footprint
            ? ['F.CrtYd', 'B.CrtYd'].flatMap((layer) => {
                const graphics = footprint.graphics.filter(
                  (graphic) =>
                    graphic.layer === layer &&
                    graphic.kind !== 'text' &&
                    graphic.kind !== 'dimension',
                );
                spend(graphics.length ** 2);
                return graphics.length
                  ? polygonsFromContours(
                      closedGraphicContours(
                        graphics.map((graphic) =>
                          transformPCBGraphic(graphic, (point) => footprintPoint(footprint, point)),
                        ),
                        'courtyard',
                      ),
                    )
                  : [];
              })
            : [];
          courtyards.set(reference, target);
        }
        const hit = geometry().some((shape) =>
          target!.some((boundary) => {
            spend();
            if (
              shape.outer.some((point) => insidePolygon(point, boundary, spend)) ||
              boundary.outer.some((point) => insidePolygon(point, shape, spend))
            )
              return true;
            const edges = polygonEdges(boundary);
            return polygonEdges(shape).some(([a, b]) =>
              edges.some(([c, d]) => {
                spend();
                return segmentDistance(a, b, c, d) <= 1e-10;
              }),
            );
          }),
        );
        hits.set(reference, hit);
        return hit;
      },
    };
  };
  const gap = (a: PCBRuleOperand, b: PCBRuleOperand, minimum: number) => {
    const local = Math.max(a.localClearance ?? 0, b.localClearance ?? 0);
    if (local > 0) return Math.max(minimum, limits.clearance, local);
    const custom = matchingPCBClearanceRule(rules, a, b, spend);
    return Math.max(
      minimum,
      limits.clearance,
      custom
        ? custom.clearance
        : Math.max(
            sources.classes.get(a.netClass)?.clearance ?? 0,
            sources.classes.get(b.netClass)?.clearance ?? 0,
          ),
    );
  };
  return {
    // Upper bound for spatial queries only. Evaluate the actual gap on
    // every candidate, including its local overrides and conditions.
    maximumGap() {
      let maximum = Math.max(limits.clearance, limits.copperToHole);
      for (const item of sources.classes.values()) maximum = Math.max(maximum, item.clearance);
      for (const rule of rules) maximum = Math.max(maximum, rule.clearance);
      return maximum;
    },
    edge: limits.copperToEdge,
    externalFillets: externalFillets !== false,
    hole: limits.copperToHole,
    mechanicalHole(f: Footprint, p: Pad) {
      const { copperToHole, copperToEdge } = context ? limits : workbenchPCBDesignRules;
      const gap = Math.max(
        copperToHole,
        pcbPadCopperClearance(f, p) ?? 0,
        p.drillSlot ? copperToEdge : 0,
      );
      return mechanicalHolePolygon(f, p, gap);
    },
    zone: (zone: BoardZone) => ({ ...operand('Zone', zone.netId), layer: zone.layer }),
    artwork: (shape: Polygon) => operand('Graphic', null, () => [shape]),
    track: (track: PCB['tracks'][number]) =>
      operand('Track', track.netId, () => strokePolygon([track.start, track.end], track.width)),
    via: (via: PCB['vias'][number]) =>
      operand('Via', via.netId, () => [{ outer: circlePolygon(via, via.diameter / 2), holes: [] }]),
    pad: (footprint: Footprint, pad: Pad, shapes: Polygon[]) => ({
      ...operand('Pad', pad.netId, () => shapes),
      localClearance: pcbPadCopperClearance(footprint, pad),
    }),
    gap,
  };
}
