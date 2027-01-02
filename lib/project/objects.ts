import type { EditorDocument } from './document';
import type { Project } from './model';
import type { BoardZone, Footprint, FootprintModel, PCB } from '../pcb/board';
import { documentPhysicalPinKey, projectNetGroups } from './net-groups';
import { simulationFieldNames } from '../simulation/fields';
import { isOwnedPCB, isOwnedProjectNode, ownProjectData } from './immutable';

type Sheet = EditorDocument['schematic'];
type Component = NonNullable<Sheet['components']>[number];
type Ordered<T> = T & { order: number };
type Model = Omit<FootprintModel, 'offset' | 'scale' | 'rotation'> &
  Partial<Pick<FootprintModel, 'offset' | 'scale' | 'rotation'>>;
type ObjectFootprint = Ordered<Omit<Footprint, 'symbolId' | 'models'> & { models?: Model[] }>;
type BoardFootprint = ObjectFootprint & { symbolId?: string };
type ObjectSimulation = Partial<Record<keyof typeof simulationFieldNames, string>> & {
  valueFormat?: string;
  excluded?: boolean;
  nativeOrder?: number;
  fields?: Record<string, string>;
};
type ObjectComponent = Omit<Component, 'simulation'> & {
  simulation?: ObjectSimulation;
  footprints?: ObjectFootprint[];
  /** Only needed for source fields interleaved across design and simulation. */
  fieldOrder?: string[];
};
type NetworkDrawing = {
  wires?: Ordered<NonNullable<Sheet['wires']>[number]>[];
  junctions?: Ordered<NonNullable<Sheet['junctions']>[number]>[];
  labels?: Ordered<NonNullable<Sheet['labels']>[number]>[];
};
const ownedOrderedDrawings = new WeakMap<object, { order: number; packet: object }>();
const ownedNetworkDrawings = new WeakMap<object, NetworkDrawing>();
function packDrawing<T extends object>(item: T, order: number): Ordered<T> {
  if (!isOwnedProjectNode(item)) return { ...item, order };
  const cached = ownedOrderedDrawings.get(item);
  if (cached?.order === order) return cached.packet as Ordered<T>;
  const packet = ownProjectData({ ...item, order });
  ownedOrderedDrawings.set(item, { order, packet });
  return packet;
}
function retainNetworkDrawing(drawing: NetworkDrawing): NetworkDrawing {
  const first = drawing.wires?.[0] ?? drawing.labels?.[0] ?? drawing.junctions?.[0];
  if (!first || !isOwnedProjectNode(first)) return drawing;
  const cached = ownedNetworkDrawings.get(first);
  if (
    cached &&
    (['wires', 'junctions', 'labels'] as const).every((key) => {
      const before = cached[key] ?? [],
        after = drawing[key] ?? [];
      return before.length === after.length && before.every((item, index) => item === after[index]);
    })
  )
    return cached;
  const owned = ownProjectData(drawing);
  ownedNetworkDrawings.set(first, owned);
  return owned;
}
type ObjectNet = {
  id: string;
  name?: string;
  schematic?: NetworkDrawing;
  pcb?: {
    order: number;
    tracks?: Ordered<Omit<PCB['tracks'][number], 'netId'>>[];
    arcTracks?: Ordered<Omit<NonNullable<PCB['arcTracks']>[number], 'netId'>>[];
    vias?: Ordered<Omit<PCB['vias'][number], 'netId'>>[];
    zones?: Ordered<Omit<BoardZone, 'netId'>>[];
  };
};
export type ObjectSchematic = Omit<Sheet, 'components' | 'wires' | 'junctions' | 'labels'> & {
  components?: ObjectComponent[];
  nets?: ObjectNet[];
};
type ObjectBoard = Pick<PCB, 'id' | 'thickness' | 'layers'> & {
  /** Only unlinked mechanical packages remain at board level. */
  footprints?: BoardFootprint[];
  graphics?: PCB['graphics'];
  tuningPatterns?: PCB['tuningPatterns'];
  referenceImages?: PCB['referenceImages'];
  barcodes?: PCB['barcodes'];
  nativeTables?: PCB['nativeTables'];
  groupLocks?: PCB['groupLocks'];
  tracks?: Ordered<Omit<PCB['tracks'][number], 'netId'>>[];
  arcTracks?: Ordered<Omit<NonNullable<PCB['arcTracks']>[number], 'netId'>>[];
  /** Unassigned plated holes have no schematic network owner. */
  vias?: Ordered<Omit<PCB['vias'][number], 'netId'>>[];
  /** Netless keepouts and drawing zones. Electrical zones belong to their net. */
  zones?: Ordered<Omit<BoardZone, 'netId'>>[];
};
export type ProjectDocument = Omit<EditorDocument, 'version' | 'schematic' | 'pcb'> & {
  version: 1;
  schematic: ObjectSchematic;
  pcb?: ObjectBoard;
};

