export const MODEL_RENDER_MAX_DIMENSION = 2560;
export const MODEL_RENDER_MAX_PIXELS = 2560 * 1440;
export const modelRenderExposure = 0.87;

/** Edge-aware reconstruction by sample count and filter pass. */
const strides = [1, 2, 7, 3];
const colour = [0.18, 0.11, 0.08, 0.05];
const optical = [0.14, 0.075, 0.05, 0.035];

export function modelRenderFilter(samples: number, pass: number) {
  const scale = Math.min(3, Math.sqrt(64 / Math.max(1, samples)));
  return {
    stride: strides[pass],
    colorSigma: colour[pass] * scale,
    opticalSigma: optical[pass] * scale,
    refinement: Math.min(1, Math.max(0, (samples - 8) / 56)),
  };
}
