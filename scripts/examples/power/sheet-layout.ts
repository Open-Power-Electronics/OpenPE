import assert from 'node:assert/strict';
import { child, children, quote, type SExpr, val } from '../../../lib/kicad/sexpr';
import { ref, uuid } from '../shared/kicad';
import {
  bounds,
  featuredId,
  mm,
  moveElement,
  nodes,
  point,
  section,
  textAt,
  type Page,
} from './drawings';

// Reading order is independent of the order of KiCad objects in the file.
const guides: Record<string, [string, string]> = {
  'emc-flyback': ['UC3845B', 'J1 / J2    >    EMI filter    >    Q1 + T1    >    J3 / J4'],
  'boost-pfc': ['STM32F103', 'J1    >    Rectifier    >    L1 + Q3 + D15    >    J10'],
  'usb-c-buck-boost': ['LM5176', 'J1    >    USB PD    >    Four-switch bridge    >    J2'],
  'bldc-inverter': ['STM32G431', 'J1    >    DC bus    >    U / V / W bridges    >    J3'],
  'battery-balancer': [
    'BQ79616-Q1',
    'Cell inputs    >    Balancing    >    BQ79616    >    Isolated link',
  ],
  'llc-converter': ['UCC25600', 'J1    >    Precharge    >    Resonant tank    >    T1    >    J5'],
  'synchronous-buck': ['LM5116', 'J1    >    F1    >    Q1 + Q3    >    L1    >    J2'],
  'active-clamp-forward': [
    'ADP1074',
    'J1    >    Active clamp    >    T1    >    Rectifiers    >    L2    >    J2',
  ],
  'synchronous-sepic': [
    'LT8710',
    'J1    >    F1    >    L1 + Q1    >    C1 / C7 / C8    >    Q2    >    J2',
  ],
};

function converters(root: SExpr, stem: string) {
  const id = featuredId(stem);
  const [stage] = children(root, 'rectangle');
  assert.equal(val(child(stage, 'start'), 2), '80.01');
  // The virtual source and loads keep their common rail levels. Close the
  // unused gap below them, moving the entire physical circuit on its grid.
  const physical = nodes(root).filter((n) => bounds(['_', n])[1] >= 80);
  const title = (x: number, y: number, text: string) =>
    physical.push(textAt(id + text, text, x, y, 1.8, true));
  if (stem === 'synchronous-buck') {
    // The isolated COMP island fits below the output bank, beside FB.
    for (const n of physical)
      if (n !== stage && bounds(['_', n])[1] > 210) moveElement(n, 187.96, -36.83);
    child(stage, 'end')![2] = '222.25';
    const headings: Record<string, [string, number, number]> = {
      'INPUT CAP AND PROTECTION': ['1. INPUT PROTECTION', 29.21, 100.33],
      'UVLO NETWORK': ['2. UNDERVOLTAGE LOCKOUT', 29.21, 140.97],
      'OUTPUT CAP': ['4. OUTPUT FILTER', 215.9, 140.97],
      'COMP NETWORK': ['5. LOOP COMPENSATION', 215.9, 185.42],
    };
    for (const n of children(root, 'text')) {
      if (!Object.hasOwn(headings, val(n))) continue;
      const [label, x, y] = headings[val(n)];
      n[1] = quote(label);
      child(n, 'at')!.splice(1, 2, mm(x), mm(y));
      const font = child(child(n, 'effects')!, 'font')!;
      child(font, 'size')!.splice(1, 2, '1.8', '1.8');
      if (!child(font, 'bold')) font.push(['bold', 'yes']);
    }
    title(130.81, 100.33, '3. HALF BRIDGE + CURRENT SENSE');
  } else if (stem === 'synchronous-sepic') {
    // Keep each hole and its explicit no-connect together in a 2 by 2 block.
    for (const n of physical) {
      if (n[0] !== 'no_connect' && !(n[0] === 'symbol' && /^H[1-4]$/.test(ref(n)))) continue;
      const [x, y] = point(n);
      if (x !== 240.03) continue;
      const i = Math.round((y - (n[0] === 'symbol' ? 194.31 : 196.85)) / 8.89);
      assert.ok(i >= 0 && i < 4);
      moveElement(n, i % 2 ? 15.24 : -15.24, Math.floor(i / 2) * 15.24 - i * 8.89);
    }
    physical.push(...section(id + ':holes', 'M3 MOUNTING', 210.82, 176.53, 276.86, 224.79));
    title(20.32, 90.17, '1. INPUT PROTECTION');
    title(118.11, 90.17, '2. COUPLED INDUCTOR');
    title(194.31, 90.17, '3. OUTPUT FILTER');
    title(20.32, 153.67, '4. CONTROL + TRIM');
  } else {
    title(143.51, 91.44, '1. ISOLATED POWER TRANSFER');
    title(219.71, 91.44, '2. RECTIFICATION + FILTER');
    // Keep the index in the empty lower right, away from the isolation IC.
    physical.push(...section(id + ':loops', 'CONTROL LOOPS', 262.89, 163.83, 350.52, 215.9));
    for (const [i, [name, refs]] of [
      ['Primary clamp', 'Q2   Q3   C10'],
      ['Controller', 'U1   ADP1074'],
      ['Rectifiers', 'Q1   Q4'],
      ['Feedback', 'R17   R18'],
    ].entries()) {
      const y = 179.07 + 8.89 * i;
      physical.push(
        textAt(id + name, name, 267.97, y, 1.8),
        textAt(id + refs, refs, 345.44, y, 1.8, true, 'right'),
      );
    }
  }
  for (const item of physical) {
    if (!root.includes(item)) root.push(item);
    moveElement(item, 0, -11.43);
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
  if (['synchronous-buck', 'synchronous-sepic', 'active-clamp-forward'].includes(stem))
    converters(root, stem);
  const [device, path] = guides[stem];
  const heading = title.toUpperCase() + '   /   ' + device;
  for (const [i, page] of [{ drawing: root, title }, ...pages].entries()) {
    const s = page.drawing;
    // Shift complete sheets on the wiring grid, keeping every port attached.
    const [x0, y0, x1] = bounds(s);
    const left = 12.7,
      top = 12.7;
    const dx = left - x0,
      dy = top - y0;
    assert.equal(mm(dx / 1.27), String(Math.round(dx / 1.27)));
    assert.equal(mm(dy / 1.27), String(Math.round(dy / 1.27)));
    if (dx || dy) for (const item of nodes(s)) moveElement(item, dx, dy);
    const right = x1 + dx;
    const y = top - 6.35;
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
