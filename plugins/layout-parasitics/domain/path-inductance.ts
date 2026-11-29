import { segmentSelfPartialInductanceNh } from '../../../lib/pcb-partial-inductance';
import { copperBranchImpedance } from './copper-impedance';

type Point3 = { x: number; y: number; z: number };

export type CopperInductanceSegment = {
  start: Point3;
  end: Point3;
  radiusMm: number;
  diffusionDepthMm: number;
  dcResistanceOhm: number;
};

export type CopperInductanceElement = {
  segment?: CopperInductanceSegment;
  selfPartialInductanceNh: number;
};

type Span = CopperInductanceSegment & { direction: Point3; length: number };
type Spend = (units: number) => void;

const maxWork = 2_000_000;
const maxSubdivisionDepth = 40;
const solveError = 'The copper path inductance calculation exceeded its numerical or work limit.';
const invalidGeometry = 'A copper path has unusable inductance geometry.';

function subtract(a: Point3, b: Point3) {
  return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z };
}

function dot(a: Point3, b: Point3) {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

function length({ x, y, z }: Point3) {
  return Math.hypot(x, y, z);
}

function span(segment: CopperInductanceSegment): Span {
  const direction = subtract(segment.end, segment.start);
  const size = length(direction);
  if (
    ![size, segment.radiusMm, segment.diffusionDepthMm, segment.dcResistanceOhm].every(
      (value) => Number.isFinite(value) && value > 0,
    )
  )
    throw new Error(invalidGeometry);
  return {
    ...segment,
    direction: { x: direction.x / size, y: direction.y / size, z: direction.z / size },
    length: size,
  };
}

function canMerge(a: Span, b: Span) {
  if (a.radiusMm !== b.radiusMm || a.diffusionDepthMm !== b.diffusionDepthMm) return false;
  const aResistance = a.dcResistanceOhm / a.length;
  const bResistance = b.dcResistanceOhm / b.length;
  if (Math.abs(aResistance - bResistance) > 1e-10 * Math.max(aResistance, bResistance))
    return false;
  const scale = Math.max(1, length(a.end), length(b.start));
  return (
    length(subtract(a.end, b.start)) <= 16 * Number.EPSILON * scale &&
    length(subtract(a.direction, b.direction)) <= 1e-12
  );
}

/** Evaluate a finite line integral without subtracting nearly equal asinh values. */
function lineIntegral(projection: number, height: number, size: number) {
  const ratio = size / (Math.hypot(projection, height) + Math.hypot(size - projection, height));
  return ratio < 0.95
    ? 2 * Math.atanh(ratio)
    : Math.asinh(projection / height) + Math.asinh((size - projection) / height);
}

/** Endpoint primitive for parallel axes. The four-term difference can be
 * ill-conditioned at large offsets, so the caller can use line quadrature. */
function parallelIntegral(
  a: Span,
  b: Span,
  offset: Point3,
  sameDirection: boolean,
  radius: number,
) {
  const projection = dot(offset, a.direction);
  const height = Math.hypot(
    offset.x - projection * a.direction.x,
    offset.y - projection * a.direction.y,
    offset.z - projection * a.direction.z,
    radius,
  );
  const c = sameDirection ? projection : projection - b.length;
  const d = sameDirection ? projection + b.length : projection;
  const primitive = (x: number) =>
    x * (Math.asinh(x / height) - x / (Math.hypot(x, height) + height));
  const terms = [primitive(a.length - c), primitive(-d), primitive(-c), primitive(a.length - d)];
  const value = terms[0] + terms[1] - terms[2] - terms[3];
  return value > 1e-6 * terms.reduce((total, term) => total + Math.abs(term), 0) ? value : null;
}

// Nonnegative abscissae and weights of the embedded Gauss 7/Kronrod 15 rule.
const quadrature = [
  [0.20778495500789847, 0.20443294007529889, 0],
  [0.40584515137739717, 0.19035057806478542, 0.38183005050511894],
  [0.5860872354676911, 0.1690047266392679, 0],
  [0.7415311855993945, 0.14065325971552592, 0.27970539148927667],
  [0.8648644233597691, 0.10479001032225018, 0],
  [0.9491079123427585, 0.06309209262997855, 0.1294849661688697],
  [0.9914553711208126, 0.022935322010529225, 0],
] as const;

function integrate(
  valueAt: (position: number) => number,
  start: number,
  end: number,
  spend: Spend,
  depth = 0,
): number {
  spend(15);
  const half = (end - start) / 2;
  const center = start + half;
  const middle = valueAt(center);
  let gauss = middle * 0.4179591836734694;
  let kronrod = middle * 0.20948214108472782;
  for (const [abscissa, kronrodWeight, gaussWeight] of quadrature) {
    const offset = half * abscissa;
    const sum = valueAt(center - offset) + valueAt(center + offset);
    gauss += gaussWeight * sum;
    kronrod += kronrodWeight * sum;
  }
  if (kronrod > 0 && Math.abs(kronrod - gauss) <= 2e-9 * kronrod) return half * kronrod;
  if (depth === maxSubdivisionDepth || center === start || center === end)
    throw new Error(solveError);
  return (
    integrate(valueAt, start, center, spend, depth + 1) +
    integrate(valueAt, center, end, spend, depth + 1)
  );
}

function mutual(a: Span, b: Span, spend: Spend) {
  const direction = dot(a.direction, b.direction);
  if (Math.abs(direction) <= Number.EPSILON) return 0;
  const radius = Math.hypot(a.radiusMm, b.radiusMm) / Math.SQRT2;
  const offset = subtract(a.start, b.start);
  const projection = dot(offset, b.direction);
  const rise = {
    x: a.direction.x - direction * b.direction.x,
    y: a.direction.y - direction * b.direction.y,
    z: a.direction.z - direction * b.direction.z,
  };
  const perpendicular = {
    x: offset.x - projection * b.direction.x,
    y: offset.y - projection * b.direction.y,
    z: offset.z - projection * b.direction.z,
  };
  const slopeSquared = dot(rise, rise);
  if (slopeSquared <= Number.EPSILON ** 2) {
    const exact = parallelIntegral(a, b, subtract(b.start, a.start), direction > 0, radius);
    if (exact !== null) return 0.1 * direction * exact;
  }

  // Split at the projections of the inner segment's ends and at the axes'
  // closest approach so adaptive sampling sees the near-field features.
  const cuts = [-projection / direction, (b.length - projection) / direction];
  if (slopeSquared > 0) cuts.push(-dot(perpendicular, rise) / slopeSquared);
  const limits = [
    0,
    ...cuts.filter((at) => at > 0 && at < a.length).sort((x, y) => x - y),
    a.length,
  ];
  const valueAt = (at: number) =>
    lineIntegral(
      projection + direction * at,
      Math.hypot(
        perpendicular.x + rise.x * at,
        perpendicular.y + rise.y * at,
        perpendicular.z + rise.z * at,
        radius,
      ),
      b.length,
    );
  let result = 0;
  for (let index = 1; index < limits.length; index++)
    if (limits[index] > limits[index - 1])
      result += integrate(valueAt, limits[index - 1], limits[index], spend);
  return 0.1 * direction * result;
}

/** Partial inductance of oriented series conductors, including within-path
 * mutual terms. A segment without real direction contributes only its self term. */
export function seriesPartialInductanceNh(
  elements: readonly CopperInductanceElement[],
  frequencyHz: number,
  sharedSpend?: Spend,
): number {
  if (!Number.isFinite(frequencyHz) || frequencyHz < 0) throw new Error(invalidGeometry);
  let work = 0;
  const spend = (units: number) => {
    work += units;
    if (work > maxWork) throw new Error(solveError);
    sharedSpend?.(units);
  };

  let total = 0;
  let accumulatedError = 0;
  const add = (value: number) => {
    const corrected = value - accumulatedError;
    const sum = total + corrected;
    accumulatedError = sum - total - corrected;
    total = sum;
  };
  const spans: Span[] = [];
  let previous: Span | undefined;
  for (const element of elements) {
    spend(1);
    if (!element.segment) {
      const self = element.selfPartialInductanceNh;
      if (!Number.isFinite(self) || self <= 0) throw new Error(invalidGeometry);
      add(self);
      previous = undefined;
      continue;
    }
    const next = span(element.segment);
    if (previous && canMerge(previous, next)) {
      previous = span({
        ...previous,
        end: next.end,
        dcResistanceOhm: previous.dcResistanceOhm + next.dcResistanceOhm,
      });
      spans[spans.length - 1] = previous;
    } else {
      spans.push(next);
      previous = next;
    }
  }

  // Keep the geometric matrix passive at AC while matching the skin-effect
  // self terms by scaling the DC matrix as D L D with real positive D.
  const scales = spans.map((item) => {
    const dc = segmentSelfPartialInductanceNh(item.length, item.radiusMm);
    if (dc === null) throw new Error(invalidGeometry);
    const { selfPartialInductanceNh: self } = copperBranchImpedance(
      item.dcResistanceOhm,
      dc,
      item.diffusionDepthMm,
      frequencyHz,
    );
    add(self);
    return Math.sqrt(self / dc);
  });
  for (const [i, first] of spans.entries()) {
    for (let j = 0; j < i; j++) {
      spend(1);
      const second = spans[j];
      add(2 * scales[i] * scales[j] * mutual(first, second, spend));
    }
  }
  if (!Number.isFinite(total) || total <= 0) throw new Error(solveError);
  return total;
}
