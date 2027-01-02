import type { GeometryBounds } from '../point-bounds';
import { fmt, type Circuit, type Point } from '../circuit';
import { simulationTags, componentTagGroups } from '../component-tags';
import {
  projectComponentTags,
  projectSchematicPages,
  projectSchematicSymbols,
} from '../kicad/project';
import { displayPartReference, partFields, partFootprint } from '../library/catalog';
import { modelCadFromProject } from '../assembly/cad/geometry';
import type { BoardLine, PCB } from '../pcb/board';
import { pcbArcBoundsPoints } from '../pcb/geometry';
import {
  findPCBGraphic,
  footprintPoint,
  padPosition,
  pcbBounds,
  type PCBSelection,
} from '../pcb/layout';
import { findPCBRectangle } from '../pcb/outline-resize';
import { findSchematic, type Project } from '../project/model';
import { objectPosition, selectedField } from '../schematic/edit';
import { schematicSheetBlocks, schematicSheetPorts } from '../schematic/hierarchy';
import { schematicPolylines, schematicTextBoxes, schematicTexts } from '../schematic/text';

export type DesignSnapshot = { project: Project | null; revision: number };
export type ChangeTarget = {
  view: 'canvas' | 'layout' | '3d';
  documentId: string;
  ids: string[];
  tagId?: string;
  truncated?: true;
};
export type AgentDesignChange = { operation: string; label: string; target: ChangeTarget };

const operations: Record<string, string> = {
  'part.properties': 'Updated properties',
  'part.participation': 'Changed SPICE participation',
  'part.section': 'Changed board inclusion',
  'part.rules': 'Updated placement rules',
  'part.tags': 'Updated tags',
  'part.sourceType': 'Changed source type',
  'part.spiceModel.choose': 'Selected SPICE model',
  'part.spiceModel.bind': 'Bound SPICE model',
  'pad.rules': 'Updated pad rules',
  'schematic.sheet.create': 'Added sheet',
  'schematic.sheet.extract': 'Extracted sheet',
  'schematic.sheet.update': 'Updated sheet',
  'schematic.sheet.resize': 'Resized sheet',
  'schematic.sheet.pin.move': 'Moved sheet pin',
  'schematic.symbol.draw': 'Drew symbol',
  'schematic.operations': 'Edited components',
  'schematic.tags.assign': 'Assigned tags',
  'schematic.organize': 'Organized schematic',
  'schematic.wire': 'Added wiring',
  'schematic.wires': 'Added wiring',
  'schematic.label': 'Edited label',
  'schematic.noConnect': 'Added no-connect',
  'schematic.annotation': 'Edited annotation',
  'schematic.note.properties': 'Updated note',
  'schematic.text.position': 'Moved text',
  'schematic.simplify': 'Simplified wires',
  'schematic.paste': 'Pasted',
  'schematic.transform': 'Transformed',
  'layout.placement.apply': 'Placed footprints',
  'layout.route': 'Routed',
  'layout.graphic': 'Edited graphic',
  'layout.region.fillet': 'Rounded corners',
  'layout.zone': 'Edited zone',
  'layout.via': 'Added via',
  'layout.net': 'Added net',
  'layout.fill': 'Filled copper',
  'layout.teardrops': 'Edited teardrops',
  'layout.footprint.draw': 'Drew footprint',
  'layout.model.draw': 'Drew model',
  'layout.model.import': 'Imported model',
  'layout.model.library': 'Assigned library model',
  'layout.drc.settings': 'Updated design rules',
  'layout.rectangle.resize': 'Resized rectangle',
  'layout.rotate': 'Rotated',
  'layout.flip': 'Flipped',
  'modelCad.add': 'Added solid',
  'modelCad.update': 'Updated solid',
  'modelCad.remove': 'Removed solid',
  'modelCad.duplicate': 'Duplicated solid',
  'modelCad.boolean': 'Combined solids',
  'modelCad.sketch.extrude': 'Extruded sketch',
  'modelCad.machine': 'Machined solid',
  'project.rename': 'Renamed project',
  'project.replace': 'Replaced project',
  'project.net.delete': 'Deleted net',
  'project.tags.delete': 'Deleted tag',
  'history.undo': 'Undid edit',
  'history.redo': 'Redid edit',
  'source.apply': 'Applied Source',
  'versions.restore': 'Restored version',
  'parasitics.importSchematic': 'Imported copper model',
  'simulation.run': 'Stored model references',
};
const sharedOperations: Record<string, string> = {
  move: 'Moved',
  drag: 'Dragged',
  pose: 'Repositioned',
  delete: 'Deleted',
  duplicate: 'Duplicated',
  place: 'Placed',
  properties: 'Updated properties',
};

