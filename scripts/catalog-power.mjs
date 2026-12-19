// Use the same power value for catalog filters and the assembled component.
// The denominator of 3/4 W is never a 4 W rating. Distinguish no value
// (undefined) from invalid or conflicting numbers (null).
export function catalogPowerWatts(text) {
  if (/\d\s*[\u00bc-\u00be\u2150-\u215e]\s*W/.test(text)) return null;
  const units = { '': 1, n: 1e-9, u: 1e-6, µ: 1e-6, μ: 1e-6, m: 1e-3, k: 1e3, K: 1e3, M: 1e6 };
  const watts =
    /(?<![A-Za-z0-9.])(\d+(?:\.\d+)?)(?:\s*\/\s*(\d+))?\s*([nuµμmkKM]?)(?:W|[Ww]atts?)(?![A-Za-z])/g;
  let result;
  for (const m of text.normalize('NFKC').replaceAll('⁄', '/').matchAll(watts)) {
    const value = (Number(m[1]) / Number(m[2] ?? 1)) * units[m[3]];
    if (!Number.isFinite(value) || value <= 0) return null;
    if (result !== undefined && Math.abs(value - result) > Number.EPSILON * Math.max(value, result))
      return null;
    result = value;
  }
  return result;
}
