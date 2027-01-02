import { materializedCircuitTree, type Part, type Point } from '../circuit';
import { child, children, num, quote, val, type SExpr } from '../kicad/sexpr';
import { schematicTexts } from '../schematic/text';
import { KICAD_SCHEMATIC_VERSION } from '../kicad/version';
import type { Project } from './model';
import { isOwnedCircuit, isOwnedProjectNode, ownProjectData } from './immutable';
import { singleSimulationParameter } from '../library/catalog';
import { groupProjectDocument, ungroupProjectDocument, type ProjectDocument } from './objects';
export type { ProjectDocument } from './objects';

type NativeDetails = { kicad?: SExpr[] };
type Located = NativeDetails & { id: string; position: Point };
/** Private normalized mapping content, never accepted as a project file. */
export type EditorDocument = {
  format: 'openpe';
  version: 1;
  units: 'mm';
  project: { id: string; name: string };
  schematic: {
    id: string;
    name: string;
    components?: (Located & {
      symbol: string;
      libraryId?: string;
      reference: string;
      value: string;
      simulation?: { valueFormat: string };
      rotation?: number;
      unit?: number;
      mirror?: 'x' | 'y';
      fields?: Record<string, string>;
      fieldLayout?: Record<string, SExpr[]>;
    })[];
    wires?: (NativeDetails & { id: string; start: Point; end: Point })[];
    junctions?: Located[];
    noConnects?: Located[];
    labels?: (Located & {
      text: string;
      rotation?: number;
      scope?: 'local' | 'global';
      shape?: 'input' | 'output' | 'bidirectional' | 'tri_state' | 'passive';
    })[];
    texts?: {
      id: string;
      text: string;
      position: Point;
      size: number;
      thickness?: number;
      anchor: 'start' | 'middle' | 'end';
      vertical: 'top' | 'middle' | 'bottom';
      excludeFromSimulation?: boolean;
      color?: [number, number, number, number];
      bold?: boolean;
      italic?: boolean;
      href?: string;
    }[];
    kicad?: SExpr[];
  };
  pcb?: Project['pcb'];
  libraries?: { symbols: Project['schematic']['libraries'] };
  extensions?: Project['extensions'];
  simulationModels?: Project['simulationModels'];
  nativeFiles?: Project['nativeFiles'];
};

const details = (node: SExpr, excluded: string[]): SExpr[] => {
  const offset =
    node[0] === 'property' ? 3 : ['label', 'global_label'].includes(String(node[0])) ? 2 : 1;
  return node.slice(offset).flatMap((v): SExpr[] => {
    if (Array.isArray(v)) return excluded.includes(String(v[0])) ? [] : [v];
    if (node[0] === 'property' && v === 'hide') return [['hide', 'yes']];
    throw new Error(
      `Unsupported KiCad metadata atom in ${node[0]}. Remove the unsupported attribute before importing.`,
    );
  });
};
const position = (node: SExpr): Point => ({
  x: num(child(node, 'at')),
  y: num(child(node, 'at'), 2),
});
const located = (node: SExpr, excluded: string[] = []): Located => ({
  id: val(child(node, 'uuid')),
  position: position(node),
  kicad: details(node, ['uuid', 'at', ...excluded]),
});

// These are instance defaults, never library definitions or arbitrary design data.
// Match the complete node so unknown attributes and duplicate keys stay intact.
const nativeDefaults = (nodes: SExpr[]) =>
  new Map(nodes.map((node) => [String(node[0]), JSON.stringify(node)]));
