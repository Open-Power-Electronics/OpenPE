import models from '../../../resources/power-models-lock.json';
import resource from './power-spice-profiles.json';
import { partFields } from '../../../lib/library/catalog';
import { passiveValue } from '../../../lib/passive-value';
import { effectiveSimulationModelFields } from '../../../lib/simulation/model-source';
import { primitiveInitialCondition } from '../../../lib/simulation/initial-conditions';
import { simulationSourceExpression } from '../../../lib/simulation/source-parameters';
import { simulationParameterValue } from '../../../lib/simulation/parameters';
import { transientOutputStep, validateTransientTiming } from './spice-timing';
import {
  checkPowerProfile,
  powerCircuit,
  unpackPowerProfile,
  type PowerCircuitProfile,
  type PowerDevice,
} from './power-circuit';
import type { SpiceCircuit, SpiceDeck, SpiceTrace, TransientConfig } from './spice-circuit';

type Profile = keyof typeof resource.profiles;
const profiles = new Map<Profile, PowerCircuitProfile>();
type Study = {
  title: string;
  voltage: number;
  frequency: number;
  stop: number;
  step: number;
  // Probes read actual terminal differences including the floating motor neutral,
  // rectifier return and primary reference. No imposed output voltage.
  probes: [label: string, reference: string, positive: string, negative: string][];
  assumptions: string[];
};
const studies: Record<Profile, Study> = {
  'synchronous-buck': {
    title: 'Synchronous Buck',
    voltage: 24,
    frequency: 200000,
    stop: 0.0035,
    step: 5e-8,
    probes: [
      ['Output', 'R902', '1', '2'],
      ['Input', 'J1', '1', '2'],
      ['SW', 'U1', '20', '14'],
      ['High gate', 'Q1', '4', '1'],
      ['Low gate', 'Q3', '4', '1'],
      ['FB', 'U1', '8', '6'],
    ],
    assumptions: [
      'Reduced load for the source fuse. Fixed 200 kHz PWM with UVLO, soft start and voltage feedback. No current limit or fuse trip prediction.',
    ],
  },
  'active-clamp-forward': {
    title: 'Active-Clamp Forward',
    voltage: 48,
    frequency: 250000,
    stop: 0.0035,
    step: 5e-8,
    probes: [
      ['Output', 'R902', '1', '2'],
      ['Input', 'J1', '1', '2'],
      ['Primary', 'T1', '2', '4'],
      ['Clamp', 'C10', '1', '2'],
      ['NGATE', 'Q2', '4', '1'],
      ['FB', 'U1', '17', '21'],
    ],
    assumptions: [
      'Parallel primary, 5:1 effective ratio, 250 kHz PWM and approximate synchronous timing. No isolator dynamics or magnetic saturation.',
    ],
  },
  'synchronous-sepic': {
    title: 'Synchronous SEPIC',
    voltage: 9,
    frequency: 300000,
    stop: 0.006,
    step: 5e-8,
    probes: [
      ['Output', 'R902', '1', '2'],
      ['Input', 'J1', '1', '2'],
      ['Transfer', 'C1', '2', '1'],
      ['BG', 'Q1', '4', '1'],
      ['TG', 'Q2', '4', '1'],
      ['FBX', 'U1', '1', '20'],
    ],
    assumptions: [
      'Coupled 6.8 uH windings, fixed 300 kHz clock and 108.9 kOhm feedback trim. The 10 mOhm shunts use the drawing values.',
    ],
  },
  'boost-pfc': {
    title: 'Boost PFC',
    voltage: 311,
    frequency: 50000,
    stop: 0.02,
    step: 4e-7,
    probes: [
      ['DC bus', 'R902', '1', '2'],
      ['Line', 'J1', '1', '2'],
      ['Gate / source', 'Q3', '1', '3'],
      ['Controller input', 'J7', '18', '19'],
      ['Logic supply', 'J7', '20', '19'],
    ],
    assumptions: [
      'Precharged DC link. A sinusoidal current command and voltage feedback drive the J5 MCU socket. The bridge, relays, current shunt, limit latch and gate drive remain in the circuit.',
      'The energized bias module has an equivalent input load. A1 regulates 5 V to 3.3 V at J7. U7 is unpopulated. No MCU firmware, relay bounce, fan or conducted emissions model.',
    ],
  },
  'usb-c-buck-boost': {
    title: 'USB-C Buck-Boost',
    voltage: 15,
    frequency: 200000,
    stop: 0.002,
    step: 8e-8,
    probes: [
      ['OUT_P', 'R902', '1', '2'],
      ['Inductor', 'L2', '1', '2'],
      ['Shunt', 'R27', '1', '2'],
    ],
    assumptions: [
      'An established PD contract supplies the input. The four switching MOSFETs, bootstrap diodes, inductor, output disconnect, current shunt and DAC feedback are connected as drawn.',
      'The controller uses a behavioural PWM approximation. Logic levels represent enabled firmware, a fixed DAC code and idle USB and I²C. The auxiliary buck is averaged. Input and output capacitors start charged.',
    ],
  },
  'bldc-inverter': {
    title: 'BLDC Inverter',
    voltage: 24,
    frequency: 20000,
    stop: 0.01,
    step: 4e-7,
    probes: [
      ['Phase U–V', 'J3', '1', '2'],
      ['Phase V–W', 'J3', '2', '3'],
      ['Phase W–U', 'J3', '3', '1'],
    ],
    assumptions: [
      'A 20 kHz sinusoidal PWM timer drives three half bridges with dead time and bootstrap supplies. The testbench has a floating star point, three winding impedances and fixed-speed back EMF.',
      'The control supplies start charged. Bias regulation is averaged. Logic, clock, angle sensing and CAN are static loads. No rotor dynamics, firmware, commutation loop or network traffic.',
    ],
  },
  'battery-balancer': {
    title: 'Battery Balancer',
    voltage: 58.6,
    frequency: 1 / 0.006,
    stop: 0.006,
    step: 1e-6,
    probes: [
      ['Cell 8', 'U201', '19', '21'],
      ['Cell 7', 'U201', '21', '23'],
      ['Cell 9', 'U201', '17', '19'],
      ['Pack', 'U201', '3', '35'],
    ],
    assumptions: [
      'Each of 16 adjacent VC channels controls its own 2 Ω bleed switch during the 1–4 ms window, with 3.78 V and 3.74 V thresholds. The fixture supplies individual cells through harness fuses.',
      'Starts from the DC operating point. The 8.8 V buck is averaged, the isolated link is idle and the optional banks are unpopulated. No firmware, electrochemistry or temperature evolution.',
    ],
  },
  'llc-converter': {
    title: 'LLC Converter',
    voltage: 500,
    frequency: 114000,
    stop: 0.001,
    step: 5e-8,
    probes: [
      ['LOAD_24V', 'R902', '1', '2'],
      ['Half bridge', 'Q10', '8', '3'],
      ['Primary', 'T1', '1', '2'],
      ['Gate low', 'Q10', '1', '2'],
      ['Gate high', 'Q11', '1', '2'],
    ],
    assumptions: [
      'Precharged DC link, 3.7 V startup reservoir and charged output. Variable-frequency half bridge, 29:2:2 ETD39 with 56 µH leakage and 110 µH magnetizing inductance, synchronous rectification and optocoupler feedback.',
      'The 12 V fan option and bias jumper are connected. The isolated bias and auxiliary regulators are behavioural. No core saturation, cold start, switching qualification, isolation or fault safety prediction.',
    ],
  },
};
const byFile = new Map(
  (Object.keys(studies) as Profile[]).map((name) => [models.projects[name].file, name]),
);

