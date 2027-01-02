import {
  emptyCircuit,
  materializedCircuitTree,
  parseCircuit,
  parseCircuitTree,
  uid,
  type Circuit,
  type Point,
} from '../circuit';
import {
  child,
  children,
  copySExpr,
  decodeKiCadString,
  quote,
  val,
  writeSExpr,
  type SExpr,
} from '../kicad/sexpr';
import { serializePCB, type BoardLine, type BoardZone, type PCB } from '../pcb/board';
import { padDrillClearance } from '../pcb/drill';
import {
  isDrillOnlyPlatedPad,
  padHasElectricalPin,
  validatePCBJumperPadGroups,
  validatePCBNetTiePadGroups,
  validatePCBPadPruning,
} from '../pcb/pad-role';
import { footprintPoint } from '../pcb/layout';
import {
  pcbArc,
  pcbArcBoundsPoints,
  pcbZoneOutlineBoundsPoints,
  pcbZoneSelectionVertices,
  validatePCBPadTrapezoid,
} from '../pcb/geometry';
import { maxPCBTextCacheBoardVertices } from '../pcb/text-cache-format';
import { validateNativePCBTuningPatterns } from '../kicad/pcb-metadata';
import { validatePCBGroupLocks } from '../pcb/lock';
import { isPCBViaSpanValid, pcbViaCopperLayers, validatePCBViaBackdrills } from '../pcb/native-via';
import { validateCustomPad } from '../pcb/custom-pad';
import { customPadWorkLimit } from '../pcb/custom-pad-limits';
import { validateEditor, validateDocument } from './validator.mjs';
import { KICAD_SCHEMATIC_VERSION } from '../kicad/version';
import { schematicTexts, schematicTextBoxes, schematicPolylines } from '../schematic/text';
import { schematicImages } from '../schematic/image';
import { pcbReferenceImages } from '../pcb/reference-image';
import { pcbTableDrawings } from '../kicad/pcb';
import { validatePCBPadstack } from '../pcb/padstack';
import { fromDetachedProjectDocument, toProjectDocument, type ProjectDocument } from './document';
import { formatProjectJson, ProjectJson } from './json';
import { exceedsUtf8ByteLimit } from '../../api/utf8-byte-limit';
import { ungroupProjectSchematic } from './objects';
export { schematicDocumentItems, projectDocumentFootprints } from './objects';
export { projectFootprintSource, projectPackageModelPaths } from '../library/project-assets';
export { footprintModels } from '../pcb/models';
export { parseKiCadPCB } from '../kicad/pcb';
export { copperFillContour } from '../pcb/polygons';
export { fillCopperZones } from '../pcb/fill/solve';
export { onWire } from '../schematic/wiring';
export { resolveSheetFile } from './native-path';
export { freeCadModel } from '../assembly/freecad/model';
export { assemblyFeatures } from '../assembly/freecad/features';
export {
  assemblyDocument,
  assemblyArchive,
  assemblyModel,
  isAssemblyArchive,
  maxAssemblyBytes,
  placeAssemblyShape,
  readAssemblyArchive,
} from '../assembly/freecad/document';
export {
  projectNativeFiles,
  projectFromNativeFiles,
  serializeNativeProject,
  readKiCadProjectRoot,
  projectSchematicSymbols,
  projectSchematicPages,
  projectSchematicFingerprint,
  replaceNativeProjectFile,
} from '../kicad/project';
import { validateSimulationModels, type SimulationModelReference } from '../simulation/models';
import {
  canSelectPassiveSimulationModel,
  isPassiveSimulationModel,
} from '../simulation/model-source';
import { simulationFieldNames } from '../simulation/fields';
import { partFields } from '../library/catalog';
import { controllerModelSources } from '../reference-models';
import {
  isOwnedCircuit,
  isOwnedPCB,
  isOwnedPointList,
  isOwnedProject,
  isOwnedProjectNode,
  ownProjectData,
} from './immutable';
import { recordOwnedProjectNode } from './ownership.mjs';
import {
  cachedNativeFiles,
  validateNativeSourceFiles,
  prepareNativeFilesSnapshot,
  projectSchematicPages,
  projectSchematicSymbols,
  withEditedNativeSchematic,
} from '../kicad/project';
import {
  hasSchematicHierarchy,
  schematicSheetBlocks,
  schematicSheetPorts,
} from '../schematic/hierarchy';
import { modelCadFootprints, modelCadFromProject } from '../assembly/cad/geometry';
import { pcbBarcodes } from '../pcb/barcode';
import {
  MAX_NATIVE_PCB_NODES,
  MAX_NATIVE_PCB_SNAPSHOT_BYTES,
  MAX_PROJECT_BYTES,
  MAX_PROJECT_NODES,
  MAX_SAVED_PCB_FILL_VERTICES,
} from './size-limits';

export type Project = {
  format: 'openpe';
  version: 1;
  units: 'mm';
  id: string;
  name?: string;
  schematic: Circuit;
  pcb: PCB | null;
  extensions: Record<string, unknown>;
  simulationModels?: SimulationModelReference[];
  /** Native source files retained for lossless saving; never renderer paths. */
  nativeFiles?: import('../kicad/project').KiCadProjectFiles;
};
export {
  MAX_NATIVE_PCB_SNAPSHOT_BYTES,
  MAX_PROJECT_BYTES,
  MAX_PROJECT_REQUEST_BYTES,
} from './size-limits';
export function projectBoundModels(project: Project) {
  const tiModelBindings = new Map(controllerModelSources.map((model) => [`TI:${model.id}`, model]));
  const reviewedIds = new Set<string>();
  const libraries = new Set<string>();
  for (const part of projectSchematicSymbols(project).parts) {
    const fields = partFields(part);
    // Browse selects a portable library before the user chooses a declaration.
    if (!fields['Sim.Library']) continue;
    const model = tiModelBindings.get(fields['Sim.Library']);
    if (model && (!fields['Sim.Name'] || fields['Sim.Name'] === model.subcircuit))
      reviewedIds.add(model.id);
    libraries.add(fields['Sim.Library']);
  }
  return { reviewedIds, libraries };
}
export function findSchematic(project: Project, id: string): Circuit | undefined {
  return project.schematic.id === id
    ? project.schematic
    : projectSchematicPages(project).find(({ circuit }) => circuit.id === id)?.circuit;
}
export function replaceSchematic(project: Project, schematic: Circuit): Project {
  const current = findSchematic(project, schematic.id);
  if (!current)
    throw new Error('This schematic file is no longer in the project.');
  if (project.schematic.id === schematic.id && (current.original === schematic.original ||
      JSON.stringify(schematicSheetBlocks(current)) === JSON.stringify(schematicSheetBlocks(schematic))))
    return { ...project, schematic };
  return withEditedNativeSchematic(project, schematic);
}
export function createProject(schematic: Circuit = emptyCircuit()): Project {
  return {
    format: 'openpe',
    version: 1,
    units: 'mm',
    id: uid(),
    name: schematic.title,
    schematic,
    pcb: null,
    extensions: {},
  };
}
function validatePolygonArcs(vertices: Point[], arcs: NonNullable<BoardLine['polygonArcs']>) {
  let previous = -2;
  for (const { vertex, mid } of arcs) {
    if (vertex <= previous + 1 || vertex >= vertices.length - 1)
      fail('PCB polygon arcs require ordered, distinct vertex pairs.');
    const arc = { start: vertices[vertex], mid, end: vertices[vertex + 1] };
    if (
      !pcbArc(arc) ||
      pcbArcBoundsPoints(arc).some(
        ({ x, y }) =>
          !Number.isFinite(x) || !Number.isFinite(y) || Math.max(Math.abs(x), Math.abs(y)) > 100000,
      )
    )
      fail('PCB polygon arcs require non-degenerate bounded sweeps.');
    previous = vertex;
  }
}

