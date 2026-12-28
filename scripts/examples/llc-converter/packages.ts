import assert from 'node:assert/strict';
import { child, children, type SExpr, val } from '../../../lib/kicad/sexpr';
import { field, ref } from '../shared/kicad';
import { localPackages } from '../shared/local-libraries';
import { llc, llcLibrary } from './sheets';

export function llcPackages(pcb: SExpr, sheets: SExpr[], data: Map<string, string>) {
  localPackages(
    llc,
    llcLibrary,
    (fp) => /^(LOGO[1-7]|NT[12]|TP[1-6]|JP1)$/.test(ref(fp)),
    pcb,
    sheets,
    data,
  );
  const footprints = children(pcb, 'footprint');
  const symbols = sheets.flatMap((s) => children(s, 'symbol'));
  const header = footprints.find((n) => ref(n) === 'J2')!;
  for (const symbol of symbols.filter((n) => ['M1', 'TH1'].includes(ref(n)))) {
    assert.equal(val(child(symbol, 'on_board')), 'no');
    field(symbol, 'Footprint')[2] = header[1];
  }
}
