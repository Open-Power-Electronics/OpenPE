import { child, children, quote, val, type SExpr } from '../../../lib/kicad/sexpr';
import {
  emptyCircuit,
  materializedCircuitTree,
  libraries,
  type Circuit,
  type Point,
} from '../../../lib/circuit';
import { createLibraryPart } from '../../../lib/library/catalog';

export function addLabeledPowerFlag(
  circuit: Circuit,
  rail: string,
  position: Point,
  stable: (key: string) => string,
) {
  const libId = 'power:PWR_FLAG';
  const library = (circuit.libraries[libId] ??= structuredClone(libraries[libId]));
  const flag = createLibraryPart(circuit, library, position.x, position.y);
  flag.id = stable(`power-flag:${rail}`);
  circuit.parts.push(flag);
  circuit.labels.push({ ...position, id: stable(`power-flag:${rail}:label`), text: rail });
  return flag;
}

export function addSheetPowerFlags(
  stable: (name: string) => string,
  n: SExpr,
  instance: string,
  rails: [string, number, number, string?][],
) {
  const circuit = emptyCircuit();
  circuit.id = instance;
  for (const [rail, x, y, reference] of rails) {
    const flag = addLabeledPowerFlag(circuit, rail, { x, y }, stable);
    flag.ref =
      reference ??
      '#FLG0' +
        (rail === 'L' || rail === 'VCC' ? '101' : rail === 'N' || rail === 'GND' ? '102' : '103');
  }
  const tree = materializedCircuitTree(circuit);
  const library = child(n, 'lib_symbols')!;
  for (const definition of children(child(tree, 'lib_symbols')!, 'symbol')) {
    if (!children(library, 'symbol').some((t) => val(t) === val(definition)))
      library.push(definition);
  }
  for (const flag of children(tree, 'symbol')) {
    const position = child(flag, 'at')!;
    child(
      children(flag, 'property').find((p) => val(p) === 'Value')!,
      'at',
    )![2] = String(+(Number(position[2]) - 4.445).toFixed(3));
  }
  for (const label of children(tree, 'label')) {
    if (val(label) === 'driver') continue;
    const position = child(label, 'at')!;
    const end = position.slice(1, 3);
    position[1] = String(+(Number(position[1]) - 5.08).toFixed(2));
    n.push(label, [
      'wire',
      ['pts', ['xy', ...position.slice(1, 3)], ['xy', ...end]],
      ['stroke', ['width', '0'], ['type', 'default']],
      ['uuid', quote(stable('flag-wire:' + val(label)))],
    ]);
  }
  n.push(...children(tree, 'symbol'));
}
