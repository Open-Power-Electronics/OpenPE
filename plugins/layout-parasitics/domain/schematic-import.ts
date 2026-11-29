import { createPart, pinPositions, snap, uid, type Part, type Point } from '../../../lib/circuit';
import type { PCB } from '../../../lib/pcb';
import {
  appendSchematic,
  projectSchematics,
  replaceSchematic,
  type Project,
} from '../../../lib/project';
import { prepareSchematicSection } from '../../../lib/schematic-section';
import { measureLayoutParasitics, type ParasiticsMeasurementInput } from './measurement';
import { extractLayoutParasiticsNetwork, type ParasiticsNetworkInput } from './network';

export const PARASITICS_SCHEMATIC_BRANCH_LIMIT = 1000; // Two symbols per branch, 2,000 symbols per sheet.

export type ParasiticsSchematicImportInput = { boardId: string } & (
  ParasiticsNetworkInput | ParasiticsMeasurementInput
);

function importTitle(project: Project, netName: string, frequencyHz: number, terminal: boolean) {
  const label =
    netName
      .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, ' ')
      .trim()
      .slice(0, 64) || 'Net';
  const frequencyLabel = frequencyHz > 0 ? ` · ${frequencyHz} Hz` : '';
  const terminalLabel = terminal ? ' · Terminal' : '';
  const title = `Copper R-L · ${label}${terminalLabel}${frequencyLabel}`;
  const existing = new Set(projectSchematics(project).map((sheet) => sheet.title.toLowerCase()));
  let name = title;
  for (let suffix = 2; existing.has(name.toLowerCase()); suffix++) name = `${title} ${suffix}`;
  return name;
}

function partValue(value: number, unit: 'Ω' | 'H') {
  if (!Number.isFinite(value) || value <= 0)
    throw new Error('A copper branch has an invalid electrical value.');
  return `${value}${unit}`;
}

function placePart(template: Part, reference: string, value: string, x: number, y: number): Part {
  return {
    ...template,
    id: uid(),
    ref: reference,
    value,
    x: snap(x),
    y: snap(y),
    rotation: 90,
    ...(template.fields ? { fields: { ...template.fields } } : {}),
  };
}

const shortLabel = (sample: string) =>
  sample.replace(/[^A-Za-z0-9.-]+/g, '_').slice(0, 12) || 'pad';

function netImport(board: PCB, schematic: Project['schematic'], input: ParasiticsNetworkInput) {
  const network = extractLayoutParasiticsNetwork(board, schematic, input);
  if (network.branches.length > PARASITICS_SCHEMATIC_BRANCH_LIMIT)
    throw new Error(
      `Schematic import supports up to ${PARASITICS_SCHEMATIC_BRANCH_LIMIT} R/L branches per sheet.`,
    );
  return {
    netName: network.netName,
    frequencyHz: network.frequencyHz,
    branches: network.branches,
    labels: new Map(
      network.nodes.map(({ id, pad }) => [
        id,
        pad ? `${id}_${shortLabel(pad.reference)}_${shortLabel(pad.number)}` : id,
      ]),
    ),
    portCount: network.islands.reduce((count, { ports }) => count + ports.length, 0),
  };
}

function terminalLabel(board: PCB, schematic: Project['schematic'], id: string) {
  const via = board.vias.find((item) => item.id === id);
  if (via) return `Via_${via.x}_${via.y}`;
  for (const footprint of board.footprints) {
    const pad = footprint.pads.find((item) => item.id === id);
    if (!pad) continue;
    const reference =
      schematic.parts.find(({ id }) => id === footprint.symbolId)?.ref ??
      footprint.reference ??
      footprint.libraryId;
    return `${shortLabel(reference)}.${shortLabel(pad.number)}`;
  }
  throw new Error('The selected terminal no longer exists on the PCB.');
}

