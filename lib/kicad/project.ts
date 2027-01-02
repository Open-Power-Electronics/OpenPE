import { nativeName, newSheetLocation, resolveSheetFile, safeName } from '../project/native-path';
import { utf8ByteLength } from '../../api/utf8-byte-limit';
import {
  circuitFingerprint,
  emptyCircuit,
  fmt,
  materializedCircuitTree,
  parseCircuitTree,
  pinPositions,
  snap,
  uid,
  type Circuit,
  type Point,
  type Wire,
} from '../circuit';
import {
  parseKiCadPCB,
  expandNativeBoardZones,
  parseNativePCBSource,
  type NativePCBPlacementLayer,
} from './pcb';
import { nativeIdentity, normalizeNativePCBIdentifiers } from './project-identity';
import { nativePCBGroupLocks, retainNativeBoardGroups } from './pcb-metadata';
import { nativePCBPadRoundRectRatio } from '../pcb/geometry';
import {
  footprintTextPlacement,
  isExplicitlyHiddenFootprintCaption,
  nativeFootprintCaptionDefaultSize,
} from '../pcb/text';
import { MAX_NATIVE_PCB_BYTES, MAX_NATIVE_PCB_NODES } from '../project/size-limits';
import {
  loadKiCadPCBDesignRuleLimits,
  pcbDesignRuleLimitKeys,
  readKiCadPCBDesignRuleLimits,
  resolvePCBDesignRules,
  setKiCadPCBDesignRuleLimits,
  workbenchPCBDesignRules,
  type PCBDesignRuleThresholds,
} from '../design-rule-checks';
import { nativeSchematicFingerprint } from './schematic-comparison';
import { rememberNativeSourceJson } from '../project/json';
import { recordOwnedProjectNode } from '../project/ownership.mjs';
import {
  isOwnedCircuit,
  isOwnedProject,
  isOwnedProjectNode,
  ownProject,
  ownProjectData,
} from '../project/immutable';
import {
  materializedPCBTree,
  preparePCBTree,
  releasePCBFillTrees,
  serializePCB,
  type PCB,
} from '../pcb/board';
import { assemblyDocument, assemblyModel } from '../assembly/freecad/document';
import {
  MODEL_CAD_EXTENSION,
  modelCadFromProject,
  nativeModelCadExtensions,
} from '../assembly/cad/geometry';
import {
  simulationModelReferenceForFile,
  validateSimulationModels,
  type SimulationModelReference,
} from '../simulation/models';
import {
  createProject,
  exportKiCadSchematicTree,
  MAX_PROJECT_BYTES,
  serializeProject,
  validateProject,
  type Project,
} from '../project/model';
import {
  child,
  children,
  copySExpr,
  parseSExpr,
  quote,
  val,
  num,
  renderNativeSExpr,
  writeSExpr,
  writeSExprJsonPayload,
  primeSExprJsonChildren,
  type SExpr,
} from './sexpr';
import { readComponentTags, type ComponentTag } from '../component-tags';
import { referenceAllocator } from '../library/catalog';
import {
  validateComponentRuleDocument,
  validateComponentRuleParts,
  type ComponentRuleDocument,
} from '../component-rules';
import {
  validatePadPlacementRuleDocument,
  type PadPlacementRuleDocument,
} from '../pad-placement-rules';
import {
  hasSchematicHierarchy,
  maxSchematicFiles,
  maxSchematicPages,
  maxSheetDepth,
  maxSheetPins,
  schematicBranch,
  schematicInterfaceAnchors,
  schematicSheetBlocks,
  schematicSheetNamePosition,
  schematicSheetPorts,
  schematicSymbols,
  sheetIdPattern,
  sheetPinSide,
  sheetPinShapes,
  type SheetPage,
  type SheetPinShape,
  type SchematicSymbols,
} from '../schematic/hierarchy';
import { KICAD_SCHEMATIC_VERSION } from './version';
import { schematicConnectivity } from '../schematic/connectivity';
import { removePairedSheetPorts } from '../schematic/delete';
import {
  assertSheetConnectivity,
  growSheetForCaptions,
  planSheetExtraction,
} from '../schematic/sheet-extract';
import { commitWireRoute, onWire, samePoint } from '../schematic/wiring';

/** fcstd carries the read-only Document.xml member, never a binary string.
 * The host materializes the complete archive from its validated recipes. */
export type KiCadProjectFile = { name: string; source: string; encoding?: 'latin1' | 'fcstd' };
export type KiCadProjectFiles = { entry: string; files: KiCadProjectFile[] };
const MAX_NATIVE_PROJECT_FILES = 128;
const MAX_NATIVE_PROJECT_BYTES = 96_000_000;

// Certification covers only this exact detached packet's local text/name
// checks and encoded size. Each containing bundle still checks its complete
// names, counts, associations and aggregate byte budget below.
const ownedNativeFileSizes = new WeakMap<KiCadProjectFile, number>();
const MODEL_VARIABLE = 'OPENPE_SIMULATION_MODELS';
const PROJECT_NAME_VARIABLE = 'OPENPE_PROJECT_NAME';
const COMPONENT_TAGS_VARIABLE = 'OPENPE_COMPONENT_TAGS';
const COMPONENT_RULES_VARIABLE = 'OPENPE_COMPONENT_RULES';
const PAD_PLACEMENT_RULES_VARIABLE = 'OPENPE_PAD_PLACEMENT_RULES';
const MAX_PROJECT_VARIABLE_LENGTH = 512_000;
const ext = (name: string, suffix: string) => name.toLowerCase().endsWith(suffix);
const stem = (name: string) => name.replace(/\.kicad_(?:pro|sch|pcb)$/i, '');
const fail = (message: string): never => {
  throw new Error(`Invalid KiCad project: ${message}`);
};
export function validateKiCadProjectFiles(input: unknown): asserts input is KiCadProjectFiles {
  checkNativeFiles(input);
}

// Import snapshots each caller-supplied record before checking its text. The
// parser sees those exact values, even when a caller uses property getters.
function checkNativeFiles(input: unknown, snapshot?: KiCadProjectFile[]): string {
  if (!input || typeof input !== 'object' || Array.isArray(input)) fail('expected project files.');
  const bundle = input as KiCadProjectFiles;
  const { entry, files } = bundle;
  if (
    Object.keys(bundle).some((key) => !['entry', 'files'].includes(key)) ||
    !safeName(entry) ||
    !/\.kicad_(?:pro|sch|pcb)$/i.test(entry)
  )
    fail('choose a .kicad_pro, .kicad_sch or .kicad_pcb entry file.');
  const count = Array.isArray(files) ? files.length : 0;
  if (!Number.isSafeInteger(count) || count < 1 || count > MAX_NATIVE_PROJECT_FILES)
    fail(`a project supports 1–${MAX_NATIVE_PROJECT_FILES} native files.`);
  let total = 0,
    projects = 0,
    boards = 0,
    sheets = 0;
  const names = new Set<string>();
  const checked: { file: KiCadProjectFile; size: number }[] = [];
  const invalidFile =
    'files require a contained relative name and supported KiCad text. Native project, schematic and PCB sources must be UTF-8; Latin-1 vendor sources must contain representable characters.';
  for (let i = 0; i < count; i++) {
    const raw = files[i];
    const cachedSize = ownedNativeFileSizes.get(raw);
    if (cachedSize === undefined && (!raw || typeof raw !== 'object' || Array.isArray(raw)))
      fail(invalidFile);
    const owned = isOwnedProjectNode(raw);
    const file = snapshot && !owned ? { ...raw } : raw;
    const { name, source, encoding } = file;
    const textBytes = cachedSize === undefined ? renderedFiles.get(file)?.textBytes : undefined;
    if (
      cachedSize === undefined &&
      (Object.keys(file).some((key) => !['name', 'source', 'encoding'].includes(key)) ||
        !safeName(name) ||
        !nativeName(name) ||
        typeof source !== 'string' ||
        (textBytes === undefined && source.includes('\0')) ||
        (encoding !== undefined && encoding !== 'latin1' && encoding !== 'fcstd') ||
        (encoding === 'fcstd') !== ext(name, '.fcstd') ||
        (encoding === 'latin1' &&
          (/[^\x00-\xff]/.test(source) || /\.kicad_(?:pro|sch|pcb)$/i.test(name))))
    )
      fail(invalidFile);
    const key = name.toLowerCase();
    if (encoding === 'fcstd' && key !== stem(entry).toLowerCase() + '.fcstd')
      fail('the Assembly .FCStd must match the project entry name.');
    if (names.has(key)) fail(`duplicate file ${name}.`);
    names.add(key);
    if (key.endsWith('.openpe.json'))
      fail('Private JSON snapshots are not native KiCad project files.');
    const board = key.endsWith('.kicad_pcb');
    if (board) boards++;
    else if (key.endsWith('.kicad_pro')) projects++;
    else if (key.endsWith('.kicad_sch')) sheets++;
    const size =
      cachedSize ?? textBytes ?? (encoding === 'latin1' ? source.length : utf8ByteLength(source));
    const fileLimit = board ? MAX_NATIVE_PCB_BYTES : MAX_PROJECT_BYTES;
    if (size > fileLimit) fail(`${name} exceeds ${fileLimit / 1_000_000} MB.`);
    total += size;
    const packet = snapshot && !owned ? ownProjectData(file) : file;
    snapshot?.push(packet);
    if ((owned || snapshot) && cachedSize === undefined) checked.push({ file: packet, size });
  }
  for (const name of names) {
    let separator = name.indexOf('/');
    while (separator >= 0) {
      if (names.has(name.slice(0, separator))) fail(`file and directory names overlap at ${name}.`);
      separator = name.indexOf('/', separator + 1);
    }
  }
  if (total > MAX_NATIVE_PROJECT_BYTES) fail('project text exceeds 96 MB.');
  if (!names.has(entry.toLowerCase())) fail('the entry file is missing.');
  if (projects > 1) fail('open one KiCad project at a time.');
  if (boards > 1) fail('a project supports one PCB layout.');
  if (sheets > maxSchematicFiles) fail(`a project supports up to ${maxSchematicFiles} schematic files.`);
  for (const { file, size } of checked) ownedNativeFileSizes.set(file, size);
  return entry;
}

function projectSettings(source: string): Record<string, unknown> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(source);
  } catch {
    return fail('the .kicad_pro file must contain valid JSON.');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed))
    return fail('the .kicad_pro file must contain a JSON object.');
  const visit = (value: unknown, depth: number) => {
    if (depth > 80) fail('project settings nesting exceeds the supported limit.');
    if (typeof value === 'number' && !Number.isFinite(value))
      fail('project settings numbers must be finite.');
    if (value && typeof value === 'object')
      for (const item of Object.values(value)) visit(item, depth + 1);
  };
  visit(parsed, 0);
  return parsed as Record<string, unknown>;
}

function topLevelSchematic(settings: Record<string, unknown>) {
  const schematic = settings.schematic as Record<string, unknown> | undefined;
  const sheets = schematic?.top_level_sheets;
  if (sheets === undefined || (Array.isArray(sheets) && sheets.length === 0)) return undefined;
  if (!Array.isArray(sheets) || sheets.length !== 1)
    return fail('the project must have one top-level schematic.');
  const root = sheets[0];
  if (!root || typeof root.filename !== 'string' || !nativeName(root.filename) ||
      !ext(root.filename, '.kicad_sch'))
    return fail('the top-level schematic must name a contained KiCad schematic file.');
  return root as { filename: string } & Record<string, unknown>;
}

export function readKiCadProjectRoot(source: string): string | undefined {
  return topLevelSchematic(projectSettings(source))?.filename;
}

function referencedModels(
  settings: Record<string, unknown>,
): SimulationModelReference[] | undefined {
  const variables = settings.text_variables;
  if (variables === undefined) return undefined;
  if (!variables || typeof variables !== 'object' || Array.isArray(variables))
    return fail('native text_variables must be an object.');
  const value = (variables as Record<string, unknown>)[MODEL_VARIABLE];
  if (value === undefined) return undefined;
  if (typeof value !== 'string')
    return fail('simulation model references must be a native text variable string.');
  let files: unknown;
  try {
    files = JSON.parse(value);
  } catch {
    return fail('simulation model references are invalid.');
  }
  if (!Array.isArray(files) || files.length > 32 || files.some((file) => typeof file !== 'string'))
    return fail('simulation model references must list at most 32 pinned model files.');
  const models = files.map((file) => {
    const model = simulationModelReferenceForFile(file);
    if (!model) return fail(`unsupported simulation model file ${String(file)}.`);
    return { ...model };
  });
  validateSimulationModels(models);
  return models.length ? models : undefined;
}

function nativeProjectName(settings: Record<string, unknown>): string | undefined {
  const variables = settings.text_variables;
  if (variables === undefined) return undefined;
  if (!variables || typeof variables !== 'object' || Array.isArray(variables))
    return fail('native text_variables must be an object.');
  const value = (variables as Record<string, unknown>)[PROJECT_NAME_VARIABLE];
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || !value.length || value.length > 4096)
    return fail('the project name must be a native text variable string of 1–4096 characters.');
  return value;
}

function nativeAssemblyMaskColor(settings: Record<string, unknown>) {
  const variables = settings.text_variables as Record<string, unknown> | undefined;
  const color = variables?.OPENPE_ASSEMBLY_MASK_COLOR;
  if (color === undefined) return undefined;
  if (typeof color !== 'string' || !/^#[\da-f]{6}$/i.test(color))
    return fail('OPENPE_ASSEMBLY_MASK_COLOR must be a #RRGGBB color.');
  return color.toLowerCase();
}

function nativeProjectVariable(settings: Record<string, unknown>, variable: string, label: string) {
  const variables = settings.text_variables;
  if (
    variables !== undefined &&
    (!variables || typeof variables !== 'object' || Array.isArray(variables))
  )
    return fail('native text_variables must be an object.');
  const value = (variables as Record<string, unknown> | undefined)?.[variable];
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || value.length > MAX_PROJECT_VARIABLE_LENGTH)
    return fail(`${label} must be a bounded native text variable string.`);
  try {
    return JSON.parse(value) as unknown;
  } catch {
    return fail(`${label} are invalid JSON.`);
  }
}

