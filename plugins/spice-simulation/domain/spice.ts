import { passiveValue } from '../../../lib/passive-value';
import { partPinGeometry, libraries, type Circuit, type Part } from '../../../lib/circuit';
import { displayPartValue, partFields, unitPins } from '../../../lib/library/catalog';
import {
  activePassiveModel,
  canSelectPassiveSimulationModel,
  passiveConnectorSymbol,
  assertSimulationModelConfiguration,
  effectiveSimulationModelFields,
} from '../../../lib/simulation/model-source';
import {
  primitiveInitialCondition,
  spiceInitialConditions,
  type SpiceInitialCondition,
} from '../../../lib/simulation/initial-conditions';
import { child, children, val, type SExpr } from '../../../lib/kicad/sexpr';
import { onWire, samePoint } from '../../../lib/schematic/wiring';
import { edgeBounds, makeBoundsIndex, queryBoundsIndex } from '../../../lib/pcb/collision';
import { validateTransientTiming } from './spice-timing';
import { buildFollower, followerDefaults, isFollower } from './spice-follower';
import { reviewedComponent, type ReviewedComponent } from './reviewed-components';
import { powerGrounds } from './power-circuit';
import { powerProfile, powerSupportError, powerTransient, buildPowerSpice } from './spice-power';
import {
  schematicSymbols,
  type SheetPage,
  type SchematicSymbols,
} from '../../../lib/schematic/hierarchy';
import { schematicAnchors } from '../../../lib/schematic/contacts';
import { schematicConnectivity } from '../../../lib/schematic/connectivity';
import {
  participatesInSimulation,
  simulationParts,
  hasSimulationNoConnects,
} from '../../../lib/simulation/participation';
import {
  exampleSimulationProfile,
  exampleSimulationSupportError,
  exampleTransient,
  buildExampleSpice,
} from './spice-examples';
import {
  isEmcFlyback,
  emcFlybackSupportError,
  emcFlybackDefaults,
  buildEmcFlybackSpice,
} from './spice-emc-flyback';
export { validatedSimulationResult } from './waveform';

export type TransientConfig = {
  inputId: string;
  pwmId: string;
  outputId: string;
  switchId: string;
  currentId: string;
  voltage: number;
  frequency: number;
  duty: number;
  stop: number;
  step: number;
};
export type ProbeTarget = { kind: 'voltage' | 'current'; id: string; pin?: number };
export type SpiceTrace = {
  label: string;
  unit: 'V' | 'A';
  vector: string;
  targets?: ProbeTarget[];
  /** Compiler-owned dissipative path, using the same passive current convention. */
  dissipation?: {
    positivePin: string;
    negativePin: string;
    positiveNode: string;
    negativeNode: string;
    method: 'resistor' | 'diode' | 'switch' | 'mosfet';
  };
};
export type SpiceDeck = {
  modelId?: string;
  modelIds?: string[];
  compatibility?: 'ps' | 'psa';
  netlist: string;
  traces: SpiceTrace[];
  assumptions: string[];
  stop: number;
};
export type SimulationResult = {
  version: string;
  time: number[];
  traces: (SpiceTrace & { values: number[] })[];
  log: string;
  /** Signed power integrated before display reduction, over the final 20%. */
  dissipation?: {
    startS: number;
    endS: number;
    sampleCount: number;
    powers: { vector: string; powerW: number }[];
  };
};
export const SPICE_PORT = 'Connector_Generic:Conn_01x01';
export const SPICE_SWITCH = 'Transistor_FET:Q_NMOS_GDS';
export type SpiceCircuit = SchematicSymbols & { pages?: readonly SheetPage[] };

export function spiceCircuitForPages(pages: readonly SheetPage[]): SpiceCircuit {
  const symbols = schematicSymbols(pages);
  if (pages.length === 1) return symbols;
  return {
    ...symbols,
    libraries: Object.fromEntries(
      pages.flatMap(({ circuit }) => Object.entries(circuit.libraries)),
    ),
    pages,
  };
}

export const spiceLibrary = (d: SchematicSymbols, p: Part) =>
  d.symbolLibrary?.(p.id) ?? d.libraries[p.libId];

/** Shared by the reference generators, curated comparisons and basic models. */
export function spicePinSignature(pins: readonly SExpr[]) {
  return pins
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
}

