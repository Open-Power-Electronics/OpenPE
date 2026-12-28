/** Keep only the version token from the CLI's display line. */
export function agentVersion(line?: string) {
  return line?.match(/\bv?(\d+\.\d+\.\d+(?:-[\w.-]+)?(?:\+[\w.-]+)?)\b/i)?.[1];
}
