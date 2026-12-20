import {
  catalogModelFor,
  catalogPinsMatch,
  catalogSimulationFields,
} from '../../../lib/catalog-models';
import { reopenParameterModel } from '../../../lib/catalog-rules';
import { numericSimulationParameters as parameters } from '../../../lib/simulation-parameters';
import {
  simulationSourceValues,
  simulationSourceExpression,
} from '../../../lib/simulation-source-parameters';
import {
  primitiveInitialCondition,
  spiceInitialConditions,
  type SpiceInitialCondition,
} from '../../../lib/simulation-initial-conditions';
import {
  activePassiveModel,
  canSelectPassiveSimulationModel,
  passiveConnectorSymbol,
  assertSimulationModelConfiguration,
  effectiveSimulationModelFields,
} from '../../../lib/simulation-model-source';
import {
  simulationNumberLiteral as literal,
  simulationNumber as exampleNumber,
  simulationParameterValue,
} from '../../../lib/simulation-parameters';
import { libraries, type Circuit, type Part } from '../../../lib/circuit';
import { displayPartValue, partFields, unitGraphics } from '../../../lib/library';
import { child, children, val } from '../../../lib/sexpr';
import { schematicTexts } from '../../../lib/schematic-text';
import {
  passiveValue,
  spiceLibrary,
  spiceNets,
  type SpiceCircuit,
  type SpiceDeck,
  type SpiceTrace,
  type TransientConfig,
} from './spice';
import referenceSnapshot from '../../../lib/reference-simulation.json';
import { transientOutputStep, validateTransientTiming } from './spice-timing';
import { lm2596AdjustableDerivedModel } from '../../../lib/reference-models';
import {
  participatesInSimulation,
  simulationParts,
  simulationNoConnectIssue,
} from '../../../lib/simulation-participation';

