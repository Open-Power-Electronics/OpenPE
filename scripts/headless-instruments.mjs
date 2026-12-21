import { simulationSpiceNets } from '../plugins/spice-simulation/host/spice-format.mjs';
import { headlessTransientDeck } from './headless-transient-deck.mjs';
import { partFields } from '../lib/library.ts';
import { catalogModelFor } from '../lib/catalog-models.ts';

function finite(v) {
  if (!Number.isFinite(v)) throw new Error('Non-finite instrument parameter.');
  return v;
}
function waveform(points, stop, resistance = false) {
  if (!Array.isArray(points) || points.length < 2 || points[0]?.[0] !== 0)
    throw new Error('Specify an ordered PWL waveform beginning at zero.');
  if (resistance && points.length > 512) throw new Error('Too many load transitions.');
  let previous = -1;
  const tokens = [];
  for (const pair of points) {
    if (!Array.isArray(pair) || pair.length !== 2) throw new Error('Invalid PWL pair.');
    const [t, v] = pair;
    if (finite(t) <= previous || t > stop) throw new Error('Invalid PWL time.');
    finite(v);
    if (resistance && (v < 1e-6 || v > 1e12)) throw new Error('Invalid PWL resistance.');
    tokens.push(t, v);
    previous = t;
  }
  return 'PWL(' + tokens.join(' ') + ')';
}
function source(spec, stop) {
  if (spec.pwl === undefined) return 'DC ' + finite(spec.value);
  if (spec.value !== undefined) throw new Error('Choose DC or PWL, not both.');
  return waveform(spec.pwl, stop);
}

// The private control voltage is the resistance in ohms. A linear ramp in
// resistance is not a linear ramp in conductance. Keep the control node and
// load current meter off the submitted schematic.
function resistanceLoad(spec, stem, stop) {
  const stamps = [];
  if (spec.pwl !== undefined) {
    if (spec.value !== undefined) throw new Error('Choose constant or PWL resistance.');
    const r = 'ohms' + stem;
    stamps.push(
      'V' + r + ' ' + r + ' 0 ' + waveform(spec.pwl, stop, true),
      'B' + stem + ' ' + stem + ' 0 I={V(' + stem + ')/max(1e-6,V(' + r + '))}',
    );
  } else {
    if (finite(spec.value) <= 0) throw new Error('Invalid grounded load settings.');
    stamps.push('R' + stem + ' ' + stem + ' 0 ' + spec.value);
  }
  if (spec.parallelF !== undefined) {
    const c = finite(spec.parallelF);
    if (c < 1e-12 || c > 1e-3) throw new Error('Invalid load capacitance.');
    stamps.push('C' + stem + ' ' + stem + ' 0 ' + c);
  }
  return stamps;
}

// SPICE has no single current vector for a subcircuit. Only instrument an
// exact two-contact catalog stamp, once, and only in the requested bench.
// Keep the meter positive into physical pin 1 even when port order is 2,1.
function measureCatalogBranch(part, index, deck, nets, lines) {
  const fields = partFields(part);
  const model = catalogModelFor(fields.MPN, fields.Manufacturer);
  if (!model || model.pins.length !== 2 || Object.keys(model.unusedPins ?? {}).length) return;
  const port = model.pins.indexOf('1');
  if (port < 0 || model.pins[1 - port] !== '2') return;
  const element = 'X' + index;
  const instance = deck.modelInstances?.find((row) => row.element === element);
  if (instance?.id !== model.id || instance.ports !== 2) return;
  const at = lines.findIndex((line) => line.startsWith(element + ' '));
  const stamp = lines[at]?.trim().split(/\s+/);
  if (
    stamp?.length !== 4 ||
    stamp[3] !== model.subcircuit ||
    stamp[1] === stamp[2] ||
    model.pins.some((pin, i) => nets.node(part, pin) !== stamp[i + 1])
  )
    throw new Error('Cannot verify the two-terminal model stamp at ' + part.ref);
  const node = 'branch' + index;
  const meter = 'v' + node;
  const positive = stamp[port + 1];
  stamp[port + 1] = node;
  lines.splice(at, 1, meter + ' ' + positive + ' ' + node + ' 0', stamp.join(' '));
  return 'i(' + meter + ')';
}

