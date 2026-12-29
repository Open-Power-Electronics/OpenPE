import type { Part } from '../../../lib/circuit';
import { child, children, val, type SExpr } from '../../../lib/kicad/sexpr';
import { partFields, unitPins } from '../../../lib/library/catalog';
import { effectiveSimulationModelFields } from '../../../lib/simulation/model-source';
import reviewed from '../resources/reviewed-libraries.json';

export type ReviewedComponent = (typeof reviewed)[number];

// Authorize only compiler-owned entry points and electrical terminal order.
// The host independently verifies the full library before preparing ngspice.
export function reviewedComponent(part: Part, library: SExpr): ReviewedComponent | undefined {
  const fields = effectiveSimulationModelFields(part, partFields(part), {});
  const entry = reviewed.find(
    (item) => item.file === fields['Sim.Library'] && item.name === fields['Sim.Name'],
  );
  if (!entry) return;
  const expected: Record<string, string> = {
    'Sim.Library': entry.file,
    'Sim.Name': entry.name,
    'Sim.Device': entry.device,
    'Sim.Pins': entry.pins
      .map((pin, i) => `${pin}=${entry.device === 'SUBCKT' ? i + 1 : entry.terminals[i]}`)
      .join(' '),
  };
  if (part.libId !== entry.symbol || (part.unit || 1) !== 1)
    throw new Error(`${part.ref}: ${entry.name} requires ${entry.symbol}.`);
  if (
    !library ||
    Object.keys(expected).some((key) => fields[key] !== expected[key]) ||
    Object.keys(fields).some(
      (key) => /^spice|^sim[._]/i.test(key) && !Object.hasOwn(expected, key),
    ) ||
    children(library, 'property').some((property) => /^spice|^sim[._]/i.test(val(property))) ||
    [
      'OpenPE.InitialCurrent',
      'OpenPE.InitialVoltage',
      'OpenPE.SeriesResistance',
      'OpenPE.Coupling',
    ].some((key) => fields[key] !== undefined)
  )
    throw new Error(`${part.ref}: restore the reviewed ${entry.name} model fields and pins.`);
  return entry;
}

export const amplifierSymbol = 'Amplifier_Operational:MCP6001-OT';

export function checkAmplifierPins(library: SExpr) {
  const expected = new Map([
    ['1', ['output', '']],
    ['2', ['power_in', 'V-']],
    ['3', ['input', '+']],
    ['4', ['input', '-']],
    ['5', ['power_in', 'V+']],
  ]);
  for (const pin of unitPins(library, 1)) {
    const number = val(child(pin, 'number'));
    const match = expected.get(number);
    if (!match || pin[1] !== match[0] || val(child(pin, 'name')) !== match[1]) return false;
    expected.delete(number);
  }
  return !expected.size;
}
