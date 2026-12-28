import { projectSchematicPages } from '../kicad/project';
import { assertImportedPCBCopperUnchanged, type PCB } from '../pcb/board';
import { assertPCBLockedEdits } from '../pcb/lock';
import { padHasElectricalPin } from '../pcb/pad-role';
import { replaceSchematic, type Project } from './model';
import { pcbPinKey } from '../schematic/connectivity';
import { removeSelection } from '../schematic/edit';
import { schematicNetIndex } from '../schematic/net-highlight';

export type NetTarget = { side: 'schematic' | 'pcb'; name: string };
type Net = { id: string; name: string };

function unique<T>(values: T[]): T | undefined {
  if (values.length > 1)
    throw new Error(
      'This net has multiple matches. Resolve the schematic and PCB connections first.',
    );
  return values[0];
}

/** Match both directions. A name cannot override a split, a merge or conflicting pin evidence. */
function resolveNet(project: Project, target: NetTarget) {
  const pages = projectSchematicPages(project);
  const index = schematicNetIndex(pages);
  const board = project.pcb;
  const schematicPins = new Map<string, Set<string>>();
  const toPCB = new Map<string, Set<string>>();
  const toSheet = new Map<string, Set<string>>();
  const add = (map: Map<string, Set<string>>, key: string, value: string) => {
    const values = map.get(key) ?? new Set<string>();
    values.add(value);
    map.set(key, values);
  };
  const references = new Map(
    pages.flatMap(({ circuit }) => circuit.parts.map(({ id, ref }) => [id, ref] as const)),
  );
  const pins = index.pinNets();
  for (const { id, key } of pins) add(schematicPins, key, id);
  const ambiguous = new Set<string>();
  for (const footprint of board?.footprints ?? []) {
    const ref = footprint.symbolId && references.get(footprint.symbolId);
    if (!ref) continue;
    for (const pad of footprint.pads) {
      if (!pad.netId || !padHasElectricalPin(pad)) continue;
      if (index.conflicting.has(ref.toUpperCase())) ambiguous.add(pad.netId);
      for (const id of schematicPins.get(pcbPinKey(ref, pad.number)) ?? []) {
        add(toPCB, id, pad.netId);
        add(toSheet, pad.netId, id);
      }
    }
  }
  const boardNets = board?.nets ?? [];
  // Generated "Wire N" display names have no electrical meaning on the board.
  const matchBoard = (net: Net) =>
    unique(
      boardNets.filter(
        ({ name, id }) =>
          toPCB.get(net.id)?.has(id) || (name === net.name && !index.unnamed.has(net.id)),
      ),
    );
  const matchSheet = (net: Net) =>
    unique(
      index.nets.filter(
        ({ name, id }) =>
          toSheet.get(net.id)?.has(id) || (name === net.name && !index.unnamed.has(id)),
      ),
    );
  const fromPCB = target.side === 'pcb';
  const source = unique(
    (fromPCB ? boardNets : index.nets).filter((net) => net.name === target.name),
  );
  if (!source) throw new Error('This net is no longer in the project.');
  const schematic = fromPCB ? matchSheet(source) : source;
  const pcb = fromPCB ? source : matchBoard(source);
  if (
    schematic &&
    pcb &&
    (matchBoard(schematic)?.id !== pcb.id || matchSheet(pcb)?.id !== schematic.id)
  )
    throw new Error('The schematic and PCB net assignments disagree.');
  const selectedPins = pins.filter(({ id }) => id === schematic?.id);
  if (
    (pcb && ambiguous.has(pcb.id)) ||
    (board &&
      selectedPins.some(({ partId }) =>
        index.conflicting.has(references.get(partId)!.toUpperCase()),
      ))
  )
    throw new Error('Resolve duplicate component references before deleting this net.');
  return { pages, index, schematic, pcb, selectedPins };
}

