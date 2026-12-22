/** Parse engineering notation ourselves: SPICE's M means milli, whereas our UI uses SI M. */
export function passiveValue(text: string, kind: 'R' | 'C' | 'L'): number {
  const primary = text.split('/')[0].trim();
  const unit = kind === 'R' ? '(?:Ω|ohms?)?' : kind === 'C' ? 'F?' : 'H?';
  const match = primary.match(
    new RegExp(
      `^([+]?(?:\\d+\\.?\\d*|\\.\\d+)(?:[eE][+-]?\\d+)?)\\s*(meg|[fpnuµμmkKMG])?\\s*${unit}$`,
    ),
  );
  if (!match)
    throw new Error(
      `Unsupported ${kind} value "${text}". Use a value such as 10k, 47uF or 22uH; a rating may follow /. `,
    );
  const scales: Record<string, number> = {
    f: 1e-15,
    p: 1e-12,
    n: 1e-9,
    u: 1e-6,
    µ: 1e-6,
    μ: 1e-6,
    m: 1e-3,
    k: 1e3,
    K: 1e3,
    M: 1e6,
    meg: 1e6,
    G: 1e9,
  };
  const value = Number(match[1]) * (scales[match[2]] ?? 1);
  if (!Number.isFinite(value) || value < 1e-15 || value > 1e12)
    throw new Error(`Value "${text}" must be positive and between 1e-15 and 1e12.`);
  return value;
}
