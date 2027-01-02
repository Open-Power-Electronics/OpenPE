import { libraries, type Part } from '../../../lib/circuit';
import { children, val } from '../../../lib/kicad/sexpr';
import { displayPartValue, partFields, unitPins } from '../../../lib/library/catalog';
import { passiveValue } from '../../../lib/passive-value';
import {
  assertSimulationModelConfiguration,
  effectiveSimulationModelFields,
} from '../../../lib/simulation/model-source';
import { simulationParts } from '../../../lib/simulation/participation';
import {
  simulationSourceExpression,
  simulationSourceValues,
} from '../../../lib/simulation/source-parameters';
import { amplifierSymbol, checkAmplifierPins, reviewedComponent } from './reviewed-components';
import {
  spiceHasNoConnects,
  spiceLibrary,
  spiceNets,
  spicePinSignature,
  type SpiceCircuit,
  type SpiceDeck,
  type SpiceTrace,
  type TransientConfig,
} from './spice-circuit';
import { transientOutputStep, validateTransientTiming } from './spice-timing';

export const isFollower = (d: SpiceCircuit) =>
  simulationParts(d).some((part) => part.libId === amplifierSymbol);

export function followerDefaults(): TransientConfig {
  return {
    inputId: '',
    pwmId: '',
    outputId: '',
    switchId: '',
    currentId: '',
    voltage: 1,
    frequency: 1000,
    duty: 50,
    stop: 0.00012,
    step: 0.00000005,
  };
}

