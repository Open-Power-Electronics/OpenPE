import assert from 'node:assert/strict';
import { child, children, quote, type SExpr, val } from '../../../lib/kicad/sexpr';
import { ref, uuid } from '../shared/kicad';
import { bounds, mm, moveElement, nodes, point, section, textAt, type Page } from './drawings';

// Reading order is independent of the order of KiCad objects in the file.
const guides: Record<string, [string, string]> = {
  'emc-flyback': [
    'UC3845B   /   ISOLATED DC-DC',
    'J1 / J2    >    EMI filter    >    Q1 + T1    >    J3 / J4',
  ],
  'pfc-boost-stm32': [
    'STM32F103   /   BOOST + SENSING',
    'J1    >    Rectifier    >    L1 + Q3 + D15    >    J10',
  ],
  'usb-c-buck-boost': [
    'LM5176   /   POWER + CONTROL',
    'J1    >    USB PD    >    Four-switch bridge    >    J2',
  ],
  'bldc-inverter': [
    'STM32G431   /   THREE-PHASE DRIVE',
    'J1    >    DC bus    >    U / V / W bridges    >    J3',
  ],
  'battery-balancer': [
    'BQ79616   /   16-CELL STACK',
    'Cell inputs    >    Balancing    >    BQ79616    >    Isolated link',
  ],
  'llc-converter': [
    'LLC   /   ISOLATED POWER + BIAS',
    'J1    >    Precharge    >    Resonant tank    >    T1    >    J5',
  ],
  'lm5116-buck': [
    'LM5116   /   BUCK REGULATOR',
    'J1    >    F1    >    Q1 + Q3    >    L1    >    J2',
  ],
  'adp1074-forward': [
    'ADP1074   /   ISOLATED DC-DC',
    'J1    >    Active clamp    >    T1    >    Rectifiers    >    L2    >    J2',
  ],
  'lt8710-sepic': [
    'LT8710   /   COUPLED SEPIC',
    'J1    >    F1    >    L1 + Q1    >    C1 / C7 / C8    >    Q2    >    J2',
  ],
};

function converters(root: SExpr, stem: string) {
  const [stage, bench] = children(root, 'rectangle');
  assert.equal(val(child(stage, 'start'), 2), '80.01');
  // The virtual source and loads keep their common rail levels. Close the
  // unused gap below them, moving the entire physical circuit on its grid.
  child(bench, 'end')![2] = '63.5';
  const physical = nodes(root).filter((n) => bounds(['_', n])[1] >= 80);
  const title = (x: number, y: number, text: string) =>
    physical.push(textAt(stem + text, text, x, y, 1.8, true));
  if (stem === 'lm5116-buck') {
    // The isolated COMP island fits below the output bank, beside FB.
    for (const n of physical)
      if (n !== stage && bounds(['_', n])[1] > 210) moveElement(n, 187.96, -36.83);
    child(stage, 'end')![2] = '222.25';
    const headings: Record<string, string> = {
      'INPUT CAP AND PROTECTION': '1. INPUT PROTECTION',
      'UVLO NETWORK': '2. UNDERVOLTAGE LOCKOUT',
      'OUTPUT CAP': '4. OUTPUT FILTER',
      'COMP NETWORK': '5. LOOP COMPENSATION',
    };
    for (const n of children(root, 'text'))
      if (Object.hasOwn(headings, val(n))) n[1] = quote(headings[val(n)]);
    title(130.81, 100.33, '3. HALF BRIDGE + CURRENT SENSE');
  } else if (stem === 'lt8710-sepic') {
    // Keep each hole and its explicit no-connect together in a 2 by 2 block.
    for (const n of physical) {
      if (n[0] !== 'no_connect' && !(n[0] === 'symbol' && /^H[1-4]$/.test(ref(n)))) continue;
      const [x, y] = point(n);
      if (x !== 240.03) continue;
      const i = Math.round((y - (n[0] === 'symbol' ? 194.31 : 196.85)) / 8.89);
      assert.ok(i >= 0 && i < 4);
      moveElement(n, i % 2 ? 15.24 : -15.24, Math.floor(i / 2) * 15.24 - i * 8.89);
    }
    physical.push(...section(stem + ':holes', 'M3 MOUNTING', 210.82, 176.53, 276.86, 224.79));
    title(20.32, 90.17, '1. INPUT PROTECTION');
    title(118.11, 90.17, '2. COUPLED INDUCTOR');
    title(194.31, 110.49, '3. OUTPUT FILTER');
    title(20.32, 153.67, '4. CONTROL + TRIM');
  } else {
    title(143.51, 91.44, '1. ISOLATED POWER TRANSFER');
    title(219.71, 91.44, '2. RECTIFICATION + FILTER');
    // Keep the index in the empty lower right, away from the isolation IC.
    physical.push(...section(stem + ':loops', 'CONTROL LOOPS', 262.89, 163.83, 350.52, 215.9));
    for (const [i, [name, refs]] of [
      ['Primary clamp', 'Q2   Q3   C10'],
      ['Controller', 'U1   ADP1074'],
      ['Rectifiers', 'Q1   Q4'],
      ['Feedback', 'R17   R18'],
    ].entries()) {
      const y = 179.07 + 8.89 * i;
      physical.push(
        textAt(stem + name, name, 267.97, y, 1.8),
        textAt(stem + refs, refs, 345.44, y, 1.8, true, 'right'),
      );
    }
  }
  for (const item of physical) {
    if (!root.includes(item)) root.push(item);
    moveElement(item, 0, -13.97);
  }
}

// Native notes remain editable. Align the sheet name and signal path with
// the outer drawing edges, outside all symbol, port and wire extents.
export function organizeDrawing(
  stem: string,
  title: string,
  root: SExpr,
  pages: Pick<Page, 'title' | 'drawing'>[] = [],
) {
  assert.ok(Object.hasOwn(guides, stem));
  if (['lm5116-buck', 'lt8710-sepic', 'adp1074-forward'].includes(stem)) converters(root, stem);
  for (const [i, page] of [{ drawing: root, title }, ...pages].entries()) {
    const s = page.drawing;
    const [left, top, right] = bounds(s);
    const y = top - 6.35;
    const [heading, path] = guides[stem];
    const label = pages.length ? String(i + 1).padStart(2, '0') + '   /   ' : '';
    s.push(
      textAt(
        uuid(s) + ':title',
        label + (i ? page.title.toUpperCase() : heading),
        left,
        y,
        2.8,
        true,
      ),
      textAt(uuid(s) + ':path', i ? heading : path, right, y, 1.8, false, 'right'),
    );
    if (stem === 'emc-flyback') {
      for (const t of children(s, 'text')) {
        const match = /^([1-6])\. /.exec(val(t));
        if (!match) continue;
        // Match the other sheets' 2.54 mm left inset and shared baseline.
        const x = [15.24, 15.24, 151.13, 151.13, 247.65, 15.24][+match[1] - 1];
        const at = child(t, 'at')!;
        at.splice(1, 2, mm(x), mm(+at[2] - 0.508));
      }
    }
  }
}
