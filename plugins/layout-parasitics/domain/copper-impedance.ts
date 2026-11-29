export const copperResistivityOhmMm = 1.724e-5; // Copper at 20 °C, in Ω·mm.
const copperResistivityOhmM = copperResistivityOhmMm * 1e-3;
const vacuumPermeability = 4e-7 * Math.PI; // H/m

// Real impedance relative to DC resistance, and remaining internal inductance
// relative to its DC limit, for z coth(z), z = (1 + j) times depth/skin depth.
function slabFactors(depthRatio: number) {
  if (depthRatio < 0.1) {
    const fourth = depthRatio ** 4;
    const eighth = fourth ** 2;
    return {
      resistanceFactor: 1 + (4 * fourth) / 45 - (16 * eighth) / 4725,
      inductanceFactor: 1 - (8 * fourth) / 315 + (32 * eighth) / 31185,
    };
  }
  if (depthRatio > 16) {
    return { resistanceFactor: depthRatio, inductanceFactor: 1.5 / depthRatio };
  }
  const doubled = 2 * depthRatio;
  const denominator = Math.cosh(doubled) - Math.cos(doubled);
  const hyperbolic = Math.sinh(doubled);
  const sine = Math.sin(doubled);
  return {
    resistanceFactor: (depthRatio * (hyperbolic + sine)) / denominator,
    inductanceFactor: (1.5 * (hyperbolic - sine)) / (depthRatio * denominator),
  };
}

/** Local conductor diffusion without external field or return-path coupling. */
export function copperBranchImpedance(
  dcResistance: number,
  dcInductanceNh: number,
  diffusionDepthMm: number,
  frequencyHz: number,
) {
  if (frequencyHz === 0) {
    return { resistance: dcResistance, selfPartialInductanceNh: dcInductanceNh };
  }

  const depthM = diffusionDepthMm * 1e-3;
  const depthRatio =
    depthM *
    Math.sqrt((Math.PI * vacuumPermeability) / copperResistivityOhmM) *
    Math.sqrt(frequencyHz);
  const { resistanceFactor, inductanceFactor } = slabFactors(depthRatio);
  const slabInternalNh =
    (dcResistance * vacuumPermeability * depthM ** 2 * 1e9) / (3 * copperResistivityOhmM);
  // A long-slab internal term can exceed the finite-segment Neumann estimate on
  // short branches. Bound it smoothly below the segment's total DC self term.
  const smaller = Math.min(slabInternalNh, dcInductanceNh);
  const larger = Math.max(slabInternalNh, dcInductanceNh);
  const internalNh = smaller / (1 + smaller / larger);
  return {
    resistance: dcResistance * resistanceFactor,
    selfPartialInductanceNh: dcInductanceNh - internalNh * (1 - inductanceFactor),
  };
}