function invalid(message: string): never {
  throw new Error(`Invalid OpenPE project: ${message}`);
}
function ordered<T extends { order: number }>(items: T[], name: string): Omit<T, 'order'>[] {
  const seen = new Set<number>();
  for (const item of items) {
    if (seen.has(item.order)) invalid(`duplicate ${name} order ${item.order}.`);
    seen.add(item.order);
  }
  return items.sort((a, b) => a.order - b.order).map(({ order: _order, ...item }) => item);
}
const vector = (value: { x: number; y: number; z: number }, n: number) =>
  value.x === n && value.y === n && value.z === n;
const ownedPackedFootprints = new WeakMap<Footprint, BoardFootprint>();
function packFootprint(footprint: Footprint, order: number, onBoard = false): BoardFootprint {
  // Root components own their link implicitly. Board-level footprints from
  // other sheets must keep the explicit link, even when their order matches.
  const symbolId = onBoard && footprint.symbolId ? footprint.symbolId : undefined;
  const reusable = isOwnedProjectNode(footprint);
  const cached = reusable ? ownedPackedFootprints.get(footprint) : undefined;
  if (cached?.order === order && cached.symbolId === symbolId) return cached;
  const { symbolId: _symbolId, models, ...body } = footprint;
  const result: BoardFootprint = {
    ...body,
    order,
    ...(models
      ? {
          models: models.map((model) => {
            const { offset, scale, rotation, ...rest } = model;
            return {
              ...rest,
              ...(!vector(offset, 0) ? { offset } : {}),
              ...(!vector(scale, 1) ? { scale } : {}),
              ...(!vector(rotation, 0) ? { rotation } : {}),
            };
          }),
        }
      : {}),
    ...(symbolId ? { symbolId } : {}),
  };
  if (reusable) {
    const owned = ownProjectData(result);
    ownedPackedFootprints.set(footprint, owned);
    return owned;
  }
  return result;
}
function unpackFootprint(footprint: ObjectFootprint, symbolId: string | null): Ordered<Footprint> {
  const { models, ...body } = footprint;
  return {
    ...body,
    symbolId,
    ...(models
      ? {
          models: models.map((model) => ({
            ...model,
            offset: model.offset ?? { x: 0, y: 0, z: 0 },
            scale: model.scale ?? { x: 1, y: 1, z: 1 },
            rotation: model.rotation ?? { x: 0, y: 0, z: 0 },
          })),
        }
      : {}),
  };
}
const ownedPackedComponents = new WeakMap<Component, ObjectComponent>();
const ownedAttachedComponents = new WeakMap<
  Component,
  { footprints: ObjectFootprint[]; component: ObjectComponent }
>();
const ownedBoardNetworks = new WeakMap<PCB, ObjectNet[]>();
const ownedCopperRecords = new WeakMap<object, { order: number; packet: object }>();
const ownedNetPackets = new WeakMap<object, NonNullable<ObjectNet['pcb']>>();
function packCopper<T extends { netId: string | null }>(
  item: T,
  order: number,
): Ordered<Omit<T, 'netId'>> {
  const cached = ownedCopperRecords.get(item);
  if (cached?.order === order) return cached.packet as Ordered<Omit<T, 'netId'>>;
  const { netId: _netId, ...data } = item;
  if (!isOwnedProjectNode(item)) return { ...data, order };
  const packet = ownProjectData({ ...data, order });
  ownedCopperRecords.set(item, { order, packet });
  return packet;
}
function unlinkedCopper<T extends { netId: string | null }>(items: T[] | undefined) {
  const result: Ordered<Omit<T, 'netId'>>[] = [];
  items?.forEach((item, order) => {
    if (!item.netId) result.push(packCopper(item, order));
  });
  return result;
}
function retainNetPacket(
  net: PCB['nets'][number],
  packet: NonNullable<ObjectNet['pcb']>,
): NonNullable<ObjectNet['pcb']> {
  const cached = ownedNetPackets.get(net);
  if (
    cached?.order === packet.order &&
    (['tracks', 'arcTracks', 'vias', 'zones'] as const).every((key) => {
      const previous = cached[key] ?? [],
        next = packet[key] ?? [];
      return (
        previous.length === next.length && previous.every((item, index) => item === next[index])
      );
    })
  )
    return cached;
  const owned = ownProjectData(packet);
  ownedNetPackets.set(net, owned);
  return owned;
}
const ownedBoardDocuments = new WeakMap<
  PCB,
  { root: Project['schematic']['parts']; document: ObjectBoard }