function fail(message: string): never {
  throw new Error(`Invalid OpenPE project: ${message}`);
}

// Bound recursion before JSON Schema's recursive S-expression validator runs.
const ownedBounds = new WeakMap<object, { nodes: number; depth: number }>();
function hasNativePCBSource(value: unknown): boolean {
  if (!value || typeof value !== 'object') return false;
  const { pcb, nativeFiles } = value as Partial<Project>;
  return (
    !!pcb &&
    Array.isArray(nativeFiles?.files) &&
    nativeFiles.files.some(
      (file) =>
        typeof file?.name === 'string' &&
        /\.kicad_pcb$/i.test(file.name) &&
        typeof file.source === 'string',
    )
  );
}

type SnapshotPass = 'own' | 'freeze' | undefined;

function boundProject(value: unknown, snapshot?: SnapshotPass) {
  bounded(value, 0, {
    nodes: 0,
    limit: hasNativePCBSource(value) ? MAX_NATIVE_PCB_NODES : MAX_PROJECT_NODES,
    snapshot,
  });
}

function bounded(
  value: unknown,
  depth: number,
  budget: { nodes: number; limit: number; snapshot: SnapshotPass },
): number {
  if (depth > 80 || ++budget.nodes > budget.limit)
    fail('document nesting or object count exceeds the supported limit.');
  if (typeof value === 'number' && !Number.isFinite(value)) fail('numbers must be finite.');
  if (value && typeof value === 'object') {
    if (isOwnedPointList(value)) {
      // The decoder constructs one object and two finite numbers per point.
      budget.nodes += 3 * value.length;
      if (depth + 2 > 80 || budget.nodes > budget.limit)
        fail('document nesting or object count exceeds the supported limit.');
      return 2;
    }
    const owned = isOwnedProjectNode(value);
    const cached = owned ? ownedBounds.get(value) : undefined;
    if (cached) {
      budget.nodes += cached.nodes - 1;
      if (depth + cached.depth > 80 || budget.nodes > budget.limit)
        fail('document nesting or object count exceeds the supported limit.');
      return cached.depth;
    }
    const start = budget.nodes;
    let height = 0;
    if (!Array.isArray(value) && ![Object.prototype, null].includes(Object.getPrototypeOf(value)))
      fail('only plain JSON objects are allowed.');
    if (budget.snapshot && Array.isArray(value)) {
      // Only JSON.parse and the private reconstruction produce these dense lists.
      for (let i = 0; i < value.length; i++)
        height = Math.max(height, 1 + bounded(value[i], depth + 1, budget));
    } else {
      const fields = value as Record<string, unknown>;
      for (const key of Object.keys(fields)) {
        if (key === '__proto__' || key === 'prototype' || key === 'constructor')
          fail(`reserved key ${key}.`);
        height = Math.max(height, 1 + bounded(fields[key], depth + 1, budget));
      }
    }
    if (budget.snapshot && !owned) {
      Object.freeze(value);
      if (budget.snapshot === 'own') recordOwnedProjectNode(value);
    }
    // The parent already accounts for flat coordinate pairs and atom lists.
    // A changed parent can cheaply recount these leaves without retaining
    // another object per saved copper vertex.
    if ((owned || budget.snapshot === 'own') && height > 1)
      ownedBounds.set(value, { nodes: budget.nodes - start + 1, depth: height });
    return height;
  } else if (!['string', 'number', 'boolean'].includes(typeof value) && value !== null)
    fail('only JSON values are allowed.');
  return 0;
}
type FootprintCertificate = {
  nativePCB: boolean;
  customPadWork: number;
  schematic: Circuit;
  nets: PCB['nets'];
  layers: PCB['layers'];
  ids: readonly string[];
  filledVertices: number;
  textCacheVertices: number;
};
// A placement changes only some packages. Keep one successful local context
// per exact owned footprint. Link uniqueness, global IDs and combined geometry
// limits remain checks on the complete candidate.
type BoardFootprint = PCB['footprints'][number];
const ownedFootprintCertificates = new WeakMap<BoardFootprint, FootprintCertificate>();
const validatedOwnedProjects = new WeakSet<Project>();
const validatedOwnedCircuits = new WeakMap<Circuit, { ids: string[]; pins?: string }>();
const validatedOwnedSExpressions = new WeakSet<SExpr>();
const validatedOwnedBoards = new WeakMap<
  PCB,
  {
    libraries: Circuit['libraries'];
    pins: string;
    childFiles?: Project['nativeFiles'];
    nativePCB: boolean;
    ids: string[];
    otherIds?: string[];
  }
