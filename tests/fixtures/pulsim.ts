// Independent native circuits exercising the same schematic compiler and controller API.
import {
  createPart,
  emptyCircuit,
  pinPositions,
  uid,
  type Kind,
  type Point,
  libraries,
  type Circuit,
} from '../../lib/circuit';
import { child, children, val, copySExpr } from '../../lib/sexpr';
import { unitGraphics, createLibraryPart } from '../../lib/library';
import { createProject, projectFromNativeFiles, projectNativeFiles } from '../../lib/project';
import {
  powerCircuit,
  powerDefaults,
  type PowerConfig,
  type PowerCircuit,
} from '../../plugins/power-simulation/domain/power';
import { switchingStageFixture } from './switching-stage';

import { setProjectComponentTags } from '../../lib/kicad-project';
import { pulsimTag } from '../../lib/component-tags';

export function powerProject(circuit: Circuit, parts = circuit.parts) {
  return setProjectComponentTags(createProject(circuit), [pulsimTag(parts.map((p) => p.id))]);
}

type Device = [Kind, string, string, ...string[]];
export function connectedFixture(title: string, devices: Device[]) {
  const d = emptyCircuit();
  d.title = title;
  const rows: Device[] = [...devices, ['GND', '#PWR1', 'GND', 'GND']];
  rows.forEach(([kind, ref, value, ...net], i) => {
    const x = 40.64 + (i % 4) * 55.88,
      y = 38.1 + Math.floor(i / 4) * 38.1;
    const p = createPart(d, kind, x, y);
    p.ref = ref;
    p.value = value;
    d.parts.push(p);
    const defs = unitGraphics(d.libraries[p.libId], 1).flatMap((s) => children(s, 'pin'));
    pinPositions(p, d.libraries[p.libId]).forEach((point, j) => {
      const num = Number(val(child(defs[j], 'number')));
      const dx = point.x - x,
        dy = point.y - y;
      const end = {
        x: point.x + (Math.abs(dx) > Math.abs(dy) ? Math.sign(dx) * 6.35 : 0),
        y: point.y + (Math.abs(dx) <= Math.abs(dy) ? Math.sign(dy) * 5.08 : 0),
      };
      if (end.x !== point.x || end.y !== point.y) d.wires.push({ id: uid(), a: point, b: end });
      if (!net[num - 1]) throw new Error('Undefined terminal: ' + ref + '.' + num);
      d.labels.push({ id: uid(), text: net[num - 1], ...end });
    });
  });
  return d;
}
// Editable schematic examples on a 100 mil grid. Derive wire endpoints
// from the actual embedded symbols and attach power flags at source returns.
const grid = (x: number, y: number): Point => ({
  x: Number((x * 2.54).toFixed(4)),
  y: Number((y * 2.54).toFixed(4)),
});
function markReturn(circuit: Circuit, x: number, y: number) {
  const pos = grid(x, y);
  const lib = 'power:PWR_FLAG';
  circuit.libraries[lib] = copySExpr(libraries[lib]);
  circuit.parts.push(createLibraryPart(circuit, circuit.libraries[lib], pos.x, pos.y));
  return pos;
}
function drawing(title: string) {
  const circuit = emptyCircuit();
  circuit.title = title;
  function add(kind: Kind, ref: string, value: string, x: number, y: number, rotation = 0) {
    const at = grid(x, y);
    const p = createPart(circuit, kind, at.x, at.y);
    Object.assign(p, { ref, value, rotation });
    if (kind === 'Port') p.excludeFromSimulation = false;
    circuit.parts.push(p);
    const lib = circuit.libraries[p.libId];
    const defs = unitGraphics(lib, 1).flatMap((s) => children(s, 'pin'));
    const pins: Record<number, Point> = {};
    pinPositions(p, lib).forEach((pin, i) => {
      pins[Number(val(child(defs[i], 'number')))] = pin;
    });
    return pins;
  }
  function wire(...path: Point[]) {
    for (let i = 1; i < path.length; i++) {
      const a = path[i - 1],
        b = path[i];
      if (Math.abs(a.x - b.x) > 1e-5 && Math.abs(a.y - b.y) > 1e-5)
        throw new Error('Expected orthogonal wiring.');
      circuit.wires.push({ id: uid(), a, b });
    }
  }
  function junction(x: number, y: number, text?: string) {
    const pos = grid(x, y);
    circuit.junctions.push({ id: uid(), ...pos });
    if (text) circuit.labels.push({ id: uid(), text, ...pos });
    return pos;
  }
  return { circuit, add, wire, junction };
}
export function voltageLoop(
  circuit: PowerCircuit,
  positive: string,
  output: string,
  target = 12,
): PowerConfig {
  return {
    ...powerDefaults(circuit),
    cycles: 1500,
    sources: [{ id: 'S1', kind: 'voltage', shape: 'dc', positive, negative: '0', value: 24 }],
    blocks: [
      {
        id: 'B1',
        kind: 'adc',
        input: 'v:' + output,
        low: 0,
        high: 24,
        bits: 12,
        average: 1,
        initial: 0,
      },
      {
        id: 'B2',
        kind: 'pi',
        input: 'B1',
        reference: '',
        target,
        kp: 0.02,
        ki: 50,
        low: 0,
        high: 0.9,
        initial: 0,
        ramp: 300,
      },
    ],
    pwm: [{ gate: 'Q1', complement: '', drive: 'B2', duty: 0, phase: 0, deadTime: 0 }],
    probes: ['v:' + output, 'i:L1', 'duty:Q1', 'gate:Q1'],
  };
}
export function buckExample() {
  const circuit = switchingStageFixture();
  circuit.wires.push({ id: uid(), a: markReturn(circuit, 12, 38), b: grid(16, 38) });
  circuit.junctions.push({ id: uid(), ...grid(16, 38) });
  circuit.title = 'Pulsim | Voltage regulation and load step';
  const values: Record<string, string> = {
    L1: '100uH',
    C1: '47uF',
    C2: '100uF',
    R1: '5Ω',
    J1: 'VIN',
    J2: 'VOUT',
  };
  for (const p of circuit.parts) if (values[p.ref]) p.value = values[p.ref];
  const config = voltageLoop(powerCircuit(powerProject(circuit)), 'C1.1', 'C2.1');
  config.loads = [{ positive: 'C2.1', negative: '0', resistance: 5, atCycle: 750 }];
  return { circuit, config };
}
export function boostExample() {
  const { circuit, add, wire, junction } = drawing('Pulsim | Boost converter');
  const input = add('Port', 'J1', 'VIN', 12, 20, 180);
  const l = add('L', 'L1', '100uH', 24, 20, 90);
  const q = add('NMOS', 'Q1', 'NMOS', 33, 29);
  const diode = add('D', 'D1', 'Schottky', 44, 20, 180);
  const c = add('C', 'C1', '100uF', 54, 29);
  const load = add('R', 'R1', '10Ω', 66, 29);
  const output = add('Port', 'J2', 'VOUT', 76, 20);
  const pwm = add('Port', 'J3', 'PWM', 24, 29, 180);
  const gnd = add('GND', '#PWR1', 'GND', 54, 38);
  wire(input[1], l[1]);
  wire(l[2], junction(34, 20, 'SW'), diode[2]);
  wire(grid(34, 20), q[2]);
  wire(pwm[1], q[1]);
  wire(diode[1], junction(54, 20), junction(66, 20), output[1]);
  wire(grid(54, 20), c[1]);
  wire(grid(66, 20), load[1]);
  wire(markReturn(circuit, 24, 38), junction(34, 38), junction(54, 38), grid(66, 38), load[2]);
  wire(q[3], grid(34, 38));
  wire(c[2], gnd[1]);
  const config = voltageLoop(powerCircuit(powerProject(circuit)), 'L1.1', 'C1.1', 24);
  config.sources[0].value = 12;
  config.cycles = 3000;
  Object.assign(config.blocks[0], { high: 48 });
  Object.assign(config.blocks[1], { kp: 0.003, ki: 10, high: 0.85 });
  return { circuit, config };
}
export function filterExample() {
  const { circuit, add, wire, junction } = drawing('Pulsim | Damped LC filter');
  const input = add('Port', 'J1', 'VIN', 12, 18, 180);
  const damping = add('R', 'R1', '2Ω', 24, 18, 90);
  const l = add('L', 'L1', '1mH', 36, 18, 90);
  const c = add('C', 'C1', '100uF', 46, 26);
  const load = add('R', 'R2', '10Ω', 58, 26);
  const output = add('Port', 'J2', 'VOUT', 68, 18);
  const gnd = add('GND', '#PWR1', 'GND', 46, 34);
  wire(input[1], damping[1]);
  wire(damping[2], l[1]);
  wire(l[2], junction(46, 18), junction(58, 18), output[1]);
  wire(grid(46, 18), c[1]);
  wire(grid(58, 18), load[1]);
  wire(c[2], gnd[1]);
  wire(markReturn(circuit, 36, 34), junction(46, 34), grid(58, 34), load[2]);
  const config: PowerConfig = {
    ...powerDefaults(),
    frequency: 20000,
    cycles: 300,
    sources: [
      {
        id: 'S1',
        kind: 'voltage',
        shape: 'step',
        positive: 'R1.1',
        negative: '0',
        value: 0,
        atCycle: 10,
        final: 12,
      },
    ],
    probes: ['v:R1.1', 'v:C1.1', 'i:L1', 'source:S1'],
  };
  return { circuit, config };
}
export function bridgeExample() {
  const { circuit, add, wire, junction } = drawing(
    'Pulsim | Two-leg inverter with complementary PWM',
  );
  const input = add('Port', 'J1', 'DC', 8, 14, 180);
  const gnd = add('GND', '#PWR1', 'GND', 50, 46);
  const l = add('L', 'L1', '2mH', 44, 30, 90);
  const load = add('R', 'R1', '8Ω', 56, 30, 90);
  wire(input[1], junction(24, 14), junction(34, 14), junction(68, 14), grid(78, 14));
  wire(
    markReturn(circuit, 14, 46),
    junction(24, 46),
    junction(34, 46),
    gnd[1],
    junction(68, 46),
    grid(78, 46),
  );
  wire(grid(24, 30), junction(34, 30, 'A'), l[1]);
  wire(l[2], load[1]);
  wire(load[2], junction(68, 30, 'B'), grid(78, 30));
  for (const [x, leg, index] of [
    [24, 'A', 1],
    [68, 'B', 3],
  ] as const) {
    for (const [y, side, j] of [
      [22, 'H', index],
      [38, 'L', index + 1],
    ] as const) {
      const q = add('NMOS', 'Q' + j, 'NMOS', x - 1, y);
      const d = add('D', 'D' + j, 'Diode', x + 10, y, 270);
      const port = add('Port', 'J' + (j + 1), leg + side, x - 10, y, 180);
      wire(port[1], q[1]);
      wire(grid(x, y - 8), q[2]);
      wire(q[3], grid(x, y + 8));
      wire(grid(x + 10, y - 8), d[1]);
      wire(d[2], grid(x + 10, y + 8));
    }
  }
  junction(24, 30);
  junction(78, 30);
  const config: PowerConfig = {
    ...powerDefaults(),
    frequency: 10000,
    cycles: 400,
    stepsPerCycle: 100,
    sampleStep: 50,
    windowCycles: 200,
    pairs: [{ id: 'V1', positive: 'D1.2', negative: 'D3.2' }],
    sources: [
      { id: 'S1', kind: 'voltage', shape: 'dc', positive: 'D1.1', negative: '0', value: 24 },
    ],
    blocks: [
      { id: 'B1', kind: 'sine', frequency: 50, value: 0.4, offset: 0.5, phase: 0 },
      {
        id: 'B2',
        kind: 'math',
        operation: 'gain',
        input: 'B1',
        other: '',
        gain: -1,
        offset: 1,
        low: 0,
        high: 1,
      },
    ],
    pwm: [
      { gate: 'Q1', complement: 'Q2', drive: 'B1', duty: 0.5, phase: 0, deadTime: 2e-6 },
      { gate: 'Q3', complement: 'Q4', drive: 'B2', duty: 0.5, phase: 0, deadTime: 2e-6 },
    ],
    probes: ['i:L1', 'duty:Q1', 'duty:Q3', 'gate:Q1', 'gate:Q2', 'gate:Q3', 'gate:Q4', 'v:V1'],
  };
  return { circuit, config };
}
export function cascadedExample() {
  const { circuit } = boostExample();
  circuit.title = 'Pulsim | Cascaded current and voltage control';
  const values: Record<string, string> = { L1: '327uH', C1: '440uF', R1: '152.1Ω' };
  for (const p of circuit.parts) if (values[p.ref]) p.value = values[p.ref];
  const config: PowerConfig = {
    ...powerDefaults(),
    frequency: 140000,
    cycles: 11200,
    stepsPerCycle: 16,
    sampleStep: 8,
    windowCycles: 2800,
    sources: [
      {
        id: 'S1',
        kind: 'voltage',
        shape: 'rectified',
        positive: 'L1.1',
        negative: '0',
        value: 230 * Math.SQRT2,
        frequency: 50,
        offset: 0,
        phase: 0,
      },
    ],
    initial: [{ signal: 'v:C1.1', value: 390 }],
    blocks: [
      {
        id: 'B1',
        kind: 'adc',
        input: 'v:C1.1',
        low: 0,
        high: 500,
        bits: 12,
        average: 1400,
        initial: 390,
      },
      {
        id: 'B2',
        kind: 'pi',
        input: 'B1',
        reference: '',
        target: 390,
        kp: 0.06,
        ki: 3,
        low: 0,
        high: 11,
        initial: 1000 / 230,
        ramp: 0,
      },
      { id: 'B3', kind: 'adc', input: 'i:L1', low: 0, high: 16, bits: 12, average: 1, initial: 0 },
      {
        id: 'B4',
        kind: 'math',
        operation: 'multiply',
        input: 'B2',
        other: 'v:L1.1',
        gain: 1 / 230,
        offset: 0,
        low: 0,
        high: 16,
      },
      {
        id: 'B5',
        kind: 'pi',
        input: 'B3',
        reference: 'B4',
        target: 1,
        kp: 0.02,
        ki: 30,
        low: -0.5,
        high: 0.5,
        initial: 0,
        ramp: 0,
      },
      {
        id: 'B6',
        kind: 'math',
        operation: 'divide',
        input: 'v:L1.1',
        other: 'v:C1.1',
        gain: -1,
        offset: 1,
        low: 0,
        high: 0.98,
      },
      {
        id: 'B7',
        kind: 'math',
        operation: 'add',
        input: 'B6',
        other: 'B5',
        gain: 1,
        offset: 0,
        low: 0,
        high: 0.98,
      },
    ],
    pwm: [{ gate: 'Q1', complement: '', drive: 'B7', duty: 0, phase: 0, deadTime: 0 }],
    probes: ['v:L1.1', 'i:L1', 'v:C1.1', 'duty:Q1'],
  };
  return { circuit, config };
}

export function nativeFixture(circuit: Circuit, entry = 'Pulsim.kicad_pro') {
  return projectFromNativeFiles(projectNativeFiles(powerProject(circuit), entry));
}