>();
const nativeNames = new Map<string, keyof typeof simulationFieldNames>(
  Object.entries(simulationFieldNames).map(([key, name]) => [
    name,
    key as keyof typeof simulationFieldNames,
  ]),
);
function packComponent(component: Component): ObjectComponent {
  const reusable = isOwnedProjectNode(component);
  const cached = reusable ? ownedPackedComponents.get(component) : undefined;
  if (cached) return cached;
  const copy = { ...component };
  const simulation: ObjectSimulation = { ...copy.simulation };
  const fields: Record<string, string> = {};
  for (const [key, value] of Object.entries(copy.fields ?? {})) {
    const native = nativeNames.get(key);
    if (native) simulation[native] = value;
    else if (key.startsWith('Sim.')) (simulation.fields ??= {})[key] = value;
    else fields[key] = value;
  }
  const flags = copy.kicad?.filter((node) => node[0] === 'exclude_from_sim') ?? [];
  if (flags.length > 1)
    invalid(`${copy.reference}: duplicate simulation participation attributes.`);
  if (flags.length) {
    simulation.excluded = flags[0][1] === 'yes';
    const index = copy.kicad!.indexOf(flags[0]);
    if (index) simulation.nativeOrder = index;
    copy.kicad = copy.kicad!.filter((node) => node[0] !== 'exclude_from_sim');
    if (!copy.kicad.length) delete copy.kicad;
  }
  delete copy.fields;
  delete copy.simulation;
  const result: ObjectComponent = {
    ...copy,
    ...(Object.keys(fields).length ? { fields } : {}),
    ...(Object.keys(simulation).length ? { simulation } : {}),
  };
  if (result.simulation && component.fields) {
    const originalOrder = Object.keys(component.fields);
    const normalizedOrder = Object.keys(unpackFields(result));
    if (
      originalOrder.length !== normalizedOrder.length ||
      originalOrder.some((name, i) => normalizedOrder[i] !== name)
    )
      result.fieldOrder = originalOrder;
  }
  if (reusable) {
    const owned = ownProjectData(result);
    ownedPackedComponents.set(component, owned);
    return owned;
  }
  return result;
}
function attachFootprints(source: Component, footprints?: ObjectFootprint[]): ObjectComponent {
  if (!footprints?.length) return packComponent(source);
  if (!isOwnedProjectNode(source)) return { ...packComponent(source), footprints };
  const cached = ownedAttachedComponents.get(source);
  if (
    cached &&
    cached.footprints.length === footprints.length &&
    cached.footprints.every((footprint, index) => footprint === footprints[index])
  )
    return cached.component;
  const component = ownProjectData({ ...packComponent(source), footprints });
  ownedAttachedComponents.set(source, { footprints: component.footprints, component });
  return component;
}
function unpackFields(component: ObjectComponent) {
  const { simulation } = component;
  const fields = { ...component.fields };
  if (!simulation) return fields;
  for (const [name, key] of nativeNames) {
    const value = simulation[key];
    if (value !== undefined) {
      if (Object.hasOwn(fields, name))
        invalid(`${component.reference}: duplicate simulation field ${name}.`);
      fields[name] = value;
    }
  }
  for (const [name, value] of Object.entries(simulation.fields ?? {})) {
    if (nativeNames.has(name) || !name.startsWith('Sim.') || Object.hasOwn(fields, name))
      invalid(`${component.reference}: invalid simulation field ${name}.`);
    fields[name] = value;
  }
  if (simulation.valueFormat && Object.hasOwn(fields, 'Sim.Params'))
    invalid(`${component.reference}: simulation.valueFormat replaces Sim.Params; edit value only.`);
  return fields;
}
function unpackComponent(component: ObjectComponent): Component {
  const { footprints: _footprints, simulation, fieldOrder, ...body } = component;
  if (
    simulation?.nativeOrder !== undefined &&
    (simulation.excluded === undefined || simulation.nativeOrder > (body.kicad?.length ?? 0))
  )
    invalid(`${component.reference}: invalid simulation native metadata order.`);
  const fields = unpackFields(component);
  const result: Component = { ...body, ...(Object.keys(fields).length ? { fields } : {}) };
  if (fieldOrder) {
    if (
      new Set(fieldOrder).size !== fieldOrder.length ||
      fieldOrder.length !== Object.keys(fields).length ||
      fieldOrder.some((name) => !Object.hasOwn(fields, name))
    )
      invalid(`${component.reference}: fieldOrder must name each stored field exactly once.`);
    result.fields = Object.fromEntries(fieldOrder.map((name) => [name, fields[name]]));
  }
  if (simulation?.valueFormat !== undefined)
    result.simulation = { valueFormat: simulation.valueFormat };
  if (simulation?.excluded !== undefined) {
    if (body.kicad?.some((node) => node[0] === 'exclude_from_sim'))
      invalid(`${component.reference}: duplicate simulation participation.`);
    result.kicad = [...(body.kicad ?? [])];
    result.kicad.splice(simulation.nativeOrder ?? 0, 0, [
      'exclude_from_sim',
      simulation.excluded ? 'yes' : 'no',
    ]);
  }
  return result;
}

