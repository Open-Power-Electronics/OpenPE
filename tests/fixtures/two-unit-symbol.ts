import { createPart, emptyCircuit, uid } from '../../lib/circuit';
import { children, quote, val } from '../../lib/kicad/sexpr';

/** Two selectable units with the same physical reference and library definition. */
export function twoUnitSymbol() {
  const board = emptyCircuit();
  board.title = 'Board';
  const a = { ...createPart(board, 'R', 25.4, 25.4), ref: 'U1' };
  const b = { ...a, id: uid(), unit: 2, x: 50.8 };
  const library = board.libraries[a.libId];
  const extra = structuredClone(children(library, 'symbol').find((s) => /_1_1$/.test(val(s)))!);
  extra[1] = quote(val(extra).replace(/_1_1$/, '_2_1'));
  library.push(extra);
  board.parts.push(a, b);
  return { board, a, b };
}