function nativeComponentTags(settings: Record<string, unknown>) {
  const input = nativeProjectVariable(settings, COMPONENT_TAGS_VARIABLE, 'component tags');
  return input === undefined ? [] : readComponentTags(input);
}

function nativeComponentRules(settings: Record<string, unknown>): ComponentRuleDocument {
  const input = nativeProjectVariable(settings, COMPONENT_RULES_VARIABLE, 'component rules');
  return input === undefined
    ? { version: 1, bounds: {}, rules: [] }
    : validateComponentRuleDocument(input);
}

function nativePadPlacementRules(settings: Record<string, unknown>): PadPlacementRuleDocument {
  const input = nativeProjectVariable(settings, PAD_PLACEMENT_RULES_VARIABLE, 'pad placement rules');
  return input === undefined ? { version: 1, rules: [] } : validatePadPlacementRuleDocument(input);
}

type NativePage = SheetPage & {
  file: KiCadProjectFile;
  root: SExpr;
  instancePath: string;
  fingerprint?: string;
};
type ParsedNative = {
  schematic?: NativePage;
  pages: NativePage[];
  board: PCB | (Pick<PCB, 'groupLocks' | 'layers'> & { comparison: string }) | null;
  projectFile?: KiCadProjectFile;
  projectName?: string;
  settings?: { root?: string; models: string };
  assemblyMaskColor?: string;
  models?: SimulationModelReference[];
  assembly?: KiCadProjectFile;
  modelCad?: ReturnType<typeof assemblyModel>;
};
const blankNativeSchematic = (name: string): Circuit => ({
  ...emptyCircuit(),
  id: nativeIdentity(stem(name) + ':schematic'),
  title: stem(name).split('/').at(-1)!,
});
// The parser depends on the detached native packet alone. The receiving
// project still checks its own hierarchy, locks, IDs and footprint links.
const ownedParsedFiles = new WeakMap<KiCadProjectFiles, ParsedNative>();

// Only drawing identities are projected. KiCad annotation paths, library UUIDs
// and unrelated metadata always refer to the original native records.
function mapDrawingIds(root: SExpr, map: (id: string) => string): SExpr {
  const record = (node: SExpr): SExpr => node.map((item) => {
    if (!Array.isArray(item)) return item;
    if (item[0] === 'uuid') return ['uuid', quote(map(val(item)))];
    if (node[0] === 'sheet' && item[0] === 'pin') return record(item);
    return item;
  });
  return root.map((item) => {
    if (!Array.isArray(item)) return item;
    if (item[0] === 'uuid') return ['uuid', quote(map(val(item)))];
    return child(item, 'uuid') ? record(item) : item;
  });
}

// A reversible UUID projection keeps a freshly placed object's editor ID
// stable when its shared source is serialized and read back.
function instanceId(path: string, id: string) {
  if (!sheetIdPattern.test(id)) return fail('shared drawings require native UUIDs.');
  const mask = nativeIdentity(path.toLowerCase());
  return id.replace(/[a-f0-9]/gi, (digit, index) =>
    index === 14 || index === 19
      ? digit
      : (parseInt(digit, 16) ^ parseInt(mask[index], 16)).toString(16),
  );
}

// Only freshly parsed, validated child sheets qualify. Their original sheet,
// library index and part records can refer to the same syntax. Preserve those
// identities instead of deep-copying the same symbol definitions repeatedly.
function sealParsedSheet(value: unknown): void {
  if (!value || typeof value !== 'object' || isOwnedProjectNode(value)) return;
  if (Array.isArray(value)) {
    for (const item of value) sealParsedSheet(item);
  } else {
    for (const item of Object.values(value)) sealParsedSheet(item);
  }
  Object.freeze(value);
  recordOwnedProjectNode(value);
}

function parseSchematicPages(
  bundle: KiCadProjectFiles,
  settings?: Record<string, unknown>,
  retainChildren = true,
): NativePage[] {
  const projectFile = bundle.files.find(({ name }) => ext(name, '.kicad_pro'));
  const declared = projectFile && topLevelSchematic(settings ?? projectSettings(projectFile.source));
  const declaredName = projectFile && declared &&
    projectFile.name.slice(0, projectFile.name.lastIndexOf('/') + 1) + declared.filename;
  const files = bundle.files.filter((file) => ext(file.name, '.kicad_sch'));
  if (!files.length && !declaredName) return [];
  const ids = new Set<string>();
  const sources = files.map((file) => {
    const root = parseSExpr(file.source);
    const id = val(child(root, 'uuid')).toLowerCase();
    if ((files.length > 1 && !sheetIdPattern.test(id)) || ids.has(id))
      fail('schematic pages require distinct native UUIDs.');
    ids.add(id);
    const bytes = ownedNativeFileSizes.get(file) ?? utf8ByteLength(file.source);
    return { file, root, count: 0, bytes };
  });
  const byName = new Map(sources.map((source) => [source.file.name.toLowerCase(), source]));
  const referenced = new Set<KiCadProjectFile>();
  const targets = new Map(
    sources.map((source) => [
      source,
      schematicSheetBlocks({ ...emptyCircuit(), original: source.root }).map((block) => {
        const name = resolveSheetFile(bundle.entry, source.file.name, block.file);
        if (!name)
          return fail('sheet references must name a contained relative schematic file.');
        const target = byName.get(name.toLowerCase());
        if (!target) return fail(`missing schematic file ${name}.`);
        referenced.add(target.file);
        return { block, target };
      }),
    ]),
  );
  const matchingRoot = byName.get((declaredName ?? stem(bundle.entry) + '.kicad_sch').toLowerCase());
  if (declaredName && !matchingRoot) return fail(`missing top-level schematic file ${declaredName}.`);
  const roots = sources.filter(({ file }) => !referenced.has(file));
  const root = matchingRoot ?? (roots.length === 1 ? roots[0] : undefined);
  if (!root || roots.length !== 1 || roots[0] !== root)
    return fail(
      'the project must have one root schematic and no unreferenced schematic files or cycles.',
    );
  // Count occurrences before projecting anything. A small acyclic file graph
  // can expand exponentially, so bound both visits and repeated drawing data.
  type Source = (typeof sources)[number];
  const active = new Set<Source>();
  const visits: { source: Source; name: string; path: string; parent?: number; block?: string }[] = [];
  let expanded = 0;
  const walk = (
    source: Source,
    name: string,
    path: string,
    parent?: number,
    block?: string,
  ) => {
    if (active.has(source)) fail('schematic sheet cycle.');
    if (active.size >= maxSheetDepth) fail(`schematic hierarchy is limited to ${maxSheetDepth} levels.`);
    if (visits.length >= maxSchematicPages)
      fail(`schematic hierarchy is limited to ${maxSchematicPages} instances.`);
    expanded += source.bytes;
    if (expanded > MAX_NATIVE_PROJECT_BYTES) fail('expanded schematic hierarchy is too large.');
    const index = visits.length;
    visits.push({ source, name, path, parent, block });
    source.count++;
    active.add(source);
    for (const { block, target } of targets.get(source)!)
      walk(target, block.name, path + '/' + block.id, index, block.id);
    active.delete(source);
  };
  const primary = parseCircuitTree(root.root);
  walk(root, primary.title, '/' + primary.id);
  if (sources.some((source) => !source.count)) fail('unreachable schematic files or a sheet cycle.');
  const pages: NativePage[] = [];
  const pageIds = new Set<string>();
  for (const { source, name, path, parent, block } of visits) {
    const owner = parent === undefined ? undefined : pages[parent];
    // Keep an annotated surviving instance's identity after a sibling detaches.
    const shared = source.count > 1 || (owner && children(source.root, 'symbol').some((symbol) =>
      children(child(symbol, 'instances') ?? [], 'project').some((entry) =>
        children(entry, 'path').some((record) =>
          val(record).startsWith('/' + primary.id + '/') && val(record) !== path))));
    const nativeIds = shared ? new Map<string, string>() : undefined;
    const drawing = nativeIds ? mapDrawingIds(source.root, (id) => {
      const projected = instanceId(path, id);
      nativeIds.set(projected, id);
      return projected;
    }) : source.root;
    const circuit = owner ? parseCircuitTree(drawing, path) : primary;
    if (pageIds.has(circuit.id)) fail('duplicate schematic instance path.');
    pageIds.add(circuit.id);
    pages.push({
      file: source.file, root: source.root, circuit, name, instancePath: path, nativeIds,
      parentId: owner?.circuit.id,
      blockId: owner?.nativeIds && block ? instanceId(owner.instancePath, block) : block,
    });
  }
  for (const page of pages.slice(1)) {
    const circuit = page.circuit;
    validateProject({
      ...createProject(circuit),
      id: nativeIdentity(circuit.id + ':sheet-validation'),
    });
    if (retainChildren && isOwnedProjectNode(bundle)) sealParsedSheet(circuit);
  }
  return pages;
}

// A retained file is immutable. Its private normalized syntax can serve the
// first board edit if still alive. The editable import path below never lends
// its parse, and no strong reference keeps a second copy of the polygons.
const openingBoardTrees = new WeakMap<KiCadProjectFile, WeakRef<SExpr>>();
function parseFiles(bundle: KiCadProjectFiles): ParsedNative {
  const cached = ownedParsedFiles.get(bundle);
  if (cached) return cached;
  validateKiCadProjectFiles(bundle);
  return parseValidatedFiles(bundle, 'retained');
}

function parseValidatedFiles(
  bundle: KiCadProjectFiles,
  target: 'project' | 'snapshot' | 'retained',
) {
  const owned = isOwnedProjectNode(bundle);
  const projectFile = bundle.files.find((file) => ext(file.name, '.kicad_pro'));
  const settings = projectFile && projectSettings(projectFile.source);
  const componentRules = settings && nativeComponentRules(settings);
  const assembly = bundle.files.find((file) => file.encoding === 'fcstd');
  const modelCad = assembly && assemblyModel(assembly.source);
  let projectName: string | undefined;
  let models: SimulationModelReference[] | undefined;
  if (settings) {
    nativeComponentTags(settings);
    nativePadPlacementRules(settings);
    readKiCadPCBDesignRuleLimits(settings);
    models = referencedModels(settings);
    if (
      settings.text_variables &&
      typeof settings.text_variables === 'object' &&
      Object.hasOwn(settings.text_variables, 'OPENPE_ENCLOSURE')
    )
      fail('unsupported retired enclosure data. Use current Model CAD objects.');
    if (settings.text_variables && Object.hasOwn(settings.text_variables, 'OPENPE_MODEL_CAD'))
      fail('embedded Model CAD is unsupported. Assembly uses a separate .FCStd file.');
    projectName = nativeProjectName(settings);
  }
  // A snapshot validates every child but returns only text. Its temporary
  // child circuits never reach a reader or need their own cache entries.
  const pages = parseSchematicPages(bundle, settings, target !== 'snapshot');
  const nativeSchematic = pages[0];
  const boardFile = bundle.files.find((file) => ext(file.name, '.kicad_pcb'));
  const schematic =
    nativeSchematic?.circuit ?? blankNativeSchematic(projectFile?.name ?? bundle.entry);
  const boardCircuit = pages.length > 1 ? schematicSymbols(pages) : schematic;
  if (componentRules) validateComponentRuleParts(boardCircuit, componentRules);
  const projection = boardFile ? parseKiCadPCB(boardFile.source, boardCircuit, schematic.id) : null;
  const board = projection?.board ?? null;
  if (modelCad && !board) fail('Model CAD requires its PCB layout.');
  if (!nativeSchematic && !board) fail('no supported schematic or PCB file was found.');
  const parsed = {
    schematic: nativeSchematic,
    pages,
    board,
    projectFile,
    projectName,
    settings: owned && settings
      ? { root: topLevelSchematic(settings)?.filename, models: JSON.stringify(models ?? []) }
      : undefined,
    assemblyMaskColor: settings && nativeAssemblyMaskColor(settings),
    models,
    assembly,
    modelCad,
  };
  if (owned) {
    ownedParsedFiles.set(bundle, parsed);
    if (target === 'retained' && boardFile && projection)
      openingBoardTrees.set(boardFile, new WeakRef(projection.normalized));
  }
  return parsed;
}

export function projectSchematicPages(project: Project): readonly SheetPage[] {
  const bundle = project.nativeFiles;
  const pages =
    bundle && hasSchematicHierarchy(project.schematic) ? parseFiles(bundle).pages : undefined;
  if (!pages?.length) return [{ name: project.schematic.title, circuit: project.schematic }];
  return pages.map(({ circuit, name, parentId, blockId, instancePath, nativeIds, file }, index) => ({
    circuit: index === 0 ? project.schematic : circuit,
    fileName: file.name,
    instancePath,
    ...(nativeIds && { nativeIds: new Map(nativeIds) }),
    name,
    parentId,
    blockId,
  }));
}

const ownedProjectSymbols = new WeakMap<Circuit, WeakMap<KiCadProjectFiles, SchematicSymbols>>();

export function projectSchematicSymbols(project: Project): SchematicSymbols {
  const { schematic, nativeFiles } = project;
  if (!nativeFiles || !hasSchematicHierarchy(schematic)) return schematic;
  const owned = isOwnedProject(project);
  let variants = owned ? ownedProjectSymbols.get(schematic) : undefined;
  const cached = variants?.get(nativeFiles);
  if (cached) return cached;
  const symbols = schematicSymbols(projectSchematicPages(project));
  if (owned) {
    if (!variants) ownedProjectSymbols.set(schematic, (variants = new WeakMap()));
    variants.set(nativeFiles, symbols);
  }
  return symbols;
}