function removeBoardNet(board: PCB, id: string) {
  if (
    board.arcTracks?.some((arc) => arc.netId === id) ||
    board.graphics.some((graphic) => graphic.netId === id) ||
    board.footprints.some(
      (f) => f.zones?.some((z) => z.netId === id) || f.graphics.some((g) => g.netId === id),
    )
  )
    throw new Error('This net includes fixed native copper. Edit it in Source.');
  let pads = 0;
  const next: PCB = {
    ...board,
    nets: board.nets.filter((net) => net.id !== id),
    tracks: board.tracks.filter((track) => track.netId !== id),
    vias: board.vias.filter((via) => via.netId !== id),
    zones: board.zones.filter((zone) => zone.netId !== id),
    footprints: board.footprints.map((footprint) => {
      if (!footprint.pads.some((pad) => pad.netId === id)) return footprint;
      return {
        ...footprint,
        pads: footprint.pads.map((pad) => {
          if (pad.netId !== id) return pad;
          pads++;
          return { ...pad, netId: null };
        }),
      };
    }),
  };
  try {
    assertPCBLockedEdits(board, next);
  } catch (reason) {
    throw new Error('This net contains locked PCB objects. ' + (reason as Error).message);
  }
  assertImportedPCBCopperUnchanged(board, next);
  return { next, pads };
}

export function prepareNetDeletion(project: Project, target: NetTarget) {
  const { pages, index, schematic, pcb, selectedPins } = resolveNet(project, target);
  const selection = schematic && index.whole(schematic.id);
  let next = project;
  const powerLabels = schematic ? index.powerLabels(schematic.id) : new Set<string>();
  if (project.pcb?.footprints.some((f) => f.symbolId && powerLabels.has(f.symbolId)))
    throw new Error(
      'A power label is linked to a footprint. Check the symbol before deleting this net.',
    );
  let wires = 0,
    labels = 0,
    junctions = 0,
    sheets = 0;
  if (selection) {
    for (const { circuit } of pages) {
      const lines = circuit.wires.filter(({ id }) => selection.wires.has(id));
      const names = circuit.labels.filter(({ id }) => selection.markers.has(id));
      const dots = circuit.junctions.filter(({ id }) => selection.markers.has(id));
      const markers = circuit.parts.filter(({ id }) => powerLabels.has(id));
      const ids = [...lines, ...names, ...dots, ...markers].map(({ id }) => id);
      if (!ids.length) continue;
      const edited = removeSelection(circuit, ids);
      if (
        edited.wires.length !== circuit.wires.length - lines.length ||
        edited.labels.length !== circuit.labels.length - names.length ||
        edited.junctions.length !== circuit.junctions.length - dots.length
      )
        throw new Error('Deleting this net would affect another connection.');
      next = replaceSchematic(next, edited);
      wires += lines.length;
      labels += names.length;
      junctions += dots.length;
      sheets++;
    }
  }
  const board = project.pcb;
  if (selectedPins.length) {
    const keys = new Set(selectedPins.map(({ key }) => key));
    const after = next === project ? index : schematicNetIndex(projectSchematicPages(next));
    if (after.pinNets().some(({ key }) => keys.has(key)))
      throw new Error(
        'Pins are still connected by direct contact or an implicit label. Separate them first.',
      );
  }
  let pads = 0,
    tracks = 0,
    vias = 0,
    zones = 0;
  if (board && pcb) {
    const result = removeBoardNet(board, pcb.id);
    next = { ...next, pcb: result.next };
    pads = result.pads;
    tracks = board.tracks.length - result.next.tracks.length;
    vias = board.vias.length - result.next.vias.length;
    zones = board.zones.length - result.next.zones.length;
  }
  if (next === project)
    throw new Error('This net has no editable wires, labels or PCB connections to delete.');
  return {
    project: next,
    summary: {
      schematic: schematic?.name,
      pcb: pcb?.name,
      sheets,
      wires,
      labels,
      powerLabels: powerLabels.size,
      junctions,
      tracks,
      vias,
      zones,
      pads,
    },
  };
}

export type NetDeletionSummary = ReturnType<typeof prepareNetDeletion>['summary'];
