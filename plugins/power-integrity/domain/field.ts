import type { Point } from '../../../lib/circuit';
import type { CopperLayer } from '../../../lib/pcb/board';
import type { CopperFieldGeometry } from '../../layout-parasitics/domain/analysis';

export type PowerIntegrityField = {
  cells: {
    layer: CopperLayer;
    netId: string;
    rings: Point[][];
    deviationV: number;
    currentDensityAmm2: number | null;
  }[];
  tracks: {
    layer: CopperLayer;
    netId: string;
    start: Point;
    end: Point;
    widthMm: number;
    startDeviationV: number;
    endDeviationV: number;
    currentDensityAmm2: number;
  }[];
};

/** Reuse the nodal solution and the exact copper geometry admitted by the solver. */
export function powerIntegrityField(
  { faces, cells, tracks }: CopperFieldGeometry,
  netId: string,
  seen: Uint8Array,
  voltages: Float64Array,
): PowerIntegrityField {
  function currentDensity({
    from,
    to,
    resistanceOhm,
    areaMm2,
  }: CopperFieldGeometry['faces'][number]) {
    const density = Math.abs(voltages[from] - voltages[to]) / resistanceOhm / areaMm2;
    if (!Number.isFinite(density))
      throw new Error('The Power Integrity field exceeds its numerical limit.');
    return density;
  }
  // The maximum principle makes these source-relative departures nonnegative.
  // Clamp negative roundoff to zero for display.
  const deviation = (node: number) => Math.max(0, voltages[node]);
  // A cell shows the peak magnitude on a shared in-plane face. Ideal land
  // contacts and through-layer barrels have no resolved in-plane face.
  const cellPeak = new Map<number, number>();
  for (const face of faces) {
    if (!seen[face.from] || !seen[face.to]) continue;
    const density = currentDensity(face);
    for (const node of [face.from, face.to])
      cellPeak.set(node, Math.max(cellPeak.get(node) ?? 0, density));
  }
  return {
    cells: cells
      .filter(({ node }) => seen[node])
      .map(({ layer, node, polygon }) => ({
        layer,
        netId,
        rings: [polygon.outer, ...polygon.holes],
        deviationV: deviation(node),
        currentDensityAmm2: cellPeak.get(node) ?? null,
      })),
    tracks: tracks
      .filter(({ from, to }) => seen[from] && seen[to])
      .map((track) => ({
        layer: track.layer,
        netId,
        start: { ...track.start },
        end: { ...track.end },
        widthMm: track.widthMm,
        startDeviationV: deviation(track.from),
        endDeviationV: deviation(track.to),
        currentDensityAmm2: currentDensity(track),
      })),
  };
}
