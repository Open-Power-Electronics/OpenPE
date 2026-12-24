import { passiveValue } from '../../../lib/passive-value';
import { libraries, type Circuit, type Part } from '../../../lib/circuit';
import { displayPartValue, partFields, partFootprint, unitGraphics } from '../../../lib/library';
import { primitiveInitialCondition } from '../../../lib/simulation-initial-conditions';
import {
  activePassiveModel,
  assertSimulationModelConfiguration,
  effectiveSimulationModelFields,
} from '../../../lib/simulation-model-source';
import { child, children, val } from '../../../lib/sexpr';
import {
  spiceLibrary,
  spiceNoConnectPins,
  spiceNets,
  type SpiceCircuit,
  type SpiceDeck,
  type SpiceTrace,
  type TransientConfig,
} from './spice';
import { transientOutputStep, validateTransientTiming } from './spice-timing';
import { simulationSourceExpression } from '../../../lib/simulation-source-parameters';
import { participatesInSimulation } from '../../../lib/simulation-participation';
import profile from '../../../lib/emc-flyback-simulation.json';
import models from '../../../resources/emc-flyback-models-lock.json';
import {
  emcFlybackCapacitorEsr,
  emcFlybackInitialNodeGroups,
} from '../../../lib/emc-flyback-initial-state';

export const isEmcFlyback = (d: Circuit) =>
  d.parts.some((p) => p.libId === 'EMC_Demo:Wurth_750311591');
export const emcFlybackResistors = [
  'R1',
  'R2',
  'R3',
  'R4',
  'R5',
  'R6',
  'R7',
  'R8',
  'R9',
  'R10',
  'R11',
  'R13',
  'R14',
  'R15',
  'R16',
  'R17',
  'R18',
  'R19',
  'R20',
  'R21',
  'R22',
];
export const emcFlybackCapacitors = [
  'C1',
  'C2',
  'C3',
  'C4',
  'C5',
  'C6',
  'C7',
  'C8',
  'C9',
  'C10',
  'C11',
  'C12',
  'C13',
  'C14',
  'C15',
  'C16',
  'C18',
  'C19',
  'C20',
  'C21',
  'C22',
  'C23',
  'C24',
];
const resistors = emcFlybackResistors;
const capacitors = emcFlybackCapacitors;
const sources = new Set(['V1', 'V2', 'I1']);
const virtualResistors = new Set(['R21', 'R22']);
const inductors = ['L1', 'L2'];
const configurable = new Set([...resistors, ...capacitors, ...inductors, ...sources]);
const zeroNames = ['PGND'];

function sourceFields(part: Part) {
  return effectiveSimulationModelFields(part, partFields(part));
}
function sourceExpression(part: Part) {
  const fields = sourceFields(part);
  return simulationSourceExpression(
    fields['Sim.Type'],
    fields['Sim.Params'] || '',
    part.value,
    part.ref,
  );
}