type Located = { label: string; location?: Point; bounds?: GeometryBounds };
type ChangeLocation = {
  objectIds: string[];
  location?: Point;
  bounds?: GeometryBounds;
  sheetId?: string;
  netId?: string;
};
const at = (label: string, { x, y }: Point): Located => ({
  label: `${label} (${fmt(x)}, ${fmt(y)} mm)`,
  location: { x, y },
});

function schematicObject(sheet: Circuit, id: string): Located | undefined {
  const wire = sheet.wires.find((wire) => wire.id === id);
  if (wire) return at('Wire', { x: (wire.a.x + wire.b.x) / 2, y: (wire.a.y + wire.b.y) / 2 });
  const field = selectedField(id);
  const owner = field?.id ?? id;
  const part = sheet.parts.find((part) => part.id === owner);
  if (part) {
    const label = displayPartReference(part, sheet.libraries[part.libId]);
    if (!field) return { label, location: part };
    const location = objectPosition(sheet, id);
    if (!location) return;
    return { label: `${label} · ${field.field}`, location };
  }
  const label = sheet.labels.find((label) => label.id === id);
  if (label) return { label: label.text, location: label };
  const block = schematicSheetBlocks(sheet).find((block) => block.id === owner);
  if (block) return { label: block.name, location: objectPosition(sheet, id) ?? block };
  for (const sheetBlock of schematicSheetBlocks(sheet)) {
    const pin = sheetBlock.pins.find((pin) => pin.id === id);
    if (pin) return { label: `${sheetBlock.name} · ${pin.name}`, location: pin };
  }
  const port = schematicSheetPorts(sheet).find((port) => port.id === id);
  if (port) return { label: port.name, location: port };
  const note =
    schematicTexts(sheet.original).find((text) => text.id === id) ??
    schematicTextBoxes(sheet.original).find((box) => box.id === id);
  if (note) return { label: note.text || 'Text box', location: note };
  const outline = schematicPolylines(sheet.original).find((line) => line.id === id);
  if (outline) return at('Outline', outline.points[0]);
  const point = objectPosition(sheet, id);
  if (point)
    return at(sheet.noConnects?.some((item) => item.id === id) ? 'No-connect' : 'Junction', point);
}

// Board-wide graphic bounds include the whole circle. Frame only the drawn sweep here.
function arcBounds(arc: BoardLine): GeometryBounds {
  const points = pcbArcBoundsPoints(arc);
  const xs = points.map(({ x }) => x);
  const ys = points.map(({ y }) => y);
  const radius = arc.width / 2;
  return {
    minX: Math.min(...xs) - radius,
    minY: Math.min(...ys) - radius,
    maxX: Math.max(...xs) + radius,
    maxY: Math.max(...ys) + radius,
  };
}