export const spiceHasNoConnects = (d: SpiceCircuit) =>
  d.pages?.some(({ circuit }) => hasSimulationNoConnects(circuit)) ?? hasSimulationNoConnects(d);
/** Bind a curated sheet's intentional open pins independent of page order and IDs.
 * A wired marker is never a substitute for an unconnected device terminal. */
export function spiceNoConnectPins(d: SpiceCircuit) {
  return (d.pages?.map(({ circuit }) => circuit) ?? [d])
    .flatMap((sheet) => {
      if (!sheet.noConnects?.length) return [];
      const terminals = sheet.parts.flatMap((p) => {
        const lib = sheet.libraries[p.libId];
        const { definitions: pins, positions } = partPinGeometry(p, lib);
        return positions.map((position, i) => ({
          position,
          id: p.ref + '.' + val(child(pins[i], 'number')),
        }));
      });
      return sheet.noConnects.map((marker) => {
        const names = terminals.filter((t) => samePoint(t.position, marker)).map((t) => t.id);
        if (!names.length || sheet.wires.some((w) => onWire(marker, w)))
          throw new Error('A no-connect marker must be on an open device terminal.');
        return names.sort().join('|');
      });
    })
    .sort();
}

const supported = new Set([
  'Device:R',
  'Device:C',
  'Device:L',
  'Device:D_Schottky',
  'power:GND',
  SPICE_PORT,
  SPICE_SWITCH,
]);

export function simulationSupportError(d: SpiceCircuit): string {
  try {
    for (const p of simulationParts(d)) assertSimulationModelConfiguration(p);
  } catch (error) {
    return error instanceof Error ? error.message : 'Invalid simulation model configuration.';
  }
  if (isEmcFlyback(d)) return emcFlybackSupportError(d);
  const power = powerProfile(d);
  if (power) return powerSupportError(d, power);
  if (exampleSimulationProfile(d)) return exampleSimulationSupportError(d);
  if (isFollower(d)) {
    try {
      buildFollower(d, followerDefaults());
      return '';
    } catch (error) {
      return (error as Error).message;
    }
  }
  for (const p of simulationParts(d)) {
    const fields = partFields(p);
    const passive = activePassiveModel(fields);
    if (
      passive &&
      !canSelectPassiveSimulationModel(p, { libraries: { [p.libId]: spiceLibrary(d, p) } })
    )
      return `${p.ref}: the selected model requires supported terminals 1 and 2.`;
    const model = effectiveSimulationModelFields(p, fields, {})['Sim.Library'];
    if (model) {
      try {
        if (reviewedComponent(p, spiceLibrary(d, p))) continue;
      } catch (error) {
        return (error as Error).message;
      }
      return `${p.ref}: external model "${model}" is not included or supported. This schematic cannot be simulated here. Use a supported OpenPE simulation circuit.`;
    }
    if (!supported.has(p.libId) && !(passive && p.libId === passiveConnectorSymbol))
      return `${p.ref}: no simulation model for ${p.libId}. Use the supported symbols listed in the simulation model documentation.`;
  }
  return '';
}

export function defaultTransient(d: Circuit): TransientConfig {
  if (isEmcFlyback(d)) return emcFlybackDefaults();
  const power = powerProfile(d);
  if (power) return powerTransient(power);
  if (exampleSimulationProfile(d)) return exampleTransient(d);
  if (isFollower(d)) return followerDefaults();
  const parts = simulationParts(d);
  const ports = parts.filter((p) => p.libId === SPICE_PORT);
  const find = (pattern: RegExp) => ports.find((p) => pattern.test(p.value))?.id || '';
  return {
    inputId: find(/^VIN\b/i),
    pwmId: find(/^PWM\b/i),
    outputId: find(/^VOUT\b/i),
    switchId: parts.find((p) => p.libId === SPICE_SWITCH)?.id || '',
    currentId: parts.find((p) => p.libId === 'Device:L')?.id || '',
    voltage: 24,
    frequency: 100_000,
    duty: 50,
    stop: 0.002,
    step: 0.0000001,
  };
}

