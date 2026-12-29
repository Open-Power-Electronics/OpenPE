export const MODEL_RENDER_MAX_DIMENSION = 2560;
export const MODEL_RENDER_MAX_PIXELS = 2560 * 1440;
export const modelRenderExposure = 0.87;

/** Edge-aware reconstruction by sample count and filter pass. */
const strides = [1, 2, 7, 3];
const colour = [0.18, 0.11, 0.08, 0.05];
const optical = [0.14, 0.075, 0.05, 0.035];

export function modelRenderFilter(samples: number, pass: number) {
  const noise = Math.min(3, Math.sqrt(64 / Math.max(1, samples)));
  // Give isolated highlights extra room on the dense pass only. Fade the
  // extra width from 64 to 256 samples and keep optical colours separate.
  const extra = pass === 0 ? Math.min(0.5, Math.max(0, noise - 0.5)) : 0;
  // Sparse taps see the already smoothed image. Tighten their colour window
  // to preserve fine shadows, but keep subtle gradients contributing until
  // the noise curve itself drops below the reduced window.
  const scale = pass === 0 ? noise : Math.min(noise, 0.4 * Math.max(1, noise));
  return {
    stride: strides[pass],
    colorSigma: colour[pass] * (1 + extra) * scale,
    opticalSigma: optical[pass] * scale,
    refinement: Math.min(1, Math.max(0, samples / 80)),
  };
}
