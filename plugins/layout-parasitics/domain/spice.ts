import type { ParasiticsMeasurement } from './measurement';

export const copperSpiceComment = (text: string) =>
  text.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, ' ');

export function terminalRouteSpice(
  { netName, frequencyHz, shortestResistanceOhm, routeSelfInductanceNh }: ParasiticsMeasurement,
  start: string,
  end: string,
): string {
  const name = 'openpe_copper_route';
  const lines = [`* OpenPE copper R/L for shortest route on net ${copperSpiceComment(netName)}`];
  if (frequencyHz > 0) lines.push(`* R/L values evaluated at ${frequencyHz} Hz`);
  lines.push(
    '',
    `.subckt ${name} p1 p2`,
    `* p1 = ${copperSpiceComment(start)}`,
    `* p2 = ${copperSpiceComment(end)}`,
    `R1 p1 rl1 ${shortestResistanceOhm}`,
    `L1 rl1 p2 ${routeSelfInductanceNh * 1e-9}`,
    `.ends ${name}`,
  );
  return lines.join('\n') + '\n';
}