function hierarchicalSpiceNets(
  d: SpiceCircuit,
  pages: readonly SheetPage[],
  groundNames: readonly string[],
) {
  const { pins, anchors, root, join } = schematicConnectivity(pages);
  const grounds = pins.filter(({ part }) => {
    const power = child(spiceLibrary(d, part), 'power');
    return (
      (power || part.libId.startsWith('power:') || part.libId === 'Simulation_SPICE:0') &&
      (['GND', '0', ...groundNames].includes(part.value) ||
        ['power:GND', 'Simulation_SPICE:0'].includes(part.libId))
    );
  });
  if (!grounds.length) throw new Error('Add a power:GND symbol before simulating.');
  grounds.forEach(({ index }) => join(index, grounds[0].index));
  const names = new Map<number, string>([[root(grounds[0].index), '0']]);
  const name = (index: number) => {
    const key = root(index);
    if (!names.has(key)) names.set(key, `n${names.size}`);
    return names.get(key)!;
  };
  const terminals = new Map<string, Map<string, number>>();
  for (const { part, number, index } of pins) {
    const byNumber = terminals.get(part.id) ?? new Map<string, number>();
    byNumber.set(number, index);
    terminals.set(part.id, byNumber);
  }
  return {
    node(part: Part, pin: string) {
      const index = terminals.get(part.id)?.get(pin);
      if (index === undefined) throw new Error(`${part.ref}: missing simulation pin ${pin}.`);
      return name(index);
    },
    probeNodes() {
      const entries: { node: string; target: ProbeTarget; label?: string }[] = [];
      for (const { circuit } of pages) {
        for (const item of [...circuit.wires, ...circuit.labels, ...circuit.junctions]) {
          entries.push({
            node: name(anchors.get(item.id)!),
            target: { kind: 'voltage', id: item.id },
            ...('text' in item && typeof item.text === 'string' && { label: item.text }),
          });
        }
        for (const p of simulationParts(circuit)) {
          [...(terminals.get(p.id) ?? [])].forEach(([number, index], pin) =>
            entries.push({
              node: name(index),
              target: { kind: 'voltage', id: p.id, pin },
              label: `${p.ref}:${number}`,
            }),
          );
        }
      }
      return entries;
    },
  };
}