// A closed circuit with explicit supply, stimulus, output load and feedback.
// Node names come from connectivity, never the displayed reference or label.
export function buildFollower(d: SpiceCircuit, config: TransientConfig): SpiceDeck {
  const defaults = followerDefaults();
  for (const key of Object.keys(defaults) as (keyof TransientConfig)[])
    if (key !== 'stop' && key !== 'step' && config[key] !== defaults[key])
      throw new Error(
        'Only Duration and Max. time step are configurable for the voltage follower.',
      );
  validateTransientTiming(config);
  if (spiceHasNoConnects(d))
    throw new Error('Remove no-connect markers from the voltage follower.');
  const parts = simulationParts(d);
  const devices = parts.filter((p) => p.libId !== 'power:GND');
  const one = (id: string) => {
    const matches = devices.filter((p) => p.libId === id);
    if (matches.length !== 1) throw new Error(`The voltage follower requires one ${id}.`);
    return matches[0];
  };
  const amp = one(amplifierSymbol);
  const supply = one('Simulation_SPICE:VDC');
  const input = one('Simulation_SPICE:VPULSE');
  const load = one('Device:R');
  if (devices.length !== 4 || devices.length === parts.length)
    throw new Error('Use only the amplifier, supply, pulse source, resistive load and ground.');
  const model = reviewedComponent(amp, spiceLibrary(d, amp));
  if (!model || !checkAmplifierPins(spiceLibrary(d, amp)))
    throw new Error(
      `${amp.ref}: select the verified MCP6001 model for the original MCP6001-OT symbol.`,
    );
  const fields = (p: Part) =>
    effectiveSimulationModelFields(
      p,
      {
        ...Object.fromEntries(
          children(spiceLibrary(d, p), 'property').map((field) => [val(field), val(field, 2)]),
        ),
        ...partFields(p),
      },
      p === supply || p === input
        ? { 'Sim.Device': 'V', 'Sim.Pins': '1=+ 2=-', 'Sim.Type': p === supply ? 'DC' : 'PULSE' }
        : {},
    );
  for (const p of parts) {
    assertSimulationModelConfiguration(p);
    if (p === amp) continue;
    if (
      (p.unit || 1) !== 1 ||
      spicePinSignature(unitPins(spiceLibrary(d, p), 1)) !==
        spicePinSignature(unitPins(libraries[p.libId], 1))
    )
      throw new Error(`${p.ref}: restore the original symbol pins.`);
    const f = fields(p);
    const source = p === supply || p === input;
    const type = p === supply ? 'DC' : 'PULSE';
    if (
      (source &&
        (f['Sim.Device'] !== 'V' || f['Sim.Type'] !== type || f['Sim.Pins'] !== '1=+ 2=-')) ||
      Object.keys(f).some(
        (key) =>
          /^spice|^sim[._]/i.test(key) &&
          !(source && ['Sim.Device', 'Sim.Type', 'Sim.Pins', 'Sim.Params'].includes(key)),
      ) ||
      ['OpenPE.PassiveModel', 'OpenPE.InitialVoltage', 'OpenPE.InitialCurrent'].some(
        (key) => f[key] !== undefined,
      )
    )
      throw new Error(`${p.ref}: unsupported voltage follower model or pin assignment.`);
  }
  const { node, probeNodes } = spiceNets(d);
  const out = node(amp, '1'),
    signal = node(amp, '3'),
    rail = node(amp, '5');
  if (
    new Set(['0', signal, out, rail]).size !== 4 ||
    node(amp, '4') !== out ||
    node(amp, '2') !== '0' ||
    node(supply, '1') !== rail ||
    node(input, '1') !== signal ||
    node(load, '1') !== out ||
    [supply, input, load].some((p) => node(p, '2') !== '0')
  )
    throw new Error(
      'Connect output to the inverting input and load, pulse to +, DC to V+, and all returns to ground.',
    );
  const dc = simulationSourceValues(
    'DC',
    fields(supply)['Sim.Params'] ?? '',
    supply.value,
    supply.ref,
  ).dc;
  const parameters = fields(input)['Sim.Params'] ?? '';
  const pulse = simulationSourceValues('PULSE', parameters, input.value, input.ref);
  if (
    dc < 1.8 ||
    dc > 5.5 ||
    Math.min(pulse.y1, pulse.y2) < 0 ||
    Math.max(pulse.y1, pulse.y2) > dc ||
    pulse.tr + pulse.tw + pulse.tf > pulse.per
  )
    throw new Error('Use a 1.8–5.5 V supply and a pulse within the supply rails and period.');
  const resistance = passiveValue(displayPartValue(load), 'R');
  const traces: SpiceTrace[] = [out, signal, rail].map((net, i) => ({
    label: ['V(OUT)', 'V(IN)', 'V(VCC)'][i],
    unit: 'V',
    vector: `v(${net})`,
    targets: probeNodes()
      .filter(({ node }) => node === net)
      .map(({ target }) => target),
  }));
  for (const [part, vector] of [
    [amp, 'i(vsense)'],
    [input, 'i(vin)'],
    [supply, 'i(vcc)'],
    [load, '@rload[i]'],
  ] as const)
    traces.push({
      label: `I(${part.ref})${part === amp ? ' · output' : ''}`,
      unit: 'A',
      vector,
      targets: [{ kind: 'current', id: part.id }],
      ...(part === load && {
        dissipation: {
          method: 'resistor' as const,
          positivePin: '1',
          negativePin: '2',
          positiveNode: out,
          negativeNode: '0',
        },
      }),
    });
  const vectors = traces.map((t) => t.vector).join(' ');
  return {
    modelIds: [model.id],
    compatibility: 'ps',
    stop: config.stop,
    traces,
    assumptions: [
      `${amp.ref} uses ${model.name} from ${model.file} as a unity-gain voltage follower.`,
      'The supply and input are ideal voltage sources. The load is purely resistive.',
    ],
    netlist: [
      'OpenPE MCP6001 voltage follower',
      '.include example-model-0.lib',
      `VCC ${rail} 0 DC ${dc}`,
      `VIN ${signal} 0 ${simulationSourceExpression('PULSE', parameters, input.value, input.ref)}`,
      `XAMP ${signal} ${out} ${rail} 0 outputpin ${model.name}`,
      `VSENSE outputpin ${out} 0`,
      `RLOAD ${out} 0 ${resistance}`,
      `.save ${vectors}`,
      '.control',
      'set wr_singlescale',
      'set wr_vecnames',
      'set numdgt=15',
      `tran ${transientOutputStep(config)} ${config.stop} 0 ${config.step}`,
      `wrdata waveforms.txt ${vectors}`,
      'quit',
      '.endc',
      '.end',
      '',
    ].join('\n'),
  };
}
