import assert from 'node:assert/strict';
import {
  emptyCircuit,
  libraries,
  materializedCircuitTree,
  pinPositions,
} from '../../../lib/circuit';
import { createLibraryPart, unitGraphics } from '../../../lib/library/catalog';
import { child, children, copySExpr, num, quote, type SExpr, val } from '../../../lib/kicad/sexpr';
import { nativeIdentity } from '../../../lib/kicad/project-identity';
import { field, uuid } from '../shared/kicad';
import {
  coord,
  featuredId,
  section,
  identity,
  mm,
  newPage,
  point,
  setPageGeometry,
  signal,
  textAt,
  vertices,
  wire,
  type Page,
} from './drawings';

const pfc = 'boost-pfc',
  battery = 'battery-balancer';
type PartSpec = [reference: string, value: string];
type Branch = { positive: string; negative: string; label: string; parts: PartSpec[] };
type Bench = { input: string; branches: Branch[] };
const arm = (label: string, positive: string, negative: string, ...parts: PartSpec[]): Branch => ({
  positive,
  negative,
  label,
  parts,
});
const tap = (i: number) => 'STACK_' + String(i).padStart(2, '0');
const step = (td: string, y2: string, tw: string) =>
  'y1=0 y2=' + y2 + ' td=' + td + ' tr=5u tf=5u tw=' + tw + ' per=25m';

const benches: Record<string, Bench> = {
  'synchronous-buck': {
    input: '24 V DC   /   12 V output   /   Reduced load for the input fuse',
    branches: [
      arm('Input at J1', 'SUPPLY', 'GND', ['V1', 'dc=24'], ['R901', '0.06']),
      arm('Load at J2', 'LOAD', 'GND', ['R902', '15']),
      arm('Load step', 'LOAD', 'GND', ['I1', step('2m', '0.2', '500u')]),
    ],
  },
  'active-clamp-forward': {
    input: '48 V DC   /   Floating secondary   /   Synchronous rectification',
    branches: [
      arm('Input at J1', 'SUPPLY', 'GND', ['V1', 'dc=48'], ['R901', '0.08']),
      arm('Load at J2', 'LOAD', 'GNDA', ['R902', '2.5']),
      arm('Load step', 'LOAD', 'GNDA', ['I1', step('2m', '0.5', '500u')]),
    ],
  },
  'synchronous-sepic': {
    input: '9 V DC   /   Coupled windings   /   Adjustable output',
    branches: [
      arm('Input at J1', 'SUPPLY', 'GND', ['V1', 'dc=9'], ['R901', '0.04']),
      arm('Load at J2', 'LOAD', 'GND', ['R902', '12']),
      arm('Load step', 'LOAD', 'GND', ['I1', step('4m', '0.25', '500u')]),
    ],
  },
  [pfc]: {
    input: 'HIGH VOLTAGE   /   Unpowered study only   /   Non-isolated   /   220 V RMS, 50 Hz',
    branches: [
      arm('AC line at J1', 'L', 'N', ['V1', 'dc=0 ampl=311 f=50'], ['R901', '0.5']),
      arm('DC load at J10', 'DC_380V', 'GND_380V', ['R902', '1.5k']),
      arm('Load step', 'DC_380V', 'GND_380V', ['I1', step('10m', '0.05', '5m')]),
    ],
  },
  'usb-c-buck-boost': {
    input: '15 V USB PD contract    /    12 Ω output load',
    branches: [
      arm('PD source at J1', 'VBUS', 'GND', ['V1', 'dc=15'], ['R901', '0.06']),
      arm('Output at J2', 'OUT_P', 'GND', ['R902', '12']),
      arm('Load step', 'OUT_P', 'GND', ['I1', step('900u', '0.5', '500u')]),
    ],
  },
  'bldc-inverter': {
    input: '24 V DC   /   200 Hz   /   Floating star',
    branches: [
      arm('DC link at J1', 'VM', 'GND', ['V1', 'dc=24'], ['R901', '0.05']),
      ...['U', 'V', 'W'].map((phase, i) =>
        arm(
          'Phase ' + phase + ' at J3',
          'PHASE_' + phase,
          'STAR',
          ['R90' + (i + 2), '1.2'],
          ['L90' + (i + 1), '550u'],
          ['V' + (i + 2), 'dc=0 ampl=3 f=200 phase=' + [0, 240, 120][i]],
        ),
      ),
    ],
  },
  [battery]: {
    input: '16 series cells    /    35 mΩ per cell    /    8.8 V auxiliary supply',
    branches: Array.from({ length: 16 }, (_, i) =>
      arm(
        'Cell ' + (i + 1),
        tap(i + 1),
        tap(i),
        [
          'V' + (i + 1),
          'dc=' +
            [
              3.63, 3.64, 3.65, 3.66, 3.68, 3.65, 3.64, 3.83, 3.68, 3.65, 3.63, 3.66, 3.64, 3.72,
              3.65, 3.62,
            ][i],
        ],
        ['R' + (901 + i), '35m'],
      ),
    ),
  },
  'llc-converter': {
    input:
      'HIGH VOLTAGE   /   Unpowered study only   /   Capacitor warning in docs/upstream/UPSTREAM-BUILD-NOTES.md   /   500 V DC to 24 V   /   4.8 Ω',
    branches: [
      arm('HV input at J1', '+HV_in', '-HV_in', ['V1', 'dc=500'], ['R901', '0.3']),
      arm('Load at J5', 'LOAD_24V', 'GND', ['R902', '4.8']),
      arm('Load step', 'LOAD_24V', 'GND', ['I1', step('400u', '1', '200u')]),
    ],
  },
};