export function groupProjectDocument(
  document: EditorDocument,
  project: Project,
  shared = false,
): ProjectDocument {
  const shareGeometry = !!project.pcb && isOwnedPCB(project.pcb);
  const groupSheet = (
    sheet: Sheet,
    circuit: Project['schematic'],
    board?: PCB | null,
  ): ObjectSchematic => {
    const { components, wires: _wires, junctions: _junctions, labels: _labels, ...rest } = sheet;
    const result: ObjectSchematic = { ...rest };
    const groups = projectNetGroups(circuit);
    const attachments = new Map<string, ObjectFootprint[]>();
    const boardGroups = new Map<string, Set<number>>(),
      groupBoards = new Map<number, Set<string>>();
    if (board?.footprints.length) {
      for (const component of components ?? []) attachments.set(component.id, []);
      const pins = new Map<string, number>();
      for (const [index, group] of groups.entries())
        for (const pin of group.pins) pins.set(pin, index);
      const references = new Map(circuit.parts.map((part) => [part.id, part.ref]));
      board.footprints.forEach((footprint, order) => {
        if (!footprint.symbolId) return;
        attachments.get(footprint.symbolId)?.push(packFootprint(footprint, order));
        const reference = references.get(footprint.symbolId);
        if (reference === undefined) return;
        for (const pad of footprint.pads) {
          if (!pad.netId || pad.unconnected) continue;
          const index = pins.get(documentPhysicalPinKey(reference, pad.number));
          if (index === undefined) continue;
          if (!boardGroups.has(pad.netId)) boardGroups.set(pad.netId, new Set());
          boardGroups.get(pad.netId)!.add(index);
          if (!groupBoards.has(index)) groupBoards.set(index, new Set());
          groupBoards.get(index)!.add(pad.netId);
        }
      });
    }
    if (components)
      result.components = components.map((source) =>
        attachFootprints(source, attachments.get(source.id)),
      );
    const cachedNetworks = shareGeometry && board ? ownedBoardNetworks.get(board) : undefined;
    const networks: ObjectNet[] = (board?.nets ?? []).map((net, order) => ({
      ...net,
      pcb: cachedNetworks?.[order].pcb ?? { order },
    }));
    const byId = new Map(networks.map((net) => [net.id, net]));
    const positions = {
      wires: new Map((sheet.wires ?? []).map((item, order) => [item.id, order])),
      junctions: new Map((sheet.junctions ?? []).map((item, order) => [item.id, order])),
      labels: new Map((sheet.labels ?? []).map((item, order) => [item.id, order])),
    };
    for (const [index, group] of groups.entries()) {
      let drawing: NetworkDrawing = {};
      let first: string | undefined;
      for (const key of ['wires', 'junctions', 'labels'] as const) {
        if (group[key].length)
          (drawing[key] as unknown[]) = group[key].map((index) => {
            const order = positions[key].get(circuit[key][index].id)!;
            const item = sheet[key]![order];
            if (first === undefined || item.id < first) first = item.id;
            return packDrawing(item, order);
          });
      }
      if (first === undefined) continue;
      drawing = retainNetworkDrawing(drawing);
      const linked = groupBoards.get(index);
      const boardId = linked?.size === 1 ? [...linked][0] : undefined;
      const net = boardId && boardGroups.get(boardId)?.size === 1 ? byId.get(boardId) : undefined;
      if (net) net.schematic = drawing;
      else networks.push({ id: `schematic:${first}`, schematic: drawing });
    }
    if (board) {
      if (!cachedNetworks)
        for (const key of ['tracks', 'arcTracks', 'vias', 'zones'] as const)
          board[key]?.forEach((item, order) => {
            if (!item.netId) return;
            const net = byId.get(item.netId)!;
            ((net.pcb![key] ??= []) as unknown[]).push(packCopper(item, order));
          });
      if (shareGeometry) {
        // Only the board prefix has a fixed order. Recompute the physical
        // joins above before reusing a complete net with its exact drawing.
        const packets = cachedNetworks ?? [];
        for (let i = 0; i < board.nets.length; i++) {
          const previous = cachedNetworks?.[i];
          const net = networks[i];
          if (previous && previous.schematic === net.schematic) networks[i] = previous;
          else {
            if (!previous) net.pcb = retainNetPacket(board.nets[i], net.pcb!);
            packets[i] = ownProjectData(net);
            networks[i] = packets[i];
          }
        }
        if (!cachedNetworks) ownedBoardNetworks.set(board, packets);
      }
    }
    if (networks.length) result.nets = networks;
    return result;
  };
  const { schematic, pcb } = document;
  let board: ObjectBoard | undefined;
  if (pcb) {
    const root = project.schematic.parts;
    const reusable = isOwnedPCB(pcb) && isOwnedProjectNode(root);
    const retained = reusable ? ownedBoardDocuments.get(pcb) : undefined;
    const cached = retained?.root === root ? retained.document : undefined;
    board = cached ?? { id: pcb.id, thickness: pcb.thickness, layers: pcb.layers };
    if (!cached) {
      const rootIds = new Set(root.map(({ id }) => id));
      const footprints: BoardFootprint[] = pcb.footprints.flatMap((footprint, order) => {
        if (footprint.symbolId && rootIds.has(footprint.symbolId)) return [];
        return [packFootprint(footprint, order, true)];
      });
      const tracks = unlinkedCopper(pcb.tracks);
      const arcTracks = unlinkedCopper(pcb.arcTracks);
      const vias = unlinkedCopper(pcb.vias);
      const zones = unlinkedCopper(pcb.zones);
      if (tracks.length) board.tracks = tracks;
      if (arcTracks.length) board.arcTracks = arcTracks;
      if (vias.length) board.vias = vias;
      if (footprints.length) board.footprints = footprints;
      if (pcb.graphics.length) board.graphics = pcb.graphics;
      if (pcb.tuningPatterns?.length) board.tuningPatterns = pcb.tuningPatterns;
      if (pcb.referenceImages?.length) board.referenceImages = pcb.referenceImages;
      if (pcb.barcodes?.length) board.barcodes = pcb.barcodes;
      if (pcb.nativeTables?.length) board.nativeTables = pcb.nativeTables;
      if (pcb.groupLocks?.length) board.groupLocks = pcb.groupLocks;
      if (zones.length) board.zones = zones;
      if (reusable) {
        board = ownProjectData(board);
        ownedBoardDocuments.set(pcb, { root, document: board });
      }
    }
  }
  const result = { ...document } as unknown as ProjectDocument;
  result.version = 1;
  result.schematic = groupSheet(schematic, project.schematic, project.pcb);
  if (board) result.pcb = board;
  else delete result.pcb;
  // Detach the complete public result once, including nested native metadata.
  return shared ? result : structuredClone(result);
}