function layoutObject(project: Project, id: string): Located | undefined {
  const board = project.pcb!;
  for (const footprint of board.footprints) {
    const pad = footprint.pads.find((pad) => pad.id === id);
    if (footprint.id !== id && !pad) continue;
    const part =
      footprint.symbolId &&
      projectSchematicSymbols(project).parts.find((part) => part.id === footprint.symbolId);
    const label = (part && part.ref) || footprint.reference || footprint.libraryId;
    return pad
      ? { label: `${label} · Pad ${pad.number}`, location: padPosition(footprint, pad) }
      : { label, location: footprint };
  }
  const net = board.nets.find((net) => net.id === id);
  if (net) return { label: net.name };
  const tracks = board.tracks.filter((track) => track.id === id);
  const vias = board.vias.filter((via) => via.id === id);
  const graphic = findPCBGraphic(board, id);
  if (graphic?.owner)
    return at('Footprint text', footprintPoint(graphic.owner, graphic.graphic.start));
  const graphics = graphic ? [graphic.graphic] : [];
  const zones = board.zones.filter((zone) => zone.id === id);
  if (!tracks.length && !vias.length && !graphics.length && !zones.length) return;
  const bounds =
    graphic?.graphic.kind === 'arc'
      ? arcBounds(graphic.graphic)
      : pcbBounds({ ...board, footprints: [], arcTracks: [], tracks, vias, graphics, zones });
  const object = at(
    tracks.length ? 'Track' : vias.length ? 'Via' : graphics.length ? 'Graphic' : 'Zone',
    {
      x: (bounds.minX + bounds.maxX) / 2,
      y: (bounds.minY + bounds.maxY) / 2,
    },
  );
  return graphic || zones.length ? { ...object, bounds } : object;
}

function locateNet(board: PCB, netId: string): ChangeLocation {
  const focus = { netId, objectIds: [netId] };
  const connected = (item: { netId?: string | null }) => item.netId === netId;
  const tracks = board.tracks.filter(connected);
  const arcTracks = board.arcTracks?.filter(connected);
  const vias = board.vias.filter(connected);
  const zones = board.zones.filter(connected);
  const graphics = board.graphics.filter(connected);
  if (!tracks.length && !arcTracks?.length && !vias.length && !zones.length && !graphics.length) {
    for (const footprint of board.footprints) {
      const pad = footprint.pads.find(connected);
      if (pad) return { ...focus, location: padPosition(footprint, pad) };
    }
    return focus;
  }
  const bounds = pcbBounds({ ...board, tracks, arcTracks, vias, zones, footprints: [], graphics });
  const location = { x: (bounds.minX + bounds.maxX) / 2, y: (bounds.minY + bounds.maxY) / 2 };
  return { ...focus, location, bounds };
}

/** Resolve native identities again on every click. Captions and old coordinates are never links. */
export function locateAgentChange(
  project: Project,
  target: ChangeTarget,
): ChangeLocation | undefined {
  const { view, documentId, ids } = target;
  if (
    target.tagId &&
    !simulationTags(
      projectSchematicSymbols(project).parts,
      projectComponentTags(project.nativeFiles),
    ).some((tag) => tag.id === target.tagId)
  )
    return;
  if (view === 'canvas') {
    const original = findSchematic(project, documentId);
    if (!ids.length) return original && { sheetId: original.id, objectIds: [] };
    for (const id of ids) {
      let sheet = original;
      let object = sheet && schematicObject(sheet, id);
      if (!object) {
        // Extraction keeps the native ID. Never guess between sheets or match a reused reference.
        for (const { circuit } of projectSchematicPages(project)) {
          if (circuit.id === documentId) continue;
          const match = schematicObject(circuit, id);
          if (!match) continue;
          if (object) {
            object = undefined;
            break;
          }
          sheet = circuit;
          object = match;
        }
      }
      if (sheet && object?.location) {
        const { x, y } = object.location;
        return { sheetId: sheet.id, objectIds: [id], location: { x, y } };
      }
    }
    return;
  }
  if (project.pcb?.id !== documentId) return;
  if (!ids.length) return { objectIds: [documentId] };
  for (const id of ids) {
    if (view === '3d') {
      if (modelCadFromProject(project)?.objects.some((solid) => solid.id === id))
        return { objectIds: [id], location: undefined };
      continue;
    }
    if (project.pcb.nets.some((net) => net.id === id)) return locateNet(project.pcb, id);
    const object = layoutObject(project, id);
    if (object?.location) {
      const { x, y } = object.location;
      return {
        objectIds: [id],
        location: { x, y },
        ...(object.bounds && { bounds: object.bounds }),
      };
    }
  }
}

type Identified = { id: string; locked?: boolean };
function added(before: Identified[], after: Identified[]) {
  const known = new Set(before.map((item) => item.id));
  return after.filter((item) => !known.has(item.id)).map((item) => item.id);
}
function identities(items?: (string | Identified)[]) {
  return items?.map((item) => (typeof item === 'string' ? item : item.id));
}