export function emcFlybackDefaults(): TransientConfig {
  return {
    inputId: '',
    pwmId: '',
    outputId: '',
    switchId: '',
    currentId: '',
    voltage: 24,
    frequency: 153600,
    duty: 50,
    stop: 0.01,
    step: 5e-9,
  };
}
function value(p: Part, kind: 'R' | 'C' | 'L', explicit = false) {
  const text = (explicit ? displayPartValue(p) : p.value).trim().split(/\s+/)[0];
  return passiveValue(kind === 'R' ? text.replace(/R$/i, '') : text, kind);
}
function validate(circuit: SpiceCircuit) {
  // The official single-pin ERC flag is a declaration with no simulation stamp.
  // Validate all modeled pins and their connections against the same profile.
  const flagId = 'power:PWR_FLAG';
  const d =
    JSON.stringify(circuit.libraries[flagId]) === JSON.stringify(libraries[flagId])
      ? {
          ...circuit,
          parts: circuit.parts.filter(
            (part) =>
              !(
                part.libId === flagId &&
                /^#FLG\d+$/.test(part.ref) &&
                part.value === 'PWR_FLAG' &&
                !participatesInSimulation(part) &&
                !partFootprint(part)
              ),
          ),
        }
      : circuit;
  const expectedReferences = new Set(profile.parts.map(({ ref }) => ref));
  if (
    d.parts.filter((part) => participatesInSimulation(part) || expectedReferences.has(part.ref))
      .length !== profile.parts.length
  )
    throw new Error('EMC Flyback simulation requires the complete bundled simulation circuit.');
  const groups = new Map<string, string[]>();
  const nets = spiceNets(d, zeroNames);
  for (const expected of profile.parts) {
    const matches = d.parts.filter((p) => p.ref === expected.ref);
    const p = matches[0];
    if (matches.length !== 1 || p.libId !== expected.libId || (p.unit || 1) !== 1)
      throw new Error(`${expected.ref}: restore the bundled EMC Flyback symbol and reference.`);
    assertSimulationModelConfiguration(p);
    if (partFields(p)['OpenPE.ModelSource'] === 'basic' && !configurable.has(p.ref))
      throw new Error(`${p.ref}: retain this device's reviewed EMC Flyback model.`);
    if (!participatesInSimulation(p) !== expected.excluded)
      throw new Error(
        `${p.ref}: this bounded EMC Flyback model requires the original simulation participation.`,
      );
    const initial = partFields(p);
    const model = activePassiveModel(initial);
    if (model && !resistors.includes(p.ref) && !capacitors.includes(p.ref))
      throw new Error(`${p.ref}: this EMC Flyback device requires its original model.`);
    if (
      !model &&
      ((initial['OpenPE.InitialCurrent'] !== undefined && p.ref !== 'L2') ||
        (initial['OpenPE.InitialVoltage'] !== undefined && !capacitors.includes(p.ref)))
    )
      throw new Error(
        `${p.ref}: this initial condition is not supported by the EMC Flyback device.`,
      );
    const pins = unitGraphics(spiceLibrary(d, p), p.unit || 1).flatMap((s) => children(s, 'pin'));
    const signature = pins
      .map((pin) =>
        JSON.stringify([
          val(child(pin, 'number')),
          child(pin, 'at')?.slice(1),
          child(pin, 'length')?.slice(1),
          pin[1],
        ]),
      )
      .sort()
      .join('|');
    if (signature !== expected.pins)
      throw new Error(`${p.ref}: modified electrical pin definitions are not supported.`);
    const simulation = Object.fromEntries(
      Object.entries(
        effectiveSimulationModelFields(
          p,
          {
            ...Object.fromEntries(
              children(spiceLibrary(d, p), 'property').map((property) => [
                val(property),
                val(property, 2),
              ]),
            ),
            ...partFields(p),
          },
          expected.simulation as Record<string, string>,
        ),
      ).filter(([key]) => /^spice|^sim[._]/i.test(key)),
    );
    if (
      [...new Set([...Object.keys(simulation), ...Object.keys(expected.simulation)])].some(
        (key) =>
          !(sources.has(p.ref) && ['Sim.Params', 'Sim.Type'].includes(key)) &&
          !(model && ['Sim.Device', 'Sim.Params'].includes(key)) &&
          simulation[key] !== (expected.simulation as Record<string, string>)[key],
      )
    )
      throw new Error(`${p.ref}: custom simulation fields are not supported by EMC Flyback.`);
    if ((sources.has(p.ref) || virtualResistors.has(p.ref)) && partFields(p).Footprint?.trim())
      throw new Error(`${p.ref}: the external simulation testbench must remain virtual.`);
    if (sources.has(p.ref)) sourceExpression(p);
    else if (configurable.has(p.ref)) {
      if (
        /[\r\n]/.test(p.value) ||
        p.value.trim().replace(/^\S+/, '') !== expected.value.trim().replace(/^\S+/, '')
      )
        throw new Error(
          `${p.ref}: retain the original value rating and use a single numeric component value.`,
        );
      value(
        p,
        model ?? (resistors.includes(p.ref) ? 'R' : inductors.includes(p.ref) ? 'L' : 'C'),
        model !== undefined,
      );
    } else if (p.value !== expected.value)
      throw new Error(
        `${p.ref}: this bounded EMC Flyback model requires the bundled value ${expected.value}.`,
      );
    for (const pin of pins) {
      const number = val(child(pin, 'number')),
        node = nets.node(p, number);
      groups.set(node, [...(groups.get(node) || []), `${p.ref}.${number}`]);
    }
  }
  const actual = [...groups.values()].map((group) => group.sort().join('|')).sort();
  if (JSON.stringify(actual) !== JSON.stringify(profile.groups))
    throw new Error(
      'EMC Flyback connectivity changed. Restore its bundled topology before using this bounded model.',
    );
  if (JSON.stringify(spiceNoConnectPins(d)) !== JSON.stringify(profile.noConnectPins))
    throw new Error(
      'EMC Flyback supports no-connect markers only on the reviewed auxiliary winding terminals.',
    );
  return nets;
}
export function emcFlybackSupportError(d: Circuit) {
  try {
    validate(d);
    return '';
  } catch (error) {
    return (error as Error).message;
  }
}