/** References into the document, useful for Source-aware inspection and tests. */
export function schematicDocumentItems<K extends keyof NetworkDrawing>(
  schematic: ObjectSchematic,
  key: K,
): NonNullable<NetworkDrawing[K]> {
  const items: { order: number }[] = [];
  for (const net of schematic.nets ?? []) items.push(...(net.schematic?.[key] ?? []));
  return items.sort((a, b) => a.order - b.order) as NonNullable<NetworkDrawing[K]>;
}
export function projectDocumentFootprints(document: ProjectDocument): ObjectFootprint[] {
  return [
    ...(document.schematic.components ?? []).flatMap((component) => component.footprints ?? []),
    ...(document.pcb?.footprints ?? []),
  ].sort((a, b) => a.order - b.order);
}
/** Flatten just one sheet for validation without rebuilding unrelated PCB geometry. */
const ownedFlatComponents = new WeakMap<ObjectComponent, Component>();
export function ungroupProjectSchematic(
  sheet: ObjectSchematic,
  reuseOwnedComponents = false,
): Sheet {
  const { nets, components, ...rest } = sheet;
  const ids = new Set<string>();
  for (const net of nets ?? []) {
    if (ids.has(net.id)) invalid(`duplicate network identity ${net.id}.`);
    ids.add(net.id);
    if (net.pcb && !net.name) invalid('PCB networks require a name.');
    if (!net.pcb && net.name !== undefined)
      invalid('Schematic network names belong to labels or power symbols.');
  }
  const result: Sheet = {
    ...rest,
    ...(components
      ? {
          components: components.map((component) => {
            if (!reuseOwnedComponents || !isOwnedProjectNode(component))
              return unpackComponent(component);
            const cached = ownedFlatComponents.get(component);
            if (cached) return cached;
            const owned = ownProjectData(unpackComponent(component));
            ownedFlatComponents.set(component, owned);
            return owned;
          }),
        }
      : {}),
  };
  for (const key of ['wires', 'junctions', 'labels'] as const) {
    const items = schematicDocumentItems(sheet, key);
    if (items.length) (result[key] as unknown[]) = ordered<{ order: number }>(items, key);
  }
  return result;
}
/** Views into a single detached document. The checked sheet is already in
 * editor order when we reach this step from snapshot validation. */
