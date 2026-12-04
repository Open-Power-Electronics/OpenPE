import path from 'node:path';
import { lstat } from 'node:fs/promises';
import { isDeepStrictEqual } from 'node:util';
import nativeProject from '../electron/native-project.cjs';
import { ProjectCore } from '../core/project-core.ts';
import { createBlankProject } from '../lib/create-blank-project.ts';
import {
  catalog,
  createPart,
  emptyCircuit,
  parseCircuit,
  pinPositions,
  serializeCircuit,
  uid,
} from '../lib/circuit.ts';
import { projectFromNativeFiles, projectWithNativeFiles } from '../lib/kicad-project.ts';
import { displayPartValue, partFields, symbolUnits, unitGraphics } from '../lib/library.ts';
import { preparePartGeometry, preparePartProperties } from '../lib/part-properties.ts';
import { documentPhysicalPinKey, projectNetGroups } from '../lib/project-net-groups.ts';
import { child, children, num, quote, val } from '../lib/sexpr.ts';
import { onWire, samePoint } from '../lib/wiring.ts';
import { atomicWrite } from '../server/atomic-write.mjs';
import hostPath from '../server/host-path.cjs';

const { readNativeProject, writeNativeProject, nativeName } = nativeProject;
const { assertCanonicalParent, canonicalDirectory } = hostPath;
const protectedFields = new Set([
  'Sim.Device',
  'Sim.Library',
  'Sim.Name',
  'Sim.Pins',
  'Sim.Type',
  'OpenPE.ModelSource',
  'OpenPE.PassiveModel',
]);

/** @typedef {import('../lib/kicad-project.ts').KiCadProjectFiles} NativeFiles */
/** @typedef {import('../lib/project.ts').Project} Project */
/** @typedef {import('../lib/simulation-models.ts').SimulationModelReference} SimulationModelReference */
/** @typedef {{id?: string, kind: import('../lib/circuit.ts').Kind} | {
 *   id?: string, part: import('../lib/circuit.ts').Part, library: import('../lib/sexpr.ts').SExpr
 * }} PartTemplate */
/** @typedef {{ref: string, template: string, x: number, y: number, value?: string,
 *   nets: Record<string, string | null>, fields?: Record<string, string>
 * }} Instance Each entry in nets names a physical pin. A null value places a native no-connect marker. */
/** @typedef {{entry?: string, read(): NativeFiles | Promise<NativeFiles>,
 *   write(files: NativeFiles): void | Promise<void>
 * }} NativeIO */
/** @typedef {{ref: string, number: string, net: string | null, noConnect: boolean,
 *   positions: import('../lib/circuit.ts').Point[], connection: string, connected: boolean
 * }} PinObservation */
/** @typedef {{revision: string, schematicId: string, pins: PinObservation[]}} DesignObservation */
/** @typedef {import('../lib/design-rule-checks.ts').RuleCheckResult & {
 *   revision: string, schematicId: string
 * }} HeadlessERC */
/** @typedef {{project(): Project, inspect(): DesignObservation,
 *   applyDesign(instances: Instance[], resolvedTemplates?: PartTemplate[]): DesignObservation,
 *   replaceSchematic(circuit: import('../lib/circuit.ts').Circuit | string): DesignObservation, erc(): Promise<HeadlessERC>,
 *   setSimulationModels(models: SimulationModelReference[]): {revision: string},
 *   save(): Promise<{revision: string}>, reopen(): Promise<HeadlessSession>
 * }} HeadlessSession */

function nativeEntry(name) {
  if (
    typeof name !== 'string' ||
    /[/\\]/.test(name) ||
    !/\.kicad_pro$/i.test(name) ||
    !nativeName(name)
  )
    throw new Error('Choose a native .kicad_pro basename for the headless project.');
  return name;
}

/** A trusted host grants one existing directory and one native project entry.
 * @param {{directory: string, filename?: string}} options
 * @returns {Promise<Readonly<NativeIO>>}
 */
