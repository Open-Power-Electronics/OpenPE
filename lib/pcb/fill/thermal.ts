import type { Point } from '../../circuit';
import type { Footprint, Pad } from '../board';
import { insidePolygon, makeBoundsIndex, queryBoundsIndex } from '../collision';
import { pointBounds } from '../../point-bounds';
import { padPosition, padRotation } from '../layout';
import { type CopperZoneClip, type Polygon, subtractPolygons, thermalContacts } from '../polygons';

export type Spoke = { end: Point; shape: Polygon };

/** Work in the pad frame. The square end reaches half a web past the relief. */
export function thermalSpokes(
  f: Footprint,
  p: Pad,
  shapes: Polygon[],
  gap: number,
  width: number,
  minimum: number,
): Spoke[] {
  let at = padPosition(f, p);
  let size = p.size;
  const rotation = (padRotation(f, p) * Math.PI) / 180;
  if (p.nativeCustomPad || p.outline) {
    // The anchor can be much smaller than the physical land. Measure the
    // complete union back in the unrotated pad frame, including offsets.
    const c = Math.cos(rotation),
      s = Math.sin(rotation);
    const box = pointBounds(
      shapes.flatMap((shape) =>
        shape.outer.map(({ x, y }) => ({
          x: (x - at.x) * c - (y - at.y) * s,
          y: (x - at.x) * s + (y - at.y) * c,
        })),
      ),
    );
    size = { x: box.maxX - box.minX, y: box.maxY - box.minY };
    const x = (box.minX + box.maxX) / 2,
      y = (box.minY + box.maxY) / 2;
    at = { x: at.x + x * c + y * s, y: at.y - x * s + y * c };
  }
  const angle = p.thermalBridgeAngle ?? (p.shape === 'circle' ? 45 : 90);
  const margin = gap + minimum / 2 + 0.005;
  const halfX = size.x / 2 + margin,
    halfY = size.y / 2 + margin;
  const spokes: Spoke[] = [];
  for (let i = 0; i < 4; i++) {
    const local = ((angle + i * 90) * Math.PI) / 180;
    const axis = local - rotation;
    const ux = Math.cos(axis),
      uy = Math.sin(axis);
    const tx = halfX / Math.abs(Math.cos(local)),
      ty = halfY / Math.abs(Math.sin(local));
    const length = p.shape === 'circle' ? halfX : Math.min(tx, ty);
    const end = { x: at.x + ux * length, y: at.y + uy * length };
    const shift = p.shape === 'circle' ? 0 : tx < ty ? Math.tan(local) : -1 / Math.tan(local);
    const edge = (q: Point, side: number) => ({
      x: q.x + (side * (ux * shift - uy) * width) / 2,
      y: q.y + (side * (uy * shift + ux) * width) / 2,
    });
    spokes.push({
      end,
      shape: { outer: [edge(at, 1), edge(at, -1), edge(end, -1), edge(end, 1)], holes: [] },
    });
  }
  return spokes;
}

export function reliefObstacles(
  job: CopperZoneClip,
  gaps: Polygon[],
  spokes: Spoke[],
  charge: (work: number) => void,
) {
  if (!spokes.length) return gaps;
  const hits = thermalContacts(
    { ...job, obstacles: job.obstacles.concat(gaps) },
    spokes.map((s) => s.end),
    charge,
  );
  // Two opposing spokes can meet even where there is no intervening pour.
  if (hits.size < spokes.length) {
    const spend = () => charge(1);
    const index = makeBoundsIndex(
      spokes.map((s) => ({ ...pointBounds(s.shape.outer), s })),
      spend,
    );
    for (const [i, s] of spokes.entries()) {
      if (hits.has(i)) continue;
      queryBoundsIndex(
        index,
        pointBounds([s.end]),
        0,
        ({ s: other }) => {
          if (s !== other && insidePolygon(s.end, other.shape) && insidePolygon(other.end, s.shape))
            hits.add(i);
        },
        spend,
      );
    }
  }
  return subtractPolygons(
    gaps,
    spokes.filter((_, i) => hits.has(i)).map((s) => s.shape),
  );
}