/** A fixed application-owned execution derivative of the upstream behavioural
 * closed-loop bench. It cannot execute native notes, paths or custom models. */
export function buildEmcFlybackSpice(d: Circuit, c: TransientConfig): SpiceDeck {
  const nets = validate(d),
    expected = emcFlybackDefaults();
  if (
    Object.keys(c).length !== Object.keys(expected).length ||
    Object.keys(c).some(
      (key) =>
        !Object.hasOwn(expected, key) ||
        (!['stop', 'step'].includes(key) &&
          c[key as keyof TransientConfig] !== expected[key as keyof TransientConfig]),
    )
  )
    throw new Error(
      'Electrical settings follow the EMC Flyback schematic testbench. Only Duration and Max. time step can be changed here.',
    );
  validateTransientTiming(c);
  const part = (ref: string) => d.parts.find((p) => p.ref === ref)!;
  const node = (ref: string, pin: string) => nets.node(part(ref), pin);
  const nodes = new Set<string>(['0']);
  const lines = [
    'OpenPE EMC Flyback closed-loop behavioural transient',
    '.options method=gear reltol=0.001 abstol=1e-9 gmin=1e-10 itl4=100',
    '.param CTR=1 FOPTO=20k RDIV=30k',
    ...models.models.map((_, index) => `.include example-model-${index}.lib`),
  ];
  const currents: SpiceTrace[] = [];
  const addNodes = (...ns: string[]) => ns.forEach((n) => nodes.add(n));
  for (const ref of [...resistors, ...capacitors]) {
    const p = part(ref),
      a = node(ref, '1'),
      b = node(ref, '2');
    const stored = partFields(p);
    const model = activePassiveModel(stored);
    const original = resistors.includes(ref) ? 'R' : 'C';
    const kind = model ?? original;
    const name = kind === original ? ref : `${kind}_OPENPE_${ref}`;
    const esr = emcFlybackCapacitorEsr[ref];
    const positive = esr ? `emc_${ref}` : a;
    const initial =
      kind === 'R'
        ? undefined
        : primitiveInitialCondition(kind, effectiveSimulationModelFields(p, stored), ref);
    addNodes(a, b);
    if (esr) lines.push(`RESR_${ref} ${a} emc_${ref} ${esr}`);
    lines.push(
      `${name} ${positive} ${b} ${value(p, kind, model !== undefined)}${initial === undefined ? '' : ` IC=${initial}`}`,
    );
    currents.push({
      label: `I(${ref}) · pin 1 → 2`,
      unit: 'A',
      vector: kind === 'L' ? `i(${name.toLowerCase()})` : `@${name.toLowerCase()}[i]`,
      targets: [{ kind: 'current', id: p.id }],
      ...(kind === 'R' && !virtualResistors.has(ref)
        ? {
            dissipation: {
              positivePin: '1',
              negativePin: '2',
              positiveNode: positive,
              negativeNode: b,
              method: 'resistor',
            },
          }
        : {}),
    });
  }
  for (const [ref, name] of Object.entries({
    D1: 'EMC_SS510C',
    D2: 'EMC_ES2D',
    D3: 'EMC_SS510C',
    D5: 'EMC_RED',
    D6: 'EMC_GREEN',
    D7: 'EMC_SS510C',
  })) {
    const a = node(ref, '2'),
      k = node(ref, '1');
    addNodes(a, k);
    lines.push(`${ref} ${a} ${k} ${name}`);
    currents.push({
      label: `I(${ref}) · pin 2 → 1`,
      unit: 'A',
      vector: `@${ref.toLowerCase()}[id]`,
      targets: [{ kind: 'current', id: part(ref).id }],
      dissipation: {
        positivePin: '2',
        negativePin: '1',
        positiveNode: a,
        negativeNode: k,
        method: 'diode',
      },
    });
  }
  for (const ref of sources) {
    const p = part(ref),
      a = node(ref, '1'),
      b = node(ref, '2');
    addNodes(a, b);
    if (ref === 'I1') lines.push(`VSTEP ${a} emc_load 0`);
    lines.push(`${ref} ${ref === 'I1' ? 'emc_load' : a} ${b} ${sourceExpression(p)}`);
    currents.push({
      label: `I(${ref}) · pin 1 → 2`,
      unit: 'A',
      vector: ref === 'I1' ? 'i(vstep)' : `i(${ref.toLowerCase()})`,
      targets: [{ kind: 'current', id: p.id }],
    });
  }
  const bus = node('T1', '1'),
    drain = node('Q1', '2'),
    gate = node('Q1', '1'),
    cs = node('Q1', '3'),
    sec = node('D3', '2'),
    out = node('D3', '1');
  const secondary = node('T1', '10');
  addNodes(bus, drain, gate, cs, sec, out, secondary);
  const commonMode = value(part('L1'), 'L');
  const choke = part('L2');
  const initial = primitiveInitialCondition('L', partFields(choke), 'L2');
  // Open selector positions have a high off resistance. Every branch
  // terminates on its actual header, including the chassis and Y-cap links.
  for (const [ref, pin, closed] of [
    ['CM1', 1, false],
    ['CM2', 1, false],
    ['DM', 1, false],
    ['YCAP', 1, true],
    ['RG', 3, false],
    ['RG', 5, false],
    ['SNUB', 1, true],
    ['SGCH', 1, false],
    ['YPS', 1, true],
    ['YPS', 3, false],
    ['CASE', 1, false],
    ['CASE', 3, false],
    ['CASE', 5, true],
  ] as const) {
    const a = node(ref, String(pin)),
      b = node(ref, String(pin + 1));
    addNodes(a, b);
    lines.push('R_' + ref + '_' + pin + ' ' + a + ' ' + b + (closed ? ' 0.01' : ' 1G'));
  }
  addNodes(node('F1', '1'), node('F1', '2'), node('L1', '3'));
  lines.push(
    'RF1 ' + node('F1', '1') + ' ' + node('F1', '2') + ' 0.06',
    'RCP ' + node('L1', '1') + ' emc_cp 0.05',
    'RCN ' + node('L1', '3') + ' emc_cn 0.05',
    'LCP emc_cp ' + node('L1', '2') + ' ' + commonMode,
    'LCN emc_cn ' + node('L1', '4') + ' ' + commonMode,
    'KCM LCP LCN 0.995',
    'CcmP ' + node('L1', '1') + ' ' + node('L1', '2') + ' 18p',
    'CcmN ' + node('L1', '3') + ' ' + node('L1', '4') + ' 18p',
    'RcoreP ' + node('L1', '1') + ' ' + node('L1', '2') + ' 68k',
    'RcoreN ' + node('L1', '3') + ' ' + node('L1', '4') + ' 68k',
    'RDM ' + node('L2', '1') + ' emc_dm 0.035',
    'L2 emc_dm ' +
      node('L2', '2') +
      ' ' +
      value(choke, 'L') +
      (initial === undefined ? '' : ' IC=' + initial),
    'CTAB ' + drain + ' ' + node('CASE', '1') + ' 30p',
    'XU2 ' + node('U2', '3') + ' ' + node('U2', '1') + ' ' + node('U2', '2') + ' EMC_BIAS',
    'EVOUT emc_out 0 ' + out + ' ' + secondary + ' 1',
    `VRG ${node('RG', '1')} ${node('RG', '2')} 0`,
    `RPRI ${bus} emc_pri 0.015`,
    `LPRI emc_pri ${drain} 8u`,
    `RSEC ${sec} emc_sec 0.01`,
    `LSEC ${secondary} emc_sec 3.555555555555555u`,
    'KFLYBACK LPRI LSEC 0.9747',
    `MQ1 ${drain} ${gate} emc_source EMC_IRF520N`,
    `LPCB emc_source ${cs} 10n`,
    `XU1 ${Array.from({ length: 8 }, (_, i) => node('U1', String(i + 1))).join(' ')} UC3845B`,
    `XU3 ${node('U3', '1')} ${node('U3', '3')} ${node('U3', '2')} TL431B`,
    `XU4 ${node('U4', '1')} ${node('U4', '2')} ${node('U4', '4')} ${node('U4', '3')} LTV817`,
    ...emcFlybackInitialNodeGroups(node).map(
      (group) => `.ic ${group.map(([name, value]) => `V(${name})=${value}`).join(' ')}`,
    ),
  );
  currents.push(
    {
      label: 'I(L1) · pin 1 → 2',
      unit: 'A',
      vector: 'i(lcp)',
      targets: [{ kind: 'current', id: part('L1').id }],
    },
    { label: 'I(L1) · pin 3 → 4', unit: 'A', vector: 'i(lcn)' },
    {
      label: 'I(L2) · pin 1 → 2',
      unit: 'A',
      vector: 'i(l2)',
      targets: [{ kind: 'current', id: choke.id }],
    },
    {
      label: 'I(Q1) · drain pin 2 → source pin 3',
      unit: 'A',
      vector: '@mq1[id]',
      targets: [{ kind: 'current', id: part('Q1').id }],
      dissipation: {
        positivePin: '2',
        negativePin: '3',
        positiveNode: drain,
        negativeNode: 'emc_source',
        method: 'mosfet',
      },
    },
    {
      label: 'I(T1) · primary pin 1 → 3',
      unit: 'A',
      vector: 'i(lpri)',
      targets: [{ kind: 'current', id: part('T1').id }],
    },
  );
  const traces: SpiceTrace[] = [];
  for (const entry of nets.probeNodes()) {
    if (entry.node === '0' || !nodes.has(entry.node)) continue;
    const vector = `v(${entry.node})`;
    let trace = traces.find((t) => t.vector === vector);
    if (!trace) {
      trace = { label: `V(${entry.label || entry.node})`, unit: 'V', vector, targets: [] };
      traces.push(trace);
    }
    trace.targets!.push(entry.target);
    if (d.labels.some((label) => label.id === entry.target.id)) trace.label = `V(${entry.label})`;
  }
  // Compare the isolated output across the two terminals of the load.
  const output = traces.find((t) => t.vector === `v(${out})`)!;
  output.label = 'V(VOUT to PGND)';
  traces.unshift({ label: 'V(VOUT)', unit: 'V', vector: 'v(emc_out)' });
  traces.push({ label: 'V(Q1 internal source)', unit: 'V', vector: 'v(emc_source)' });
  traces.push(...currents);
  const vectors = traces.map((t) => t.vector).join(' ');
  lines.push(
    `.save ${vectors}`,
    '.control',
    'set wr_singlescale',
    'set wr_vecnames',
    'set numdgt=15',
    `tran ${transientOutputStep(c)} ${c.stop} 0 ${c.step} uic`,
    'linearize',
    `wrdata waveforms.txt ${vectors}`,
    'quit',
    '.endc',
    '.end',
    '',
  );
  return {
    modelIds: models.models.map((model) => model.id),
    netlist: lines.join('\n'),
    traces,
    stop: c.stop,
    assumptions: [
      'Pinned AI-PCB-layout EMC Flyback closed-loop behavioural bench: fitted IRF520N, generic ES2D/SS510C and behavioural UC3845B/TL431/LTV817; these are approximate non-vendor models.',
      'V1 and R21 supply J1 and J2 through F1, D1, the common-mode choke (k = 0.995) and L2. U2 provides bias with average controller supply current. V2 sets the chassis relative to PGND. VOUT is measured across the isolated load.',
      'RG selects R5. SNUB, YCAP, CASE pins 5–6 and YPS pins 1–2 are closed. CM1, CM2, DM and SGCH are open. Tab-to-case capacitance is 30 pF. The auxiliary winding is unconnected and R12/C17 are unpopulated.',
      'T1 uses 8 uH primary, 1.5 turns ratio, coupling 0.9747 and fixed winding/ESR parasitics from the upstream bench. Visible R22 and I1 define the output load. Source waveforms, source resistance and output resistance follow the current schematic; initial conditions approximate steady state. External testbench losses are excluded from PCB heat.',
      'R, C and choke values follow the schematic. Q1 heat uses the channel terminals, excluding its 10 nH source parasitic, gate, controller and magnetics. PTC and jumper resistances are fixed.',
      'The model supports electrical trends and a bounded board heat-source estimate; it does not predict conducted EMC, junction/case temperature, complete board losses or production safety.',
    ],
  };
}