export async function createHeadlessNativeIO({ directory, filename = 'arena.kicad_pro' }) {
  const entry = nativeEntry(filename);
  const message = 'The authorized headless project directory changed.';
  const { canonical } = await canonicalDirectory(directory, { message });
  const { dev, ino } = await lstat(canonical);
  const file = path.join(canonical, entry);
  const checkScope = async () => {
    await assertCanonicalParent(canonical, canonical, message);
    const current = await lstat(canonical);
    if (current.dev !== dev || current.ino !== ino) throw new Error(message);
  };
  return Object.freeze({
    entry,
    async read() {
      await checkScope();
      const bundle = await readNativeProject(file);
      await checkScope();
      return bundle;
    },
    async write(bundle) {
      await checkScope();
      await writeNativeProject(file, bundle, atomicWrite, checkScope);
    },
  });
}

function record(value) {
  return (
    value !== null &&
    typeof value === 'object' &&
    [Object.prototype, null].includes(Object.getPrototypeOf(value))
  );
}

function checkedTemplates(templates) {
  if (!Array.isArray(templates)) throw new Error('Provide an array of part templates.');
  const result = new Map();
  for (const template of templates) {
    if (!record(template)) throw new Error('Provide a part template object.');
    let { id, part, library } = structuredClone(template);
    if (template.kind !== undefined) {
      if (!catalog.some(({ kind }) => kind === template.kind) || part || library)
        throw new Error('Choose a supported built-in symbol or supply a native part and library.');
      const circuit = emptyCircuit();
      part = createPart(circuit, template.kind, 0, 0);
      library = circuit.libraries[part.libId];
      id ??= template.kind;
    }
    id ??= part?.ref;
    if (
      typeof id !== 'string' ||
      !id.trim() ||
      id.length > 200 ||
      result.has(id) ||
      !record(part) ||
      !Array.isArray(library) ||
      library[0] !== 'symbol' ||
      !part.libId ||
      val(library) !== part.libId ||
      !Number.isInteger(part.unit ?? 1) ||
      (part.unit ?? 1) < 1 ||
      (part.unit ?? 1) > symbolUnits(library)
    )
      throw new Error(
        'Each part template needs a distinct ID and its matching embedded symbol unit.',
      );
    result.set(id, { part, library });
  }
  return result;
}

function placedPart(circuit, template, instance) {
  const part = structuredClone(template);
  const fields = partFields(part);
  if (instance.fields !== undefined && !record(instance.fields))
    throw new Error(`Invalid fields for ${instance.ref}.`);
  for (const [name, value] of Object.entries(instance.fields ?? {})) {
    if (
      typeof value !== 'string' ||
      !name ||
      name !== name.trim() ||
      ['Reference', 'Value', '__proto__', 'constructor', 'prototype'].includes(name) ||
      (protectedFields.has(name) && fields[name] !== value)
    )
      throw new Error(`Invalid or protected property for ${instance.ref}: ${name}.`);
    fields[name] = value;
  }
  const value = instance.value ?? displayPartValue(part);
  if (typeof value !== 'string') throw new Error(`Invalid value for ${instance.ref}.`);
  const properties = preparePartProperties(
    part,
    instance.ref,
    value,
    Object.entries(fields).map(([name, value]) => ({ name, value })),
  );
  Object.assign(part, properties, {
    id: uid(),
    x: preparePartGeometry('x', instance.x),
    y: preparePartGeometry('y', instance.y),
  });
  if (part.raw) {
    part.fields = properties?.fields ?? fields;
    part.raw = part.raw.filter(
      (node) =>
        !Array.isArray(node) ||
        (!['uuid', 'pin', 'instances'].includes(node[0]) &&
          (node[0] !== 'property' || val(node) !== 'MPN')),
    );
    part.raw.push(
      ['uuid', quote(part.id)],
      [
        'instances',
        [
          'project',
          quote(circuit.title.replace(/[^\p{L}\p{N}_-]/gu, '_')),
          [
            'path',
            quote('/' + circuit.id),
            ['reference', quote(part.ref)],
            ['unit', String(part.unit ?? 1)],
          ],
        ],
      ],
    );
  }
  return part;
}