type Definition = {
  ref: string;
  libId: string;
  signature: string;
  kind: string;
  terminals: string[];
  pinOrder: string[];
  openCircuitPins?: string[];
  sim: Record<string, string>;
  modelId: string;
  modelName: string;
  value: string;
};
type Profile = {
  id: string;
  title: string;
  stop: number;
  step: number;
  parts: Definition[];
  directives: string[];
  options: Record<string, string>;
  initialConditions?: boolean;
  input?: { pin: string; minimum: number; maximum: number; initialLimit: number };
  magnetic?: { ref: string };
};
function stringRecord(input: Record<string, unknown>): Record<string, string> {
  return Object.fromEntries(
    Object.entries(input).map(([key, value]): [string, string] => {
      if (typeof value !== 'string') throw new Error('Invalid bundled simulation field.');
      return [key, value];
    }),
  );
}
const profiles: Profile[] = referenceSnapshot.profiles.map((profile) => ({
  ...profile,
  options: stringRecord(profile.options),
  parts: profile.parts.map((part) => ({
    ...part,
    sim: stringRecord(part.sim),
  })),
}));
function signature(d: Circuit, p: Part) {
  const definition = spiceLibrary(d, p);
  if (!definition) return '';
  return unitGraphics(definition, p.unit || 1)
    .flatMap((s) => children(s, 'pin'))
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
function fields(
  d: Circuit,
  p: Part,
  reviewedDefaults?: Record<string, string>,
): Record<string, string> {
  return effectiveSimulationModelFields(
    p,
    {
      ...Object.fromEntries(
        children(spiceLibrary(d, p) ?? [], 'property').map((v) => [val(v), val(v, 2)]),
      ),
      ...partFields(p),
    },
    reviewedDefaults,
  );
}
export function exampleSimulationProfile(d: Circuit) {
  // Model support follows the pinned library identity and physical terminals,
  // not a project UUID, fixed reference list or provenance extension. A resistor
  // placed from the bundled library remains simulatable in an edited example.
  const candidates = profiles.filter((p) => p.id.startsWith('reference-'));
  const controllerLibraries = new Set(
    candidates.flatMap((profile) =>
      profile.parts.filter((def) => def.kind === 'X').map((def) => def.sim['Sim.Library']),
    ),
  );
  // Recognize a disabled or mistyped known device for an explicit validation
  // error too. Only exact reviewed bindings below can produce a runnable model.
  const isKnownController = (p: Part, def: Definition) =>
    def.kind === 'X' &&
    signature(d, p) === def.signature &&
    (fields(d, p)['Sim.Library'] === def.sim['Sim.Library'] || p.libId === def.libId);
  const controller = d.parts.find(
    (p) =>
      controllerLibraries.has(fields(d, p)['Sim.Library']) ||
      candidates.some((profile) => profile.parts.some((def) => isKnownController(p, def))),
  );
  const base = controller
    ? candidates.find((profile) => profile.parts.some((def) => isKnownController(controller, def)))
    : undefined;
  if (controller && !base) return undefined;
  const known = candidates.flatMap((p) => p.parts);
  const parts = d.parts.map((p) => {
    const actualSignature = signature(d, p);
    if (!participatesInSimulation(p))
      return {
        ref: p.ref,
        libId: p.libId,
        signature: actualSignature,
        kind: 'excluded',
        terminals: [],
        pinOrder: [],
        sim: {},
        modelId: '',
        modelName: '',
        value: p.value,
      };
    const binding = fields(d, p);
    const exact = catalogModelFor(binding.MPN ?? '', binding.Manufacturer ?? '');
    const matched =
      exact &&
      binding['Sim.Library'] === catalogSimulationFields(exact)['Sim.Library'] &&
      binding['Sim.Name'] === exact.subcircuit;
    if (matched || binding['Sim.Library']?.startsWith('models/catalog-rule-')) {
      const definitions = unitGraphics(spiceLibrary(d, p), p.unit || 1).flatMap((u) =>
        children(u, 'pin'),
      );
      const physical = Object.fromEntries(
        definitions.map((pin) => [val(child(pin, 'number')), val(child(pin, 'name'))]),
      );
      const item = exact ?? reopenParameterModel(binding, physical);
      if (
        !item ||
        binding['Sim.Library'] !== catalogSimulationFields(item)['Sim.Library'] ||
        binding['Sim.Name'] !== item.subcircuit
      )
        throw new Error(p.ref + ': invalid registered model identity.');
      if (item.rule && definitions.length !== Object.keys(physical).length)
        throw new Error(p.ref + ': ambiguous nominal device pins.');
      if (!catalogPinsMatch(item, physical))
        throw new Error(
          p.ref + ': physical pin map differs from the verified ' + item.family + ' package.',
        );
      return {
        ref: p.ref,
        libId: p.libId,
        signature: actualSignature,
        kind: 'X',
        terminals: item.pins,
        pinOrder: item.pins,
        openCircuitPins: item.openCircuitPins,
        sim: catalogSimulationFields(item),
        modelId: item.id,
        modelName: item.subcircuit,
        value: p.value,
      };
    }
    const definition = known.find(
      (def) =>
        def.signature === actualSignature &&
        (def.kind === 'X'
          ? binding['Sim.Library'] === def.sim['Sim.Library'] &&
            binding['Sim.Name'] === def.sim['Sim.Name']
          : def.libId === p.libId),
    );
    const connectorModel =
      p.libId === passiveConnectorSymbol && canSelectPassiveSimulationModel(p, d)
        ? activePassiveModel(partFields(p))
        : undefined;
    if (definition && !connectorModel) return { ...definition, ref: p.ref, libId: p.libId };
    const kind = /^Device:([RCL])$/.exec(p.libId)?.[1];
    if (
      connectorModel ||
      (kind && libraries[p.libId] && signature({ ...d, libraries }, p) === actualSignature)
    )
      return {
        ref: p.ref,
        libId: p.libId,
        signature: actualSignature,
        kind: connectorModel ?? kind!,
        terminals: ['1', '2'],
        pinOrder: ['1', '2'],
        sim: {},
        modelId: '',
        modelName: '',
        value: p.value,
      };
    return {
      ref: p.ref,
      libId: p.libId,
      signature: actualSignature,
      kind: 'unsupported',
      terminals: [],
      pinOrder: [],
      sim: {},
      modelId: '',
      modelName: '',
      value: p.value,
    };
  });
  if (!base) {
    // A native grounded voltage source plus reviewed lumped parts also forms a useful bench.
    if (
      !parts.some((p) => p.kind === 'V') ||
      !parts.some((p) => ['R', 'L', 'C'].includes(p.kind)) ||
      parts.some(
        (p) =>
          !['V', 'R', 'C', 'L', 'D', 'power', 'excluded'].includes(p.kind) &&
          !p.modelId.startsWith('catalog-'),
      )
    )
      return undefined;
    return {
      id: 'reference-lumped',
      title: 'Lumped circuit',
      parts,
      stop: 0.01,
      step: 1e-6,
      directives: [],
      options: parts.some((p) => p.modelId.startsWith('catalog-'))
        ? { method: 'gear', reltol: '0.005', itl4: '200', rshunt: '1e9', cshunt: '2f' }
        : { method: 'gear' },
      initialConditions: parts.some((p) => p.modelId.startsWith('catalog-')),
    } as Profile;
  }
  const activeModels = new Set(parts.filter((p) => p.kind === 'X').map((p) => p.modelId));
  const participating = candidates.filter((candidate) =>
    candidate.parts.some((p) => p.kind === 'X' && activeModels.has(p.modelId)),
  );
  const magnetic = parts.find((p) => p.kind === 'T');
  return {
    ...base,
    options: Object.assign({}, ...participating.map((p) => p.options)),
    parts,
    ...(base.magnetic && magnetic ? { magnetic: { ...base.magnetic, ref: magnetic.ref } } : {}),
  };
}
export function exampleTransient(d: Circuit): TransientConfig {
  const profile = exampleSimulationProfile(d)!;
  return {
    inputId: '',
    pwmId: '',
    outputId: '',
    switchId: '',
    currentId: '',
    voltage: 1,
    frequency: 1000,
    duty: 50,
    stop: profile.stop,
    step: profile.step,
  };
}
function modelParameters(text: string, expected: string) {
  // This exact upstream legacy selector is metadata, not a subcircuit parameter.
  if (expected === 'type="X" model="OPAMP" lib=""') {
    if (text !== expected) throw new Error('Unsupported legacy model selector.');
    return {};
  }
  return parameters(
    text,
    [...expected.matchAll(/([a-z][a-z0-9]*)\s*=/gi)].map((v) => v[1].toLowerCase()),
  );
}
function passive(d: Circuit, p: Part, def: Pick<Definition, 'kind'>) {
  const model = activePassiveModel(partFields(p));
  if (model) return String(passiveValue(displayPartValue(p), model));
  const text = (fields(d, p)['Sim.Params'] || p.value).trim();
  const load = text.match(
    new RegExp(
      `^r\\s*=\\s*'time\\s*>\\s*(${literal})\\s*\\?\\s*(${literal})\\s*:\\s*(${literal})'$`,
      'i',
    ),
  );
  if (load && def.kind === 'R') {
    const [time, high, low] = load.slice(1).map(exampleNumber);
    if (time < 0 || high <= 0 || low <= 0)
      throw new Error(`${p.ref}: load resistance must be positive.`);
    return `r={time > ${time} ? ${high} : ${low}}`;
  }
  const input = text.includes('=')
    ? parameters(text, [def.kind.toLowerCase()])[def.kind.toLowerCase()]
    : exampleNumber(text.replace(/(?:ohms?|Ω|[FH])$/i, ''));
  if (!Number.isFinite(input) || input <= 0)
    throw new Error(`${p.ref}: passive value must be positive.`);
  return String(input);
}
function seriesResistance(d: Circuit, p: Part) {
  const text = fields(d, p)['OpenPE.SeriesResistance'];
  if (text === undefined) return 0;
  return simulationParameterValue('OpenPE.SeriesResistance', text, p.ref);
}
function initialVoltage(d: Circuit, p: Part) {
  const text = fields(d, p)['OpenPE.InitialVoltage'];
  if (text === undefined) return undefined;
  return simulationParameterValue('OpenPE.InitialVoltage', text, p.ref);
}
function magneticValues(d: Circuit, p: Part) {
  // Preserve the intended SI literal rather than serializing floating-point
  // multiplication noise (100u must compile as 0.0001).
  const inductance = String(Number(Number(passive(d, p, { kind: 'L' })).toPrecision(15)));
  const coupling = simulationParameterValue(
    'OpenPE.Coupling',
    fields(d, p)['OpenPE.Coupling'] ?? '',
    p.ref,
  );
  return { inductance, coupling };
}
function source(d: Circuit, p: Part) {
  const f = fields(d, p),
    type = f['Sim.Type'];
  return simulationSourceExpression(type, f['Sim.Params'] || '', p.value, p.ref);
}
const annotations = (d: SpiceCircuit) =>
  (d.pages?.map(({ circuit }) => circuit) ?? [d]).flatMap((sheet) =>
    schematicTexts(sheet.original),
  );

function validate(d: SpiceCircuit, profile: Profile) {
  for (const p of simulationParts(d)) {
    assertSimulationModelConfiguration(p);
    const original = profile.parts.find((v) => v.ref === p.ref)!;
    const model = activePassiveModel(partFields(p));
    const def =
      model && ['R', 'C', 'L'].includes(original.kind) ? { ...original, kind: model } : original;
    if (model && def === original)
      throw new Error(`${p.ref}: the example requires its original simulation device.`);
    if (def.kind === 'unsupported')
      throw new Error(`${p.ref}: unsupported model identity or simulation field for ${p.libId}.`);
    const signature = unitGraphics(spiceLibrary(d, p), p.unit || 1)
      .flatMap((s) => children(s, 'pin'))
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
    if ((p.unit || 1) !== 1 || def.signature !== signature)
      throw new Error(`${p.ref}: unsupported electrical pin definitions.`);
    if (profile.id.startsWith('reference-') && def.kind === 'X' && p.value !== def.value)
      throw new Error(`${p.ref}: restore the allowlisted controller identity before simulating.`);
    const defaults = def.sim as Record<string, string>;
    const sim = fields(d, p, defaults),
      expected =
        partFields(p)['OpenPE.ModelSource'] === 'basic' || model
          ? effectiveSimulationModelFields(
              p,
              {
                ...defaults,
                'OpenPE.ModelSource': 'basic',
                ...(model ? { 'OpenPE.PassiveModel': model } : {}),
                ...(partFields(p)['OpenPE.SourceType']
                  ? { 'OpenPE.SourceType': partFields(p)['OpenPE.SourceType'] }
                  : {}),
              },
              defaults,
            )
          : defaults;
    for (const key of new Set([...Object.keys(sim), ...Object.keys(expected)])) {
      if (
        /^spice|^sim[._]/i.test(key) &&
        key !== 'Sim.Params' &&
        !(
          key === 'Sim.Type' &&
          def.kind === 'V' &&
          partFields(p)['OpenPE.SourceType'] &&
          !sim['Sim.Library']
        ) &&
        sim[key] !== expected[key]
      )
        throw new Error(`${p.ref}: unsupported simulation field or pin assignment ${key}.`);
    }
    if (['R', 'C', 'L'].includes(def.kind)) {
      passive(d, p, def);
      seriesResistance(d, p);
      if (def.kind === 'C' || def.kind === 'L')
        primitiveInitialCondition(def.kind, fields(d, p), p.ref);
    } else if (def.kind === 'V') source(d, p);
    else if (def.kind === 'T') magneticValues(d, p);
    else {
      const actualParameters = modelParameters(
        sim['Sim.Params'] || '',
        expected['Sim.Params'] || '',
      );
      if (profile.id.startsWith('reference-') && def.kind === 'X') {
        const allowedParameters = modelParameters(
          expected['Sim.Params'] || '',
          expected['Sim.Params'] || '',
        );
        if (
          Object.keys(actualParameters).some(
            (key) => actualParameters[key] !== allowedParameters[key],
          )
        )
          throw new Error(
            `${p.ref}: internal controller parameters are fixed for this allowlisted model profile.`,
          );
      }
    }
  }
  if (profile.input) {
    const active = simulationParts(d);
    const sourceDefinitions = profile.parts.filter(
      (p) => p.kind === 'V' && active.some((part) => part.ref === p.ref),
    );
    if (!sourceDefinitions.length)
      throw new Error('Include a grounded input voltage source for the controller circuit.');
    const nets = spiceNets(d);
    const sources = new Map<string, { minimum: number; maximum: number }>();
    for (const definition of sourceDefinitions) {
      const sourcePart = active.find((part) => part.ref === definition.ref)!;
      if (nets.node(sourcePart, '2') !== '0')
        throw new Error(sourcePart.ref + ': ground the input voltage source return.');
      const f = fields(d, sourcePart),
        type = f['Sim.Type'];
      const v = simulationSourceValues(
        type,
        f['Sim.Params'] || '',
        sourcePart.value,
        sourcePart.ref,
      );
      const maximum =
        type === 'DC' ? v.dc : type === 'PULSE' ? v.y2 : (v.dc ?? 0) + Math.abs(v.ampl);
      const minimum = type === 'SIN' ? (v.dc ?? 0) - Math.abs(v.ampl) : maximum;
      if (!Number.isFinite(maximum) || (type === 'PULSE' && v.y1 !== 0) || minimum < 0)
        throw new Error(
          sourcePart.ref + ': use a nonnegative input voltage; a startup pulse must start at 0 V.',
        );
      sources.set(nets.node(sourcePart, '1'), { minimum, maximum });
    }
    const controllers = profile.parts.filter(
      (p) => p.kind === 'X' && !p.modelId.startsWith('catalog-'),
    );
    if (!controllers.length)
      throw new Error('Include the official controller in simulation before running this profile.');
    const inputLimits = controllers.map((def) => {
      const limits = profiles.find(
        (p) =>
          p.input &&
          p.parts.some(
            (part) =>
              part.kind === 'X' && part.modelId === def.modelId && part.modelName === def.modelName,
          ),
      )!.input!;
      const device = active.find((p) => p.ref === def.ref)!;
      const rail = nets.node(device, limits.pin);
      const direct = sources.get(rail);
      if (
        rail === '0' ||
        !profile.parts.some(
          (other) =>
            other.ref !== def.ref &&
            !['power', 'excluded'].includes(other.kind) &&
            other.terminals.some(
              (pin) =>
                nets.node(
                  active.find((p) => p.ref === other.ref)!,
                  pin,
                ) === rail,
            ),
        )
      )
        throw new Error(
          def.ref + ': connect the controller VIN pin ' + limits.pin + ' to a powered rail.',
        );
      if (direct && (direct.maximum < limits.minimum || direct.maximum > limits.maximum))
        throw new Error(
          `${def.ref}: use ${limits.minimum}–${limits.maximum} V at the chip input (pin ${limits.pin}).`,
        );
      return limits.initialLimit;
    });
    const initialLimit = Math.max(...inputLimits);
    for (const p of active)
      if (
        (activePassiveModel(partFields(p)) ??
          profile.parts.find((def) => def.ref === p.ref)?.kind) === 'C'
      ) {
        const voltage = initialVoltage(d, p);
        if (voltage !== undefined && Math.abs(voltage) > initialLimit)
          throw new Error(
            `${p.ref}: initial voltage exceeds this chip model's ${initialLimit} V limit.`,
          );
      }
  }
  for (const t of annotations(d))
    if (
      /(^|\n)\s*(?:\.|K\d+\s)/i.test(t.text) &&
      !profile.directives.some((directive) => directive === t.text)
    )
      throw new Error(
        'Custom simulation directives are not supported. Restore the original example annotations.',
      );
}
export function exampleSimulationSupportError(d: Circuit) {
  try {
    validate(d, exampleSimulationProfile(d)!);
    return '';
  } catch (error) {
    return (error as Error).message;
  }
}
export function buildExampleSpice(d: SpiceCircuit, c: TransientConfig): SpiceDeck {
  const profile = exampleSimulationProfile(d)!;
  validate(d, profile);
  const expected = exampleTransient(d);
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
      'Electrical settings are read from the schematic. Only Duration and Max. time step can be changed.',
    );
  validateTransientTiming(c);
  const definitions = new Map(profile.parts.map((def) => [def.ref, def]));
  for (const sheet of d.pages?.map(({ circuit }) => circuit) ?? [d]) {
    const markerIssue = simulationNoConnectIssue(sheet, (part, index) => {
      const pin = unitGraphics(sheet.libraries[part.libId], part.unit ?? 1).flatMap((u) =>
        children(u, 'pin'),
      )[index];
      if (!pin) return true;
      const number = val(child(pin, 'number')),
        def = definitions.get(part.ref);
      if (def?.openCircuitPins?.includes(number)) return 'optional';
      return def?.pinOrder.includes(number) === true;
    });
    if (markerIssue) throw new Error(markerIssue);
  }
  const nets = spiceNets(d);
  const connections = new Map<string, Set<string>>();
  for (const p of simulationParts(d)) {
    const def = profile.parts.find((v) => v.ref === p.ref)!;
    if (def.kind === 'power') continue;
    const nodes = def.pinOrder.map((pin) => nets.node(p, pin));
    for (const a of nodes)
      for (const b of nodes) {
        if (!connections.has(a)) connections.set(a, new Set());
        connections.get(a)!.add(b);
      }
  }
  const reached = new Set(['0']),
    queue = ['0'];
  for (let i = 0; i < queue.length; i++)
    for (const n of connections.get(queue[i]) || []) {
      if (!reached.has(n)) {
        reached.add(n);
        queue.push(n);
      }
    }
  // Only model terminals participate in the simulated circuit. A package can
  // also have unused physical pins outside its reviewed simulation mapping.
  if ([...connections.keys()].some((node) => !reached.has(node)))
    throw new Error('Disconnected circuit island. Connect all simulation components.');
  const modelIds = [
    ...new Set(
      profile.parts
        .filter((def) => simulationParts(d).some((p) => p.ref === def.ref))
        .map((p) => p.modelId)
        .filter(Boolean),
    ),
  ];
  const lines = [
    `OpenPE ${profile.title} transient`,
    `.options ${profile.id === 'kicad-class-d' ? 'itl4=1000 ' : ''}${Object.entries(profile.options)
      .map(([key, value]) => `${key}=${value}`)
      .join(' ')}`,
    ...modelIds.map((_, i) => `.include example-model-${i}.lib`),
    '.model OPENPE_DEFAULT_D D',
    '.model OPENPE_DEFAULT_NPN NPN',
    '.model OPENPE_DEFAULT_PNP PNP',
    '.model OPENPE_DEFAULT_M VDMOS',
    '.model OPENPE_BOOST_D D(Is=1u N=1.05 Rs=0.02)',
  ];
  const modelInstances: NonNullable<SpiceDeck['modelInstances']> = [];
  const initialConditions: SpiceInitialCondition[] = [];
  const currents: SpiceTrace[] = [];
  const identifiers = new Map<string, string>();
  d.parts.forEach((p, i) => {
    if (!participatesInSimulation(p)) return;
    const original = profile.parts.find((v) => v.ref === p.ref)!;
    const model = activePassiveModel(partFields(p));
    const def = model ? { ...original, kind: model } : original;
    if (def.kind === 'power') return;
    const ns = def.pinOrder.map((pin) => nets.node(p, pin));
    const name = `${def.kind}${i + 1}`;
    identifiers.set(p.ref.toLowerCase(), name);
    if (def.kind === 'X' && def.modelId)
      modelInstances.push({
        element: name,
        id: def.modelId,
        subcircuit: def.modelName,
        ports: ns.length,
      });
    if (def.kind === 'T') {
      const magnetic = profile.magnetic;
      if (!magnetic || magnetic.ref !== p.ref || ns.length !== 4)
        throw new Error('Unsupported coupled inductor.');
      const { inductance, coupling } = magneticValues(d, p);
      lines.push(
        `LPRI${i} ${ns[0]} ${ns[1]} ${inductance}`,
        `LSEC${i} ${ns[2]} ${ns[3]} ${inductance}`,
        `K${i} LPRI${i} LSEC${i} ${coupling}`,
      );
      currents.push({
        label: `I(${p.ref}) · primary pin 1 → 2`,
        unit: 'A',
        vector: `i(lpri${i})`,
        targets: [{ kind: 'current', id: p.id }],
      });
      return;
    }
    const passiveBody = ['R', 'C', 'L'].includes(def.kind) ? passive(d, p, def) : '';
    // Native currents avoid extra equations and artificial shunt paths at sense nodes.
    // Time-dependent resistors become behavioral sources in ngspice; retain their
    // series measurement, along with the first-terminal measurement for BJTs.
    const measure = def.kind === 'Q' || (def.kind === 'R' && passiveBody.startsWith('r={'));
    const currentParameter = ({ R: 'i', C: 'i', D: 'id', M: 'id' } as Record<string, string>)[
      def.kind
    ];
    if (measure) {
      lines.push(`VSENSE${i + 1} ${ns[0]} sense${i + 1} 0`);
      ns[0] = `sense${i + 1}`;
    }
    if (profile.id.startsWith('reference-') && ['C', 'L'].includes(def.kind)) {
      const resistance = seriesResistance(d, p);
      if (resistance) {
        lines.push(`RSER${i} ${ns[0]} series${i} ${resistance}`);
        ns[0] = `series${i}`;
      }
    }
    let body = '';
    if (['R', 'C', 'L'].includes(def.kind)) body = passiveBody;
    else if (def.kind === 'V') body = source(d, p);
    else {
      const f = fields(d, p),
        expected = def.sim as Record<string, string>;
      const params = modelParameters(f['Sim.Params'] || '', expected['Sim.Params'] || '');
      body =
        def.modelName ||
        (def.kind === 'Q' ? `OPENPE_DEFAULT_${f['Sim.Device']}` : `OPENPE_DEFAULT_${def.kind}`);
      body +=
        ' ' +
        Object.entries(params)
          .map(([key, value]) => `${key}=${value}`)
          .join(' ');
    }
    if (def.kind === 'C' || def.kind === 'L') {
      const initial = primitiveInitialCondition(def.kind, fields(d, p), p.ref);
      if (initial !== undefined) {
        body += ` IC=${initial}`;
        initialConditions.push({
          kind: def.kind,
          positive: ns[0],
          negative: ns[1],
          value: initial,
          ...(nets.node(p, def.pinOrder[0]) === '0' && ns[0] !== '0'
            ? { groundedSeriesNode: ns[0] }
            : {}),
        });
      }
    }
    lines.push(`${name} ${ns.join(' ')} ${body}`);
    if (def.kind !== 'X')
      currents.push({
        label: `I(${p.ref}) · pin ${def.pinOrder[0]} → ${def.pinOrder.at(-1)}`,
        unit: 'A',
        vector: measure
          ? `i(vsense${i + 1})`
          : currentParameter
            ? `@${name.toLowerCase()}[${currentParameter}]`
            : `i(${name.toLowerCase()})`,
        targets: [{ kind: 'current', id: p.id }],
        ...(['R', 'D', 'M'].includes(def.kind) && {
          dissipation: {
            positivePin: def.pinOrder[0],
            negativePin: def.kind === 'M' ? def.pinOrder[2] : def.pinOrder[1],
            positiveNode: nets.node(p, def.pinOrder[0]),
            negativeNode: nets.node(p, def.kind === 'M' ? def.pinOrder[2] : def.pinOrder[1]),
            method:
              def.kind === 'R'
                ? ('resistor' as const)
                : def.kind === 'D'
                  ? ('diode' as const)
                  : ('mosfet' as const),
          },
        }),
      });
  });
  // Only verified upstream coupling declarations are compiled, using current component identities.
  for (const annotation of profile.directives) {
    if (!annotations(d).some((t) => t.text === annotation)) {
      if (/^K\d+\s/i.test(annotation))
        throw new Error('The transformer coupling annotation is missing.');
      continue;
    }
    for (const match of annotation.matchAll(/^K(\d+)\s+(L\w+)\s+(L\w+)\s+([\d.]+)$/gim)) {
      const a = identifiers.get(match[2].toLowerCase()),
        b = identifiers.get(match[3].toLowerCase());
      if (!a || !b) throw new Error('Coupled inductor is missing.');
      lines.push(`K${match[1]} ${a} ${b} ${Number(match[4])}`);
    }
  }
  const traces: SpiceTrace[] = [];
  for (const entry of nets.probeNodes()) {
    if (entry.node === '0' || !reached.has(entry.node)) continue;
    const vector = `v(${entry.node})`;
    let trace = traces.find((t) => t.vector === vector);
    if (!trace) {
      trace = { label: `V(${entry.label || entry.node})`, unit: 'V', vector, targets: [] };
      traces.push(trace);
    }
    trace.targets!.push(entry.target);
    if (d.labels.some((l) => l.id === entry.target.id)) trace.label = `V(${entry.label})`;
  }
  traces.push(...currents);
  const vectors = traces.map((t) => t.vector).join(' ');
  const initialization = spiceInitialConditions(initialConditions, profile.initialConditions);
  lines.push(
    ...initialization.lines,
    `.save ${vectors}`,
    '.control',
    'set wr_singlescale',
    'set wr_vecnames',
    'set numdgt=15',
    `tran ${transientOutputStep(c)} ${c.stop} 0 ${c.step}${initialization.uic ? ' uic' : ''}`,
    'linearize',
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
    modelIds,
    modelInstances,
    compatibility: 'ps',
    assumptions: [
      profile.id.startsWith('reference-')
        ? `${
            profile.parts.some((p) => p.modelName === lm2596AdjustableDerivedModel.subcircuit)
              ? lm2596AdjustableDerivedModel.description
              : 'Hash-verified official TI controller models and source-embedded pins.'
          } Electrical values and explicit initial conditions follow the current schematic; generic diodes and ideal coupled inductors remain approximations.`
        : 'Verified KiCad demo models and original Sim.Pins. Electrical values follow the current schematic.',
      'Only generated analysis commands are executed; schematic control annotations are not executed.',
      'Model results are not ERC, thermal analysis or production validation.',
    ],
  };
}