/** Only anchors connect crossings: endpoints, pins, labels and explicit junctions. */
export function spiceNets(d: SpiceCircuit, groundNames: readonly string[] = []) {
  if (d.pages) return hierarchicalSpiceNets(d, d.pages, groundNames);
  const { points, add, root, join } = schematicAnchors(null);
  const wires = d.wires.map((w) => {
    const a = add(w.a),
      b = add(w.b);
    join(a, b);
    return a;
  });
  const pins = new Map<string, Map<string, number>>();
  for (const p of d.parts) {
    const { definitions, positions } = partPinGeometry(p, d.libraries[p.libId]);
    pins.set(
      p.id,
      new Map(definitions.map((pin, i) => [val(child(pin, 'number')), add(positions[i])])),
    );
  }
  const labels = d.labels.map((l) => add(l));
  d.junctions.forEach(add);
  const pointIndex = makeBoundsIndex(
    points.map((point, index) => ({
      ...edgeBounds([point, point]),
      index,
    })),
  );
  const wireIndex = makeBoundsIndex(
    d.wires.map((wire, index) => ({
      ...edgeBounds([wire.a, wire.b]),
      index,
    })),
  );
  let work = 0;
  const spend = () => {
    if (++work > 2_000_000)
      throw new Error('Simulation netlist exceeds its connectivity work limit.');
  };
  points.forEach((p, i) => {
    const bounds = edgeBounds([p, p]);
    const nearbyPoints: number[] = [];
    queryBoundsIndex(
      pointIndex,
      bounds,
      0.0001,
      ({ index }) => {
        if (index < i && samePoint(p, points[index])) nearbyPoints.push(index);
      },
      spend,
    );
    for (const index of nearbyPoints.sort((a, b) => a - b)) join(i, index);
    const nearbyWires: number[] = [];
    queryBoundsIndex(
      wireIndex,
      bounds,
      0.0001,
      ({ index }) => {
        if (onWire(p, d.wires[index])) nearbyWires.push(index);
      },
      spend,
    );
    for (const index of nearbyWires.sort((a, b) => a - b)) join(i, wires[index]);
  });
  const names = new Map<string, number>();
  d.labels.forEach((l, i) => {
    const labelName = groundNames.includes(l.text) ? 'GND' : l.text;
    const previous = names.get(labelName);
    if (previous !== undefined) join(labels[i], previous);
    names.set(labelName, labels[i]);
  });
  const grounds: number[] = [];
  for (const p of d.parts) {
    const lib = d.libraries[p.libId];
    if (!child(lib, 'power') && !p.libId.startsWith('power:') && p.libId !== 'Simulation_SPICE:0')
      continue;
    const pin = pins.get(p.id);
    if (pin?.size !== 1 || p.value === 'PWR_FLAG') continue;
    const index = [...pin.values()][0];
    const powerName = groundNames.includes(p.value) ? 'GND' : p.value;
    const previous = names.get(powerName);
    if (previous !== undefined) join(index, previous);
    names.set(powerName, index);
    if (
      p.value === 'GND' ||
      p.value === '0' ||
      p.libId === 'power:GND' ||
      p.libId === 'Simulation_SPICE:0' ||
      groundNames.includes(p.value)
    )
      grounds.push(index);
  }
  if (!grounds.length) throw new Error('Add a power:GND symbol before simulating.');
  grounds.forEach((n) => join(n, grounds[0]));
  const nodeNames = new Map<number, string>([[root(grounds[0]), '0']]);
  const name = (index: number) => {
    const r = root(index);
    if (!nodeNames.has(r)) nodeNames.set(r, `n${nodeNames.size}`);
    return nodeNames.get(r)!;
  };
  const node = (p: Part, pin: string) => {
    const index = pins.get(p.id)?.get(pin);
    if (index === undefined) throw new Error(`${p.ref}: missing simulation pin ${pin}.`);
    return name(index);
  };
  const probeNodes = () => {
    const entries: { node: string; target: ProbeTarget; label?: string }[] = [];
    const addTarget = (index: number, id: string, pin?: number, label?: string) =>
      entries.push({
        node: name(index),
        target: { kind: 'voltage', id, ...(pin === undefined ? {} : { pin }) },
        label,
      });
    d.wires.forEach((w, i) => addTarget(wires[i], w.id));
    d.labels.forEach((l, i) => addTarget(labels[i], l.id, undefined, l.text));
    simulationParts(d).forEach((p) =>
      [...pins.get(p.id)!.entries()].forEach(([number, index], i) =>
        addTarget(index, p.id, i, `${p.ref}:${number}`),
      ),
    );
    const junctionStart = points.length - d.junctions.length;
    d.junctions.forEach((j, i) => addTarget(junctionStart + i, j.id));
    return entries;
  };
  return { node, probeNodes };
}
/** Model-owned reference selection never changes native electrical joins. */
export const simulationSpiceNets = (d: SpiceCircuit) =>
  spiceNets(d, isEmcFlyback(d) ? ['PGND'] : powerGrounds(powerProfile(d) ?? ''));

