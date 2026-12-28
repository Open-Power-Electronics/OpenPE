/** Self partial inductance of a straight conductor with a regularized Neumann kernel, in nH. */
export function segmentSelfPartialInductanceNh(lengthMm: number, radiusMm: number): number | null {
  if (!Number.isFinite(lengthMm) || !Number.isFinite(radiusMm) || lengthMm <= 0 || radiusMm <= 0)
    return null;
  const aspect = lengthMm / radiusMm;
  // Rationalize the end correction to avoid subtracting nearly equal lengths
  // when the branch is short compared with its effective radius.
  const correction = aspect / (Math.hypot(aspect, 1) + 1);
  const result = 0.2 * lengthMm * (Math.asinh(aspect) - correction);
  return Number.isFinite(result) && result > 0 ? result : null;
}
