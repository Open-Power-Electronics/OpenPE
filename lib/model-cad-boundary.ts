import type { ModelCadBoundary, ModelCadVector as V } from './model-cad';

export type AnalyticEdge =
  | { kind: 'line'; start: V; end: V }
  | { kind: 'arc'; start: V; axis: V; center: V; radiusMm: number; sweep: number };

/** Exact axis extrema of a line or fitted circular arc in the local shape frame. */
export function modelCadBoundary(edge: AnalyticEdge): ModelCadBoundary {
  const clean = (n: number) => Math.round(n * 1e7) / 1e7;
  const min = { x: 0, y: 0, z: 0 },
    max = { ...min };
  const axes = ['x', 'y', 'z'] as const;
  if (edge.kind === 'line') {
    for (const k of axes) {
      min[k] = clean(Math.min(edge.start[k], edge.end[k]));
      max[k] = clean(Math.max(edge.start[k], edge.end[k]));
    }
    return {
      min,
      max,
      lengthMm: clean(
        Math.hypot(edge.start.x - edge.end.x, edge.start.y - edge.end.y, edge.start.z - edge.end.z),
      ),
    };
  }
  const u = {
    x: edge.start.x - edge.center.x,
    y: edge.start.y - edge.center.y,
    z: edge.start.z - edge.center.z,
  };
  const n = edge.axis;
  const v = { x: n.y * u.z - n.z * u.y, y: n.z * u.x - n.x * u.z, z: n.x * u.y - n.y * u.x };
  for (const k of axes) {
    const value = (t: number) => edge.center[k] + u[k] * Math.cos(t) + v[k] * Math.sin(t);
    const samples = [value(0), value(edge.sweep)];
    const phase = Math.atan2(v[k], u[k]);
    for (const angle of [phase, phase + Math.PI]) {
      const t = (angle + 2 * Math.PI) % (2 * Math.PI);
      if (t <= edge.sweep) samples.push(value(t));
    }
    min[k] = clean(Math.min(...samples));
    max[k] = clean(Math.max(...samples));
  }
  return { min, max, lengthMm: clean(edge.radiusMm * edge.sweep) };
}