export function ungroupProjectDocument(
  document: ProjectDocument,
  sheet = ungroupProjectSchematic(document.schematic),
): EditorDocument {
  const { version: _version, schematic, pcb, ...rest } = document;
  const boardNets = (schematic.nets ?? []).filter((net) => net.pcb);
  if (!pcb && (boardNets.length || projectDocumentFootprints(document).length))
    invalid('Component footprints and PCB networks require a project board.');
  let board: PCB | undefined;
  if (pcb) {
    const footprints: Ordered<Footprint>[] = (schematic.components ?? []).flatMap((component) =>
      (component.footprints ?? []).map((footprint) => unpackFootprint(footprint, component.id)),
    );
    const rootSymbols = new Set((schematic.components ?? []).map(({ id }) => id));
    for (const { symbolId, ...footprint } of pcb.footprints ?? []) {
      if (symbolId && rootSymbols.has(symbolId))
        invalid('Root footprints belong to their schematic component.');
      footprints.push(unpackFootprint(footprint, symbolId ?? null));
    }
    const nets = ordered(
      boardNets.map((net) => ({ id: net.id, name: net.name!, order: net.pcb!.order })),
      'PCB network',
    );
    board = {
      id: pcb.id,
      thickness: pcb.thickness,
      layers: pcb.layers,
      nets,
      footprints: ordered(footprints, 'footprint'),
      graphics: pcb.graphics ?? [],
      ...(pcb.tuningPatterns?.length ? { tuningPatterns: pcb.tuningPatterns } : {}),
      ...(pcb.referenceImages?.length ? { referenceImages: pcb.referenceImages } : {}),
      ...(pcb.barcodes?.length ? { barcodes: pcb.barcodes } : {}),
      ...(pcb.nativeTables?.length ? { nativeTables: pcb.nativeTables } : {}),
      ...(pcb.groupLocks?.length ? { groupLocks: pcb.groupLocks } : {}),
      tracks: [],
      vias: [],
      zones: [],
    };
    for (const key of ['tracks', 'arcTracks', 'vias', 'zones'] as const) {
      const items: (
        | Ordered<PCB['tracks'][number]>
        | Ordered<NonNullable<PCB['arcTracks']>[number]>
        | Ordered<PCB['vias'][number]>
        | Ordered<BoardZone>
      )[] = [];
      for (const net of boardNets)
        for (const item of net.pcb![key] ?? []) items.push({ ...item, netId: net.id });
      if (key === 'zones') {
        for (const zone of pcb.zones ?? []) items.push({ ...zone, netId: null });
      } else {
        for (const item of pcb[key] ?? []) items.push({ ...item, netId: '' });
      }
      if (key !== 'arcTracks' || items.length)
        (board[key] as unknown[]) = ordered(items, `PCB ${key}`);
    }
  }
  return {
    ...rest,
    version: 1,
    schematic: sheet,
    ...(board ? { pcb: board } : {}),
  };
}