export function powerProfile(d: SpiceCircuit) {
  for (const p of d.parts) {
    const name = byFile.get(partFields(p)['Sim.Library']);
    if (name) return name;
  }
}

export function powerTransient(key: Profile): TransientConfig {
  const { voltage, frequency, stop, step } = studies[key];
  return {
    inputId: '',
    pwmId: '',
    outputId: '',
    switchId: '',
    currentId: '',
    voltage,
    frequency,
    duty: 50,
    stop,
    step,
  };
}

function passive(text: string, kind: 'R' | 'C' | 'L') {
  // Preserve KiCad's display and ratings. Only a parsed number can enter a deck.
  const value = text
    .trim()
    .replace(
      /\s+(?:\d+(?:\.\d+)?(?:V|W|%)|X7[RS]|C0G)(?:\s+(?:\d+(?:\.\d+)?(?:V|W|%)|X7[RS]|C0G))*$/,
      '',
    );
  const token =
    kind === 'R'
      ? value
          .replace(/^(\d+)R(\d+)$/, '$1.$2')
          .replace(/^(\d+)([Mk])(\d+)$/, '$1.$3$2')
          .replace(/R$/, '')
      : value;
  return passiveValue(token, kind);
}

function primitive({ kind, part, fields }: PowerDevice) {
  if (kind === 'V' || kind === 'I') {
    const f = effectiveSimulationModelFields(part, fields);
    return {
      stamp: simulationSourceExpression(f['Sim.Type'], f['Sim.Params'] || '', part.value, part.ref),
      esr: 0,
    };
  }
  if (kind !== 'R' && kind !== 'L' && kind !== 'C')
    throw new Error(part.ref + ': unsupported primitive.');
  const value = passive(part.value, kind);
  const resistance = fields['OpenPE.SeriesResistance'];
  if (
    kind === 'R' &&
    (resistance !== undefined ||
      fields['OpenPE.InitialVoltage'] !== undefined ||
      fields['OpenPE.InitialCurrent'] !== undefined)
  )
    throw new Error(part.ref + ': a resistance has no series or initial state.');
  const esr =
    resistance === undefined
      ? 0
      : simulationParameterValue('OpenPE.SeriesResistance', resistance, part.ref);
  const initial = kind === 'R' ? undefined : primitiveInitialCondition(kind, fields, part.ref);
  return { stamp: String(value) + (initial === undefined ? '' : ' IC=' + initial), esr };
}

