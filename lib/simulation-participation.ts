import { pinPositions, type Circuit, type Part } from './circuit';
import { child, children, val, type SExpr } from './sexpr';
import { unitGraphics } from './library';
import { onWire } from './wiring';

/** Defaults apply only to new placements; existing documents retain their flags. */
export function defaultSimulationParticipation(library: SExpr): boolean {
  const namespace = val(library).split(':')[0];
  return !/^Connector(?:_|$)/.test(namespace) && val(child(library, 'exclude_from_sim')) !== 'yes';
}

export function participatesInSimulation(part: Part): boolean {
  return part.excludeFromSimulation === undefined
    ? val(child(part.raw ?? [], 'exclude_from_sim')) !== 'yes'
    : !part.excludeFromSimulation;
}

export function simulationParts(circuit: Circuit): Part[] {
  return circuit.parts.filter(participatesInSimulation);
}

type TerminalUse = (part: Part, index: number) => boolean | 'optional';

/** Unused connector pins and explicitly documented floating model terminals may have markers. */
export function simulationNoConnectIssue(circuit: Circuit, terminalUsed?: TerminalUse): string {
  if (!circuit.noConnects?.length) return '';
  const at = (a: { x: number; y: number }, b: { x: number; y: number }) =>
    Math.abs(a.x - b.x) < 0.0001 && Math.abs(a.y - b.y) < 0.0001;
  const pins = circuit.parts.flatMap((part) =>
    pinPositions(part, circuit.libraries[part.libId]).map((point, index) => ({
      ...point,
      part,
      index,
      use: participatesInSimulation(part) && (terminalUsed?.(part, index) ?? true),
    })),
  );
  for (const marker of circuit.noConnects) {
    const terminals = pins.filter((pin) => at(pin, marker));
    if (
      !terminals.length ||
      terminals.some((pin) => pin.use === true) ||
      circuit.wires.some((wire) => onWire(marker, wire)) ||
      (terminals.some((pin) => pin.use === 'optional') &&
        (terminals.length !== 1 ||
          circuit.labels.some((label) => at(label, marker)) ||
          circuit.junctions.some((junction) => at(junction, marker))))
    ) {
      const refs = terminals.map(({ part, index }) => {
        const pin = unitGraphics(circuit.libraries[part.libId], part.unit || 1).flatMap((group) =>
          children(group, 'pin'),
        )[index];
        return pin ? part.ref + '.' + val(child(pin, 'number')) : part.ref;
      });
      const where = refs.length
        ? refs.join(', ')
        : 'unattached position ' + marker.x + ', ' + marker.y;
      return (
        'Unsupported no-connect marker at ' +
        where +
        '. The marker must be on an isolated terminal that the simulation permits to float.'
      );
    }
  }
  return '';
}

export function hasSimulationNoConnects(circuit: Circuit, terminalUsed?: TerminalUse): boolean {
  return Boolean(simulationNoConnectIssue(circuit, terminalUsed));
}