// Only read the target fields of already validated commands and successful host results.
type EditFields = {
  schematicId?: string;
  parentSchematicId?: string;
  fileId?: string;
  blockId?: string;
  pinId?: string;
  partId?: string;
  padId?: string;
  trackId?: string;
  viaId?: string;
  zoneId?: string;
  graphicId?: string;
  footprintId?: string;
  netId?: string;
  tagId?: string;
  name?: string;
  id?: string;
  ids?: string[];
  selection?: (string | Identified)[];
  targets?: Identified[];
  moves?: { ids: string[] }[];
  assignments?: { tagId: string; partIds: string[] }[];
  footprintIds?: string[];
  trackIds?: string[];
  viaIds?: string[];
  object?: Identified;
  objects?: Identified[];
  revision?: string | number;
  status?: string;
  locked?: boolean;
};

// Compare only requested records. Skipped or missing inputs can coexist with a successful edit.
function changedTargets(
  ids: string[],
  before: Iterable<Identified>,
  after: Iterable<Identified>,
  lockOnly = false,
) {
  const requested = new Set(ids);
  const records = (items: Iterable<Identified>) => {
    const selected = new Map<string, Identified>();
    for (const item of items) if (requested.has(item.id)) selected.set(item.id, item);
    return selected;
  };
  const old = records(before);
  const next = records(after);
  return [...requested].filter((id) => {
    const a = old.get(id);
    const b = next.get(id);
    if (a === b) return false;
    if (lockOnly) return a?.locked !== b?.locked;
    return JSON.stringify(a) !== JSON.stringify(b);
  });
}

function* schematicRecords(sheet: Circuit, ids: string[]) {
  yield* sheet.parts;
  yield* sheet.wires;
  yield* sheet.labels;
  yield* sheet.junctions;
  yield* sheet.noConnects ?? [];
  yield* schematicTexts(sheet.original);
  yield* schematicSheetPorts(sheet);
  for (const block of schematicSheetBlocks(sheet)) {
    yield block;
    yield* block.pins;
  }
  for (const id of ids) {
    if (!selectedField(id)) continue;
    const point = objectPosition(sheet, id);
    if (point) yield { id, x: point.x, y: point.y };
  }
}

function* boardRecords(board: PCB) {
  yield* board.tracks;
  yield* board.vias;
  yield* board.graphics;
  yield* board.zones;
  for (const footprint of board.footprints) {
    yield footprint;
    yield* footprint.pads;
    yield* footprint.graphics;
  }
}

function assignedTargets(
  before: Project,
  after: Project,
  assignments: NonNullable<EditFields['assignments']>,
) {
  const parts = projectSchematicSymbols(after).parts;
  const { owners, tags } = componentTagGroups(
    parts,
    simulationTags(parts, projectComponentTags(after.nativeFiles)),
  );
  const previous = componentTagGroups(
    parts,
    simulationTags(projectSchematicSymbols(before).parts, projectComponentTags(before.nativeFiles)),
  ).tags;
  const assigned = new Map<string, string>();
  for (const { tagId, partIds } of assignments) {
    const additions = new Set(tags.find((tag) => tag.id === tagId)?.componentIds);
    for (const id of previous.find((tag) => tag.id === tagId)?.componentIds ?? [])
      additions.delete(id);
    for (const partId of partIds) {
      const owner = owners.get(partId);
      if (owner && additions.has(owner.id) && !assigned.has(owner.id))
        assigned.set(owner.id, partId);
    }
  }
  return [...assigned.values()];
}