const componentDefaults = nativeDefaults([
  ['body_style', '1'],
  ['exclude_from_sim', 'no'],
  ['in_bom', 'yes'],
  ['on_board', 'yes'],
  ['in_pos_files', 'yes'],
  ['dnp', 'no'],
]);
const fieldDefaults = nativeDefaults([
  ['show_name', 'no'],
  ['do_not_autoplace', 'no'],
]);
const wireDefaults = nativeDefaults([['stroke', ['width', '0'], ['type', 'default']]]);
const junctionDefaults = nativeDefaults([
  ['diameter', '0'],
  ['color', '0', '0', '0', '0'],
]);
function omitNativeDefaults(
  nodes: SExpr[] | undefined,
  defaults: ReadonlyMap<string, string>,
): SExpr[] {
  if (!nodes?.length) return [];
  const counts = new Map<string, number>();
  for (const node of nodes) {
    const key = String(node[0]);
    if (defaults.has(key)) counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return nodes.filter((node) => {
    const key = String(node[0]);
    return counts.get(key) !== 1 || defaults.get(key) !== JSON.stringify(node);
  });
}
/** Shared canonical instance metadata for compact documents and schematic
 * comparisons. Only a single, exact default record can disappear in transit. */
export function nonDefaultComponentDetails(nodes: SExpr[] | undefined): SExpr[] {
  return omitNativeDefaults(nodes, componentDefaults);
}
const defaultFieldLayout = (p: Point): SExpr[] => [
  ['at', String(p.x), String(p.y), '0'],
  ['effects', ['font', ['size', '1.27', '1.27']], 'hide'],
];
function isDefaultFieldLayout(layout: SExpr[], p: Point): boolean {
  const signature = JSON.stringify(layout);
  return (
    signature === JSON.stringify(defaultFieldLayout(p)) ||
    signature ===
      JSON.stringify([
        ['at', String(p.x), String(p.y), '0'],
        ['hide', 'yes'],
        ['effects', ['font', ['size', '1.27', '1.27']]],
      ])
  );
}

// File data is deliberately separate from the editor's KiCad-compatible working model.
// Materialize current edits first: stale raw positions/values must not enter the file.
const ownedSheetDocuments = new WeakMap<
  Project['schematic'],
  Pick<EditorDocument, 'schematic' | 'libraries'>
>();
type EditorComponent = NonNullable<EditorDocument['schematic']['components']>[number];
const ownedComponentDocuments = new WeakMap<Part, { library: SExpr; component: EditorComponent }>();
const ownedDrawingDocuments = new WeakMap<SExpr, NativeDetails>();
const ownedTextDocuments = new WeakMap<
  SExpr,
  NonNullable<EditorDocument['schematic']['texts']>[number]
>();
function freezeSheetDocument(value: unknown): void {
  if (!value || typeof value !== 'object' || Object.isFrozen(value)) return;
  for (const child of Object.values(value)) freezeSheetDocument(child);
  Object.freeze(value);
}
function projectDocumentFields(
  project: Project,
  sheet: Pick<EditorDocument, 'schematic' | 'libraries'>,
): EditorDocument {
  return {
    format: 'openpe',
    version: 1,
    units: 'mm',
    project: { id: project.id, name: project.name ?? project.schematic.title },
    schematic: sheet.schematic,
    ...(project.pcb ? { pcb: project.pcb } : {}),
    ...(sheet.libraries ? { libraries: sheet.libraries } : {}),
    ...(Object.keys(project.extensions).length ? { extensions: project.extensions } : {}),
    ...(project.nativeFiles ? { nativeFiles: project.nativeFiles } : {}),
    ...(project.simulationModels?.length ? { simulationModels: project.simulationModels } : {}),
  };
}

function documentTexts(root: SExpr): EditorDocument['schematic']['texts'] {
  // Validate every text before looking up participation metadata, matching the
  // original mapping's error order. Repeated UUIDs retain find's first match.
  const texts = schematicTexts(root);
  if (!texts.length) return [];
  const byId = new Map<string, SExpr>();
  const nodes = children(root, 'text');
  for (const node of nodes) {
    const id = val(child(node, 'uuid'));
    if (!byId.has(id)) byId.set(id, node);
  }
  return texts.map((note, index) => {
    const first = byId.get(note.id)!;
    const reusable = first === nodes[index] && isOwnedProjectNode(first);
    const cached = reusable ? ownedTextDocuments.get(first) : undefined;
    if (cached) return cached;
    const { x, y, vertical, ...text } = note;
    const excluded = child(first, 'exclude_from_sim');
    const entry = {
      ...text,
      position: { x, y },
      vertical: vertical as 'top' | 'middle' | 'bottom',
      ...(excluded ? { excludeFromSimulation: val(excluded) === 'yes' } : {}),
    };
    if (!reusable) return entry;
    const owned = ownProjectData(entry);
    ownedTextDocuments.set(first, owned);
    return owned;
  });
}

function documentComponent(node: SExpr): EditorComponent {
  const properties = new Map<string, SExpr>();
  for (const property of children(node, 'property')) {
    const name = val(property);
    if (properties.has(name))
      throw new Error(
        'Duplicate KiCad component fields are not supported. Give each field a unique name before importing.',
      );
    properties.set(name, property);
  }
  const {
    Reference = '',
    Value = '',
    ...fields
  } = Object.fromEntries(Array.from(properties, ([name, property]) => [name, val(property, 2)]));
  const libraryName = child(node, 'lib_name');
  const libraryId = val(child(node, 'lib_id'));
  const mirror = child(node, 'mirror');
  const rotation = num(child(node, 'at'), 3);
  const unit = num(child(node, 'unit')) || 1;
  const component: EditorComponent = {
    ...located(node, ['lib_id', 'lib_name', 'unit', 'mirror', 'property', 'instances']),
    symbol: libraryName ? val(libraryName) : libraryId,
    ...(libraryName ? { libraryId } : {}),
    reference: Reference,
    value: Value,
    ...(rotation !== 0 ? { rotation } : {}),
    ...(unit !== 1 ? { unit } : {}),
    ...(mirror ? { mirror: val(mirror) as 'x' | 'y' } : {}),
  };
  component.kicad = nonDefaultComponentDetails(component.kicad);
  if (!component.kicad.length) delete component.kicad;

  // Keep the inverse Value link in the working model and store the electrical value once.
  const params = fields['Sim.Params'];
  if (Value === '${SIM.PARAMS}' && params) {
    const parameter = singleSimulationParameter(params);
    component.value = parameter?.value ?? params;
    component.simulation = {
      valueFormat: parameter ? `${parameter.prefix}\${VALUE}${parameter.suffix}` : '${VALUE}',
    };
    delete fields['Sim.Params'];
  }
  const names = Object.keys(fields);
  if (names.length) component.fields = fields;
  // Order layouts by the stored fields, with the derived Sim.Params field last.
  if (component.simulation) names.push('Sim.Params');
  const layouts: [string, SExpr[]][] = [];
  for (const name of ['Reference', 'Value', ...names]) {
    const property = properties.get(name);
    if (!property) continue;
    const compact = omitNativeDefaults(details(property, []), fieldDefaults);
    if (!isDefaultFieldLayout(compact, component.position)) layouts.push([name, compact]);
  }
  if (layouts.length) component.fieldLayout = Object.fromEntries(layouts);
  return component;
}

function toEditorDocument(project: Project): EditorDocument {
  const reusable = isOwnedCircuit(project.schematic);
  const cached = reusable ? ownedSheetDocuments.get(project.schematic) : undefined;
  if (cached) return projectDocumentFields(project, cached);
  const root = materializedCircuitTree(project.schematic);
  const drawing = <T extends NativeDetails>(
    node: SExpr,
    create: () => T,
    defaults?: ReadonlyMap<string, string>,
  ): T => {
    const owned = reusable && isOwnedProjectNode(node);
    const cached = owned ? ownedDrawingDocuments.get(node) : undefined;
    if (cached) return cached as T;
    const value = create();
    if (defaults) value.kicad = omitNativeDefaults(value.kicad, defaults);
    if (!value.kicad?.length) delete value.kicad;
    if (!owned) return value;
    const detached = ownProjectData(value);
    ownedDrawingDocuments.set(node, detached);
    return detached;
  };
  // Materialization emits symbols in part order. Never associate mismatched
  // raw identifiers with another part's cached fields.
  const components = children(root, 'symbol').map((node, index) => {
    const part = project.schematic.parts[index];
    if (!reusable || !part || part.id !== val(child(node, 'uuid'))) return documentComponent(node);
    const library = project.schematic.libraries[part.libId];
    if (!library) return documentComponent(node);
    const previous = ownedComponentDocuments.get(part);
    if (previous?.library === library) return previous.component;
    const component = ownProjectData(documentComponent(node));
    ownedComponentDocuments.set(part, { library, component });
    return component;
  });
  const title = child(root, 'title_block');
  const metadata = details(root, [
    'paper',
    'version',
    'generator',
    'generator_version',
    'uuid',
    'title_block',
    'lib_symbols',
    'symbol',
    'wire',
    'junction',
    'no_connect',
    'label',
    'global_label',
    'text',
  ]);
  if (title && title.length > 2) {
    const rest = details(title, ['title']);
    if (rest.length) metadata.push(['title_block', ...rest]);
  }
  const document = projectDocumentFields(project, {
    schematic: {
      id: project.schematic.id,
      name: project.schematic.title,
      components,
      wires: children(root, 'wire').map((node) =>
        drawing(
          node,
          () => {
            const pts = children(child(node, 'pts')!, 'xy');
            return {
              id: val(child(node, 'uuid')),
              start: { x: num(pts[0]), y: num(pts[0], 2) },
              end: { x: num(pts[1]), y: num(pts[1], 2) },
              kicad: details(node, ['uuid', 'pts']),
            };
          },
          wireDefaults,
        ),
      ),
      junctions: children(root, 'junction').map((node) =>
        drawing(node, () => located(node), junctionDefaults),
      ),
      noConnects: children(root, 'no_connect').map((node) => drawing(node, () => located(node))),
      labels: [...children(root, 'label'), ...children(root, 'global_label')].map((node) =>
        drawing(node, () => {
          const rotation = num(child(node, 'at'), 3);
          return {
            ...located(node, ['shape']),
            text: val(node),
            ...(rotation !== 0 ? { rotation } : {}),
            ...(node[0] === 'global_label'
              ? {
                  scope: 'global' as const,
                  shape: val(child(node, 'shape')) as NonNullable<
                    EditorDocument['schematic']['labels']
                  >[number]['shape'],
                }
              : {}),
          };
        }),
      ),
      texts: documentTexts(root),
      kicad: metadata,
    },
    libraries: { symbols: project.schematic.libraries },
  });
  const schematic = document.schematic;
  for (const key of [
    'components',
    'wires',
    'junctions',
    'noConnects',
    'labels',
    'texts',
    'kicad',
  ] as const)
    if (!schematic[key]?.length) delete schematic[key];
  if (!Object.keys(document.libraries?.symbols ?? {}).length) delete document.libraries;
  if (reusable) {
    freezeSheetDocument(document.schematic);
    freezeSheetDocument(document.libraries);
    ownedSheetDocuments.set(project.schematic, {
      schematic: document.schematic,
      ...(document.libraries ? { libraries: document.libraries } : {}),
    });
  }
  return document;
}

/** Consume a fresh JSON parse or a detached public projection. The new
 * project takes the nested arrays. Never pass a shared editor projection. */
export function fromDetachedProjectDocument(
  source: ProjectDocument,
  checkedSheet?: EditorDocument['schematic'],
): Project {
  const document = ungroupProjectDocument(source, checkedSheet);
  const d = document.schematic;
  const at = (p: Point, rotation?: number): SExpr => [
    'at',
    String(p.x),
    String(p.y),
    ...(rotation === undefined ? [] : [String(rotation)]),
  ];
  const raw = (kind: string, p: Located): SExpr => [
    kind,
    at(p.position),
    ['uuid', quote(p.id)],
    ...(p.kicad ?? []),
  ];
  const original: SExpr = [
    'kicad_sch',
    ['version', KICAD_SCHEMATIC_VERSION],
    ['generator', '"openpe"'],
    ['uuid', quote(d.id)],
    ...(d.kicad ?? []),
  ];
  const title = child(original, 'title_block');
  const named: SExpr = [...(title ?? ['title_block']), ['title', quote(d.name)]];
  if (title) original[original.indexOf(title)] = named;
  else original.push(named);
  for (const text of d.texts ?? []) {
    const justify = [
      text.anchor === 'start' ? 'left' : text.anchor === 'end' ? 'right' : '',
      text.vertical === 'middle' ? '' : text.vertical,
    ].filter(Boolean);
    original.push([
      'text',
      quote(text.text),
      at(text.position, 0),
      ['uuid', quote(text.id)],
      [
        'effects',
        [
          'font',
          ['size', String(text.size), String(text.size)],
          ...(text.thickness === undefined ? [] : [['thickness', String(text.thickness)]]),
          ...(text.color ? [['color', ...text.color.map(String)] as SExpr] : []),
          ...(text.bold ? ['bold'] : []),
          ...(text.italic ? ['italic'] : []),
        ],
        ...(justify.length ? [['justify', ...justify] as SExpr] : []),
        ...(text.href ? [['href', quote(text.href)] as SExpr] : []),
      ],
      ...(text.excludeFromSimulation === undefined
        ? []
        : [['exclude_from_sim', text.excludeFromSimulation ? 'yes' : 'no'] as SExpr]),
    ]);
  }
  return {
    format: 'openpe',
    version: 1,
    units: 'mm',
    id: document.project.id,
    name: document.project.name,
    schematic: {
      id: d.id,
      title: d.name,
      original,
      libraries: document.libraries?.symbols ?? {},
      parts: (d.components ?? []).map((p) => {
        const value = p.simulation ? '${SIM.PARAMS}' : p.value;
        const fields = { ...p.fields };
        if (p.simulation)
          fields['Sim.Params'] = p.simulation.valueFormat.replace('${VALUE}', () => p.value);
        const properties = { Reference: p.reference, Value: value, ...fields };
        // Layout is optional and must not control field order: derived hidden
        // layouts would otherwise move fields on the next load/save cycle.
        const propertyNames = Object.keys(properties);
        return {
          id: p.id,
          libId: p.symbol,
          ref: p.reference,
          value,
          ...p.position,
          rotation: p.rotation ?? 0,
          unit: p.unit ?? 1,
          ...(p.mirror ? { mirror: p.mirror } : {}),
          fields,
          raw: [
            'symbol',
            ['lib_id', quote(p.libraryId ?? p.symbol)],
            ...(p.libraryId === undefined ? [] : [['lib_name', quote(p.symbol)] as SExpr]),
            at(p.position, p.rotation ?? 0),
            ['unit', String(p.unit ?? 1)],
            ...(p.mirror ? [['mirror', p.mirror] as SExpr] : []),
            ['uuid', quote(p.id)],
            ...(p.kicad ?? []),
            [
              'instances',
              [
                'project',
                quote(d.name.replace(/[^\p{L}\p{N}_-]/gu, '_')),
                [
                  'path',
                  quote('/' + d.id),
                  ['reference', quote(p.reference)],
                  ['unit', String(p.unit ?? 1)],
                ],
              ],
            ],
            ...propertyNames.map((name): SExpr => [
              'property',
              quote(name),
              quote(properties[name as keyof typeof properties]),
              ...(p.fieldLayout?.[name] ?? defaultFieldLayout(p.position)),
            ]),
          ],
        };
      }),
      wires: (d.wires ?? []).map((w) => ({
        id: w.id,
        a: w.start,
        b: w.end,
        raw: [
          'wire',
          [
            'pts',
            ['xy', String(w.start.x), String(w.start.y)],
            ['xy', String(w.end.x), String(w.end.y)],
          ],
          ['uuid', quote(w.id)],
          ...(w.kicad ?? []),
        ],
      })),
      junctions: (d.junctions ?? []).map((p) => ({
        id: p.id,
        ...p.position,
        raw: raw('junction', p),
      })),
      noConnects: (d.noConnects ?? []).map((p) => ({
        id: p.id,
        ...p.position,
        raw: raw('no_connect', p),
      })),
      labels: (d.labels ?? []).map((p) => ({
        id: p.id,
        ...p.position,
        text: p.text,
        rotation: p.rotation ?? 0,
        ...(p.scope === 'global' ? { scope: 'global' as const, shape: p.shape } : {}),
        raw: [
          p.scope === 'global' ? 'global_label' : 'label',
          quote(p.text),
          at(p.position, p.rotation ?? 0),
          ['uuid', quote(p.id)],
          ...(p.shape ? [['shape', p.shape] as SExpr] : []),
          ...(p.kicad ?? []),
        ],
      })),
    },
    pcb: document.pcb ?? null,
    extensions: document.extensions ?? {},
    ...(document.nativeFiles ? { nativeFiles: document.nativeFiles } : {}),
    ...(document.simulationModels?.length ? { simulationModels: document.simulationModels } : {}),
  };
}

/** The public file groups design objects; the editor retains its native working topology. */
export function toProjectDocument(project: Project, shared = false): ProjectDocument {
  return groupProjectDocument(toEditorDocument(project), project, shared);
}