function fixture(
  bench: SExpr,
  path: string,
  stem: string,
  origin: number,
  top: number,
  space: number,
) {
  const spec = benches[stem];
  const circuit = emptyCircuit();
  const projectId = featuredId(stem);
  const stable = (id: string) => nativeIdentity(projectId + ':bench:' + id);
  circuit.id = uuid(bench);
  const count = spec.branches.length === 16 ? 4 : spec.branches.length;
  const pitch = stem === battery ? 43.18 : stem === 'bldc-inverter' ? 63.5 : 50.8;
  for (const [index, branch] of spec.branches.entries()) {
    const key = 'branch:' + index;
    const left = origin + (index % count) * space,
      y = top + Math.floor(index / count) * pitch;
    // Reserve room to the right for the phase and load-step parameters.
    const inset = stem === 'bldc-inverter' ? 8.89 : 12.7;
    const x = left + 1.27 * Math.round((space / 2 - inset) / 1.27);
    const mid = y + pitch / 2;
    if (stem !== battery)
      bench.push(textAt(stable(key), branch.label, x, y - 1.27, 1.5, false, ''));
    let previous = 0;
    const sourceY = mid - 4.445 - 6.35 * (branch.parts.length - 1);
    const connect = (name: string, py: number) => {
      const kind = name === 'STAR' ? 'label' : 'global_label';
      const tap = stable(key + ':' + name);
      const end = kind === 'label' ? x + 5.08 : x;
      if (end !== x) bench.push(wire(tap + ':lead', x, py, end, py));
      bench.push(signal(tap, kind, name, end, py, 1));
    };
    for (const [j, [name, value]] of branch.parts.entries()) {
      const cy = sourceY + j * 12.7;
      const kind = name[0],
        source = kind === 'V' || kind === 'I';
      const type = kind === 'I' ? 'PULSE' : value.includes('ampl=') ? 'SIN' : 'DC';
      const id = source
        ? kind === 'V'
          ? 'Simulation_SPICE:VDC'
          : 'Simulation_SPICE:IPULSE'
        : 'Device:' + kind;
      const lib = libraries[id];
      assert.ok(lib, id);
      circuit.libraries[id] = copySExpr(lib);
      const part = createLibraryPart(circuit, lib, x, cy);
      part.id = stable(name);
      part.ref = name;
      part.value = source ? '${SIM.PARAMS}' : value;
      part.excludeFromSimulation = false;
      part.fields = {
        Footprint: '',
        Description: branch.label,
        ...(source
          ? { 'Sim.Device': kind, 'Sim.Type': type, 'Sim.Pins': '1=+ 2=-', 'Sim.Params': value }
          : {}),
      };
      circuit.parts.push(part);
      const points = pinPositions(part, lib);
      const pins = unitGraphics(lib, 1).flatMap((u) => children(u, 'pin'));
      const terminal = (pin: string) =>
        points[pins.findIndex((t) => val(child(t, 'number')) === pin)];
      const a = terminal('1'),
        b = terminal('2');
      assert.ok(
        mm(a.x) === mm(x) && mm(b.x) === mm(x) && b.y > a.y,
        JSON.stringify([name, a, b, x]),
      );
      const start = j === 0 ? a.y - 3.81 : previous;
      bench.push(wire(stable(name + ':input'), x, start, x, a.y));
      if (j === 0) connect(branch.positive, start);
      previous = b.y;
      if (j === branch.parts.length - 1) {
        bench.push(wire(stable(name + ':return'), x, previous, x, previous + 3.81));
        connect(branch.negative, previous + 3.81);
      }
    }
  }
  const added = materializedCircuitTree(circuit);
  const embedded = child(bench, 'lib_symbols')!;
  for (const def of children(child(added, 'lib_symbols')!, 'symbol')) {
    const found = children(embedded, 'symbol').find((item) => val(item) === val(def));
    if (found) assert.deepEqual(def, found, val(def));
    else embedded.push(def);
  }
  for (const item of children(added, 'symbol')) {
    for (const k of ['in_bom', 'on_board']) child(item, k)![1] = 'no';
    const project = child(child(item, 'instances')!, 'project')!;
    project[1] = quote(stem);
    child(project, 'path')![1] = quote(path);
    for (const [k, dy] of [
      ['Reference', -1.27],
      ['Value', 1.524],
    ] as const) {
      const property = field(item, k);
      const [x, y] = point(item);
      const pos = child(property, 'at')!;
      pos[1] = mm(x + 5.08);
      pos[2] = mm(y + dy);
      const effects = child(property, 'effects')!;
      const justify = child(effects, 'justify');
      if (justify) effects.splice(effects.indexOf(justify), 1);
      if (k === 'Value' && val(field(item, 'Reference'), 2) === 'I1') {
        // The expanded waveform string is wider than a component field.
        // Centre it below both pins, fully inside the testbench frame.
        pos[1] = mm(x + 12.7);
        pos[2] = mm(y + 15.24);
      } else effects.push(['justify', 'left']);
    }
    bench.push(item);
  }
}