function terminalImport(
  board: PCB,
  schematic: Project['schematic'],
  input: ParasiticsMeasurementInput,
) {
  const { startId, endId } = input;
  const { netName, frequencyHz, shortestResistanceOhm, routeSelfInductanceNh } =
    measureLayoutParasitics(board, input);
  let startLabel = terminalLabel(board, schematic, startId);
  let endLabel = terminalLabel(board, schematic, endId);
  if (startLabel.toUpperCase() === endLabel.toUpperCase()) {
    startLabel += '_1';
    endLabel += '_2';
  }
  return {
    netName,
    frequencyHz,
    branches: [
      {
        from: startId,
        to: endId,
        resistanceOhm: shortestResistanceOhm,
        inductanceNh: routeSelfInductanceNh,
      },
    ],
    labels: new Map([
      [startId, startLabel],
      [endId, endLabel],
    ]),
    portCount: 2,
  };
}

/** Materialize the current PCB query as native editable topology on an independent sheet. */
export function prepareParasiticsSchematicImport(
  project: Project,
  { boardId, ...input }: ParasiticsSchematicImportInput,
) {
  if (project.pcb?.id !== boardId) throw new Error('This PCB layout is no longer in the project.');
  const terminal = !('netId' in input);
  const {
    netName,
    frequencyHz,
    branches: modelBranches,
    labels,
    portCount,
  } = terminal
    ? terminalImport(project.pcb, project.schematic, input)
    : netImport(project.pcb, project.schematic, input);
  const appended = appendSchematic(project);
  const sheet = appended.schematic;
  sheet.title = importTitle(project, netName, frequencyHz, terminal);

  const used = new Set(
    projectSchematics(project).flatMap(({ parts }) => parts.map(({ ref }) => ref.toUpperCase())),
  );
  const resistor = createPart(sheet, 'R', 0, 0);
  const inductor = createPart(sheet, 'L', 0, 0);
  const connect = (a: Point, b: Point) => {
    sheet.wires.push({ id: uid(), a, b });
  };
  const branches = modelBranches.map((branch) => ({
    ...branch,
    resistorValue: partValue(branch.resistanceOhm, 'Ω'),
    inductorValue: partValue(branch.inductanceNh * 1e-9, 'H'),
  }));
  // Reserve one 1.27 mm grid step per character of the horizontal native
  // annotations. Exact decimal Values stay legible without rounded readbacks.
  const valueWidth =
    Math.max(
      ...branches.flatMap(({ resistorValue, inductorValue }) => [
        resistorValue.length,
        inductorValue.length,
      ]),
    ) * 1.27;
  const labelWidth = Math.max(...[...labels.values()].map(({ length }) => length)) * 1.27;
  const resistorOffset = snap(Math.max(17.78, labelWidth + valueWidth / 2 + 2.54));
  const inductorOffset = snap(resistorOffset + Math.max(12.7, valueWidth + 2.54));
  const endOffset = snap(Math.max(8.89, valueWidth / 2 + 2.54));
  const columnWidth = snap(inductorOffset + endOffset + labelWidth + 2.54);
  const columns = Math.ceil(Math.sqrt(branches.length / 2));
  let reference = 1;
  for (const [index, branch] of branches.entries()) {
    while (used.has(`R${reference}`) || used.has(`L${reference}`)) reference++;
    const x = (index % columns) * columnWidth + 6.35;
    const y = Math.floor(index / columns) * 12.7 + 10.16;
    const r = placePart(resistor, `R${reference}`, branch.resistorValue, x + resistorOffset, y);
    const l = placePart(inductor, `L${reference}`, branch.inductorValue, x + inductorOffset, y);
    reference++;
    sheet.parts.push(r, l);
    const [rIn, rOut] = pinPositions(r, sheet.libraries[r.libId]).sort((a, b) => a.x - b.x);
    const [lIn, lOut] = pinPositions(l, sheet.libraries[l.libId]).sort((a, b) => a.x - b.x);
    const start = { x: snap(x), y: rIn.y };
    const finish = { x: snap(l.x + endOffset), y: lOut.y };
    connect(start, rIn);
    connect(rOut, lIn);
    connect(lOut, finish);
    sheet.labels.push(
      { id: uid(), ...start, text: labels.get(branch.from)! },
      { id: uid(), ...finish, text: labels.get(branch.to)! },
    );
  }

  const schematic = prepareSchematicSection(
    sheet,
    sheet.parts.map(({ id }) => id),
    'simulation',
  );
  return {
    project: replaceSchematic(appended.project, schematic),
    schematicId: schematic.id,
    schematicTitle: schematic.title,
    branchCount: branches.length,
    portCount,
    frequencyHz,
  };
}
