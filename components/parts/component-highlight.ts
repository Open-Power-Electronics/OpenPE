import type { GeometryBounds } from '@/lib/point-bounds';
import { findSchematic, type Project } from '@/lib/project/model';
import { projectSchematicPages } from '@/lib/kicad/project';
import { schematicBranch, schematicSheetBlocks } from '@/lib/schematic/hierarchy';
import { createEmptyPCB, pcbBounds } from '@/lib/pcb/layout';
import type { PCB } from '@/lib/pcb/board';
import type { Point } from '@/lib/circuit';

export type ComponentMode = 'canvas' | 'layout' | '3d';
export type ComponentHighlightOrigin =
  { view: 'canvas'; sheetId: string; id: string } | { view: 'layout' | '3d'; id: string };
export type ModelComponentFocus = { request: number; board: PCB } & (
  | { footprintId: string; footprintIds?: string[] }
  | { solidId: string; report: (text?: string) => void }
);
type ComponentHighlightTarget =
  | { view: 'canvas'; sheetId: string; partId: string; location: Point }
  | { view: 'layout' | '3d'; board: PCB; footprintId: string; footprintIds?: string[]; bounds?: GeometryBounds; location: Point };

/** Resolve only the native symbol association; references and captions are not links. */
export function resolveComponentHighlight(
  project: Project,
  origin: ComponentHighlightOrigin,
  view: ComponentMode,
): ComponentHighlightTarget {
  if (origin.view === view) throw new Error('The component is already in this mode.');
  let footprint: PCB['footprints'][number] | undefined;
  if (origin.view === 'canvas') {
    const sheet = findSchematic(project, origin.sheetId);
    const part = sheet?.parts.find((part) => part.id === origin.id);
    if (sheet && !part && view !== 'canvas' && schematicSheetBlocks(sheet).some(({ id }) => id === origin.id)) {
      const pages = projectSchematicPages(project);
      const branch = schematicBranch(pages, sheet.id, new Set([origin.id]));
      const symbols = new Set(pages.flatMap(({ circuit }) => branch.has(circuit.id) ? circuit.parts.map(({ id }) => id) : []));
      const board = project.pcb;
      const footprints = board?.footprints.filter(({ symbolId }) => symbolId && symbols.has(symbolId)) ?? [];
      if (!board || !footprints.length) throw new Error('The subsheet has no linked PCB footprints.');
      const bounds = pcbBounds({ ...createEmptyPCB(), footprints });
      return {
        view, board, footprintId: footprints[0].id,
        footprintIds: footprints.map(({ id }) => id), bounds,
        location: { x: (bounds.minX + bounds.maxX) / 2, y: (bounds.minY + bounds.maxY) / 2 },
      };
    }
    if (!sheet || !part) throw new Error('The selected component is no longer available.');
    const linked = project.pcb?.footprints.filter((item) => item.symbolId === part.id) ?? [];
    if (linked.length > 1) throw new Error('The component has more than one linked footprint.');
    footprint = linked[0];
    if (!footprint) throw new Error('The component has no linked PCB footprint.');
  } else {
    footprint = project.pcb?.footprints.find((item) => item.id === origin.id);
    if (!footprint) throw new Error('The selected footprint is no longer available.');
  }
  if (view === 'canvas') {
    for (const { circuit } of projectSchematicPages(project)) {
      const part = circuit.parts.find((part) => part.id === footprint.symbolId);
      if (part)
        return { view, sheetId: circuit.id, partId: part.id, location: { x: part.x, y: part.y } };
    }
    throw new Error('The footprint has no linked schematic component.');
  }
  return {
    view,
    board: project.pcb!,
    footprintId: footprint.id,
    location: { x: footprint.x, y: footprint.y },
  };
}
