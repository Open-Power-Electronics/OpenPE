export type PackedRecoverySource = { bytes: number; matches: (text: string) => boolean };

// The renderer retains plain text only. The service build can also keep
// a lossless compressed copy when plain text would evict another source.
export function retainRecoverySource(
  source: string,
  maximum: number,
): string | PackedRecoverySource | undefined {
  return source.length * 2 <= maximum ? source : undefined;
}