function validated(d: SpiceCircuit, key: Profile) {
  const circuit = powerCircuit(d, key);
  let expected = profiles.get(key);
  if (!expected) {
    expected = unpackPowerProfile(resource.profiles[key], resource.signatures);
    profiles.set(key, expected);
  }
  checkPowerProfile(circuit.profile, expected);
  for (const device of circuit.devices.values()) {
    if (device.kind === 'off' || device.kind === 'SUBCKT') continue;
    primitive(device);
  }
  return circuit;
}
export function powerSupportError(d: SpiceCircuit, key: Profile) {
  try {
    validated(d, key);
    return '';
  } catch (error) {
    return error instanceof Error ? error.message : 'Invalid power circuit.';
  }
}

export function buildPowerSpice(d: SpiceCircuit, c: TransientConfig, key: Profile): SpiceDeck {
  const { nets, devices } = validated(d, key);
  const expected = powerTransient(key);
  for (const field of Object.keys(expected) as (keyof TransientConfig)[])
    if (field !== 'stop' && field !== 'step' && expected[field] !== c[field])
      throw new Error(
        'Change electrical inputs at the testbench sources. The dialog sets duration and maximum time step.',
      );
  validateTransientTiming(c);
  const study = studies[key];
  const lines = [
    'OpenPE ' + study.title + ' transient',
    '.options method=gear reltol=0.003 abstol=1e-8 vntol=1e-6 gmin=1e-10 rshunt=1e10 itl4=80',
    '.include example-model-0.lib',
  ];
  const nodes = new Set<string>();
  const voltages = new Map<string, SpiceTrace>();
  const probes = new Set<string>();
  const currents: SpiceTrace[] = [];
  const terminal = (ref: string, pin: string) => {
    const node = devices.get(ref)?.terminals.get(pin);
    if (!node) throw new Error(ref + ': missing pin ' + pin + '.');
    nodes.add(node);
    return node;
  };
  for (const [label, ref, p, n] of study.probes) {
    const positive = terminal(ref, p),
      negative = terminal(ref, n);
    let node = positive;
    if (negative !== '0') {
      node = 'diff' + probes.size;
      lines.push('E' + node + ' ' + node + ' 0 ' + positive + ' ' + negative + ' 1');
    }
    probes.add(node);
    voltages.set(node, {
      label: 'V(' + label + ')',
      unit: 'V',
      vector: 'v(' + node + ')',
      targets: [],
    });
  }
  let uic = false;
  if (key === 'active-clamp-forward') {
    // Set only the floating secondary common mode. Output probes remain differential.
    lines.push('Riso ' + terminal('R902', '2') + ' 0 100meg');
  }
  if (key === 'llc-converter') {
    // Define the DC common mode across the isolation capacitor without
    // connecting either HV terminal directly to the secondary return.
    lines.push('Riso ' + terminal('C4', '1') + ' 0 1meg');
  }
  for (const [ref, device] of [...devices].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    const { part, fields, kind } = device;
    if (kind === 'off') continue;
    const pin = (number: string) => terminal(ref, number);
    const current = (
      vector: string,
      pos: string,
      neg: string,
      method?: NonNullable<SpiceTrace['dissipation']>['method'],
    ) => {
      currents.push({
        label: 'I(' + ref + ') · pin ' + pos + ' → ' + neg,
        unit: 'A',
        vector,
        targets: [{ kind: 'current', id: part.id }],
        ...(method
          ? {
              dissipation: {
                method,
                positivePin: pos,
                negativePin: neg,
                positiveNode: pin(pos),
                negativeNode: pin(neg),
              },
            }
          : {}),
      });
    };
    const sense = (
      pos: string,
      neg: string,
      method?: NonNullable<SpiceTrace['dissipation']>['method'],
    ) => {
      const mid = 's_' + ref;
      lines.push('Vm_' + ref + ' ' + pin(pos) + ' ' + mid + ' 0');
      current('i(vm_' + ref.toLowerCase() + ')', pos, neg, method);
      return mid;
    };
    if (kind === 'SUBCKT') {
      // The reviewed signature fixes every name and positional binding before use.
      const numbers = fields['Sim.Pins'].split(' ').map((item) => item.split('=')[0]);
      const ports = numbers.map(pin);
      if (/^Q\d+$/.test(ref) && fields['Sim.Name'] !== 'PE_NPN') {
        ports[0] = sense(
          numbers[0],
          numbers[2],
          fields['Sim.Name'] === 'PE_PRECHARGE' ? 'switch' : 'mosfet',
        );
      } else if (/^D\d+$/.test(ref) && numbers.length === 2) {
        ports[1] = sense(numbers[1], numbers[0], 'diode');
      } else if (key === 'synchronous-sepic' && ref === 'L1') {
        ports[2] = sense('3', '4');
      } else if (ref === 'T1' || ref === 'T501' || ref === 'T502') {
        ports[0] = sense(numbers[0], numbers[ref === 'T1' ? 1 : 2]);
      }
      lines.push('X' + ref + ' ' + ports.join(' ') + ' ' + fields['Sim.Name']);
      continue;
    }
    const { esr, stamp } = primitive(device);
    if (stamp.includes(' IC=')) uic = true;
    const a = pin('1'),
      b = pin('2');
    let positive = a;
    if (esr > 0) {
      positive = 'esr_' + ref;
      lines.push('Resr_' + ref + ' ' + a + ' ' + positive + ' ' + esr);
    }
    const name = ref.toLowerCase();
    if (kind === 'I') positive = sense('1', '2');
    else
      current(
        kind === 'L' || kind === 'V' ? 'i(' + name + ')' : '@' + name + '[i]',
        '1',
        '2',
        kind === 'R' && !/^R9\d\d$/.test(ref) ? 'resistor' : undefined,
      );
    lines.push(ref + ' ' + positive + ' ' + b + ' ' + stamp);
  }
  const named = new Set(probes);
  for (const { node, target, label } of nets.probeNodes()) {
    if (node === '0' || !nodes.has(node)) continue;
    const trace: SpiceTrace = voltages.get(node) ?? {
      label: 'V(' + (label || node) + ')',
      unit: 'V',
      vector: 'v(' + node + ')',
      targets: [],
    };
    if (!named.has(node) && label && !label.includes(':')) {
      trace.label = 'V(' + label + ')';
      named.add(node);
    }
    trace.targets!.push(target);
    voltages.set(node, trace);
  }
  const traces = [...voltages.values(), ...currents];
  const vectors = traces.map((t) => t.vector).join(' ');
  lines.push(
    '.save ' + vectors,
    '.control',
    'set wr_singlescale',
    'set wr_vecnames',
    'set numdgt=15',
    'tran ' + transientOutputStep(c) + ' ' + c.stop + ' 0 ' + c.step + (uic ? ' uic' : ''),
    'linearize',
    'wrdata waveforms.txt ' + vectors,
    'quit',
    '.endc',
    '.end',
    '',
  );
  return {
    netlist: lines.join('\n'),
    modelIds: [models.projects[key].id],
    traces,
    stop: c.stop,
    assumptions: [
      ...study.assumptions,
      'OpenPE behavioural devices at nominal temperature. The source and load sheet is virtual. Heat estimates cover measured resistor, diode and switch paths only. No vendor accuracy or production qualification.',
    ],
  };
}