export function projectSchematicFingerprint(project: Project): string {
  const pages = projectSchematicPages(project);
  return pages.length === 1
    ? circuitFingerprint(project.schematic)
    : JSON.stringify(pages.map(({ circuit }) => circuitFingerprint(circuit)));
}

export function otherSheetReferences(project: Project, sheetId: string): string[] {
  return projectSchematicPages(project).flatMap(({ circuit }) =>
    circuit.id === sheetId ? [] : circuit.parts.map(({ ref }) => ref),
  );
}

/** Validate retained native sources without entering project model validation again. */
export function validateNativeSourceFiles(bundle: KiCadProjectFiles, owner?: Project): void {
  const parsed = parseFiles(bundle);
  if (owner && (parsed.pages.length > 1 || hasSchematicHierarchy(owner.schematic))) {
    if (
      parsed.schematic?.circuit.id !== owner.schematic.id ||
      JSON.stringify(schematicSheetBlocks(parsed.schematic.circuit)) !==
        JSON.stringify(schematicSheetBlocks(owner.schematic))
    )
      fail('hierarchy links must match the validated native file set.');
  }
  if (owner?.pcb) {
    const sourceLocks = parsed.board?.groupLocks ?? [];
    const boardLocks = owner.pcb.groupLocks ?? [];
    if (
      sourceLocks.length !== boardLocks.length ||
      sourceLocks.some((id, index) => id !== boardLocks[index])
    )
      fail('native PCB group locks must be changed through Source.');
  }
}

// Each import gets a private key, even when the caller supplied a Core
// packet. Only the detached packet can carry the parse through validation.
function parseNativeProject(input: KiCadProjectFiles, target: 'project' | 'snapshot' = 'project') {
  const files: KiCadProjectFile[] = [];
  const entry = checkNativeFiles(input, files);
  const bundle = ownProjectData({ entry, files });
  const parsed = parseValidatedFiles(bundle, target);
  const { modelCad, models } = parsed;
  const schematic =
    parsed.schematic?.circuit ?? blankNativeSchematic(parsed.projectFile?.name ?? bundle.entry);
  return {
    ...createProject(schematic),
    id: nativeIdentity(schematic.id + ':project'),
    name:
      parsed.projectName ??
      stem(parsed.projectFile?.name ?? bundle.entry)
        .split('/')
        .at(-1),
    pcb: parsed.board,
    extensions: {
      ...(modelCad ? { [MODEL_CAD_EXTENSION]: modelCad } : {}),
    },
    ...(models ? { simulationModels: models } : {}),
    nativeFiles: bundle,
  } satisfies Project;
}

/** Desktop and example opens only need a validated IPC snapshot. Keep the
 * parse private until serialization has checked the complete project. */
export function serializeNativeProject(input: KiCadProjectFiles): string {
  const project = parseNativeProject(input, 'snapshot');
  try {
    return serializeProject(project);
  } finally {
    ownedParsedFiles.delete(project.nativeFiles);
  }
}

export function projectFromNativeFiles(input: KiCadProjectFiles): Project {
  return editableNativeProject(parseNativeProject(input));
}

/** Attach conversion notes before validating the complete, private parse.
 * Only native files can supply Assembly data and model bindings. */
export function projectFromNativeExample(
  input: KiCadProjectFiles,
  provenance: Record<string, unknown>,
  mode: 'editable' | 'admission' = 'editable',
): Project {
  if (!provenance || typeof provenance !== 'object' || Array.isArray(provenance))
    throw new Error('Invalid example provenance.');
  const entries = Object.entries(provenance);
  if (entries.length > 1) throw new Error('Conflicting example provenance.');
  const project = parseNativeProject(input);
  const extensions: Project['extensions'] = project.extensions;
  for (const [key, value] of entries) {
    if (
      (key !== 'org.openpe.reference-example' && key !== 'org.openpe.emc-flyback-example') ||
      !value ||
      typeof value !== 'object' ||
      Array.isArray(value)
    )
      throw new Error('Invalid example provenance.');
    extensions[key] = structuredClone(value);
  }
  if (mode === 'admission') {
    // Keep the private, already parsed native packet through the first
    // mount. No mutable projection or caller-owned provenance can escape.
    const owned = ownProject(project);
    validateProject(owned);
    return owned;
  }
  return editableNativeProject(project);
}

function editableNativeProject(project: ReturnType<typeof parseNativeProject>): Project {
  validateProject(project);
  // The editable schematic, board and Assembly must not escape in a cached parse.
  ownedParsedFiles.delete(project.nativeFiles);
  project.nativeFiles = copyNativeFiles(project.nativeFiles);
  return project;
}