>();
export function validateProject(input: unknown): asserts input is Project {
  if (validatedOwnedProjects.has(input as Project)) return;
  validateProjectContent(input);
  // A shallow freeze from a caller cannot certify any nested content. Only
  // successful validation of an internally owned tree can be reused.
  const project = input as Project;
  if (isOwnedProject(project)) validatedOwnedProjects.add(project);
}
function validateProjectContent(input: unknown, snapshot?: 'freeze'): void {
  boundProject(input, snapshot);
  if (!validateEditor(input)) {
    const e = validateEditor.errors?.[0];
    fail(
      `${e?.instancePath || '/'} ${e?.message || 'does not match the editor model'} (${JSON.stringify(e?.params || {})}). Only project data is supported.`,
    );
  }
  const project = input as Project;
  validateSimulationModels(project.simulationModels);
  if (Object.hasOwn(project.extensions, 'org.openpe.enclosure'))
    fail('unsupported retired enclosure data. Use current Model CAD objects.');
  const modelCad = modelCadFromProject(project);
  if (modelCad && !project.pcb) fail('Model CAD requires its PCB layout.');
  const targets = modelCadFootprints(modelCad);
  if (targets.size) {
    for (const footprint of project.pcb!.footprints) targets.delete(footprint.id);
    if (targets.size) fail('A Model CAD link targets a missing PCB footprint.');
  }
  if (project.nativeFiles) validateNativeSourceFiles(project.nativeFiles, project);
  else if (project.pcb?.groupLocks?.length) fail('native PCB group locks require retained Source.');
  const ids = new Set<string>();
  let boardIds: string[] | undefined;
  const id = (value: string) => {
    const key = value.toLowerCase();
    if (ids.has(key)) fail(`duplicate UUID ${value}.`);
    ids.add(key);
    boardIds?.push(value);
  };
  id(project.id);
  if (modelCad)
    for (const body of modelCad.objects) {
      id(body.id);
    }
  const d = project.schematic;
  const owned = isOwnedCircuit(d);
  const schematicCertificate = owned ? validatedOwnedCircuits.get(d) : undefined;
  if (schematicCertificate) {
    // Recheck the owned schematic’s complete identity ledger against the project.
    for (const value of schematicCertificate.ids) id(value);
  } else {
    const circuitIds: string[] = [];
    const circuitId = (value: string) => {
      id(value);
      circuitIds.push(value);
    };
    circuitId(d.id);
    for (const block of schematicSheetBlocks(d)) {
      circuitId(block.id);
      for (const pin of block.pins) circuitId(pin.id);
    }
    for (const label of schematicSheetPorts(d)) circuitId(label.id);
    for (const text of schematicTexts(d.original)) circuitId(text.id);
    for (const box of schematicTextBoxes(d.original)) circuitId(box.id);
    for (const image of schematicImages(d.original)) circuitId(image.id);
    for (const line of schematicPolylines(d.original)) circuitId(line.id);
    for (const v of [
      ...d.parts,
      ...d.wires,
      ...d.junctions,
      ...d.labels,
      ...(d.noConnects || []),
    ]) {
      circuitId(v.id);
      if (v.raw && val(child(v.raw, 'uuid')).toLowerCase() !== v.id.toLowerCase())
        fail(`raw UUID disagrees with ${v.id}.`);
    }
    if (d.original && val(child(d.original, 'uuid')).toLowerCase() !== d.id.toLowerCase())
      fail('original schematic UUID disagrees with schematic.id.');
    if (d.original && child(d.original, 'paper'))
      fail('schematics use an infinite canvas. Remove paper-size metadata from the schematic.');
    const refs = new Map<
      string,
      { libId: string; units: Set<number>; value: string; fields: string }
    >();
    for (const p of d.parts) {
      const previous = refs.get(p.ref);
      if (
        previous &&
        (previous.libId !== p.libId ||
          previous.units.has(p.unit || 1) ||
          previous.value !== p.value ||
          previous.fields !== JSON.stringify(p.fields || {}))
      )
        fail(`duplicate reference or inconsistent units for ${p.ref}.`);
      if (previous) previous.units.add(p.unit || 1);
      else
        refs.set(p.ref, {
          libId: p.libId,
          units: new Set([p.unit || 1]),
          value: p.value,
          fields: JSON.stringify(p.fields || {}),
        });
      if (!Object.hasOwn(d.libraries, p.libId)) fail(`missing embedded symbol ${p.libId}.`);
      const passiveField = simulationFieldNames.passiveModel;
      const rawPassive = children(p.raw ?? [], 'property').find(
        (item) => val(item) === passiveField,
      );
      const passive = p.fields?.[passiveField] ?? (rawPassive && val(rawPassive, 2));
      if (
        passive !== undefined &&
        (!isPassiveSimulationModel(passive) || !canSelectPassiveSimulationModel(p, d))
      )
        fail(`${p.ref}: a passive simulation model requires a supported two-terminal symbol.`);
    }
    // Atoms are KiCad syntax, not arbitrary interpolated source strings.
    const checkSExpr = (n: SExpr) => {
      if (validatedOwnedSExpressions.has(n)) return;
      for (const a of n) {
        if (Array.isArray(a)) checkSExpr(a);
        else if (a.startsWith('"')) {
          try {
            decodeKiCadString(a);
          } catch {
            fail('invalid quoted KiCad atom.');
          }
        } else if (!a || /[\s()"\\]/.test(a)) fail('invalid unquoted KiCad atom.');
      }
      if (isOwnedProjectNode(n)) validatedOwnedSExpressions.add(n);
    };
    for (const [key, lib] of Object.entries(d.libraries)) {
      checkSExpr(lib);
      if (lib[0] !== 'symbol' || val(lib) !== key)
        fail(`embedded symbol key disagrees with ${key}.`);
    }
    if (d.original) checkSExpr(d.original);
    for (const v of [...d.parts, ...d.wires, ...d.junctions, ...d.labels, ...(d.noConnects || [])])
      if (v.raw) checkSExpr(v.raw);
    for (const [items, tag] of [
      [d.parts, 'symbol'],
      [d.wires, 'wire'],
      [d.junctions, 'junction'],
      [d.noConnects || [], 'no_connect'],
    ] as const)
      for (const item of items)
        if (item.raw && item.raw[0] !== tag) fail('raw object type disagrees with its collection.');
    for (const l of d.labels) {
      if (l.shape && l.scope !== 'global') fail('label shapes require global scope.');
      if (l.raw && l.raw[0] !== (l.scope === 'global' ? 'global_label' : 'label'))
        fail('raw label scope disagrees with its collection.');
    }
    // Reuse the supported KiCad subset guard.
    const parsed = parseCircuitTree(materializedCircuitTree(d));
    if (
      parsed.parts.length !== d.parts.length ||
      parsed.wires.length !== d.wires.length ||
      parsed.labels.length !== d.labels.length ||
      parsed.junctions.length !== d.junctions.length ||
      (parsed.noConnects?.length || 0) !== (d.noConnects?.length || 0)
    )
      fail('raw object type disagrees with its collection.');
    for (let i = 0; i < d.parts.length; i++)
      if (parsed.parts[i].libId !== d.parts[i].libId)
        fail('raw symbol library disagrees with libId.');
    if (owned) validatedOwnedCircuits.set(d, { ids: circuitIds });
  }
  const symbols = projectSchematicSymbols(project);
  for (const part of symbols.parts.slice(d.parts.length)) id(part.id);
  const board = project.pcb;
  if (!board) return;
  const reusable = isOwnedPCB(board) && isOwnedCircuit(d);
  const certificate = reusable ? validatedOwnedCircuits.get(d) : undefined;
  const pins = reusable
    ? (certificate?.pins ?? JSON.stringify(d.parts.map((part) => [part.id, part.ref, part.libId])))
    : '';
  if (certificate && certificate.pins === undefined) certificate.pins = pins;
  const cachedBoard = reusable ? validatedOwnedBoards.get(board) : undefined;
  const childFiles = symbols === d ? undefined : project.nativeFiles;
  const nativePCB = hasNativePCBSource(project);
  if (
    cachedBoard?.libraries === d.libraries &&
    cachedBoard.pins === pins &&
    cachedBoard.childFiles === childFiles &&
    cachedBoard.nativePCB === nativePCB
  ) {
    // The board is internally unique. For a large board the complete set of
    // non-board IDs is often much smaller and unchanged after a pose edit.
    const previous = cachedBoard.otherIds;
    if (previous?.length === ids.size && previous.every((key) => ids.has(key))) return;
    for (const value of cachedBoard.ids)
      if (ids.has(value.toLowerCase())) fail(`duplicate UUID ${value}.`);
    if (ids.size < cachedBoard.ids.length) cachedBoard.otherIds = [...ids];
    return;
  }
  // The initial board pass checks the same collisions as a later replay.
  // Remember the smaller side immediately on track-heavy boards.
  const otherIds =
    reusable && ids.size < board.tracks.length + board.vias.length + board.footprints.length
      ? [...ids]
      : undefined;
  if (reusable) boardIds = [];
  id(board.id);
  const netIds = new Set(board.nets.map((n) => n.id));
  const names = new Set<string>();
  for (const n of board.nets) {
    id(n.id);
    if (names.has(n.name)) fail(`duplicate net name ${n.name}.`);
    names.add(n.name);
  }
  const net = (value: string | null) => {
    if (value !== null && !netIds.has(value)) fail(`missing PCB net ${value}.`);
  };
  const layer = (value: string) => {
    if (value.endsWith('.Cu') && !board.layers.some((l) => l === value))
      fail(`PCB layer ${value} is not in the board copper stack.`);
  };
  for (const image of pcbReferenceImages(board.referenceImages)) {
    id(image.id);
    layer(image.layer);
  }
  let textCacheVertices = 0;
  const graphic = (g: BoardLine, footprint = false) => {
    id(g.id);
    layer(g.layer);
    if (
      g.kind === 'point' &&
      (footprint ||
        g.width <= 0 ||
        g.start.x !== g.end.x ||
        g.start.y !== g.end.y ||
        g.netId ||
        g.maskLayer)
    )
      fail('Invalid native PCB reference point.');
    if (g.netId !== undefined) {
      if (footprint || !g.layer.endsWith('.Cu') || g.kind === 'text' || g.kind === 'dimension')
        fail('Graphic net association requires a native board copper shape.');
      net(g.netId);
    }
    if (
      g.maskLayer !== undefined &&
      ((g.layer !== 'F.Cu' && g.layer !== 'B.Cu') ||
        !g.maskLayer.startsWith(g.layer.slice(0, 2)) ||
        g.kind === 'text' ||
        g.kind === 'dimension')
    )
      fail('Graphic mask membership requires a same-side outer copper shape.');
    if (g.solderMaskMargin !== undefined && !g.maskLayer)
      fail('Graphic solder-mask margin requires native paired layers.');
    if ((g.kind === 'arc') !== (g.mid !== undefined))
      fail('PCB arc graphics require exactly one middle point.');
    if (g.points !== undefined && g.kind !== 'polygon' && g.kind !== 'curve')
      fail('PCB intermediate points require a polygon or Bézier graphic.');
    if (g.kind === 'curve' && g.points?.length !== 2)
      fail('PCB Bézier graphics require exactly two control points.');
    if (g.kind === 'polygon' && !g.points?.length && !g.polygonArcs?.length)
      fail('PCB polygon graphics require at least three vertices.');
    if (g.polygonArcs) {
      if (g.kind !== 'polygon' || g.roundedRectRadius !== undefined)
        fail('Native arcs require a PCB polygon contour.');
      validatePolygonArcs([g.start, ...(g.points ?? []), g.end], g.polygonArcs);
    }
    if (g.roundedRectRadius !== undefined) {
      const adjacent = g.points?.[0],
        opposite = g.points?.[1];
      if (
        g.kind !== 'polygon' ||
        g.points?.length !== 2 ||
        !adjacent ||
        !opposite ||
        adjacent.x !== opposite.x ||
        adjacent.y !== g.start.y ||
        g.end.x !== g.start.x ||
        g.end.y !== opposite.y ||
        g.roundedRectRadius * 2 >
          Math.min(Math.abs(opposite.x - g.start.x), Math.abs(opposite.y - g.start.y)) + 1e-9
      )
        fail('Invalid PCB rounded rectangle radius or corners.');
    }
    if ((g.kind === 'text') !== (g.text !== undefined))
      fail('PCB text graphics require text properties.');
    if (g.keepUpright !== undefined && (!footprint || g.kind !== 'text'))
      fail('Text orientation applies only to footprint text.');
    if ((g.kind === 'dimension') !== (g.dimension !== undefined))
      fail('PCB dimensions require dimension properties.');
    if (g.dimension?.type === 'center') {
      if (
        g.dimension.format ||
        g.dimension.caption ||
        g.dimension.height !== undefined ||
        g.dimension.leaderLength !== undefined ||
        (g.start.x === g.end.x && g.start.y === g.end.y)
      )
        fail('PCB center marks require two distinct anchors with no format or caption.');
    } else if (g.dimension && (!g.dimension.format || !g.dimension.caption)) {
      fail('PCB dimensions require a format and caption.');
    }
    if (
      g.dimension &&
      (g.dimension.type === 'orthogonal') !== (g.dimension.orientation !== undefined)
    )
      fail('Only orthogonal PCB dimensions have an axis orientation.');
    if (g.fill !== undefined && !['circle', 'polygon'].includes(g.kind ?? ''))
      fail('Only circle and polygon PCB graphics support fill.');
    if (g.nativeNoStroke && (!g.fill || g.width !== 0))
      fail('Invalid filled PCB graphic without stroke.');
    const box = g.textBox;
    if (box) {
      if (
        g.kind !== 'text' ||
        !g.stroke ||
        g.text?.property ||
        g.keepUpright !== undefined ||
        g.width !== Math.max(0, box.strokeWidth) ||
        (box.border && box.strokeWidth < 0)
      )
        fail('Invalid native PCB text box.');
      if (box.outline) {
        const first = box.outline[0],
          last = box.outline.at(-1)!;
        const area = box.outline.reduce((sum, point, index) => {
          const next = box.outline![(index + 1) % box.outline!.length];
          return sum + point.x * next.y - next.x * point.y;
        }, 0);
        if (
          first.x !== g.start.x ||
          first.y !== g.start.y ||
          last.x !== g.end.x ||
          last.y !== g.end.y ||
          Math.abs(area) < 0.000000000001
        )
          fail('Invalid native PCB text box polygon.');
      } else if (g.start.x === g.end.x || g.start.y === g.end.y)
        fail('Invalid native PCB text box rectangle.');
    }
    const text = g.text ?? g.dimension?.caption;
    if (text?.renderCache) {
      if (!text.fontFace) fail('PCB text render cache requires a font face.');
      for (const polygon of text.renderCache.polygons)
        textCacheVertices += polygon.split(' ').length;
      if (textCacheVertices > maxPCBTextCacheBoardVertices)
        fail('PCB text render caches exceed the board vertex limit.');
    }
  };
  let filledVertices = 0;
  const fillLimit = nativePCB ? MAX_SAVED_PCB_FILL_VERTICES : 60000;
  const zone = (z: BoardZone, footprint = false) => {
    id(z.id);
    net(z.netId);
    if (!(nativePCB && footprint && z.keepout && /^In\d+\.Cu$/.test(z.layer))) layer(z.layer);
    if (z.nativePlacement && (!nativePCB || !z.keepout || z.netId !== null))
      fail('Native placement requires an unassigned native rule area.');
    if (z.nativeCircularOutline) {
      const [start, mid] = z.outline;
      if (
        !nativePCB ||
        !z.keepout ||
        z.outline.length !== 2 ||
        (start.x === mid.x && start.y === mid.y) ||
        z.nativeOutlineArcs ||
        z.holes?.length ||
        z.filledPolygons !== undefined ||
        z.teardrop ||
        pcbZoneOutlineBoundsPoints(z).some(
          ({ x, y }) => Math.max(Math.abs(x), Math.abs(y)) > 100000,
        )
      )
        fail('A native circular outline requires two diametric points for one unfilled rule area.');
      return;
    }
    if (!z.outline.length) {
      if (
        !nativePCB ||
        z.nativeOutlineArcs ||
        z.holes?.length ||
        z.filledPolygons !== undefined ||
        z.keepout ||
        z.teardrop
      )
        fail('An empty native zone cannot have holes, saved fills, or electrical rules.');
      return;
    }
    if (z.nativeOutlineArcs) {
      if (!nativePCB || !z.keepout || z.holes?.length)
        fail('Native arc edges require a single-contour rule area.');
      validatePolygonArcs(z.outline, z.nativeOutlineArcs);
    } else if (z.outline.length < 3) fail('Copper zones require at least three polygon vertices.');
    if (
      z.teardrop &&
      (footprint ||
        !z.layer.endsWith('.Cu') ||
        z.keepout ||
        z.fillEnabled === false ||
        !z.netId ||
        !z.filledPolygons?.length)
    )
      fail('Native teardrops require a net and saved copper contours on a board copper layer.');
    const artworkFill =
      z.netId === null && (z.layer.endsWith('.Mask') || (nativePCB && z.layer === 'Edge.Cuts'));
    if (
      z.filledPolygons !== undefined &&
      ((!z.layer.endsWith('.Cu') && !artworkFill) || z.keepout || z.fillEnabled === false)
    )
      fail(
        'saved zone fills require an enabled copper or supported artwork zone without keepout rules.',
      );
    const unassignedCopper = Boolean(z.filledPolygons?.length && !z.netId && !artworkFill);
    if (unassignedCopper !== (z.nativeUnassignedFill === true) || (unassignedCopper && !nativePCB))
      fail('saved copper fills require an assigned net or retained native unassigned contours.');
    filledVertices += (z.filledPolygons ?? []).reduce((n, p) => n + p.points.length, 0);
    if (filledVertices > fillLimit)
      fail(`saved copper fills exceed the ${fillLimit}-vertex board limit.`);
    for (const outline of [
      pcbZoneSelectionVertices(z),
      ...(z.holes ?? []),
      ...(z.filledPolygons ?? []).map((p) => p.points),
    ]) {
      const anchor = outline[0];
      const area = outline.reduce((a, p, i) => {
        const next = outline[(i + 1) % outline.length];
        return a + (p.x - anchor.x) * (next.y - anchor.y) - (next.x - anchor.x) * (p.y - anchor.y);
      }, 0);
      if (Math.abs(area) < 0.00000000000001) fail('copper zones need a non-degenerate polygon.');
    }
  };
  const reusableFootprints =
    isOwnedProject(project) &&
    reusable &&
    isOwnedProjectNode(board.footprints) &&
    isOwnedProjectNode(board.nets) &&
    isOwnedProjectNode(board.layers);
  const pendingFootprints = new Map<BoardFootprint, FootprintCertificate>();
  const validateFootprints = () => {
    const linked = new Set<string>();
    let customPadWork = 0;
    for (const f of board.footprints) {
      id(f.id);
      if (f.netTiePadGroups) validatePCBNetTiePadGroups(f.netTiePadGroups, f.pads, fail);
      if (f.jumperPadGroups) validatePCBJumperPadGroups(f.jumperPadGroups, f.pads, fail);
      const p = symbols.parts.find((p) => p.id === f.symbolId);
      if (f.symbolId !== null && !p)
        fail(
          `footprint ${f.libraryId} refers to a missing schematic symbol. Remove its PCB footprint before deleting that symbol.`,
        );
      if (f.symbolId === null && (f.reference === undefined || f.value === undefined))
        fail('unlinked footprints require their own reference and value.');
      if (
        (f.nativeMissingReference && (f.symbolId !== null || f.reference !== '')) ||
        (f.nativeMissingValue && (f.symbolId !== null || f.value !== ''))
      )
        fail('Invalid native footprint caption omission.');
      if (p && (f.reference !== undefined || f.value !== undefined))
        fail('linked footprints derive their reference and value from the schematic symbol.');
      if (p && linked.has(p.ref)) fail(`multiple footprints refer to ${p.ref}.`);
      if (p) linked.add(p.ref);
      const saved = reusableFootprints ? ownedFootprintCertificates.get(f) : undefined;
      if (
        saved &&
        saved.schematic === symbols &&
        saved.nets === board.nets &&
        saved.layers === board.layers &&
        saved.nativePCB === nativePCB
      ) {
        for (const value of saved.ids) id(value);
        customPadWork += saved.customPadWork;
        if (customPadWork > customPadWorkLimit)
          fail('custom pads exceed the board geometry limit.');
        textCacheVertices += saved.textCacheVertices;
        if (textCacheVertices > maxPCBTextCacheBoardVertices)
          fail('PCB text render caches exceed the board vertex limit.');
        filledVertices += saved.filledVertices;
        if (filledVertices > fillLimit)
          fail(`saved copper fills exceed the ${fillLimit}-vertex board limit.`);
        continue;
      }
      const firstId = boardIds?.length ?? 0;
      const startWork = customPadWork;
      const startText = textCacheVertices;
      const startFill = filledVertices;
      const pins = new Set(
        symbols.parts
          .filter((part) => p && part.ref === p.ref)
          .flatMap((part) => children(symbols.symbolLibrary?.(part.id) ?? d.libraries[part.libId], 'symbol'))
          .flatMap((s) => children(s, 'pin'))
          .map((p) => val(child(p, 'number'))),
      );
      const pinNets = new Map<string, string | null>();
      for (const pad of f.pads) {
        id(pad.id);
        net(pad.netId);
        customPadWork += (pad.outline?.length ?? 0) ** 2;
        for (const shape of pad.nativeCustomPad?.primitives ?? [])
          customPadWork += (child(shape, 'pts')?.length ?? 4) ** 2;
        if (customPadWork > customPadWorkLimit)
          fail('custom pads exceed the board geometry limit.');
        validateCustomPad(pad, fail);
        if (pad.nativeConnect && pad.type !== 'smd')
          fail('A native connector pad requires surface-mount geometry.');
        if (
          pad.fabricationProperty &&
          (pad.heatsink ||
            (pad.fabricationProperty === 'pad_prop_bga' && pad.type !== 'smd') ||
            ((pad.fabricationProperty === 'pad_prop_pressfit' ||
              pad.fabricationProperty === 'pad_prop_castellated') &&
              pad.type !== 'thru_hole'))
        )
          fail('Invalid native pad fabrication property.');
        if (
          pad.postMachining &&
          ((!pad.postMachining.front && !pad.postMachining.back) || !pad.drill || pad.drillSlot)
        )
          fail('Pad post-machining requires a round drilled hole and a surface operation.');
        const electrical = padHasElectricalPin(pad);
        if (electrical && p && !pins.has(pad.number) && !pad.unconnected)
          fail(`${p.ref} has no pin ${pad.number} for its PCB pad.`);
        if (pad.unconnected && (pad.netId !== null || !p || pins.has(pad.number)))
          fail('an explicitly unconnected package pad must have no schematic pin or net.');
        if (pad.type === 'np_thru_hole') {
          if (pad.netId !== null) fail('mechanical pads cannot carry an electrical net.');
          if (!pad.drill) fail('non-plated holes require a drill.');
        } else if (electrical) {
          if (p && pinNets.has(pad.number) && pinNets.get(pad.number) !== pad.netId)
            fail(`${p?.ref ?? f.reference} pin ${pad.number} has conflicting PCB net assignments.`);
          pinNets.set(pad.number, pad.netId);
        } else if (pad.netId !== null) {
          fail('Mask and paste apertures cannot carry a net.');
        }
        const drillOnly = isDrillOnlyPlatedPad(pad);
        if (pad.layers?.length === 0 && !drillOnly && pad.type !== 'np_thru_hole')
          fail('Only drill-only pads can omit all electrical and technical layers.');
        if (
          pad.type === 'thru_hole' &&
          !drillOnly &&
          (!pad.drill ||
            (!pad.outline && !pad.nativeCustomPad && pad.drill >= Math.min(pad.size.x, pad.size.y)))
        )
          fail('through-hole drill must be positive and smaller than its pad.');
        if (pad.type === 'smd' && (pad.drill !== undefined || pad.drillSlot))
          fail('SMD pads cannot have a drill.');
        if (pad.drillSlot && (!pad.drill || pad.drillSlot.length <= pad.drill))
          fail('slot length must exceed its tool diameter.');
        if (pad.nativeRoundDrillY !== undefined && (!pad.drill || pad.drillSlot))
          fail('A second native round drill dimension requires a round drill.');
        validatePCBPadTrapezoid(pad, fail);
        validatePCBPadPruning(pad, board.layers, fail);
        validatePCBPadstack(pad, board.layers, fail);
        if (
          pad.type === 'thru_hole' &&
          !pad.nativeCustomPad &&
          (pad.drillSlot || pad.outline || pad.shape === 'trapezoid') &&
          padDrillClearance(pad) <= 1e-12
        )
          fail(
            pad.outline || pad.shape === 'trapezoid'
              ? 'a plated drill must stay inside its copper pad.'
              : 'a plated slot must stay inside its copper pad.',
          );
        if (pad.shape === 'circle' && pad.size.x !== pad.size.y)
          fail('circular pads need equal width and height.');
        if (pad.shape === 'roundrect' && pad.roundrectRatio === undefined)
          fail('rounded rectangular pads require a corner radius ratio.');
        if (
          pad.shape !== 'roundrect' &&
          [pad.roundrectRatio, pad.chamferRatio, pad.chamfer].some((v) => v !== undefined)
        )
          fail('rounded and chamfered corners require a roundrect pad.');
        if (
          pad.layers?.includes('F&B.Cu') &&
          (pad.type !== 'np_thru_hole' ||
            pad.shape !== 'circle' ||
            pad.drill !== pad.size.x ||
            pad.drillOffset ||
            pad.drillSlot ||
            pad.layers.length !== 2 ||
            !pad.layers.includes('*.Mask'))
        )
          fail('The outer-copper layer marker requires an equal-size round mechanical hole.');
        for (const padLayer of pad.layers ?? [])
          if (padLayer !== '*.Cu' && padLayer !== 'F&B.Cu') layer(padLayer);
      }
      for (const g of f.graphics) {
        graphic(g, true);
      }
      for (const point of f.referencePoints ?? []) {
        id(point.id);
        layer(point.layer);
        const position = footprintPoint(f, point);
        if (Math.abs(position.x) > 100000 || Math.abs(position.y) > 100000)
          fail('footprint reference point exceeds the board coordinate limit.');
      }
      for (const z of f.zones ?? []) zone(z, true);
      if (reusableFootprints)
        pendingFootprints.set(f, {
          schematic: symbols,
          nets: board.nets,
          layers: board.layers,
          nativePCB,
          ids: boardIds!.slice(firstId),
          customPadWork: customPadWork - startWork,
          textCacheVertices: textCacheVertices - startText,
          filledVertices: filledVertices - startFill,
        });
    }
  };
  validateFootprints();
  const trackRecord = (track: PCB['tracks'][number]) => {
    id(track.id);
    if (track.netId) net(track.netId);
    layer(track.layer);
    if (
      track.maskLayer &&
      (track.layer !== 'F.Cu' || track.maskLayer !== 'F.Mask') &&
      (track.layer !== 'B.Cu' || track.maskLayer !== 'B.Mask')
    )
      fail('Track solder mask must match its outer copper side.');
    if (track.solderMaskMargin !== undefined && !track.maskLayer)
      fail('Track solder-mask margin requires native paired layers.');
  };
  for (const track of board.tracks) trackRecord(track);
  for (const track of board.arcTracks ?? []) {
    trackRecord(track);
    if (!pcbArc(track)) fail('PCB arc tracks require three distinct non-collinear points.');
    if (
      pcbArcBoundsPoints(track).some(
        (p) =>
          !Number.isFinite(p.x) ||
          !Number.isFinite(p.y) ||
          Math.max(Math.abs(p.x), Math.abs(p.y)) > 100000,
      )
    )
      fail('PCB arc track exceeds the board coordinate limit.');
  }
  if (board.tuningPatterns?.length)
    for (const pattern of validateNativePCBTuningPatterns(
      board.tuningPatterns,
      board.tracks.concat(board.arcTracks ?? []),
      board.layers,
    ))
      id(pattern);
  for (const g of board.graphics) graphic(g);
  for (const table of pcbTableDrawings(board.nativeTables)) {
    id(table.id);
    layer(table.layer);
    for (const item of table.graphics) graphic(item);
  }
  for (const barcode of pcbBarcodes(board.barcodes)) id(barcode.id);
  for (const v of board.vias) {
    id(v.id);
    if (v.netId) net(v.netId);
    if (v.span && !isPCBViaSpanValid(board.layers, v.span))
      fail('Via span is invalid for the board copper stack.');
    if (v.span && v.padstack) fail('Native via padstacks require through vias.');
    validatePCBViaBackdrills(v, board.layers, fail);
    if (v.startEndOnly && (v.removeUnusedLayers || v.keepEndLayers))
      fail('Native via end-only mode conflicts with other copper-ring modes.');
    if ((v.keepEndLayers || v.zoneLayerConnections) && !v.removeUnusedLayers && !v.startEndOnly)
      fail('Native via end-layer and zone connections require unused layer removal.');
    if (
      v.zoneLayerConnections?.some((layer) => !pcbViaCopperLayers(board.layers, v).includes(layer))
    )
      fail('Native via zone layer connections must use copper layers inside the via span.');
    if (v.drill >= v.diameter) fail('via drill must be smaller than its diameter.');
  }
  for (const z of board.zones) zone(z);
  validatePCBGroupLocks(board, fail);
  if (reusable)
    validatedOwnedBoards.set(board, {
      libraries: d.libraries,
      pins,
      childFiles,
      nativePCB,
      ids: boardIds!,
      otherIds,
    });
  // A later track/zone error must not publish a new local certificate.
  for (const [footprint, result] of pendingFootprints)
    ownedFootprintCertificates.set(footprint, result);
}
export function parseProject(source: string): Project {
  return readProject(source, 'editable');
}

function readProject(source: string, mode: 'editable' | 'admission' | 'recovery'): Project {
  if (exceedsUtf8ByteLimit(source, MAX_NATIVE_PCB_SNAPSHOT_BYTES))
    fail('file exceeds the 48 MB native PCB snapshot limit.');
  let data: unknown;
  try {
    data = JSON.parse(source);
  } catch {
    if (exceedsUtf8ByteLimit(source, MAX_PROJECT_BYTES)) fail('file exceeds 8 MB.');
    fail(
      'expected a valid internal project snapshot. Open native KiCad files through Open project.',
    );
  }
  const sizeLimit = hasNativePCBSource(data) ? MAX_NATIVE_PCB_SNAPSHOT_BYTES : MAX_PROJECT_BYTES;
  if (sizeLimit === MAX_PROJECT_BYTES && exceedsUtf8ByteLimit(source, sizeLimit))
    fail('file exceeds 8 MB.');
  // The parsed input is detached. Its arrays (large filled contours in
  // particular) pass unchanged into the editor tree. Account for them once.
  boundProject(data, mode === 'admission' ? 'own' : undefined);
  if (!data || typeof data !== 'object' || (data as { version?: unknown }).version !== 1)
    fail(
      'unsupported format version. This project format is not supported; older projects are not migrated. Re-export the schematic from KiCad or create a new project.',
    );
  if ((data as { format?: unknown }).format !== 'openpe')
    fail(
      'unsupported internal snapshot format. Retired project files are not supported. Open a native KiCad project or create a new project.',
    );
  const { document, schematic } = validateFileDocument(data);
  const project = fromDetachedProjectDocument(document, schematic);
  // Only the fresh JSON parse and its newly reconstructed editor records
  // qualify. Never adopt a caller's Project, even a deeply frozen one.
  if (mode === 'recovery') {
    // Keep the expensive native parse on its own immutable file packet.
    // Other editor caches can wait until this project's grant is ready.
    if (project.nativeFiles) boundProject(project.nativeFiles, 'own');
    validateProjectContent(project, 'freeze');
  } else if (
    mode === 'editable' &&
    project.nativeFiles &&
    hasSchematicHierarchy(project.schematic)
  ) {
    // Both the native checks and the cross-sheet symbol index need the
    // same parse. Keep their private packet out of the editable result.
    validateProject({ ...project, nativeFiles: ownProjectData(project.nativeFiles) });
  } else {
    if (mode === 'admission') boundProject(project, 'own');
    validateProject(project);
  }
  if (exceedsUtf8ByteLimit(formatProjectJson(toProjectDocument(project, true)), sizeLimit))
    fail(`canonical JSON exceeds ${sizeLimit / 1_000_000} MB.`);
  return project;
}
type FlatDocumentComponent = NonNullable<
  ReturnType<typeof ungroupProjectSchematic>['components']
>[number];
// These checks read only this exact detached component. Schema, sheet/network
// and project-wide validation remain independent and run for each new input.
const validatedOwnedDocumentComponents = new WeakSet<FlatDocumentComponent>();
function validateFileDocument(data: unknown, reuseOwnedData = false) {
  if (!validateDocument(data)) {
    const e = validateDocument.errors?.[0];
    fail(
      `${e?.instancePath || '/'} ${e?.message} (${JSON.stringify(e?.params || {})}). The internal snapshot must match schemas/internal-project-snapshot.schema.json.`,
    );
  }
  const document = data as ProjectDocument;
  const pendingComponents: FlatDocumentComponent[] = [];
  const schematic = ungroupProjectSchematic(document.schematic, reuseOwnedData);
  for (const p of schematic.components ?? []) {
    const reusable = reuseOwnedData && isOwnedProjectNode(p);
    if (reusable && validatedOwnedDocumentComponents.has(p)) continue;
    if (p.simulation) {
      if (Object.hasOwn(p.fields ?? {}, 'Sim.Params'))
        fail(`${p.reference}: simulation.valueFormat replaces Sim.Params; edit value only.`);
      if (
        !p.value.trim() ||
        p.value.includes('${') ||
        (p.simulation.valueFormat !== '${VALUE}' && /[=\s]/.test(p.value)) ||
        p.simulation.valueFormat.length - '${VALUE}'.length + p.value.length > 4096
      )
        fail(`${p.reference}: invalid simulation value binding. Use a literal component value.`);
    }
    for (const name of Object.keys(p.fieldLayout ?? {}))
      if (
        !['Reference', 'Value'].includes(name) &&
        !(name === 'Sim.Params' && p.simulation) &&
        !Object.hasOwn(p.fields ?? {}, name)
      )
        fail(`field layout ${name} has no matching component field.`);
    if (reusable) pendingComponents.push(p);
  }
  for (const label of schematic.labels ?? [])
    if ((label.scope === 'global') !== (label.shape !== undefined))
      fail('global labels require a shape; local labels cannot have one.');
  for (const node of schematic.kicad ?? []) {
    if (node[0] === 'title_block' && child(node, 'title'))
      fail('the schematic name belongs in schematic.name, not KiCad metadata.');
    if ((node[0] === 'sheet' || node[0] === 'hierarchical_label') && !document.nativeFiles)
      fail('a schematic hierarchy requires its complete native project files.');
  }
  // Later validation failures cannot publish partially accepted documents.
  for (const component of pendingComponents) validatedOwnedDocumentComponents.add(component);
  return { document, schematic };
}
const ownedProjectSources = new WeakMap<Project, ProjectJson>();

/** History holds the exact immutable project and its validated JSON chunks. */
export function releaseProjectSourceText(project: Project): void {
  ownedProjectSources.get(project)?.releaseText();
}
export function serializeProject(project: Project): string {
  const cached = ownedProjectSources.get(project);
  if (cached !== undefined) return cached.source;
  const steps = prepareProjectSource(project);
  let step = steps.next();
  while (!step.done) step = steps.next();
  return step.value;
}

/** A different embedded file proves that the serialized documents differ.
 * Compare those existing strings before forcing two large JSON ropes flat.
 * Equal native files alone cannot establish equal private documents. */
export function sameProjectSource(left: Project, right: Project): boolean {
  const before = serializeProject(left);
  const after = serializeProject(right);
  if (before.length !== after.length) return false;
  const a = left.nativeFiles && cachedNativeFiles(left);
  const b = right.nativeFiles && cachedNativeFiles(right);
  if (a && b && a !== b) {
    if (a.files.length !== b.files.length) return false;
    for (let i = 0; i < a.files.length; i++)
      if (a.files[i].source !== b.files[i].source) return false;
  }
  return before === after;
}

/** The synchronous serializer and interactive preparation share every check.
 * Only immutable inputs may pause, and no partial source is observable. */
export function* prepareProjectSource(project: Project): Generator<void, string> {
  const cached = ownedProjectSources.get(project);
  if (cached !== undefined) return cached.source;
  const owned = isOwnedProject(project);
  // The synchronous native writer starts by validating the complete project.
  // Consume that result in this call only. Owned edits retain the pause after
  // validation and can reuse their successful check when the writer starts.
  const native =
    !owned && project?.nativeFiles ? yield* prepareNativeFilesSnapshot(project) : undefined;
  if (!native) validateProject(project);
  if (owned) yield;
  const document = toProjectDocument(project, true);
  if (owned) yield;
  // IPC/recovery/history must carry the same native bytes that Source displays.
  // The working model may still retain the pre-edit native backing files, while
  // the private object format omits redundant native defaults and raw ordering.
  if (native) document.nativeFiles = native;
  else if (project.nativeFiles) {
    document.nativeFiles = yield* prepareNativeFilesSnapshot(project);
    if (owned) yield;
  }
  validateFileDocument(document, true);
  if (owned) yield;
  const encoded = new ProjectJson(document);
  const source = encoded.source;
  const sizeLimit = hasNativePCBSource(project) ? MAX_NATIVE_PCB_SNAPSHOT_BYTES : MAX_PROJECT_BYTES;
  if (exceedsUtf8ByteLimit(source, sizeLimit)) fail(`file exceeds ${sizeLimit / 1_000_000} MB.`);
  if (owned) ownedProjectSources.set(project, encoded);
  return source;
}
export function importDocument(source: string): Project {
  if (source.trimStart().startsWith('{')) return parseProject(source);
  return importSchematic(source);
}

/** Mounting and staging share a single immutable, fully checked parse.
 * The ordinary document reader still returns independent editable data. */
export function importDocumentForAdmission(source: string): Project {
  return source.trimStart().startsWith('{') ? readProject(source, 'admission') : importSchematic(source);
}

/** Validate and freeze a private recovery snapshot now. Only this closure
 * can register its editor subtrees later, after the exact text check. */
export function prepareRecoveryProject(source: string, first: boolean): () => Project {
  const project = readProject(source, first ? 'admission' : 'recovery');
  return () => {
    if (!first) boundProject(project, 'own');
    return project;
  };
}

function importSchematic(source: string): Project {
  const circuit = parseCircuit(source);
  if (hasSchematicHierarchy(circuit))
    throw new Error('Open the native project to load its schematic hierarchy.');
  const project = createProject(circuit);
  serializeProject(project);
  return project;
}
export function projectFilename(name: string): string {
  return (
    name.replace(/(?:\.openpe\.json|\.kicad_pro|\.kicad_sch|\.kicad_pcb|\.json)$/i, '') +
    '.kicad_pro'
  );
}
export function exportKiCad(
  project: Project,
  kind: 'schematic' | 'pcb',
  schematicId?: string,
): string {
  if (kind === 'pcb') {
    validateProject(project);
    if (!project.pcb)
      throw new Error('This project has no PCB layout. Create a board in Layout first.');
    return serializePCB(project.pcb, projectSchematicSymbols(project));
  }
  return writeSExpr(exportKiCadSchematicTree(project, schematicId)) + '\n';
}
/** Native-file materialization can finish instance metadata before its only
 * text write, without parsing the just-exported schematic back into a tree. */
const ownedNormalizedNativeNodes = new WeakMap<SExpr, SExpr>();
function normalizedNativeNode(node: SExpr, owned: boolean): SExpr {
  const cached = owned ? ownedNormalizedNativeNodes.get(node) : undefined;
  if (cached) return cached;
  let changed = false;
  const result = node.map((item, index) => {
    const next =
      index > 0 && item === 'hide'
        ? (['hide', 'yes'] as SExpr)
        : Array.isArray(item)
          ? normalizedNativeNode(item, owned)
          : item;
    if (next !== item) changed = true;
    return next;
  });
  if (result[0] === 'property') {
    const effects = child(result, 'effects');
    const hidden = effects && child(effects, 'hide');
    if (effects && hidden) {
      result[result.indexOf(effects)] = effects.filter((item) => item !== hidden);
      if (!child(result, 'hide')) result.push(hidden);
      changed = true;
    }
  }
  const normalized = changed ? (owned ? ownProjectData(result) : result) : node;
  if (owned) {
    ownedNormalizedNativeNodes.set(node, normalized);
  }
  return normalized;
}
export function exportKiCadSchematicTree(project: Project, schematicId?: string): SExpr {
  validateProject(project);
  const circuit =
    schematicId === undefined ? project.schematic : findSchematic(project, schematicId);
  if (!circuit) throw new Error('This schematic file is no longer in the project.');
  const owned = isOwnedCircuit(circuit);
  const normalized = normalizedNativeNode(materializedCircuitTree(circuit), owned);
  // Native instance assembly edits only the root and symbol containers. Reuse
  // immutable libraries/metadata instead of cloning every graphic per keypress.
  const root = owned ? [...normalized] : copySExpr(normalized);
  for (const [key, value] of [
    ['version', KICAD_SCHEMATIC_VERSION],
    ['generator', '"openpe"'],
    ['generator_version', '"0.1"'],
  ]) {
    const existing = child(root, key);
    if (existing) root[root.indexOf(existing)] = [existing[0], value, ...existing.slice(2)];
    else root.push([key, value]);
  }
  const footprints = new Map<string, string>();
  for (const { symbolId, libraryId } of project.pcb?.footprints ?? [])
    if (symbolId && !footprints.has(symbolId)) footprints.set(symbolId, libraryId);
  for (const part of circuit.parts)
    if (part.fields && Object.hasOwn(part.fields, 'Footprint')) footprints.delete(part.id);
  for (let i = 0; i < root.length; i++) {
    const node = root[i];
    if (!Array.isArray(node) || node[0] !== 'symbol') continue;
    const s = owned ? [...node] : node;
    root[i] = s;
    if (!footprints.size) continue;
    const footprint = footprints.get(val(child(s, 'uuid')));
    if (footprint === undefined) continue;
    const property = children(s, 'property').find((p) => val(p) === 'Footprint');
    if (property) {
      // A replacement with identical atoms would invalidate the cached
      // symbol instance and all its rendered fields on every unrelated edit.
      const value = quote(footprint);
      if (property[2] === value) continue;
      const replacement = [...property];
      replacement[2] = value;
      s[s.indexOf(property)] = replacement;
    } else
      s.push([
        'property',
        '"Footprint"',
        quote(footprint),
        ['at', '0', '0', '0'],
        ['effects', ['font', ['size', '1.27', '1.27']]],
        ['hide', 'yes'],
      ]);
  }
  return root;
}

export { projectComponentTags } from '../kicad/project';