function physicalPins(part, library) {
  const definitions = unitGraphics(library, part.unit ?? 1).flatMap((unit) =>
    children(unit, 'pin'),
  );
  const positions = pinPositions(part, library);
  return definitions.map((pin, index) => {
    const number = val(child(pin, 'number'));
    const implicit =
      val(pin) !== 'power_in'
        ? undefined
        : child(library, 'power') && definitions.length === 1
          ? part.value
          : pin.includes('hide') || val(child(pin, 'hide')) === 'yes'
            ? val(child(pin, 'name'))
            : undefined;
    return { number, position: positions[index], definition: pin, implicit };
  });
}

function coordinateKey({ x, y }) {
  return `${x.toFixed(4)},${y.toFixed(4)}`;
}

function stubEnd({ part, position, definition }, length) {
  // KiCad pin angles point toward the body. Transform the outward vector with
  // the same rotation, mirror and y-axis convention as pinPositions.
  const angle = ((num(child(definition, 'at'), 3) + part.rotation) * Math.PI) / 180;
  const x = -Math.cos(angle) * (part.mirror === 'y' ? -1 : 1);
  const y = Math.sin(angle) * (part.mirror === 'x' ? -1 : 1);
  return Math.abs(x) >= Math.abs(y)
    ? { x: Number((position.x + Math.sign(x) * length).toFixed(4)), y: position.y }
    : { x: position.x, y: Number((position.y + Math.sign(y) * length).toFixed(4)) };
}

function crossesSegment(a, b) {
  if ([a.a, a.b].some((point) => onWire(point, b)) || [b.a, b.b].some((point) => onWire(point, a)))
    return true;
  const horizontal = a.a.y === a.b.y ? a : b;
  const vertical = horizontal === a ? b : a;
  return (
    horizontal.a.y === horizontal.b.y &&
    vertical.a.x === vertical.b.x &&
    vertical.a.x > Math.min(horizontal.a.x, horizontal.b.x) &&
    vertical.a.x < Math.max(horizontal.a.x, horizontal.b.x) &&
    horizontal.a.y > Math.min(vertical.a.y, vertical.b.y) &&
    horizontal.a.y < Math.max(vertical.a.y, vertical.b.y)
  );
}

function pinGraph(circuit) {
  const pins = new Map();
  const markers = new Set((circuit.noConnects ?? []).map(coordinateKey));
  for (const part of circuit.parts) {
    for (const { number, position, implicit } of physicalPins(
      part,
      circuit.libraries[part.libId],
    )) {
      const key = documentPhysicalPinKey(part.ref, number);
      let pin = pins.get(key);
      if (!pin) {
        pin = {
          ref: part.ref,
          number,
          positions: [],
          implicit: new Set(),
          net: null,
          noConnect: false,
        };
        pins.set(key, pin);
      }
      pin.positions.push(position);
      if (implicit !== undefined) pin.implicit.add(implicit);
    }
  }
  for (const group of projectNetGroups(circuit)) {
    const terminalKeys = [...new Set(group.pins.filter((key) => pins.has(key)))].sort();
    if (!terminalKeys.length) continue;
    const terminals = terminalKeys.map((key) => pins.get(key));
    const names = new Set([
      ...group.labels.map((index) => circuit.labels[index].text),
      ...terminals.flatMap((pin) => [...pin.implicit]),
    ]);
    if (names.size > 1)
      throw new Error(`Schematic geometry shorts nets ${[...names].join(' and ')}.`);
    for (const pin of terminals) {
      pin.net = [...names][0] ?? null;
      pin.connection = terminalKeys[0];
      pin.connected = terminalKeys.length > 1;
      pin.noConnect = pin.positions.every((point) => markers.has(coordinateKey(point)));
      if (
        pin.positions.some((point) => markers.has(coordinateKey(point))) &&
        (pin.net !== null || terminals.length > 1 || group.wires.length || !pin.noConnect)
      )
        throw new Error(`Connected or incomplete NC marker on ${pin.ref}.${pin.number}.`);
    }
  }
  return pins;
}

/** @param {Instance[]} instances */
/** Read the same physical pin partitions as a headless session, including unnamed wire networks. */
export function inspectHeadlessPins(circuit) {
  return [...pinGraph(circuit).values()].map(({ implicit, ...pin }) => pin);
}

/** Place one host-resolved native symbol without attaching wires or inventing a net name. */
export function prepareHeadlessSymbol(circuit, template, instance) {
  const [prepared] = checkedTemplates([template]).values();
  return { part: placedPart(circuit, prepared.part, instance), library: prepared.library };
}