function schematicTargets(
  name: string,
  args: EditFields,
  result: EditFields,
  old: Circuit,
  sheet: Circuit,
) {
  if (result.blockId) return [result.blockId];
  if (name === 'schematic.sheet.pin.move' && args.pinId) return [args.pinId];
  if (result.selection) return identities(result.selection) ?? [];
  if (name === 'schematic.place' && result.id) return [result.id];
  if (name === 'schematic.operations') {
    const previous = new Map(old.parts.map((part) => [part.id, part]));
    return [
      ...sheet.parts
        .filter((part) => {
          const prior = previous.get(part.id);
          if (!prior || prior.value !== part.value) return true;
          // A setValue edit can keep the native ${SIM.PARAMS} placeholder intact.
          return (
            prior !== part && partFields(prior)['Sim.Params'] !== partFields(part)['Sim.Params']
          );
        })
        .map((part) => part.id),
      ...added(sheet.parts, old.parts),
    ];
  }
  if (name === 'schematic.annotation' && !args.id)
    return added(schematicTexts(old.original), schematicTexts(sheet.original));
  // Route segments follow any existing wires split at the same contacts.
  if (name === 'schematic.wire' || name === 'schematic.wires')
    return added(old.wires, sheet.wires).reverse();
  if (name === 'schematic.simplify') {
    const previous = new Map(old.wires.map((wire) => [wire.id, wire]));
    return sheet.wires
      .filter(({ id, a, b }) => {
        const line = previous.get(id);
        return (
          !line || line.a.x !== a.x || line.a.y !== a.y || line.b.x !== b.x || line.b.y !== b.y
        );
      })
      .map(({ id }) => id);
  }
  const ids = args.moves?.flatMap((move) => move.ids) ?? args.ids;
  if (ids) return changedTargets(ids, schematicRecords(old, ids), schematicRecords(sheet, ids));
  const id = args.partId ?? args.id ?? args.blockId;
  return id ? [id] : [];
}

function boardTargets(name: string, args: EditFields, result: EditFields, old: PCB, board: PCB) {
  if (name === 'layout.route') return [...(result.trackIds ?? []), ...(result.viaIds ?? [])];
  if (name === 'layout.place' && result.id) return [result.id];
  if (result.selection) return identities(result.selection) ?? [];
  const ids =
    name === 'layout.rectangle.resize' || name === 'layout.rectangle.properties'
      ? findPCBRectangle(old, args.selection as PCBSelection[])?.ids
      : (identities(args.selection ?? args.targets) ?? args.footprintIds);
  if (ids)
    return changedTargets(ids, boardRecords(old), boardRecords(board), name === 'layout.lock');
  const id =
    result.viaId ??
    result.zoneId ??
    result.graphicId ??
    result.netId ??
    args.padId ??
    args.trackId ??
    args.viaId ??
    args.zoneId ??
    args.footprintId ??
    args.id;
  return id ? [id] : [];
}