export function buildSpiceDeck(d: SpiceCircuit, input: unknown): SpiceDeck {
  if (!input || typeof input !== 'object' || Array.isArray(input))
    throw new Error('Invalid transient settings.');
  const c = input as TransientConfig;
  const fields = [
    'inputId',
    'pwmId',
    'outputId',
    'switchId',
    'currentId',
    'voltage',
    'frequency',
    'duty',
    'stop',
    'step',
  ];
  if (Object.keys(c).length !== fields.length || Object.keys(c).some((k) => !fields.includes(k)))
    throw new Error('Unknown or missing transient settings.');
  for (const p of simulationParts(d)) assertSimulationModelConfiguration(p);
  if (isEmcFlyback(d)) return buildEmcFlybackSpice(d, c);
  const power = powerProfile(d);
  if (power) return buildPowerSpice(d, c, power);
  if (exampleSimulationProfile(d)) return buildExampleSpice(d, c);
  if (isFollower(d)) return buildFollower(d, c);
  for (const [key, lo, hi] of [
    ['voltage', 0.01, 1000],
    ['duty', 1, 99],
  ] as const) {
    if (typeof c[key] !== 'number' || !Number.isFinite(c[key]) || c[key] < lo || c[key] > hi)
      throw new Error(`${key} must be between ${lo} and ${hi}.`);
  }
  if (typeof c.frequency !== 'number' || !Number.isFinite(c.frequency) || c.frequency <= 0)
    throw new Error('Frequency must be a positive finite number.');
  const period = 1 / c.frequency;
  const edge = period / 1000;
  const pulseWidth = (period * c.duty) / 100 - edge;
  if (!Number.isFinite(period) || !Number.isFinite(pulseWidth) || !(pulseWidth > 0) || !(edge > 0))
    throw new Error('Frequency must produce a positive finite PWM period, pulse and edge.');
  validateTransientTiming(c);
  if (spiceHasNoConnects(d))
    throw new Error(
      'Simulation does not support no-connect markers. Remove unused components and their markers from the simulation circuit.',
    );
  // Report missing external models before comparing unrelated upstream symbol graphics.
  // Imported KiCad demos are not automatically executable simulation projects.
  const unsupported = simulationSupportError(d);
  if (unsupported) throw new Error(unsupported);
  const external = new Map<string, ReviewedComponent>();
  for (const p of simulationParts(d)) {
    // A matching library ID alone cannot establish an electrical pin mapping.
    const pinSignature = (lib: SExpr) => spicePinSignature(unitPins(lib, p.unit || 1));
    const connector =
      p.libId === passiveConnectorSymbol &&
      activePassiveModel(partFields(p)) &&
      canSelectPassiveSimulationModel(p, { libraries: { [p.libId]: spiceLibrary(d, p) } });
    if (
      !connector &&
      ((p.unit || 1) !== 1 || pinSignature(spiceLibrary(d, p)) !== pinSignature(libraries[p.libId]))
    )
      throw new Error(
        `${p.ref}: modified pin definitions are not supported by this simulation model.`,
      );
    const reviewed = reviewedComponent(p, spiceLibrary(d, p));
    if (reviewed) {
      external.set(p.id, reviewed);
      continue;
    }
    if (
      [
        ...Object.keys(effectiveSimulationModelFields(p, partFields(p), {})).filter(
          (key) => partFields(p)['OpenPE.ModelSource'] !== 'basic' || key !== 'Sim.Params',
        ),
        ...children(spiceLibrary(d, p), 'property').map((property) => val(property)),
      ].some((k) => /^spice|^sim[._]/i.test(k))
    )
      throw new Error(
        `${p.ref}: custom SPICE fields are not supported; remove them before using the ideal switching model.`,
      );
  }
  const get = (id: string, libId: string, label: string) => {
    const p = simulationParts(d).find((p) => p.id === id && p.libId === libId);
    if (!p) throw new Error(`Choose a ${label}.`);
    return p;
  };
  const source = get(c.inputId, SPICE_PORT, 'DC input terminal');
  const pwm = get(c.pwmId, SPICE_PORT, 'PWM terminal');
  const output = get(c.outputId, SPICE_PORT, 'voltage probe terminal');
  const sw = get(c.switchId, SPICE_SWITCH, 'switch');
  const inductor = get(c.currentId, 'Device:L', 'current probe inductor');
  if ((activePassiveModel(partFields(inductor)) ?? 'L') !== 'L')
    throw new Error('The Buck current probe requires an inductor model.');
  if (simulationParts(d).filter((p) => p.libId === SPICE_SWITCH).length !== 1)
    throw new Error('This model supports exactly one PWM-controlled switch.');
  const { node, probeNodes } = spiceNets(d);
  const vin = node(source, '1'),
    gate = node(sw, '1'),
    drain = node(sw, '2'),
    switching = node(sw, '3'),
    out = node(output, '1');
  if (
    new Set(['0', vin, gate, switching, out]).size !== 5 ||
    drain !== vin ||
    node(pwm, '1') !== gate
  )
    throw new Error(
      'For a high-side Buck, connect input to switch pin 2 (drain), PWM to pin 1 (gate), and keep output, ground and pin 3 (source) on separate nets.',
    );
  const modelIds = [...new Set([...external.values()].map(({ id }) => id))];
  const lines = [
    external.size ? 'OpenPE high-side Buck transient' : 'OpenPE ideal switching transient',
    '.options reltol=0.001 abstol=1e-9',
    ...modelIds.map((_, i) => `.include example-model-${i}.lib`),
  ];
  const initialConditions: SpiceInitialCondition[] = [];
  const adjacency = new Map<string, Set<string>>();
  const connect = (a: string, b: string) => {
    for (const [x, y] of [
      [a, b],
      [b, a],
    ]) {
      if (!adjacency.has(x)) adjacency.set(x, new Set());
      adjacency.get(x)!.add(y);
    }
  };
  const identifiers = new Map<string, string>();
  const currentTraces: SpiceTrace[] = [];
  d.parts.forEach((p, i) => {
    if (!participatesInSimulation(p)) return;
    const selectedModel = activePassiveModel(partFields(p));
    const kind =
      selectedModel ??
      (p.libId === 'Device:R'
        ? 'R'
        : p.libId === 'Device:C'
          ? 'C'
          : p.libId === 'Device:L'
            ? 'L'
            : null);
    if (kind || p.libId === 'Device:D_Schottky') {
      const a = node(p, '1'),
        b = node(p, '2');
      if (a === b) throw new Error(`${p.ref}: both pins are on the same net.`);
      if ([a, b].includes(gate))
        throw new Error(
          `${p.ref}: the ideal gate drive must connect only to the switch gate and PWM terminal.`,
        );
      connect(a, b);
      const reviewed = external.get(p.id);
      if (reviewed) {
        // A series 0 V source measures total terminal current, including
        // shunt capacitance, independently of the library's internal names.
        const sense = `VSENSE${i + 1}`;
        const internal = `terminal${i + 1}`;
        const [positive, negative] = reviewed.pins.map((pin) => node(p, pin));
        const prefix = reviewed.device === 'SUBCKT' ? 'X' : 'D';
        lines.push(
          `${sense} ${positive} ${internal} 0`,
          `${prefix}${i + 1} ${internal} ${negative} ${reviewed.name}`,
        );
        identifiers.set(p.id, sense);
        currentTraces.push({
          label: `I(${p.ref}) · pin ${reviewed.pins.join(' → ')}`,
          unit: 'A',
          vector: `i(${sense.toLowerCase()})`,
          targets: [{ kind: 'current', id: p.id }],
        });
        return;
      }
      const name = `${kind || 'D'}${i + 1}`;
      identifiers.set(p.id, name);
      const positive = kind ? a : b;
      const initial =
        kind === 'C' || kind === 'L'
          ? primitiveInitialCondition(kind, effectiveSimulationModelFields(p, partFields(p)), p.ref)
          : undefined;
      if (initial !== undefined && (kind === 'C' || kind === 'L'))
        initialConditions.push({
          kind,
          positive: positive,
          negative: b,
          value: initial,
        });
      lines.push(
        kind
          ? `${name} ${positive} ${b} ${passiveValue(selectedModel || partFields(p)['OpenPE.ModelSource'] === 'basic' ? displayPartValue(p) : p.value, kind)}${initial === undefined ? '' : ` IC=${initial}`}`
          : `${name} ${positive} ${a} OPENPE_DIODE`,
      );
      currentTraces.push({
        label: `I(${p.ref}) · pin ${kind ? '1 → 2' : '2 → 1'}`,
        unit: 'A',
        vector:
          kind === 'L'
            ? `i(${name.toLowerCase()})`
            : `@${name.toLowerCase()}[${kind ? 'i' : 'id'}]`,
        targets: [{ kind: 'current', id: p.id }],
        ...((kind === 'R' || !kind) && {
          dissipation: {
            positivePin: kind ? '1' : '2',
            negativePin: kind ? '2' : '1',
            positiveNode: positive,
            negativeNode: kind ? b : a,
            method: kind ? ('resistor' as const) : ('diode' as const),
          },
        }),
      });
    }
  });
  connect(vin, '0');
  connect(gate, switching);
  connect(drain, switching);
  const seen = new Set(['0']);
  const queue = ['0'];
  for (let i = 0; i < queue.length; i++)
    for (const n of adjacency.get(queue[i]) || [])
      if (!seen.has(n)) {
        seen.add(n);
        queue.push(n);
      }
  for (const p of simulationParts(d))
    for (const pin of unitPins(spiceLibrary(d, p))) {
      if (!seen.has(node(p, val(child(pin, 'number')))))
        throw new Error(
          `${p.ref}: disconnected circuit island. Connect it or remove it before simulating.`,
        );
    }
  const transistor = external.get(sw.id);
  const drive = transistor?.source === 'vishay' ? 4.5 : 10;
  const genericDiodes = simulationParts(d).some(
    (p) => p.libId === 'Device:D_Schottky' && !external.has(p.id),
  );
  lines.push(
    `VINPUT ${vin} 0 DC ${c.voltage}`,
    `VPWM ${gate} ${switching} PULSE(0 ${drive} ${period / 10} ${edge} ${edge} ${pulseWidth} ${period})`,
    `VSENSESW ${drain} sensesw 0`,
    ...(transistor
      ? [`XMAIN sensesw ${gate} ${switching} ${transistor.name}`]
      : [
          `SMAIN sensesw ${switching} ${gate} ${switching} OPENPE_SWITCH`,
          '.model OPENPE_SWITCH SW(Ron=0.02 Roff=1e9 Vt=5 Vh=0)',
        ]),
    ...(genericDiodes ? ['.model OPENPE_DIODE D(Is=1e-6 N=1.05 Rs=0.02 Cjo=0 Tt=0)'] : []),
  );
  const traces: SpiceTrace[] = [
    { label: `V(${output.ref})`, unit: 'V', vector: `v(${out})` },
    { label: `V(${sw.ref}:S)`, unit: 'V', vector: `v(${switching})` },
    {
      label: `I(${inductor.ref}) · pin 1 → 2`,
      unit: 'A',
      vector: `i(${identifiers.get(inductor.id)!.toLowerCase()})`,
      targets: [{ kind: 'current', id: inductor.id }],
    },
  ];
  for (const entry of probeNodes()) {
    if (entry.node === '0' || !seen.has(entry.node)) continue;
    const vector = `v(${entry.node})`;
    let trace = traces.find((t) => t.vector === vector);
    if (!trace) {
      trace = { label: `V(${entry.label || entry.node})`, unit: 'V', vector, targets: [] };
      traces.push(trace);
    }
    if (d.labels.some((l) => l.id === entry.target.id)) trace.label = `V(${entry.label})`;
    (trace.targets ||= []).push(entry.target);
  }
  currentTraces.push({
    label: `I(${source.ref}) · into DC source`,
    unit: 'A',
    vector: 'i(vinput)',
    targets: [{ kind: 'current', id: source.id }],
  });
  currentTraces.push(
    {
      label: `I(${sw.ref}) · pin 2 → 3`,
      unit: 'A',
      vector: 'i(vsensesw)',
      targets: [{ kind: 'current', id: sw.id }],
      ...(!transistor && {
        dissipation: {
          positivePin: '2',
          negativePin: '3',
          positiveNode: drain,
          negativeNode: switching,
          method: 'switch' as const,
        },
      }),
    },
    {
      label: `I(${pwm.ref}) · into PWM source`,
      unit: 'A',
      vector: 'i(vpwm)',
      targets: [{ kind: 'current', id: pwm.id }],
    },
  );
  for (const trace of currentTraces)
    if (!traces.some((t) => t.vector === trace.vector)) traces.push(trace);
  const vectors = traces.map((t) => t.vector).join(' ');
  const sampleStep = Math.min(c.step, c.stop);
  const initialization = spiceInitialConditions(initialConditions);
  lines.push(
    ...initialization.lines,
    `.save ${vectors}`,
    '.control',
    'set wr_singlescale',
    'set wr_vecnames',
    'set numdgt=15',
    `tran ${sampleStep} ${c.stop} 0 ${c.step}${initialization.uic ? ' uic' : ''}`,
    `wrdata waveforms.txt ${vectors}`,
    'quit',
    '.endc',
    '.end',
    '',
  );
  return {
    netlist: lines.join('\n'),
    traces,
    stop: c.stop,
    ...(modelIds.length && { modelIds, compatibility: 'ps' as const }),
    assumptions: [
      ...simulationParts(d).flatMap((p) => {
        const model = external.get(p.id);
        return model
          ? [
              `${p.ref} uses ${model.name} from ${model.file}. The file fixes the component parameters.`,
            ]
          : [];
      }),
      ...(!transistor
        ? [
            `${sw.ref}: ideal voltage-controlled switch, Ron 20 mΩ / Roff 1 GΩ; no MOSFET body diode or switching losses.`,
          ]
        : []),
      ...(genericDiodes
        ? [
            'Diodes without a library use Is 1 µA, N 1.05, Rs 20 mΩ and no charge storage or junction capacitance.',
          ]
        : []),
      'Passives without a library use schematic values. Ratings after / are ignored. No ESR, winding resistance, saturation or thermal model is added.',
      `PWM is a 0–${drive} V source referenced to the switch source. DC operating point precedes the transient. Operation is open-loop.`,
    ],
  };
}