// Map a compiler-generated series node back to the external terminal.
// Only the exact single series resistor in front of this C/L is eligible.
// A symbol label or a nearby resistor cannot establish current direction.
function branchTerminals(lines, element, index) {
  if (!element) return;
  const stamp = lines
    .find((l) => l.split(/\s+/)[0].toLowerCase() === element.toLowerCase())
    ?.split(/\s+/);
  if (!stamp) return;
  let [, positive, negative] = stamp;
  if (/^[cl]\d+$/i.test(element) && positive?.startsWith('series')) {
    if (positive !== 'series' + index || Number(element.slice(1)) !== index + 1) return;
    const series = lines.find((l) => l.startsWith('RSER' + index + ' '))?.split(/\s+/);
    const resistance = Number(series?.[3]);
    if (
      series?.length !== 4 ||
      series[2] !== positive ||
      !Number.isFinite(resistance) ||
      resistance <= 0
    )
      return;
    positive = series[1];
  }
  if (positive && negative && positive !== negative) return [positive, negative];
}

// The trusted host selects native fixture references and numeric stimuli. The compiler owns
// every SPICE identifier and directive. No part value, filename or caller expression is spliced in.
export function compileInstrumentBench(project, bench) {
  const { stop, step, instruments } = bench;
  if (
    !Number.isFinite(stop) ||
    !Number.isFinite(step) ||
    step <= 0 ||
    stop <= step ||
    !instruments.length
  )
    throw new Error('Invalid transient instrument settings.');
  let circuit = project.schematic;
  if (bench.storage) {
    const physical = bench.storage.refs;
    if (!Array.isArray(physical) || !physical.length)
      throw new Error('No storage capacitor is connected to the measured terminal.');
    circuit = {
      ...circuit,
      parts: circuit.parts.map((p) =>
        physical.includes(p.ref)
          ? {
              ...p,
              fields: {
                ...partFields(p),
                'OpenPE.InitialVoltage': String(finite(bench.storage.voltage)),
              },
            }
          : p,
      ),
    };
  }
  // Have the reviewed controller compiler check the applied peak, not just the
  // nominal source value stored in the project before the host attaches its instruments.
  circuit = {
    ...circuit,
    parts: circuit.parts.map((part) => {
      if (!['Simulation_SPICE:VDC', 'Simulation_SPICE:VPULSE'].includes(part.libId)) return part;
      const stimulus = instruments.find((i) => i.ref === part.ref && i.kind === 'voltage');
      if (!stimulus) return part;
      source(stimulus, stop);
      const volts = stimulus.pwl?.map((pair) => pair[1]) ?? [stimulus.value];
      if (volts.some((v) => v < 0))
        throw new Error('Negative input voltage is outside supported model coverage.');
      return {
        ...part,
        fields: {
          ...partFields(part),
          'OpenPE.ModelSource': 'basic',
          'OpenPE.SourceType': 'DC',
          'Sim.Params': 'dc=' + Math.max(...volts),
        },
      };
    }),
  };
  const { config, deck } = headlessTransientDeck(circuit, stop, step);
  const nets = simulationSpiceNets(circuit);
  const vectors = {},
    signs = {},
    units = {},
    channels = new Map(),
    bound = new Set();
  const lines = deck.netlist.split('\n');
  function channel(name, vector, unit, sign = 1) {
    if (Object.hasOwn(vectors, name)) throw new Error('Duplicate instrument channel ' + name);
    vectors[name] = vector;
    signs[name] = sign;
    units[name] = unit;
    channels.set(vector, { label: name, vector, unit });
  }
  for (const [index, spec] of instruments.entries()) {
    if (spec.parallelF !== undefined && spec.kind !== 'resistance')
      throw new Error('Load capacitance requires a resistance.');
    if (spec.pwl !== undefined && !['voltage', 'resistance'].includes(spec.kind))
      throw new Error('PWL requires a voltage or resistance instrument.');
    if (!/^[A-Za-z][A-Za-z0-9_]*$/.test(spec.name) || bound.has(spec.ref))
      throw new Error('Invalid or duplicate instrument.');
    bound.add(spec.ref);
    const part = circuit.parts.find((p) => p.ref === spec.ref);
    if (!part || part.excludeFromSimulation)
      throw new Error('Missing participating fixture ' + spec.ref);
    const a = nets.node(part, '1'),
      b = nets.node(part, '2');
    if (a === b || a === '0' || (spec.kind !== 'sense' && b !== '0'))
      throw new Error('Invalid native instrument terminals at ' + part.ref);
    if (spec.kind !== 'sense') channel(spec.name + 'V', 'v(' + a + ')', 'V');
    const current = deck.traces.find(
      (t) => t.unit === 'A' && t.targets?.some((t) => t.kind === 'current' && t.id === part.id),
    );
    const element =
      /^i\((v\d+)\)$/.exec(current?.vector)?.[1] ?? /^@(r\d+)\[i\]$/.exec(current?.vector)?.[1];
    if (!element)
      throw new Error('Expected a native voltage-source or resistor fixture at ' + part.ref);
    const at = lines.findIndex((l) => l.split(' ')[0].toLowerCase() === element);
    if (at < 0) throw new Error('Missing compiler-owned fixture stamp.');
    const stem = 'meter' + index,
      branch = 'v' + stem;
    let stamp;
    switch (spec.kind) {
      case 'voltage':
        stamp = [branch + ' ' + a + ' ' + b + ' ' + source(spec, stop)];
        channel(spec.name + 'A', 'i(' + branch + ')', 'A', -1);
        break;
      case 'probe':
        stamp = ['R' + stem + ' ' + a + ' 0 1e12'];
        break;
      case 'sense':
        stamp = [branch + ' ' + a + ' ' + b + ' 0'];
        channel(spec.name + 'A', 'i(' + branch + ')', 'A');
        break;
      case 'resistance':
        stamp = [branch + ' ' + a + ' ' + stem + ' 0', ...resistanceLoad(spec, stem, stop)];
        channel(spec.name + 'A', 'i(' + branch + ')', 'A');
        break;
      case 'current':
      case 'power': {
        let load;
        if (spec.kind === 'current' && finite(spec.value) >= 0 && finite(spec.floor) > 0)
          load =
            'B' +
            stem +
            ' ' +
            stem +
            ' 0 I={' +
            spec.value +
            '*max(0,min(1,V(' +
            stem +
            ')/' +
            spec.floor +
            '))}';
        if (spec.kind === 'power' && finite(spec.value) > 0 && finite(spec.floor) > 0)
          load =
            'B' +
            stem +
            ' ' +
            stem +
            ' 0 I={' +
            spec.value +
            '*max(V(' +
            stem +
            '),0)/max(abs(V(' +
            stem +
            ')),' +
            spec.floor +
            ')^2}';
        if (!load) throw new Error('Invalid grounded load settings.');
        stamp = [branch + ' ' + a + ' ' + stem + ' 0', load];
        channel(spec.name + 'A', 'i(' + branch + ')', 'A');
        break;
      }
      default:
        throw new Error('Unknown instrument kind.');
    }
    lines.splice(at, 1, ...stamp);
  }
  const branches = new Map();
  for (const probe of bench.stressProbes ?? []) {
    if (!/^stress[VI][0-9]+$/.test(probe.name)) throw new Error('Invalid stress probe');
    const p = circuit.parts.find((p) => p.ref === probe.ref);
    if (!p) throw new Error('Missing stress probe device ' + probe.ref);
    if (probe.kind === 'voltage') {
      const node = nets.node(p, probe.pin);
      if (node === '0') throw new Error('Unexpected grounded stress probe ' + probe.name);
      channel(probe.name, 'v(' + node + ')', 'V');
    } else if (probe.kind === 'current') {
      const trace = deck.traces.find(
        (t) => t.unit === 'A' && t.targets?.some((x) => x.kind === 'current' && x.id === p.id),
      );
      if (!trace) {
        if (!branches.has(p))
          branches.set(p, measureCatalogBranch(p, circuit.parts.indexOf(p) + 1, deck, nets, lines));
        const vector = branches.get(p);
        if (vector) {
          if (probe.directed && !['1', '2'].includes(probe.pin))
            throw new Error('No verified signed branch current at ' + p.ref + '.' + probe.pin);
          channel(probe.name, vector, 'A', probe.directed && probe.pin === '2' ? -1 : 1);
          continue;
        }
      }
      if (probe.directed) {
        // A branch sign can only be assigned to a specified physical terminal
        // when the verified compiler stamp identifies the corresponding node.
        const element =
          /^@([rcld][0-9]+)\[(?:i|id)\]$/i.exec(trace?.vector)?.[1] ??
          /^i\(([vl][0-9]+)\)$/i.exec(trace?.vector)?.[1];
        const terminals = branchTerminals(lines, element, circuit.parts.indexOf(p));
        const node = nets.node(p, probe.pin);
        if (!terminals?.includes(node))
          throw new Error('No verified signed branch current at ' + p.ref + '.' + probe.pin);
        channel(probe.name, trace.vector, 'A', node === terminals[0] ? 1 : -1);
      } else if (trace) channel(probe.name, trace.vector, 'A');
    } else throw new Error('Unknown stress probe kind.');
  }
  const traces = [...channels.values()];
  const saved = traces.map((t) => t.vector).join(' ');
  const netlist = lines
    .join('\n')
    .replace(/^\.save .+$/m, '.save ' + saved)
    .replace(/^wrdata waveforms.txt .+$/m, 'wrdata waveforms.txt ' + saved);
  return {
    config,
    deck: { ...deck, netlist, traces },
    measurement: { vectors, signs, units, instruments },
  };
}