/** One compact, detached receipt per changed design, independent of tool previews and delivery. */
export function agentDesignChange(
  name: string,
  input: unknown,
  output: unknown,
  before: DesignSnapshot,
  after: DesignSnapshot,
): AgentDesignChange | undefined {
  const old = before.project,
    project = after.project;
  if (
    !project ||
    !old ||
    old === project ||
    before.revision === after.revision ||
    name === 'workbench.view' ||
    name === 'simulation.show'
  )
    return;
  const args = (input ?? {}) as EditFields;
  const result = output as EditFields;
  if (result?.status === 'cancelled') return;
  if (name === 'history.undo' || name === 'history.redo') {
    if (output !== true) return;
  } else if (name === 'simulation.run') {
    const prior = new Set(old.simulationModels?.map(({ id }) => id));
    if (!project.simulationModels?.some(({ id }) => !prior.has(id))) return;
  } else if (name === 'parasitics.importSchematic') {
    if (result.revision !== after.revision) return;
  } else if (result?.revision !== String(after.revision)) return;

  const operation =
    name === 'layout.lock'
      ? args.locked
        ? 'Locked'
        : 'Unlocked'
      : (operations[name] ?? sharedOperations[name.split('.').at(-1)!] ?? name);
  function change(
    view: ChangeTarget['view'],
    documentId: string,
    objects: string[],
    caption: string,
  ) {
    const unique = [...new Set(objects)];
    const text = caption.trim();
    const label =
      (text.length > 80 ? text.slice(0, 79) + '…' : text) +
      (unique.length > 1 ? ` + ${unique.length - 1} more` : '');
    const target: ChangeTarget = { view, documentId, ids: unique.slice(0, 8) };
    if (unique.length > target.ids.length) target.truncated = true;
    return { operation, label, target };
  }

  if (name.startsWith('modelCad.') && project.pcb) {
    const ids = result.object
      ? [result.object.id]
      : name === 'modelCad.duplicate'
        ? identities(result.objects)
        : args.ids;
    if (!ids?.length) return;
    const source = name === 'modelCad.remove' ? old : project;
    const solid = modelCadFromProject(source)?.objects.find((object) => object.id === ids[0]);
    return change('3d', project.pcb.id, ids, solid?.name ?? 'Assembly');
  }
  if ((name.startsWith('layout.') || name === 'pad.rules') && project.pcb) {
    const ids = boardTargets(name, args, result, old.pcb!, project.pcb);
    const source = name === 'layout.delete' ? old : project;
    return change(
      'layout',
      project.pcb.id,
      ids,
      ids.length ? (layoutObject(source, ids[0])?.label ?? ids[0]) : 'PCB',
    );
  }
  if (name === 'project.tags.delete') {
    const tag = projectComponentTags(old.nativeFiles).find((tag) => tag.id === args.tagId);
    if (!tag) return;
    const members = new Set(tag.componentIds);
    const sheet =
      projectSchematicPages(old).find(({ circuit }) =>
        circuit.parts.some((part) => members.has(part.id)),
      )?.circuit ?? old.schematic;
    const ids = sheet.parts.filter((part) => members.has(part.id)).map((part) => part.id);
    const edit = change('canvas', sheet.id, [], tag.name);
    return { ...edit, target: { ...edit.target, tagId: tag.id, ids: ids.slice(0, 8) } };
  }
  if (name === 'project.net.delete') {
    const remaining = new Set(project.pcb?.nets.map((net) => net.id));
    const net = old.pcb?.nets.find((net) => !remaining.has(net.id));
    if (net && old.pcb) return change('layout', old.pcb.id, [net.id], net.name);
    for (const { circuit } of projectSchematicPages(old)) {
      const next = findSchematic(project, circuit.id);
      if (!next) continue;
      const removed = [
        ...added(next.wires, circuit.wires),
        ...added(next.labels, circuit.labels),
        ...added(next.parts, circuit.parts),
        ...added(next.junctions, circuit.junctions),
      ];
      if (removed.length) return change('canvas', circuit.id, [removed[0]], args.name!);
    }
  }
  const sheetId = args.schematicId ?? args.fileId ?? args.parentSchematicId;
  const sheet = sheetId
    ? findSchematic(project, sheetId)
    : args.partId
      ? projectSchematicPages(project).find(({ circuit }) =>
          circuit.parts.some((part) => part.id === args.partId),
        )?.circuit
      : project.schematic;
  if (!sheet) return;
  if (!sheetId && !args.partId && name !== 'parasitics.importSchematic')
    return change('canvas', sheet.id, [], project.name || sheet.title || 'Project');
  const previous = findSchematic(old, sheet.id)!;
  const ids = args.assignments
    ? assignedTargets(old, project, args.assignments)
    : schematicTargets(name, args, result, previous, sheet);
  if (name === 'part.footprint') {
    const part = sheet.parts.find((part) => part.id === args.partId);
    if (!part) return;
    return {
      ...change('canvas', sheet.id, ids, displayPartReference(part, sheet.libraries[part.libId])),
      operation: partFootprint(part) ? 'Assigned footprint' : 'Cleared footprint',
    };
  }
  if (name === 'part.properties') {
    const part = sheet.parts.find((part) => part.id === args.partId);
    const prior = previous.parts.find((part) => part.id === args.partId);
    if (part && prior && part.value !== prior.value) {
      const label = displayPartReference(part, sheet.libraries[part.libId]);
      return change('canvas', sheet.id, ids, `${label} · ${part.value}`);
    }
  }
  const object =
    ids.length && (schematicObject(sheet, ids[0]) ?? schematicObject(previous, ids[0]));
  return change('canvas', sheet.id, ids, object ? object.label : sheet.title || 'Schematic');
}