const baseName = (value: string) =>
  value
    .replace(/\.kicad_(?:pro|sch|pcb)$/i, '')
    .replace(/[\\/:*?"<>|\x00-\x1f]/g, '_')
    .replace(/[. ]+$/g, '') || 'Untitled';
const newSettings = (filename: string) =>
  JSON.stringify({ meta: { filename, version: 1 } }, null, 2) + '\n';

/** The owning root gets the current native project name. Shared-sheet annotations
 * for other roots come from retained source, never the editor's reference rewrite. */
const ownedSchematicInstanceSymbols = new WeakMap<
  Circuit['parts'][number],
  Map<string, { original: SExpr | undefined; schematicId: string; input: SExpr; symbol: SExpr }>
>();
function schematicProjectInstances(...args: Parameters<typeof prepareSchematicInstances>): string {
  const result = prepareSchematicInstances(...args);
  return typeof result === 'string' ? result : writeSExpr(result) + '\n';
}

function prepareSchematicInstances(
  source: string | SExpr,
  original: SExpr | undefined,
  schematic: Circuit,
  projectName: string,
  reuseOwned = false,
  instances?: readonly Pick<NativePage, 'instancePath' | 'nativeIds' | 'circuit'>[],
  reserved: readonly string[] = [],
): string | SExpr {
  const root = typeof source === 'string' ? parseSExpr(source) : source;
  const before = typeof source === 'string' ? JSON.stringify(root) : undefined;
  const originals = original
    ? new Map(children(original, 'symbol').map((node) => [val(child(node, 'uuid')), node]))
    : undefined;
  const views = (instances ?? [{
    instancePath: '/' + schematic.id, circuit: schematic, nativeIds: undefined,
  }]).map(({ instancePath, nativeIds, circuit }) => ({
    path: instancePath,
    parts: new Map(circuit.parts.map((part) => [nativeIds?.get(part.id) ?? part.id, part])),
    refs: new Map<string, string>(),
  }));
  const owners = new Set(views.map(({ path }) => path.toLowerCase()));
  const owns = (path: SExpr) => owners.has(val(path).toLowerCase());
  const allocate = views.length > 1 ? referenceAllocator(schematic.parts, reserved) : undefined;
  const parts = views[0].parts;
  for (let i = 0; i < root.length; i++) {
    const symbol = root[i];
    if (!Array.isArray(symbol) || symbol[0] !== 'symbol') continue;
    const id = val(child(symbol, 'uuid'));
    const part = parts.get(id);
    if (!part) continue;
    const reusable = reuseOwned && isOwnedProjectNode(part);
    const destinations = reusable ? ownedSchematicInstanceSymbols.get(part) : undefined;
    const cached = destinations?.get(projectName);
    if (
      cached &&
      cached.original === original &&
      cached.schematicId === schematic.id &&
      cached.input.length === symbol.length &&
      cached.input.every((node, index) => node === symbol[index])
    ) {
      root[i] = cached.symbol;
      continue;
    }
    const input = reusable ? symbol.slice() : undefined;
    const previous = originals?.get(id) ?? (!original ? part.raw : undefined);
    if (previous && views.length > 1 && typeof source !== 'string') {
      // The visible occurrence's reference and unit belong to its own path.
      // A geometry change must not rewrite the shared symbol's defaults.
      const property = (node: SExpr) =>
        children(node, 'property').find((field) => val(field) === 'Reference');
      const reference = property(symbol);
      const prior = property(previous);
      if (reference && prior) reference[2] = prior[2];
      const unit = child(symbol, 'unit');
      const priorUnit = child(previous, 'unit');
      if (unit && priorUnit) unit[1] = priorUnit[1];
    }
    const foreign: SExpr[] = [];
    const owned: SExpr[] = [];
    for (const block of children(child(previous ?? [], 'instances') ?? [], 'project')) {
      owned.push(...children(block, 'path').filter(owns));
      const retained = block.filter(
        (node) => !Array.isArray(node) || node[0] !== 'path' || !owns(node),
      );
      if (retained.length > 2) foreign.push(copySExpr(retained));
    }
    const owner = foreign.find((block) => val(block) === projectName) ?? [
      'project',
      quote(projectName),
    ];
    if (!foreign.includes(owner)) foreign.push(owner);
    const byPath = new Map<string, SExpr[]>();
    for (const path of owned.length ? structuredClone(owned) : []) {
      const key = val(path).toLowerCase();
      const matches = byPath.get(key) ?? [];
      matches.push(path);
      byPath.set(key, matches);
    }
    for (const view of views) {
      const instance = view.parts.get(id);
      // Placing a new symbol in a shared drawing adds a physical component
      // at every path. Allocate a separate annotation per sibling and package.
      if (!instance && !view.refs.has(part.ref))
        view.refs.set(part.ref, allocate!(part.ref.replace(/[0-9?]+$/, '')));
      const reference = instance?.ref ?? view.refs.get(part.ref)!;
      const paths = byPath.get(view.path.toLowerCase()) ?? [['path', quote(view.path)]];
      for (const path of paths) {
        path[1] = quote(view.path);
        for (const [key, value] of [
          ['reference', quote(reference)],
          ['unit', String(instance?.unit || part.unit || 1)],
        ]) {
          const field = child(path, key);
          if (field) field[1] = value;
          else path.push([key, value]);
        }
        owner.push(path);
      }
    }
    const existing = children(symbol, 'instances');
    const index = existing.length ? symbol.indexOf(existing[0]) : symbol.length;
    for (const node of existing) symbol.splice(symbol.indexOf(node), 1);
    symbol.splice(index, 0, ['instances', ...foreign]);
    if (input) {
      const owned = ownProjectData(symbol);
      const variants = destinations ?? new Map();
      variants.set(projectName, { original, schematicId: schematic.id, input, symbol: owned });
      while (variants.size > 3) variants.delete(variants.keys().next().value!);
      ownedSchematicInstanceSymbols.set(part, variants);
      root[i] = owned;
    }
  }
  for (const sheet of children(root, 'sheet')) {
    const instances = child(sheet, 'instances');
    if (!instances) continue;
    const matches = (entry: SExpr) => {
      const path = val(entry).toLowerCase();
      return owners.has(path) || (
        path.endsWith('/' + val(child(sheet, 'uuid')).toLowerCase()) &&
        owners.has(path.slice(0, path.lastIndexOf('/')))
      );
    };
    const projects = children(instances, 'project');
    const paths = projects.flatMap((block) => children(block, 'path').filter(matches));
    if (
      !paths.length ||
      projects.some((block) => val(block) === projectName && children(block, 'path').some(matches))
    )
      continue;
    const retained = projects
      .map((block) =>
        block.filter((item) => !Array.isArray(item) || item[0] !== 'path' || !matches(item)),
      )
      .filter((block) => block.length > 2);
    const replacement = sheet.map((item) =>
      item === instances
        ? (['instances', ...retained, ['project', quote(projectName), ...paths]] as SExpr)
        : item,
    );
    root[root.indexOf(sheet)] = replacement;
  }
  return typeof source === 'string' && JSON.stringify(root) === before ? source : root;
}

const ownedCleanSchematicSeeds = new WeakMap<
  Circuit,
  { original: KiCadProjectFile; destinations: Set<string> }
>();
/** Keep clean native bytes authoritative while preparing the immutable syntax
 * shared by later schematic edits. This records preparation only, never an
 * export result or semantic acceptance. Board revisions need no new preparation;
 * real exports still check every instance's current input and associations. */
function seedCleanSchematicSource(
  project: Project,
  schematic: Circuit,
  original: KiCadProjectFile,
  originalRoot: SExpr,
  projectName: string,
) {
  if (!isOwnedProject(project) || !isOwnedCircuit(schematic) || !isOwnedProjectNode(original))
    return;
  const previous = ownedCleanSchematicSeeds.get(schematic);
  if (previous?.original === original && previous.destinations.has(projectName)) return;
  try {
    const seeded = prepareSchematicInstances(
      exportKiCadSchematicTree(project, schematic.id),
      originalRoot,
      schematic,
      projectName,
      true,
    );
    if (Array.isArray(seeded)) primeSExprJsonChildren(seeded);
    const destinations =
      previous?.original === original ? previous.destinations : new Set<string>();
    destinations.add(projectName);
    while (destinations.size > 3) destinations.delete(destinations.values().next().value!);
    ownedCleanSchematicSeeds.set(schematic, { original, destinations });
  } catch {
    // Optional preparation cannot reject an accepted unchanged import. Do not
    // remember failure: a real edit must still validate and report its own error.
  }
}

/** Retain native board setup and non-geometrical footprint metadata when editing geometry. */
type NativePCBPlacementLayers = ReadonlyMap<string, readonly NativePCBPlacementLayer[]>;
type BoardMergeSource = {
  schematicId: string;
  tree: SExpr;
  placements: NativePCBPlacementLayers;
  context?: string;
};
const ownedBoardSourceTrees = new WeakMap<KiCadProjectFile, BoardMergeSource>();
const ownedMergedBoardNodes = new WeakMap<
  object,
  { original: KiCadProjectFile; context: string; tree: SExpr }
>();
const boardMergeContext = (
  keepLayers: boolean,
  schematicId: string,
  schematic: SchematicSymbols,
  board: PCB,
) =>
  JSON.stringify([
    keepLayers,
    schematicId,
    schematic.id,
    board.layers,
    board.nets,
    schematic.parts.map((part) => [part.id, part.ref, part.value, schematic.symbolPath?.(part.id)]),
  ]);

/** A multi-layer placement area must stay one native channel. The editor's
 * per-layer objects may be merged only with their original layers and identity. */
function retainNativePlacementLayers(container: SExpr, placements: NativePCBPlacementLayers) {
  if (!placements.size) return;
  const zones = new Map(children(container, 'zone').map((zone) => [val(child(zone, 'uuid')), zone]));
  const replacements = new Map<SExpr, SExpr | null>();
  const shared = (zone: SExpr) =>
    JSON.stringify(
      zone.filter(
        (field) => !Array.isArray(field) || !['layer', 'uuid', 'property'].includes(String(field[0])),
      ),
    );
  for (const [id, zone] of zones) {
    const layers = placements.get(id);
    if (!layers || replacements.has(zone)) continue;
    const parts = layers.map((layer) => {
      const part = zones.get(layer.id);
      if (!part || val(child(part, 'layer')) !== layer.layer)
        return fail('Edit multi-layer placement membership in Source.');
      return part;
    });
    const primary = parts[0];
    const signature = shared(primary);
    const combined: SExpr = primary.flatMap((field): SExpr => {
      if (Array.isArray(field) && field[0] === 'property') return [];
      if (Array.isArray(field) && field[0] === 'layer')
        return [['layers', ...layers.map(({ layer }) => quote(layer))]];
      return [field];
    });
    for (const part of parts) {
      if (part !== primary && shared(part) !== signature)
        return fail('Edit differing layers of a native placement area in Source.');
      combined.push(...children(part, 'property'));
      replacements.set(part, part === primary ? combined : null);
    }
  }
  if (!replacements.size) return;
  let write = 0;
  for (const field of container) {
    const next = Array.isArray(field) && replacements.has(field) ? replacements.get(field) : field;
    if (next !== null && next !== undefined) container[write++] = next;
  }
  container.length = write;
}

function* prepareBoardMergeSource(
  original: KiCadProjectFile,
  schematicId: string,
): Generator<void, BoardMergeSource> {
  const owned = isOwnedProjectNode(original);
  const cached = owned ? ownedBoardSourceTrees.get(original) : undefined;
  if (cached?.schematicId === schematicId) return cached;
  const normalized = openingBoardTrees.get(original)?.deref();
  const input = normalized ?? parseNativePCBSource(original.source);
  if (owned) yield;
  const placements = new Map<string, readonly NativePCBPlacementLayer[]>();
  const expanded = expandNativeBoardZones(
    normalized ?? normalizeNativePCBIdentifiers(input),
    schematicId,
    (layers) => {
      for (const { id } of layers) placements.set(id, layers);
    },
  );
  // The merge reads zone metadata only. The board and its retained native
  // bytes already contain all the coordinates, often tens of thousands.
  const metadata = (node: SExpr[number]): SExpr[number] => {
    if (!Array.isArray(node)) return node;
    if (node[0] === 'footprint') return node.map(metadata);
    if (node[0] !== 'zone') return node;
    return node.filter(
      (field) => !Array.isArray(field) || (field[0] !== 'filled_polygon' && field[0] !== 'polygon'),
    );
  };
  if (!owned) return { schematicId, tree: expanded, placements };
  yield;
  // Only fresh syntax derived here from a primitive string. Freeze the private
  // index without populating the editor's ownership registry with every token.
  // The merged records detach just the metadata they actually incorporate.
  let nodes = 1;
  const seal = (value: SExpr[number], depth: number) => {
    if (depth > 80 || ++nodes > MAX_NATIVE_PCB_NODES)
      fail('document nesting or object count exceeds the supported limit.');
    if (typeof value === 'string') return;
    for (const child of value) seal(child, depth + 1);
    Object.freeze(value);
  };
  const tree = expanded.map(metadata);
  let slice = 0;
  for (const item of tree) {
    seal(item, 1);
    if (nodes - slice >= 8192) {
      slice = nodes;
      yield;
    }
  }
  Object.freeze(tree);
  const result = { schematicId, tree, placements };
  ownedBoardSourceTrees.set(original, result);
  openingBoardTrees.delete(original);
  return result;
}

function complete<T>(steps: Generator<void, T>): T {
  let step = steps.next();
  while (!step.done) step = steps.next();
  return step.value;
}

function* prepareBoardMerge(
  original: KiCadProjectFile,
  generated: string,
  keepLayers: boolean,
  schematicId: string,
  schematic: SchematicSymbols,
  board: PCB,
): Generator<void, SExpr> {
  const owned = isOwnedProjectNode(original);
  const retainedSource = yield* prepareBoardMergeSource(original, schematicId);
  const { tree: before, placements } = retainedSource;
  const immutable = isOwnedProjectNode(board);
  const after = immutable
    ? [...materializedPCBTree(board, schematic)]
    : parseNativePCBSource(generated);
  const reusable = owned && immutable;
  // Compare the complete context once per revision. Reuse the equal string
  // so each unchanged record need not compare the entire net and part table.
  let context = reusable ? boardMergeContext(keepLayers, schematicId, schematic, board) : '';
  if (reusable) {
    if (retainedSource.context === context) context = retainedSource.context;
    else retainedSource.context = context;
  }
  const objects = reusable
    ? new Map<
        string,
        NonNullable<
          PCB['footprints' | 'tracks' | 'arcTracks' | 'vias' | 'graphics' | 'zones']
        >[number]
      >()
    : undefined;
  if (objects) {
    for (const item of board.footprints) objects.set(item.id, item);
    for (const item of board.tracks) objects.set(item.id, item);
    for (const item of board.arcTracks ?? []) objects.set(item.id, item);
    for (const item of board.vias) objects.set(item.id, item);
    for (const item of board.graphics) objects.set(item.id, item);
    for (const item of board.zones) objects.set(item.id, item);
  }
  const retained = [
    'setup',
    'paper',
    'title_block',
    'embedded_fonts',
    'embedded_files',
    'property',
    'variants',
  ];
  if (keepLayers) retained.push('layers');
  for (const key of retained) {
    const source = children(before, key);
    if (!source.length) continue;
    for (const node of children(after, key)) after.splice(after.indexOf(node), 1);
    after.push(...source);
  }
  const oldGeneral = child(before, 'general');
  let newGeneral = child(after, 'general');
  if (newGeneral && immutable) {
    const index = after.indexOf(newGeneral);
    after[index] = newGeneral = [...newGeneral];
  }
  if (oldGeneral && newGeneral)
    newGeneral.push(...oldGeneral.filter((node) => Array.isArray(node) && node[0] !== 'thickness'));
  const nativeLock = (node: SExpr) =>
    node.includes('locked') || val(child(node, 'locked')) === 'yes';
  const inheritedGroupLocks = board.groupLocks?.length ? nativePCBGroupLocks(before) : undefined;
  const retain = (old: SExpr, node: SExpr, keys: string[]) => {
    const bare = old.includes('locked');
    const flag = child(old, 'locked');
    const retainLocks = (bare || !!flag) && (bare || val(flag) === 'yes') === nativeLock(node);
    // Each selector is unique, with the lock always last. Most graphics
    // retain no fields at all. Avoid a set and two arrays per record.
    for (let i = 0; i < keys.length + Number(retainLocks); i++) {
      const key = i < keys.length ? keys[i] : 'locked';
      if (!child(old, key)) continue;
      const source = children(old, key);
      for (const item of children(node, key)) node.splice(node.indexOf(item), 1);
      node.push(...source);
    }
    if (retainLocks && bare) {
      for (const item of children(node, 'locked')) node.splice(node.indexOf(item), 1);
      if (!node.includes('locked')) node.push('locked');
    }
    const oldLayer = child(old, 'layer');
    let newLayer = child(node, 'layer');
    // Layer modifiers such as text knockout are independent of the edited layer.
    if (oldLayer && newLayer && oldLayer.length > 2) {
      if (immutable) {
        const index = node.indexOf(newLayer);
        node[index] = newLayer = [...newLayer];
      }
      newLayer.splice(2, newLayer.length - 2, ...oldLayer.slice(2));
    }
  };
  const matched = function* (
    old: SExpr[],
    generated: SExpr[],
    key: (index: number) => string,
    apply: (old: SExpr, node: SExpr, index: number) => void,
    container: SExpr,
  ) {
    let originals: Map<string, { node: SExpr; index: number }> | undefined;
    let scanFrom = 0;
    let pending = 0;
    for (const candidate of generated) {
      // Each selector preserves container order, and merges replace slots in
      // place. Resume after the previous record instead of rescanning siblings.
      let position = container.indexOf(candidate, scanFrom);
      if (position < 0) position = container.indexOf(candidate);
      scanFrom = position + 1;
      const uuid = val(child(candidate, 'uuid'));
      const item = container === after ? objects?.get(uuid) : undefined;
      const cached = item ? ownedMergedBoardNodes.get(item) : undefined;
      if (cached?.original === original && cached.context === context) {
        container[position] = cached.tree;
        continue;
      }
      // Metadata changes these containers, never their geometry leaves. Copy
      // only the frozen container; nested matched records replace their own
      // containers below, retaining the immutable parsed coordinate trees.
      const node = immutable ? [...candidate] : candidate;
      if (node !== candidate) container[position] = node;
      // A fully retained group needs no UUID lookup over the original records.
      originals ??= new Map(
        old.map((record, index) => [
          val(child(record, 'uuid')) || nativeIdentity(schematicId + ': ' + key(index)),
          { node: record, index },
        ]),
      );
      const previous = originals.get(uuid);
      if (previous) {
        // An inherited lock remains on the group record.
        if (inheritedGroupLocks?.has(uuid.toLowerCase()) && !nativeLock(previous.node))
          for (const flag of children(node, 'locked')) node.splice(node.indexOf(flag), 1);
        apply(previous.node, node, previous.index);
      }
      // Retaining the surrounding footprint often leaves its individual
      // pads and drawings untouched. Keep their already frozen containers.
      const unchanged =
        node !== candidate &&
        node.length === candidate.length &&
        node.every((child, i) => child === candidate[i]);
      if (unchanged) container[position] = candidate;
      else if (reusable) {
        // Only the original generated fields belong to the frozen chunk.
        // New lists and retained native metadata still go through ownProjectData.
        for (const field of candidate) if (Array.isArray(field)) recordOwnedProjectNode(field);
      }
      if (item) {
        // All geometry is keyed by the exact owned record. Caption/net changes
        // and a different retained native file invalidate the derived packet.
        // Keep one context per record; public native results expose strings only.
        const tree = unchanged ? candidate : ownProjectData(node);
        ownedMergedBoardNodes.set(item, { original, context, tree });
        container[position] = tree;
        // Only pause between fully assembled records, never halfway through
        // a footprint's pads or graphic children. Warm cache hits need no pause.
        pending += node.length;
        if (pending >= 1024) {
          pending = 0;
          yield;
        }
      }
    }
  };
  const nested = (...args: Parameters<typeof matched>) => complete(matched(...args));
  const graphicNodes = (root: SExpr, footprint = false) =>
    root.filter(
      (node): node is SExpr =>
        Array.isArray(node) &&
        (footprint
          ? !(node[0] === 'property' && !child(node, 'at') && !child(node, 'effects')) &&
            [
              'fp_line',
              'fp_rect',
              'fp_arc',
              'fp_curve',
              'fp_circle',
              'fp_poly',
              'fp_text',
              'fp_text_box',
              'property',
            ].includes(String(node[0]))
          : String(node[0]).startsWith('gr_') || node[0] === 'dimension' || node[0] === 'point'),
    );
  const retainGraphic = (old: SExpr, node: SExpr) => {
    retain(old, node, []);
    if (old[0] !== 'fp_text' && old[0] !== 'property') return;
    if (
      isExplicitlyHiddenFootprintCaption(old) &&
      !child(old, 'effects') &&
      isExplicitlyHiddenFootprintCaption(node) &&
      !child(node, 'render_cache') &&
      !child(node, 'layer')?.includes('knockout')
    ) {
      const effects = child(node, 'effects');
      const font = effects && child(effects, 'font');
      const size = font && child(font, 'size');
      const thickness = font && child(font, 'thickness');
      if (
        effects?.length === 2 &&
        font?.length === 3 &&
        Number(val(size)) === nativeFootprintCaptionDefaultSize &&
        Number(val(size, 2)) === nativeFootprintCaptionDefaultSize &&
        val(thickness) === '0'
      )
        node.splice(node.indexOf(effects), 1);
    }
    const original = footprintTextPlacement(old, fail);
    const generated = footprintTextPlacement(node, fail);
    if (original.unlocked !== generated.unlocked) return;
    if (generated.flag) node.splice(node.indexOf(generated.flag), 1);
    if (original.flag) node.push(original.flag);
    if (original.bare) node.push('unlocked');
    if (original.inPosition && generated.at)
      node[node.indexOf(generated.at)] = [...generated.at, 'unlocked'];
  };
  const retainZone = (old: SExpr, node: SExpr) =>
    retain(old, node, ['hatch', 'placement', 'name', 'filled_areas_thickness']);
  yield* matched(
    children(before, 'segment'),
    children(after, 'segment'),
    (i) => `track:${i}`,
    (old, node) => retain(old, node, []),
    after,
  );
  yield* matched(
    children(before, 'via'),
    children(after, 'via'),
    (i) => `via:${i}`,
    (old, node) =>
      retain(old, node, [
        'free',
        'remove_unused_layers',
        'capping',
        'covering',
        'plugging',
        'filling',
      ]),
    after,
  );
  yield* matched(
    children(before, 'arc'),
    children(after, 'arc'),
    (i) => `arcTrack:${i}`,
    (old, node) => retain(old, node, []),
    after,
  );
  yield* matched(children(before, 'zone'), children(after, 'zone'), (i) => `zone:${i}`, retainZone, after);
  yield* matched(graphicNodes(before), graphicNodes(after), (i) => `graphic:${i}`, retainGraphic, after);
  yield* matched(
    children(before, 'footprint'),
    children(after, 'footprint'),
    (i) => `footprint:${i}`,
    (old, node, fi) => {
      node.splice(
        2,
        0,
        ...old.filter(
          (record) =>
            Array.isArray(record) &&
            ['version', 'generator', 'generator_version'].includes(String(record[0])),
        ),
      );
      retain(old, node, [
        'attr',
        'placed',
        'descr',
        'tags',
        'variant',
        'sheetname',
        'sheetfile',
        'duplicate_pad_numbers_are_jumpers',
        'embedded_fonts',
        'embedded_files',
        'stackup',
        'units',
      ]);
      if (!child(node, 'path') && child(old, 'path')) node.push(child(old, 'path')!);
      node.push(
        ...children(old, 'property').filter(
          (property) => !child(property, 'at') && !child(property, 'effects'),
        ),
      );
      nested(
        children(old, 'pad'),
        children(node, 'pad'),
        (pi) => `fp:${fi}:pad:${pi}`,
        (oldPad, pad) => {
          retain(oldPad, pad, ['pinfunction', 'pintype']);
          const cornerRatio = child(pad, 'roundrect_rratio');
          if (
            oldPad[3] === 'roundrect' &&
            pad[3] === 'roundrect' &&
            !child(oldPad, 'roundrect_rratio') &&
            cornerRatio &&
            Number(val(cornerRatio)) === nativePCBPadRoundRectRatio
          )
            pad.splice(pad.indexOf(cornerRatio), 1);
          if (oldPad[3] !== 'circle' || pad[3] !== 'circle') return;
          const oldSize = child(oldPad, 'size');
          const size = child(pad, 'size');
          if (
            oldSize &&
            size &&
            Number(val(oldSize)) === Number(val(size)) &&
            Number(val(oldSize, 2)) !== Number(val(size, 2))
          )
            pad[pad.indexOf(size)] = oldSize;
        },
        node,
      );
      nested(
        children(old, 'zone'),
        children(node, 'zone'),
        (zi) => `fp:${fi}:zone:${zi}`,
        retainZone,
        node,
      );
      nested(
        graphicNodes(old, true),
        graphicNodes(node, true),
        (gi) => `fp:${fi}:graphic:${gi}`,
        retainGraphic,
        node,
      );
      retainNativePlacementLayers(node, placements);
      retainNativeBoardGroups(old, node);
    },
    after,
  );
  retainNativePlacementLayers(after, placements);
  retainNativeBoardGroups(before, after);
  return after;
}

/** The opening workspace can prepare the first copper edit in idle slices.
 * Clean admission retains the exact native bytes without requiring this tree.
 * The ordinary edit path also works after any interruption or failure. */
export function* prepareCleanBoardSource(project: Project): Generator<void> {
  const board = project.pcb;
  if (!board || !isOwnedProject(project)) return;
  const cached = ownedNativeBoards.get(board);
  if (!cached?.clean || (cached.basis !== project.nativeFiles && cached.basis !== project)) return;
  const { original, keepLayers, schematicId } = cached.clean;
  try {
    const schematic = projectSchematicSymbols(project);
    if (serializePCB(board, schematic) !== cached.generated) return;
    yield* preparePCBTree(board, schematic);
    if (ownedNativeBoards.get(board) !== cached) return;
    yield;
    const merged = yield* prepareBoardMerge(original, cached.generated, keepLayers, schematicId, schematic, board);
    for (let i = 0; i < merged.length; i += 8) {
      yield;
      if (ownedNativeBoards.get(board) !== cached) return;
      primeSExprJsonChildren(merged.slice(i, i + 8));
    }
    delete cached.clean;
  } catch {
    // Retry on a subsequent visit. A real edit still reports its own error.
  }
}

type NativeRevision = {
  entry: string;
  active?: KiCadProjectFiles;
  restore?: () => KiCadProjectFiles;
};
const ownedNativeFiles = new WeakMap<Project, Map<string | undefined, NativeRevision>>();

// Consuming the final string can flatten a large schematic or merged board.
// Retain the shared body and reuse a live file across edits to other documents.
type RenderedFile = {
  name: string;
  body: string;
  textBytes?: number;
  live?: WeakRef<KiCadProjectFile>;
};
const renderedFiles = new WeakMap<KiCadProjectFile, RenderedFile>();

function nativeFile(input: KiCadProjectFile | RenderedFile): KiCadProjectFile {
  if ('source' in input) return input;
  const cached = input.live?.deref();
  if (cached) return cached;
  const file = ownProjectData({ name: input.name, source: input.body + '\n' });
  renderedFiles.set(file, input);
  input.live = new WeakRef(file);
  return file;
}

function nativeRevision(packet: KiCadProjectFiles): NativeRevision {
  const { entry } = packet;
  // Only private writer packets that survived matching and complete bundle
  // validation qualify. Originals retain their metadata, key order and bytes.
  if (!packet.files.some((file) => renderedFiles.has(file))) return { entry, active: packet };
  const inputs = packet.files.map((file) => renderedFiles.get(file) ?? file);
  let live = new WeakRef(packet);
  return {
    entry,
    active: packet,
    restore() {
      // Immediate undo can still see the exact validated, immutable packet.
      const current = live.deref();
      if (current) return current;
      const result = ownProjectData({ entry, files: inputs.map(nativeFile) });
      validateKiCadProjectFiles(result);
      live = new WeakRef(result);
      return result;
    },
  };
}

export function releaseNativeSourceText(project: Project, next: Project) {
  if (project.pcb && project.pcb !== next.pcb) {
    for (const record of releasePCBFillTrees(project.pcb, next.pcb))
      ownedMergedBoardNodes.delete(record);
  }
  const entries = ownedNativeFiles.get(project);
  if (!entries) return;
  for (const record of entries.values()) if (record.restore) record.active = undefined;
}

/** A cache miss must not force another destination to be materialized. */
export function cachedNativeFiles(project: Project, entryName?: string) {
  const entries = ownedNativeFiles.get(project);
  if (!entries) return;
  let cached = entries.get(entryName);
  if (!cached && entryName !== undefined)
    cached = [...entries.values()].find((item) => item.entry === entryName);
  if (cached) return (cached.active ??= cached.restore!());
}

// Retain one validated board packet across poses and destination changes.
// The generated text includes linked symbol captions, paths and sheet identity.
type BoardInput = {
  basis: KiCadProjectFiles | Project | undefined;
  generated: string;
  clean?: { original: KiCadProjectFile; keepLayers: boolean; schematicId: string };
};
const ownedNativeBoards = new WeakMap<PCB, BoardInput & { file: KiCadProjectFile | RenderedFile }>();
const ownedRenamedSchematicSources = new WeakMap<
  Circuit,
  Map<string, { original: KiCadProjectFile; source: string }>
>();
// A destination-only rename retains the exact source and encoding. Reusing this
// detached packet across revisions also retains its successful local byte/name
// validation. The complete candidate bundle is still checked before publication.
const ownedRenamedNativeFiles = new WeakMap<KiCadProjectFile, Map<string, KiCadProjectFile>>();
const copyNativeFiles = (bundle: KiCadProjectFiles): KiCadProjectFiles => ({
  entry: bundle.entry,
  files: bundle.files.map((file) => ({ ...file })),
});
export function projectNativeFiles(project: Project, entryName?: string): KiCadProjectFiles {
  return copyNativeFiles(projectNativeFilesSnapshot(project, entryName));
}

/** Private Source/recovery assembly can retain immutable text packets. Public
 * native exports always receive independent file containers above. */
export function projectNativeFilesSnapshot(
  project: Project,
  entryName?: string,
): KiCadProjectFiles {
  return complete(prepareNativeFilesSnapshot(project, entryName));
}

export function* prepareNativeFilesSnapshot(
  project: Project,
  entryName?: string,
): Generator<void, KiCadProjectFiles> {
  const cached = cachedNativeFiles(project, entryName);
  if (cached) return cached;
  validateProject(project);
  const retained = project.nativeFiles;
  if (!retained && hasSchematicHierarchy(project.schematic))
    fail('a schematic hierarchy requires its complete native project files.');
  const parsed = retained ? parseFiles(retained) : undefined;
  const oldProject = parsed?.projectFile;
  const oldStem = stem(
    oldProject?.name ?? retained?.entry ?? baseName(project.name ?? project.schematic.title),
  );
  const defaultEntry = oldProject?.name ?? oldStem + '.kicad_pro';
  const entry = entryName ?? defaultEntry;
  if (!safeName(entry) || !ext(entry, '.kicad_pro'))
    fail('the save destination must be a .kicad_pro filename.');
  // Default and explicit names can refer to exactly the same destination. A
  // Workbench requests the explicit name after Core creates its default Source.
  if (entryName === undefined) {
    const sameDestination = cachedNativeFiles(project, entry);
    if (sameDestination) return sameDestination;
  }
  const targetStem = stem(entry);
  const projectRenamed = targetStem !== oldStem;
  // Large projects retain hundreds of unrelated assets. Resolve destinations
  // once per bundle and fold each filename only once per lookup.
  const filenames = new Map([
    [(oldStem + '.kicad_pro').toLowerCase(), entry],
    [`symbols/${oldStem}.kicad_sym`.toLowerCase(), `symbols/${targetStem}.kicad_sym`],
  ]);
  for (const suffix of ['.kicad_sch', '.kicad_pcb', '.kicad_dru', '.kicad_sym', '.FCStd'])
    filenames.set((oldStem + suffix).toLowerCase(), targetStem + suffix);
  const libraries = ['', 'footprints/'].map((directory) => {
    const prefix = directory + oldStem + '.pretty/';
    return {
      key: prefix.toLowerCase(),
      length: prefix.length,
      target: directory + targetStem + '.pretty/',
    };
  });
  const rename = (name: string) => {
    const key = name.toLowerCase();
    const target = filenames.get(key);
    if (target !== undefined) return target;
    for (const library of libraries)
      if (key.startsWith(library.key)) return library.target + name.slice(library.length);
    return name;
  };
  const renameLibraryTable = (file: KiCadProjectFile) => {
    if (!projectRenamed || !['fp-lib-table', 'sym-lib-table'].includes(file.name))
      return file.source;
    const paths = new Map(
      [
        ['', '.pretty'],
        ['', '.kicad_sym'],
        ['footprints/', '.pretty'],
        ['symbols/', '.kicad_sym'],
      ].flatMap(([directory, suffix]) => {
        const before = '${KIPRJMOD}/' + directory + oldStem + suffix;
        const after = quote('${KIPRJMOD}/' + directory + targetStem + suffix);
        return [
          [quote(before), after],
          [before, after],
        ];
      }),
    );
    return file.source.replace(/(\(uri\s+)("(?:[^"\\]|\\.)*"|[^\s()]+)/g, (match, prefix, uri) =>
      paths.has(uri) ? prefix + paths.get(uri) : match,
    );
  };
  const files = (retained?.files ?? [])
    .filter(
      (file) =>
        file.encoding !== 'fcstd' &&
        !ext(file.name, '.kicad_sch') &&
        !ext(file.name, '.kicad_pcb') &&
        !ext(file.name, '.kicad_pro'),
    )
    .map((file) => ({ ...file, name: rename(file.name), source: renameLibraryTable(file) }));
  let settings = oldProject?.source ?? newSettings(entry.split('/').at(-1)!);
  // Compare only the fields this writer can change. A new parse for edits
  // keeps the original bytes and the validated settings summary independent.
  const saved = parsed?.settings;
  let pending: Record<string, unknown> | undefined;
  const readSettings = () => (pending ??= projectSettings(settings));
  let settingsChanged = false;
  const declaredRoot = saved ? saved.root : topLevelSchematic(readSettings())?.filename;
  if (declaredRoot && rename(declaredRoot) !== declaredRoot) {
    topLevelSchematic(readSettings())!.filename = rename(declaredRoot);
    settingsChanged = true;
  }
  const existingName = saved ? parsed.projectName : nativeProjectName(readSettings());
  const name = project.name ?? project.schematic.title;
  const filenameName = stem(oldProject?.name ?? entry)
    .split('/')
    .at(-1);
  if (
    existingName !== name &&
    (existingName !== undefined || (!oldProject && name !== filenameName))
  ) {
    const data = readSettings();
    data.text_variables = {
      ...(data.text_variables as Record<string, string> | undefined),
      [PROJECT_NAME_VARIABLE]: name,
    };
    settingsChanged = true;
  }
  if (oldProject && rename(oldProject.name) !== oldProject.name) {
    const data = readSettings();
    data.meta = {
      ...(data.meta && typeof data.meta === 'object' && !Array.isArray(data.meta) ? data.meta : {}),
      filename: entry.split('/').at(-1)!,
    };
    settingsChanged = true;
  }
  const existingModels = saved?.models ?? JSON.stringify(referencedModels(readSettings()) ?? []);
  if (existingModels !== JSON.stringify(project.simulationModels ?? [])) {
    const data = readSettings();
    const variables = { ...(data.text_variables as Record<string, string> | undefined) };
    if (project.simulationModels?.length)
      variables[MODEL_VARIABLE] = JSON.stringify(
        project.simulationModels.map((model) => model.file),
      );
    else delete variables[MODEL_VARIABLE];
    data.text_variables = variables;
    settingsChanged = true;
  }
  if (settingsChanged) settings = JSON.stringify(pending, null, 2) + '\n';
  files.unshift({ name: entry, source: settings });
  const schematic = project.schematic;
  const owned = isOwnedProject(project);
  const previousSchematic = parsed?.schematic;
  const original = previousSchematic?.circuit.id === schematic.id ? previousSchematic : undefined;
  const schematicName = original ? rename(original.file.name) : targetStem + '.kicad_sch';
  // During a private native open the working sheet is the parse itself.
  // Comparing it to itself would build two identical projections. Editable
  // imports detach from this parse and still require the full comparison.
  const unchanged =
    original &&
    (original.circuit === schematic ||
      (original.fingerprint ??= nativeSchematicFingerprint(project, original.circuit)) ===
        nativeSchematicFingerprint(project, schematic, original.circuit));
  const projectName = targetStem.split('/').at(-1)!;
  let source: string | SExpr = unchanged
    ? original.file.source
    : exportKiCadSchematicTree(project);
  if (original && !unchanged) {
    const paper = child(original.root, 'paper');
    if (paper) (source as SExpr).push(paper);
  }
  // The writer finishes instance records in this private root. Only a
  // regenerated sheet is encoded from syntax. Retained text and renames
  // can have different whitespace, even with the same schematic data.
  let rememberRename = false;
  if (!unchanged || projectRenamed) {
    // Layout edits can retain this exact schematic and native packet.
    const reusable = !!unchanged && owned && isOwnedProjectNode(original.file);
    const cached = reusable
      ? ownedRenamedSchematicSources.get(schematic)?.get(projectName)
      : undefined;
    if (cached && cached.original === original?.file) source = cached.source;
    else {
      source = prepareSchematicInstances(source, original?.root, schematic, projectName, owned);
      rememberRename = reusable;
    }
  }
  let sheetFile: KiCadProjectFile;
  const generatedSheet = owned && !unchanged && Array.isArray(source) ? source : undefined;
  if (generatedSheet) {
    sheetFile = nativeFile({ name: schematicName, ...renderNativeSExpr(generatedSheet) });
  } else {
    const text = typeof source === 'string' ? source : writeSExpr(source) + '\n';
    sheetFile = { name: schematicName, source: text };
  }
  files.push(sheetFile);
  const childrenByFile = new Map<string, NativePage[]>();
  for (const page of parsed?.pages.slice(1) ?? []) {
    const siblings = childrenByFile.get(page.file.name) ?? [];
    siblings.push(page);
    childrenByFile.set(page.file.name, siblings);
  }
  for (const siblings of childrenByFile.values()) {
    const page = siblings[0];
    files.push({
      ...page.file,
      source: projectRenamed
        ? schematicProjectInstances(
            page.file.source,
            page.root,
            page.circuit,
            projectName,
            false,
            siblings,
          )
        : page.file.source,
    });
  }
  let pendingBoard: BoardInput | undefined;
  let encodeBoardSource: (() => string) | undefined;
  if (project.pcb) {
    const previous = retained?.files.find((file) => ext(file.name, '.kicad_pcb'));
    const name = previous ? rename(previous.name) : targetStem + '.kicad_pcb';
    const boardSchematic = projectSchematicSymbols(project);
    // The host serializes its private projection before any editable view
    // escapes. Its exact source board and sheet already identify the bytes.
    const pristine =
      !owned &&
      previous &&
      parsed?.board === project.pcb &&
      parsed.schematic?.circuit === project.schematic;
    const generated = pristine ? previous.source : serializePCB(project.pcb, boardSchematic);
    // Board-only imports use the receiving schematic to interpret the original.
    const basis = previous && !parsed?.schematic ? project : retained;
    const cached = owned ? ownedNativeBoards.get(project.pcb) : undefined;
    if (cached && cached.basis === basis && cached.generated === generated) {
      const { file } = cached;
      if (file.name === name) files.push(nativeFile(file));
      else if ('source' in file) files.push({ name, source: file.source });
      else files.push(nativeFile({ name, body: file.body, textBytes: file.textBytes }));
    } else {
      const originalSchematic = parsed?.pages.length
        ? schematicSymbols(parsed.pages)
        : project.schematic;
      const keepLayers =
        JSON.stringify(parsed?.board?.layers) === JSON.stringify(project.pcb.layers);
      let unchanged = false;
      if (parsed?.board) {
        const source = parsed.board;
        if (previous?.source === generated) unchanged = true;
        else if ('comparison' in source) unchanged = source.comparison === generated;
        else {
          const comparison = serializePCB(source, originalSchematic);
          unchanged = comparison === generated;
          // A schematic-backed packet fixes the rendering context. Only its
          // comparison text, layer table and lock IDs are needed after this
          // point. Board-only imports still depend on the receiving schematic.
          if (owned && parsed.schematic)
            parsed.board = {
              layers: source.layers,
              groupLocks: source.groupLocks,
              comparison: unchanged ? generated : comparison,
            };
        }
      }
      let boardFile: KiCadProjectFile;
      if (previous && unchanged) {
        boardFile = { name, source: previous.source };
        if (owned)
          pendingBoard = {
            basis,
            generated,
            clean: { original: previous, keepLayers, schematicId: originalSchematic.id },
          };
      } else if (previous) {
        // A refill can create tens of thousands of new coordinates. For
        // large immutable boards separate generation, parsing and metadata
        // merge so the editor can accept cancellation between them.
        const incremental = owned && generated.length >= 256 * 1024;
        if (incremental) {
          yield;
          yield* preparePCBTree(project.pcb, boardSchematic);
          yield;
        }
        const merge = prepareBoardMerge(
          previous,
          generated,
          keepLayers,
          originalSchematic.id,
          boardSchematic,
          project.pcb,
        );
        const merged = incremental ? yield* merge : complete(merge);
        boardFile = owned
          ? nativeFile({ name, ...renderNativeSExpr(merged) })
          : { name, source: writeSExpr(merged) + '\n' };
        if (owned) encodeBoardSource = () => '"' + writeSExprJsonPayload(merged) + '\\n"';
      } else boardFile = { name, source: generated };
      files.push(boardFile);
      if (owned && !unchanged) pendingBoard = { basis, generated };
    }
    const model = modelCadFromProject(project);
    if (model) {
      files.push({
        name: !projectRenamed && parsed?.assembly ? parsed.assembly.name : targetStem + '.FCStd',
        source: assemblyDocument(model),
        encoding: 'fcstd',
      });
    }
  }
  // Match before validating, so unchanged owned packets can reuse their local
  // checks. Detach all new wrappers first; caller freezing never certifies them.
  // Semantic acceptance still follows below for the complete candidate bundle.
  const previous = owned
    ? new Map(retained?.files.map((file) => [rename(file.name), file]))
    : undefined;
  const renamedFiles: { original: KiCadProjectFile; file: KiCadProjectFile }[] = [];
  const bundle = owned
    ? ownProjectData({
        entry,
        files: files.map((file) => {
          const original = previous?.get(file.name);
          if (!original || original.source !== file.source || original.encoding !== file.encoding)
            return file;
          if (original.name === file.name) return original;
          if (!isOwnedProjectNode(original)) return file;
          const cached = ownedRenamedNativeFiles.get(original)?.get(file.name);
          if (cached) return cached;
          const renamed = ownProjectData(file);
          renamedFiles.push({ original, file: renamed });
          return renamed;
        }),
      })
    : { entry, files };
  validateKiCadProjectFiles(bundle);
  if (generatedSheet) {
    const file = bundle.files.find((file) => file.name === schematicName)!;
    rememberNativeSourceJson(file, () => '"' + writeSExprJsonPayload(generatedSheet) + '\\n"');
  }
  if (pendingBoard && project.pcb) {
    // Keep the clean packet tied to its source name. Destination wrappers
    // belong exclusively to the bounded rename cache below.
    const file = pendingBoard.clean?.original ??
      bundle.files.find((file) => ext(file.name, '.kicad_pcb'))!;
    if (encodeBoardSource) rememberNativeSourceJson(file, encodeBoardSource);
    ownedNativeBoards.set(project.pcb, { ...pendingBoard, file: renderedFiles.get(file) ?? file });
  }
  if (owned) {
    if (unchanged)
      seedCleanSchematicSource(project, schematic, original.file, original.root, projectName);
    for (const { original, file } of renamedFiles) {
      const destinations = ownedRenamedNativeFiles.get(original) ?? new Map();
      destinations.set(file.name, file);
      while (destinations.size > 3) destinations.delete(destinations.keys().next().value!);
      ownedRenamedNativeFiles.set(original, destinations);
    }
    if (original && rememberRename) {
      const destinations = ownedRenamedSchematicSources.get(schematic) ?? new Map();
      destinations.set(projectName, { original: original.file, source: sheetFile.source });
      while (destinations.size > 3) destinations.delete(destinations.keys().next().value!);
      ownedRenamedSchematicSources.set(schematic, destinations);
    }
    // Another destination may have finished while this snapshot yielded.
    const nextEntries =
      ownedNativeFiles.get(project) ?? new Map<string | undefined, NativeRevision>();
    nextEntries.set(entryName, nativeRevision(bundle));
    // Native Source, the current destination and Save as reuse the same owned
    // snapshot. Keep only a few destinations rather than retaining every name.
    while (nextEntries.size > 3) nextEntries.delete(nextEntries.keys().next().value);
    ownedNativeFiles.set(project, nextEntries);
    return bundle;
  }
  return bundle;
}

function editedSchematicSource(page: NativePage, circuit: Circuit, projectName: string, pages: NativePage[]) {
  const syntax = exportKiCadSchematicTree({
    ...createProject(circuit),
    id: nativeIdentity(circuit.id + ':sheet-export'),
  });
  const paper = child(page.root, 'paper');
  if (paper) syntax.push(paper);
  const nativeIds = page.nativeIds && new Map(page.nativeIds);
  const native = nativeIds
    ? mapDrawingIds(syntax, (id) => {
        const original = nativeIds.get(id) ?? instanceId(page.instancePath, id);
        nativeIds.set(id, original);
        return original;
      })
    : syntax;
  const siblings = pages.filter((other) => other !== page && other.file === page.file);
  return schematicProjectInstances(
    native, page.root, circuit, projectName, false, [{ ...page, nativeIds, circuit }, ...siblings],
    siblings.length ? pages.flatMap(({ circuit }) => circuit.parts.map(({ ref }) => ref)) : [],
  );
}

export function withEditedNativeSchematic(project: Project, circuit: Circuit): Project {
  const bundle = project.nativeFiles;
  if (!bundle) return fail('this schematic file is no longer in the project.');
  const pages = parseFiles(bundle).pages;
  const page = pages.find((item) => item.circuit.id === circuit.id);
  if (!page) return fail('this schematic file is no longer in the project.');
  const oldBlocks = schematicSheetBlocks(page.circuit);
  const newBlocks = schematicSheetBlocks(circuit);
  if (
    nativeSchematicFingerprint(project, page.circuit) ===
    nativeSchematicFingerprint(project, circuit) &&
    JSON.stringify(oldBlocks) === JSON.stringify(newBlocks)
  )
    return project;
  const retained = new Map(newBlocks.map((block) => [block.id, block]));
  const removedBlocks = new Set(oldBlocks.filter(({ id }) => !retained.has(id)).map(({ id }) => id));
  const detached = new Set(schematicBranch(pages, circuit.id, removedBlocks));
  if (page.nativeIds && removedBlocks.size) {
    for (const other of pages) {
      if (other === page || other.file !== page.file) continue;
      const blocks = new Set([...removedBlocks].map((id) =>
        instanceId(other.instancePath, page.nativeIds!.get(id)!)));
      for (const id of schematicBranch(pages, other.circuit.id, blocks)) detached.add(id);
    }
  }
  const removedFiles = new Set(
    pages.filter(({ circuit }) => detached.has(circuit.id)).map(({ file }) => file.name),
  );
  for (const item of pages)
    if (!detached.has(item.circuit.id)) removedFiles.delete(item.file.name);
  const projectFile = bundle.files.find(({ name }) => ext(name, '.kicad_pro'));
  let settingsSource: string | undefined;
  if (removedFiles.size && projectFile &&
      pages[0].file.name.toLowerCase() !== (stem(projectFile.name) + '.kicad_sch').toLowerCase()) {
    const settings = projectSettings(projectFile.source);
    if (!topLevelSchematic(settings)) {
      const folder = projectFile.name.slice(0, projectFile.name.lastIndexOf('/') + 1);
      const filename = pages[0].file.name.slice(folder.length);
      settings.schematic = {
        ...(settings.schematic as Record<string, unknown> | undefined),
        top_level_sheets: [{
          uuid: '00000000-0000-0000-0000-000000000000',
          name: project.name ?? project.schematic.title,
          filename,
        }],
      };
      settingsSource = JSON.stringify(settings, null, 2) + '\n';
    }
  }
  const projectName = stem(bundle.entry).split('/').at(-1)!;
  const sources = new Map([[page.file.name, editedSchematicSource(page, circuit, projectName, pages)]]);
  for (const oldBlock of oldBlocks) {
    const newBlock = retained.get(oldBlock.id);
    if (!newBlock || newBlock.pins.length >= oldBlock.pins.length) continue;
    const remaining = new Set(newBlock.pins.map(({ id }) => id));
    const removed = new Set(oldBlock.pins.filter(({ id }) => !remaining.has(id)).map(({ name }) => name));
    const childPage = pages.find(({ parentId, blockId }) => parentId === circuit.id && blockId === oldBlock.id);
    if (!childPage) return fail('this subsheet is no longer in the project.');
    if (pages.some((other) => other !== childPage && other.file === childPage.file)) continue;
    const child = removePairedSheetPorts(childPage.circuit, removed);
    if (child === childPage.circuit) continue;
    sources.set(childPage.file.name, editedSchematicSource(childPage, child, projectName, pages));
  }
  return {
    ...project,
    schematic: page.parentId ? project.schematic : circuit,
    nativeFiles: {
      ...bundle,
      files: bundle.files
        .filter(({ name }) => !removedFiles.has(name))
        .map((file) => {
          if (file === projectFile && settingsSource) return { ...file, source: settingsSource };
          const source = sources.get(file.name);
          return source === undefined ? file : { ...file, source };
        }),
    },
  };
}

export type NewSchematicSheet = {
  schematicId: string;
  name: string;
  fileName: string;
  position: Point;
  pins: { name: string; shape: SheetPinShape }[];
};

export function schematicSheetDimensions(name: string, pins: NewSchematicSheet['pins']) {
  return {
    width: snap(Math.max(38.1, name.length * 1.65 + 5, ...pins.map((pin) => pin.name.length * 3.2 + 8))),
    height: snap(Math.max(17.78, (pins.length + 2) * 2.54)),
  };
}

export function newSubsheetIdentity(parent: Circuit) {
  const siblingNames = new Set(schematicSheetBlocks(parent).map(({ name }) => name));
  let number = 1;
  while (siblingNames.has(`Subsheet ${number}`)) number++;
  // An earlier undo may have left its detached file on disk, outside this packet.
  const suffix = uid().replace(/-/g, '').slice(0, 12);
  return {
    name: `Subsheet ${number}`,
    fileName: `subsheet-${number}-${suffix}.kicad_sch`,
  };
}

/** Prepare both native files together so the parent and its ports have one undo boundary. */
export function prepareSchematicSheet(project: Project, input: NewSchematicSheet) {
  const bundle = projectNativeFilesSnapshot(project);
  const pages = parseSchematicPages(bundle);
  const parent = pages.find((page) => page.circuit.id === input.schematicId);
  if (!parent) return fail('this schematic file is no longer in the project.');
  if (parent.nativeIds) return fail('add sheets inside a shared drawing through native Source.');
  const { block, childRoot, filename, id, sheet } = newSheetRecords(bundle, pages, parent, input);
  const candidate = replaceSheetPair(
    bundle,
    parent.file.name,
    [...parent.root, block],
    filename,
    childRoot,
  );
  const next = { ...projectWithNativeFiles(project, candidate), pcb: project.pcb };
  return { project: next, schematicId: id, blockId: sheet };
}

function newSheetRecords(
  bundle: KiCadProjectFiles,
  pages: ReturnType<typeof parseSchematicPages>,
  parent: ReturnType<typeof parseSchematicPages>[number],
  input: NewSchematicSheet,
  placement?: Pick<ReturnType<typeof planSheetExtraction>, 'size' | 'parentPins' | 'childPorts'>,
) {
  if (pages.length >= maxSchematicPages)
    return fail(`schematic hierarchy is limited to ${maxSchematicPages} instances.`);
  const name = input.name.trim(),
    file = input.fileName.trim();
  if (!name || !safeName(file) || file.includes('/') || !ext(file, '.kicad_sch'))
    return fail('enter a sheet name and a .kicad_sch filename without a directory.');
  const { filename, reference } = newSheetLocation(bundle.entry, parent.file.name, file);
  if (bundle.files.some((item) => item.name.toLowerCase() === filename.toLowerCase()))
    return fail(`${filename} is already in the project.`);
  const pins = input.pins.map((pin) => ({ name: pin.name.trim(), shape: pin.shape }));
  if (
    pins.length > maxSheetPins ||
    pins.some((pin) => !pin.name || !sheetPinShapes.includes(pin.shape)) ||
    new Set(pins.map((pin) => pin.name)).size !== pins.length
  )
    return fail('use distinct nonempty names and supported shapes for sheet pins.');
  const sheet = uid(),
    id = uid();
  const x = snap(input.position.x),
    y = snap(input.position.y);
  const counts = [0, 0];
  const { width, height } = placement?.size ?? schematicSheetDimensions(name, pins);
  const at = (px: number, py: number, angle: number): SExpr => [
    'at',
    fmt(px),
    fmt(py),
    String(angle),
  ];
  const effects = (justification: 'left' | 'right'): SExpr => [
    'effects',
    ['font', ['size', '1.27', '1.27']],
    ['justify', justification],
  ];
  const projectName = stem(bundle.entry).split('/').at(-1)!;
  const usedPages = new Set(
    pages.flatMap(({ root }) =>
      children(root, 'sheet').flatMap((node) =>
        children(child(node, 'instances') ?? [], 'project').flatMap((entry) =>
          children(entry, 'path').map((path) => val(child(path, 'page'))),
        ),
      ),
    ),
  );
  let pageNumber = 2;
  while (usedPages.has(String(pageNumber))) pageNumber++;
  const labels: SExpr[] = [];
  const sheetPins = pins.map((pin, index): SExpr => {
    const edge = sheetPinSide(pin.shape);
    const offset = 5.08 + counts[edge]++ * 2.54;
    const port = placement?.childPorts[index] ?? {
      x: edge ? 76.2 : 25.4, y: 25.4 + offset, angle: edge ? 0 : 180,
    };
    const endpoint = placement?.parentPins[index] ?? {
      x: edge ? x + width : x, y: y + offset, angle: edge ? 0 : 180,
    };
    labels.push([
      'hierarchical_label',
      quote(pin.name),
      ['shape', pin.shape],
      at(port.x, port.y, port.angle),
      effects(port.angle === 0 ? 'right' : 'left'),
      ['uuid', quote(uid())],
    ]);
    return [
      'pin',
      quote(pin.name),
      pin.shape,
      at(endpoint.x, endpoint.y, endpoint.angle),
      effects(endpoint.angle === 0 || endpoint.angle === 270 ? 'right' : 'left'),
      ['uuid', quote(uid())],
    ];
  });
  const namePosition = schematicSheetNamePosition({ x, y, width });
  const block: SExpr = [
    'sheet',
    ['at', fmt(x), fmt(y)],
    ['size', fmt(width), fmt(height)],
    ['stroke', ['width', '0'], ['type', 'default']],
    ['fill', ['color', '0', '0', '0', '0']],
    ['uuid', quote(sheet)],
    ['property', quote('Sheetname'), quote(name), at(namePosition.x, namePosition.y, 0),
      ['effects', ['font', ['size', '1.27', '1.27']]]],
    ['property', quote('Sheetfile'), quote(reference), at(x, y + height + 1.27, 0), effects('left')],
    ...sheetPins,
    [
      'instances',
      [
        'project',
        quote(projectName),
        ['path', quote(parent.instancePath), ['page', quote(String(pageNumber))]],
      ],
    ],
  ];
  const childRoot: SExpr = [
    'kicad_sch',
    ['version', KICAD_SCHEMATIC_VERSION],
    ['generator', quote('openpe')],
    ['uuid', quote(id)],
    ['title_block', ['title', quote(name)]],
    ['lib_symbols'],
    ...labels,
    ['embedded_fonts', 'no'],
  ];
  return { block, childRoot, filename, id, sheet };
}

function replaceSheetPair(
  bundle: KiCadProjectFiles,
  parent: string,
  parentRoot: SExpr,
  filename: string,
  childRoot: SExpr,
): KiCadProjectFiles {
  const replacements = new Map([
    [parent, writeSExpr(parentRoot) + '\n'],
    [filename, writeSExpr(childRoot) + '\n'],
  ]);
  return {
    ...bundle,
    files: [
      ...bundle.files.map((item) => {
        const source = replacements.get(item.name);
        replacements.delete(item.name);
        return source === undefined ? item : { ...item, source };
      }),
      ...Array.from(replacements, ([name, source]) => ({ name, source })),
    ],
  };
}

export function extractSchematicSheet(
  project: Project,
  input: { schematicId: string; ids: string[] },
) {
  const bundle = projectNativeFilesSnapshot(project);
  const pages = parseSchematicPages(bundle);
  const parent = pages.find((page) => page.circuit.id === input.schematicId);
  if (!parent) return fail('this schematic file is no longer in the project.');
  if (parent.nativeIds) return fail('extract sheets inside a shared drawing through native Source.');
  const plan = planSheetExtraction(pages, input.schematicId, input.ids);
  const {
    parts, moved, boundary, connectivity, position, parentRoutes, childRoutes, parentTrims,
  } = plan;
  const { block, childRoot, filename, id, sheet } = newSheetRecords(
    bundle,
    pages,
    parent,
    {
      schematicId: input.schematicId,
      ...newSubsheetIdentity(parent.circuit),
      position,
      pins: boundary,
    },
    plan,
  );
  const isMoved = (node: SExpr[number]) =>
    Array.isArray(node) && moved.has(val(child(node, 'uuid')));
  const childLibraries = new Set(parts.map(({ libId }) => libId));
  child(childRoot, 'lib_symbols')!.push(
    ...children(child(parent.root, 'lib_symbols') ?? [], 'symbol').filter((node) =>
      childLibraries.has(val(node)),
    ),
  );
  const ownerPath = `${parent.instancePath}/${sheet}`;
  for (const node of parent.root) {
    if (!Array.isArray(node) || !isMoved(node)) continue;
    if (node[0] !== 'symbol') {
      childRoot.push(node);
      continue;
    }
    const symbol = copySExpr(node);
    for (const instance of children(child(symbol, 'instances') ?? [], 'project'))
      for (const path of children(instance, 'path'))
        if (val(path).toLowerCase() === parent.instancePath.toLowerCase())
          path[1] = quote(ownerPath);
    childRoot.push(symbol);
  }
  const parentRoot = routeSheetWires(
    [...parent.root.filter((node) => !isMoved(node)), block],
    parent.circuit,
    parentRoutes,
    (id) => !moved.has(id),
    parentTrims,
  );
  const routedChild = routeSheetWires(childRoot, parent.circuit, childRoutes, (id) => moved.has(id));
  const extracted = { ...emptyCircuit(), id, parts };
  const childSource = schematicProjectInstances(
    routedChild,
    routedChild,
    extracted,
    stem(bundle.entry).split('/').at(-1)!,
    false,
    [{ instancePath: ownerPath, circuit: extracted }],
  );

  let candidate = replaceSheetPair(
    bundle,
    parent.file.name,
    parentRoot,
    filename,
    parseSExpr(childSource),
  );
  const after = parseSchematicPages(candidate);
  assertSheetConnectivity(connectivity, schematicConnectivity(after));
  const partIds = new Set(parts.map(({ id }) => id));
  const board = project.pcb;
  const boardFile = candidate.files.find(({ name }) => ext(name, '.kicad_pcb'));
  if (
    board &&
    boardFile &&
    board.footprints.some(({ symbolId }) => symbolId && partIds.has(symbolId))
  ) {
    const symbols = schematicSymbols(after);
    const merged = complete(prepareBoardMerge(
      boardFile,
      serializePCB(board, symbols),
      true,
      symbols.id,
      symbols,
      board,
    ));
    const source = writeSExpr(merged) + '\n';
    candidate = {
      ...candidate,
      files: candidate.files.map((file) => (file === boardFile ? { ...file, source } : file)),
    };
  }
  return {
    project: { ...projectWithNativeFiles(project, candidate), pcb: board },
    schematicId: id,
    blockId: sheet,
  };
}

/** Use the ordinary wire commit to split deliberate branches. Preserve untouched native records. */
function routeSheetWires(
  root: SExpr,
  source: Circuit,
  routes: Point[][],
  includes: (id: string) => boolean,
  trims?: ReadonlyMap<string, Wire>,
): SExpr {
  if (!routes.length && !trims?.size) return root;
  const original = source.wires.filter(({ id }) => includes(id));
  const initial = {
    ...emptyCircuit(),
    wires: original.map((wire) => trims?.get(wire.id) ?? wire),
    junctions: source.junctions.filter(({ id }) => includes(id)),
  };
  const routed = routes.reduce(commitWireRoute, initial);
  const old = new Map(original.map((wire) => [wire.id, wire]));
  const existingJunctions = new Set(initial.junctions.map(({ id }) => id));
  const changed = materializedCircuitTree({
    ...routed,
    wires: routed.wires.filter(({ id, a, b }) => {
      const wire = old.get(id);
      return !wire || !samePoint(a, wire.a) || !samePoint(b, wire.b);
    }),
    junctions: routed.junctions.filter(({ id }) => !existingJunctions.has(id)),
  });
  const pending = new Map(children(changed, 'wire').map((node) => [val(child(node, 'uuid')), node]));
  const updated = root.map((node) => {
    if (!Array.isArray(node) || node[0] !== 'wire') return node;
    const id = val(child(node, 'uuid'));
    const replacement = pending.get(id);
    pending.delete(id);
    return replacement ?? node;
  });
  return [...updated, ...pending.values(), ...children(changed, 'junction')];
}

export type SchematicSheetUpdate = {
  schematicId: string;
  blockId: string;
  name: string;
  pins: { id?: string; name: string; shape: SheetPinShape }[];
};

/** Preserve accepted attachment coordinates while editing both native records. */
export function updateSchematicSheet(project: Project, input: SchematicSheetUpdate) {
  const bundle = projectNativeFilesSnapshot(project);
  const pages = parseSchematicPages(bundle);
  const parent = pages.find(({ circuit }) => circuit.id === input.schematicId);
  const page = pages.find(
    ({ parentId, blockId }) => parentId === input.schematicId && blockId === input.blockId,
  );
  const originalBlock =
    parent && schematicSheetBlocks(parent.circuit).find(({ id }) => id === input.blockId);
  if (!parent || !page || !originalBlock) return fail('this subsheet is no longer in the project.');
  if (parent.nativeIds) return fail('edit nested shared sheet interfaces through native Source.');
  let block = originalBlock;
  const originalPins = new Map(block.pins.map((pin) => [pin.id, pin]));
  const name = input.name === block.name ? block.name : input.name.trim();
  const pins = input.pins.map((pin) => ({
    ...pin,
    name: pin.id && pin.name === originalPins.get(pin.id)?.name ? pin.name : pin.name.trim(),
  }));
  const ids = pins.flatMap((pin) => (pin.id ? [pin.id] : []));
  if (
    !name ||
    pins.some(({ name }) => !name) ||
    new Set(pins.map(({ name }) => name)).size !== pins.length ||
    ids.length !== block.pins.length ||
    !block.pins.every(({ id }) => ids.includes(id))
  )
    return fail(
      'enter a sheet name and distinct pin names. Keep the existing pins when editing a sheet.',
    );
  if (
    name === block.name &&
    pins.length === block.pins.length &&
    block.pins.every((pin) =>
      pins.some((item) => item.id === pin.id && item.name === pin.name && item.shape === pin.shape),
    )
  )
    return project;

  const originalPinNames = new Set(block.pins.map(({ name }) => name));
  const orphanNames = new Set(
    schematicSheetPorts(page.circuit)
      .map(({ name }) => name)
      .filter((name) => !originalPinNames.has(name)),
  );
  if (pins.some(({ name }) => orphanNames.has(name)))
    return fail('one of the pin names is already used by a standalone child port.');

  const parentRoot = copySExpr(parent.root);
  const childRoot = copySExpr(page.root);
  const record = children(parentRoot, 'sheet').find(
    (node) => val(child(node, 'uuid')) === block.id,
  )!;
  const property = children(record, 'property').find(
    (node) => val(node).toLowerCase() === 'sheetname',
  )!;
  property[2] = quote(name);
  const title = child(child(childRoot, 'title_block') ?? [], 'title');
  if (!page.nativeIds && title && val(title) === block.name) title[1] = quote(name);
  const portNodes = children(childRoot, 'hierarchical_label').map((node) => ({
    name: val(node),
    node,
  }));
  const entries = new Map(pins.filter(({ id }) => id).map((pin) => [pin.id, pin]));
  for (const pin of children(record, 'pin')) {
    const previousName = val(pin);
    const edit = entries.get(val(child(pin, 'uuid')))!;
    if (page.nativeIds && (edit.name !== previousName || pin[2] !== edit.shape))
      return fail('edit shared sheet ports and their parent pins together through native Source.');
    pin[1] = quote(edit.name);
    pin[2] = edit.shape;
    for (const port of portNodes)
      if (port.name === previousName) {
        port.node[1] = quote(edit.name);
        child(port.node, 'shape')![1] = edit.shape;
      }
  }
  const captions = pins.map((pin) => {
    const previous = pin.id ? originalPins.get(pin.id) : undefined;
    return { name: pin.name, angle: previous?.angle ?? (sheetPinSide(pin.shape) ? 0 : 180) };
  });
  const fitted = growSheetForCaptions(parent.circuit, block, captions);
  if (fitted.width !== block.width || fitted.height !== block.height) {
    child(record, 'at')!.splice(1, 2, fmt(fitted.x), fmt(fitted.y));
    child(record, 'size')!.splice(1, 2, fmt(fitted.width), fmt(fitted.height));
    for (const field of children(record, 'property')) {
      const key = val(field).toLowerCase();
      if (key !== 'sheetname' && key !== 'sheetfile') continue;
      const at = child(field, 'at');
      if (!at) continue;
      const dy = fitted.y - block.y + (key === 'sheetfile' ? fitted.height - block.height : 0);
      at[1] = fmt(num(at) + fitted.x - block.x);
      at[2] = fmt(num(at, 2) + dy);
    }
    block = fitted;
  }
  const additions = pins.filter(({ id }) => !id);
  if (page.nativeIds && additions.length)
    return fail('add shared sheet ports and their parent pins together through native Source.');
  if (additions.length) {
    const occupied = [...block.pins];
    const parentAnchors = [
      ...parent.circuit.parts.flatMap((part) =>
        pinPositions(part, parent.circuit.libraries[part.libId]),
      ),
      ...parent.circuit.labels,
      ...parent.circuit.junctions,
      ...(parent.circuit.noConnects ?? []),
      ...schematicInterfaceAnchors(parent.circuit),
    ];
    const size = child(record, 'size')!;
    const hasBottomPin = occupied.some((pin) => Math.abs(pin.y - block.y - block.height) < 1e-5);
    const childCircuit = page.circuit;
    const drawings = [
      ...childCircuit.parts,
      ...childCircuit.parts.flatMap((part) =>
        pinPositions(part, childCircuit.libraries[part.libId]),
      ),
      ...childCircuit.wires.flatMap(({ a, b }) => [a, b]),
      ...childCircuit.labels,
      ...schematicSheetPorts(childCircuit),
      ...schematicSheetBlocks(childCircuit).map((block) => ({
        x: block.x + block.width,
        y: block.y,
      })),
    ];
    const portX = snap(Math.max(25.4, ...drawings.map(({ x }) => x)) + 12.7);
    const effects = (side: string): SExpr => [
      'effects',
      ['font', ['size', '1.27', '1.27']],
      ['justify', side],
    ];
    let height = block.height;
    for (const [index, pin] of additions.entries()) {
      const right = pin.shape === 'output' || pin.shape === 'tri_state';
      const x = right ? block.x + block.width : block.x;
      let y = block.y + 5.08;
      const blocked = () =>
        occupied.some((other) => Math.abs(other.x - x) < 1e-5 && Math.abs(other.y - y) < 2.53) ||
        parentAnchors.some((point) => samePoint(point, { x, y })) ||
        parent.circuit.wires.some((wire) => onWire({ x, y }, wire));
      for (let attempts = 0; blocked(); attempts++, y += 2.54)
        if (attempts >= 128)
          return fail('there is no room for an additional pin on that sheet edge.');
      if (y + 2.54 > block.y + height) {
        if (hasBottomPin) return fail('there is no room for an additional pin on that sheet edge.');
        height = y + 2.54 - block.y;
      }
      const id = uid();
      const angle = right ? 0 : 180;
      record.push([
        'pin',
        quote(pin.name),
        pin.shape,
        ['at', fmt(x), fmt(y), String(angle)],
        effects(right ? 'right' : 'left'),
        ['uuid', quote(id)],
      ]);
      occupied.push({ ...pin, id, x, y, angle });
      childRoot.push([
        'hierarchical_label',
        quote(pin.name),
        ['shape', pin.shape],
        ['at', fmt(portX), fmt(25.4 + index * 2.54), String(angle)],
        effects(right ? 'right' : 'left'),
        ['uuid', quote(uid())],
      ]);
    }
    size[2] = fmt(height);
    const fileProperty = children(record, 'property').find(
      (node) => val(node).toLowerCase() === 'sheetfile',
    );
    if (height !== block.height && fileProperty) {
      const at = child(fileProperty, 'at');
      if (at) at[2] = fmt(num(at, 2) + height - block.height);
    }
  }
  const candidate = page.nativeIds
    ? {
        ...bundle,
        files: bundle.files.map((file) => file === parent.file
          ? { ...file, source: writeSExpr(parentRoot) + '\n' }
          : file),
      }
    : replaceSheetPair(bundle, parent.file.name, parentRoot, page.file.name, childRoot);
  assertSheetConnectivity(
    schematicConnectivity(pages),
    schematicConnectivity(parseSchematicPages(candidate)),
  );
  return { ...projectWithNativeFiles(project, candidate), pcb: project.pcb };
}

export function replaceNativeProjectFile(project: Project, name: string, source: string): Project {
  const bundle = projectNativeFiles(project);
  const file = bundle.files.find((item) => item.name === name);
  if (!file) return fail('the selected file is no longer in this project.');
  if (file.encoding === 'fcstd') return fail('edit the FreeCAD document in Assembly.');
  if (file.source === source) return project;
  return projectWithNativeFiles(project, {
    ...bundle,
    files: bundle.files.map((item) => (item === file ? { ...item, source } : item)),
  });
}

export function projectPCBDesignRules(files: KiCadProjectFiles | undefined) {
  const source = files?.files.find((file) => ext(file.name, '.kicad_pro'))?.source;
  return resolvePCBDesignRules(
    loadKiCadPCBDesignRuleLimits(source, workbenchPCBDesignRules),
    workbenchPCBDesignRules,
  );
}

export function projectAssemblyMaskColor(files: KiCadProjectFiles | undefined) {
  if (!files) return undefined;
  const parsed = ownedParsedFiles.get(files);
  if (parsed) return parsed.assemblyMaskColor;
  const file = files.files.find((item) => ext(item.name, '.kicad_pro'));
  return file && nativeAssemblyMaskColor(projectSettings(file.source));
}

export function projectComponentTags(files: KiCadProjectFiles | undefined): ComponentTag[] {
  const file = files?.files.find((item) => ext(item.name, '.kicad_pro'));
  return file ? nativeComponentTags(projectSettings(file.source)) : [];
}

export function setProjectComponentTags(project: Project, tags: ComponentTag[]): Project {
  const validated = readComponentTags({ version: 1, tags });
  if (JSON.stringify(validated) === JSON.stringify(projectComponentTags(project.nativeFiles)))
    return project;
  return setProjectVariable(
    project,
    COMPONENT_TAGS_VARIABLE,
    'component tags',
    validated.length ? JSON.stringify({ version: 1, tags: validated }) : undefined,
  );
}

export function projectComponentRuleDocument(
  files: KiCadProjectFiles | undefined,
): ComponentRuleDocument {
  const file = files?.files.find((item) => ext(item.name, '.kicad_pro'));
  return nativeComponentRules(file ? projectSettings(file.source) : {});
}

export function getProjectComponentRules(project: Project): ComponentRuleDocument {
  return projectComponentRuleDocument(project.nativeFiles);
}

export function projectPadPlacementRuleDocument(
  files: KiCadProjectFiles | undefined,
): PadPlacementRuleDocument {
  const file = files?.files.find((item) => ext(item.name, '.kicad_pro'));
  return nativePadPlacementRules(file ? projectSettings(file.source) : {});
}

export function getProjectPadPlacementRules(project: Project): PadPlacementRuleDocument {
  return projectPadPlacementRuleDocument(project.nativeFiles);
}

/** Update one project text variable while retaining native sibling files. */
function setProjectVariable(
  project: Project,
  variable: string,
  label: string,
  value: string | undefined,
): Project {
  if (value !== undefined && value.length > MAX_PROJECT_VARIABLE_LENGTH)
    return fail(`${label} exceed the native text variable limit.`);
  const bundle = project.nativeFiles?.files.some((file) => ext(file.name, '.kicad_pro'))
    ? project.nativeFiles
    : projectNativeFilesSnapshot(project);
  const file = bundle.files.find((item) => ext(item.name, '.kicad_pro'))!;
  const settings = projectSettings(file.source);
  const variables = { ...(settings.text_variables as Record<string, unknown> | undefined) };
  if (value !== undefined) variables[variable] = value;
  else delete variables[variable];
  settings.text_variables = variables;
  return {
    ...project,
    nativeFiles: {
      ...bundle,
      files: bundle.files.map((item) =>
        item === file ? { ...item, source: JSON.stringify(settings, null, 2) + '\n' } : item,
      ),
    },
  };
}

export function setProjectComponentRules(project: Project, input: ComponentRuleDocument): Project {
  const document = validateComponentRuleDocument(input);
  validateComponentRuleParts(project.schematic, document);
  const value = JSON.stringify(document);
  if (value === JSON.stringify(getProjectComponentRules(project))) return project;
  return setProjectVariable(
    project,
    COMPONENT_RULES_VARIABLE,
    'component rules',
    document.rules.length || Object.keys(document.bounds).length ? value : undefined,
  );
}

export function setProjectPadPlacementRules(
  project: Project,
  input: PadPlacementRuleDocument,
): Project {
  const document = validatePadPlacementRuleDocument(input);
  const value = JSON.stringify(document);
  if (value === JSON.stringify(getProjectPadPlacementRules(project))) return project;
  return setProjectVariable(
    project,
    PAD_PLACEMENT_RULES_VARIABLE,
    'pad placement rules',
    document.rules.length ? value : undefined,
  );
}

/** Keep live geometry and sibling sources intact when changing native board minima. */
export function withNativePCBDesignRuleLimits(
  project: Project,
  thresholds: Partial<PCBDesignRuleThresholds>,
): Project {
  const current = projectPCBDesignRules(project.nativeFiles);
  const changed = Object.fromEntries(
    pcbDesignRuleLimitKeys
      .filter((key) => thresholds[key] !== undefined && thresholds[key] !== current[key])
      .map((key) => [key, thresholds[key]]),
  );
  if (!Object.keys(changed).length) return project;
  const bundle = project.nativeFiles?.files.some((file) => ext(file.name, '.kicad_pro'))
    ? project.nativeFiles
    : projectNativeFilesSnapshot(project);
  const file = bundle.files.find((item) => ext(item.name, '.kicad_pro'))!;
  const settings = setKiCadPCBDesignRuleLimits(projectSettings(file.source), changed);
  const source = JSON.stringify(settings, null, 2) + '\n';
  return {
    ...project,
    nativeFiles: {
      ...bundle,
      files: bundle.files.map((item) => (item === file ? { ...item, source } : item)),
    },
  };
}

/** Explicit name edits persist in project settings without renaming any native file. */
export function withNativeProjectName(project: Project): Project {
  const bundle = projectNativeFiles(project);
  const file = bundle.files.find((file) => ext(file.name, '.kicad_pro'))!;
  const settings = projectSettings(file.source);
  const name = project.name ?? project.schematic.title;
  if (nativeProjectName(settings) === name) return project;
  settings.text_variables = {
    ...(settings.text_variables as Record<string, string> | undefined),
    [PROJECT_NAME_VARIABLE]: name,
  };
  return {
    ...project,
    nativeFiles: {
      ...bundle,
      files: bundle.files.map((item) =>
        item === file ? { ...item, source: JSON.stringify(settings, null, 2) + '\n' } : item,
      ),
    },
  };
}

/** Native Source owns explicit names; ordinary file edits retain independent metadata. */
export function projectWithNativeFiles(project: Project, bundle: KiCadProjectFiles): Project {
  const next = projectFromNativeFiles(bundle);
  const explicitName = (files: KiCadProjectFiles | undefined) => {
    const file = files?.files.find((file) => ext(file.name, '.kicad_pro'));
    return file ? nativeProjectName(projectSettings(file.source)) : undefined;
  };
  return {
    ...next,
    id: project.id,
    name:
      explicitName(bundle) !== undefined || explicitName(project.nativeFiles) !== undefined
        ? next.name
        : (project.name ?? project.schematic.title),
    extensions: nativeModelCadExtensions(project.extensions, next.extensions),
  };
}