function buildSchematic(current, templates, instances) {
  if (!Array.isArray(instances) || instances.length > 1000)
    throw new Error('Provide up to 1,000 schematic instances.');
  const circuit = { ...emptyCircuit(), id: current.id, title: current.title };
  const references = new Set();
  const anchors = new Map();
  const expected = new Map();
  for (const instance of instances) {
    if (
      !record(instance) ||
      typeof instance.ref !== 'string' ||
      !/^[#A-Z][A-Z0-9_]*\d$/i.test(instance.ref) ||
      instance.ref.length > 80 ||
      references.has(instance.ref.toUpperCase()) ||
      !record(instance.nets)
    )
      throw new Error('Each instance needs a distinct valid reference and a physical pin map.');
    references.add(instance.ref.toUpperCase());
    const template = templates.get(instance.template);
    if (!template) throw new Error(`Unknown part template for ${instance.ref}.`);
    const part = placedPart(circuit, template.part, instance);
    const library = template.library;
    const previous = Object.hasOwn(circuit.libraries, part.libId) && circuit.libraries[part.libId];
    if (previous && !isDeepStrictEqual(previous, library))
      throw new Error(`Part templates disagree on the embedded symbol for ${instance.ref}.`);
    if (!previous)
      Object.defineProperty(circuit.libraries, part.libId, {
        value: library,
        enumerable: true,
        writable: true,
        configurable: true,
      });
    circuit.parts.push(part);
    const pins = physicalPins(part, library);
    const numbers = new Set(pins.map(({ number }) => number));
    if (
      !numbers.size ||
      numbers.has('') ||
      Object.keys(instance.nets).some((number) => !numbers.has(number))
    )
      throw new Error(`Unknown physical pin in the map for ${part.ref}.`);
    for (const pin of pins) {
      const { number, position, implicit } = pin;
      const net = instance.nets[number];
      if (
        !Object.hasOwn(instance.nets, number) ||
        (net !== null &&
          (typeof net !== 'string' || !net || net.length > 120 || /[\s\p{C}]/u.test(net)))
      )
        throw new Error(`Assign a network name or null to ${part.ref}.${number}.`);
      if (implicit !== undefined && net !== implicit)
        throw new Error(`${part.ref}.${number} must use its native power network ${implicit}.`);
      const key = documentPhysicalPinKey(part.ref, number);
      const anchor = coordinateKey(position);
      const duplicate = anchors.get(anchor);
      if (duplicate && duplicate.key !== key) {
        if (duplicate.part !== part)
          throw new Error(`Conflicting pin anchors at ${part.ref}.${number}.`);
        if (net === null || duplicate.net !== net)
          throw new Error(
            `Stacked pins ${part.ref}.${duplicate.number} and ${number} require the same connected net.`,
          );
      }
      if (!duplicate) anchors.set(anchor, { ...pin, key, part, net });
      expected.set(key, { part, number, net });
      if (anchors.size > 5000) throw new Error('The design exceeds the 5,000-anchor limit.');
    }
  }
  const terminals = [...anchors.values()];
  for (const terminal of terminals) {
    const { position, net, implicit, part, number } = terminal;
    if (net === null) {
      (circuit.noConnects ??= []).push({ ...position, id: uid() });
      continue;
    }
    if (implicit !== undefined) continue;
    const a = position;
    const wire = [2.54, 1.27]
      .map((length) => ({ a, b: stubEnd(terminal, length) }))
      .find(
        (candidate) =>
          terminals.every(
            ({ position }) => samePoint(position, a) || !onWire(position, candidate),
          ) && circuit.wires.every((existing) => !crossesSegment(candidate, existing)),
      );
    if (!wire)
      throw new Error(
        `No clear wire stub for ${part.ref}.${number}. Space the symbols farther apart.`,
      );
    circuit.wires.push({ ...wire, id: uid() });
    circuit.labels.push({ ...wire.b, id: uid(), text: net, rotation: wire.b.x < a.x ? 180 : 0 });
  }
  // Verify the exact drawing through the native serializer/parser and the same
  // connectivity engine as OpenPE before allowing one Core edit to publish it.
  const actual = pinGraph(parseCircuit(serializeCircuit(circuit)));
  if (actual.size !== expected.size) throw new Error('The native design lost a physical pin.');
  for (const [key, { part, number, net }] of expected) {
    const pin = actual.get(key);
    if (!pin || pin.net !== net || pin.noConnect !== (net === null))
      throw new Error(
        `The native design lost or changed the connection for ${part.ref}.${number}.`,
      );
  }
  return circuit;
}

/** The trusted host owns templates, native I/O and access to the full Project.
 * @param {{templates?: PartTemplate[], io?: NativeIO, nativeEntryName?: string}} options
 * @returns {Readonly<HeadlessSession>}
 */
export function createHeadlessProject({
  templates = [],
  io,
  nativeEntryName = io?.entry ?? 'arena.kicad_pro',
} = {}) {
  const entry = nativeEntry(nativeEntryName);
  if (
    io &&
    (typeof io.read !== 'function' ||
      typeof io.write !== 'function' ||
      (io.entry && io.entry !== entry))
  )
    throw new Error('Provide native read/write authority for the selected project entry.');
  const prepared = checkedTemplates(templates);
  let fileOperations = Promise.resolve();
  /** @template T @param {() => T | Promise<T>} operation @returns {Promise<T>} */
  const withNativeIO = (operation) => {
    if (!io) throw new Error('The host has not granted native project I/O.');
    const result = fileOperations.then(operation);
    fileOperations = result.then(
      () => {},
      () => {},
    );
    return result;
  };

  /** @param {Project} initial @returns {Readonly<HeadlessSession>} */
  function session(initial) {
    const core = new ProjectCore(initial, { nativeEntryName: entry });
    const project = () => /** @type {Project} */ (core.getSnapshot().project);
    const inspect = () => {
      const circuit = project().schematic;
      const pins = inspectHeadlessPins(circuit);
      return { revision: String(core.getSnapshot().revision), schematicId: circuit.id, pins };
    };
    return Object.freeze({
      project,
      inspect,
      // The caller is a trusted host. Validate the serialized geometry before publishing the edit.
      replaceSchematic(circuit) {
        if (typeof circuit === 'string') {
          const bundle = core.getNativeFiles();
          const next = projectWithNativeFiles(project(), {
            ...bundle,
            files: bundle.files.map((file) =>
              file.name.endsWith('.kicad_sch') ? { ...file, source: circuit } : file,
            ),
          });
          if (next.schematic.id !== project().schematic.id)
            throw new Error('This schematic file is no longer in the project.');
          const pins = inspectHeadlessPins(next.schematic);
          core.commitProject(next);
          return {
            revision: String(core.getSnapshot().revision),
            schematicId: next.schematic.id,
            pins,
          };
        }
        const verified = parseCircuit(serializeCircuit(circuit));
        const pins = inspectHeadlessPins(verified);
        core.replaceSchematic(verified);
        return { revision: String(core.getSnapshot().revision), schematicId: verified.id, pins };
      },
      /** @param {Instance[]} instances */
      applyDesign(instances, resolvedTemplates = []) {
        const available = new Map(prepared);
        for (const [id, template] of checkedTemplates(resolvedTemplates)) {
          if (available.has(id))
            throw new Error('Resolved template conflicts with a session template.');
          available.set(id, template);
        }
        core.replaceSchematic(buildSchematic(project().schematic, available, instances));
        return inspect();
      },
      /** Replace the reviewed references as one validated project edit. */
      setSimulationModels(models) {
        core.commitProject({ ...project(), simulationModels: models });
        return { revision: String(core.getSnapshot().revision) };
      },
      async erc() {
        return /** @type {HeadlessERC} */ (
          await core.query('schematic.erc', { schematicId: project().schematic.id })
        );
      },
      async save() {
        const revision = String(core.getSnapshot().revision);
        const bundle = core.getNativeFiles();
        await withNativeIO(() => io.write(bundle));
        return { revision };
      },
      async reopen() {
        return withNativeIO(async () => {
          const bundle = await io.read();
          if (bundle.entry !== entry)
            throw new Error('The host reopened a different native project entry.');
          return session(projectFromNativeFiles(bundle));
        });
      },
    });
  }

  return session(createBlankProject());
}