// The cell sources connect on the connector side of all seventeen fuses.
// The small offsets keep each net name between adjacent harness lines.
function harnessTaps(sheet: SExpr) {
  for (let i = 0; i < 17; i++) {
    const fuse = children(sheet, 'symbol').find(
      (s) => val(field(s, 'Reference'), 2) === 'F' + (401 + i),
    )!;
    const [fx, y] = point(fuse);
    const x = +mm(fx - 15.24);
    const input = +mm(fx - 3.81);
    const lead = children(sheet, 'wire').find((t) => {
      const [[a, b], [c, d]] = vertices(t).map(coord);
      return a < x && b === y && c === input && d === y;
    })!;
    assert.ok(lead, tap(16 - i));
    const key = uuid(lead);
    vertices(lead)[1][1] = mm(x);
    const label = signal(key, 'global_label', tap(16 - i), x, y - 2.54, 0);
    child(child(child(label, 'effects')!, 'font')!, 'size')!.splice(1, 2, '1', '1');
    sheet.push(
      wire(key + ':fuse', x, y, input, y),
      wire(key + ':tap', x, y, x, y - 2.54),
      [
        'junction',
        ['at', mm(x), mm(y)],
        ['diameter', '0'],
        ['color', '0', '0', '0', '0'],
        identity(key + ':connection'),
      ],
      label,
    );
  }
}
export function outputTap(sheet: SExpr) {
  const tap = children(sheet, 'wire').find((t) =>
    vertices(t).some((p) => num(p) === 411.48 && num(p, 2) === 80.69),
  )!;
  const id = uuid(tap) + ':load';
  sheet.push(
    wire(id + ':tap', 411.48, 80.69, 419.1, 80.69),
    [
      'junction',
      ['at', '411.48', '80.69'],
      ['diameter', '0'],
      ['color', '0', '0', '0', '0'],
      identity(id + ':connection'),
    ],
    signal(id, 'global_label', 'LOAD_24V', 419.1, 80.69, 1),
  );
}

// The sources share one dashed bench like the flyback. Frame coordinates
// use the same 50 mil grid as the hardware placement plans.
export function inlineBench(
  root: SExpr,
  stem: string,
  left: number,
  top: number,
  right: number,
  bottom: number,
) {
  const key = featuredId(stem) + ':transient';
  const spec = benches[stem];
  const space = 1.27 * Math.floor((right - left - 6) / spec.branches.length);
  root.push(
    ...section(
      key,
      'SIMULATION TESTBENCH (virtual)',
      left * 1.27,
      top * 1.27,
      right * 1.27,
      bottom * 1.27,
    ),
    textAt(key + ':input', spec.input, (right - 2) * 1.27, (top + 3) * 1.27, 1.5, false, 'right'),
  );
  fixture(root, '/' + uuid(root), stem, (left + 3) * 1.27, (top + 9) * 1.27, space);
}

export function stackBench(root: SExpr, pages: Page[]) {
  harnessTaps(pages[0].drawing);
  const page = newPage(root, battery, pages.length + 2, 'Testbench', 'testbench.kicad_sch', [
    [],
    [],
  ]);
  const key = uuid(page.block);
  page.drawing.push(
    ...section(key, 'SIMULATION TESTBENCH (virtual)', 12.7, 12.7, 190.5, 194.31),
    textAt(key + ':input', benches[battery].input, 187.96, 16.51, 1.5, false, 'right'),
  );
  fixture(page.drawing, '/' + uuid(root) + '/' + key, battery, 12.7, 24.13, 44.45);
  pages.push(page);
  setPageGeometry(page, 252.73, 76.2, 53.34, 26.67);
  root.push(
    ...section(key, '2. CELL STACK (virtual)', 197 * 1.27, 50 * 1.27, 245 * 1.27, 86 * 1.27),
    page.block,
  );
}

export function benchNetNames(stem: string): Record<string, string> {
  if (stem === 'llc-converter') return { 'Net-(J5-Pin_1)': 'LOAD_24V' };
  if (stem !== battery) return {};
  return Object.fromEntries(
    [1, 11, 2, 12, 3, 13, 4, 14, 5, 15, 6, 16, 7, 17, 8, 18, 9].map((pin, i) => [
      'Net-(J401-Pin_' + pin + ')',
      tap(i),
    ]),
  );
}
