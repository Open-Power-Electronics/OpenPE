import {
  createPart,
  emptyCircuit,
  fmt,
  pinPositions,
  snap,
  uid,
  type Circuit,
  type Part,
  type Point,
} from '../../../lib/circuit';
import { symbolAnnotation, unitGraphics } from '../../../lib/library';
import type { PCB } from '../../../lib/pcb';
import { findSchematic, replaceSchematic, type Project } from '../../../lib/project';
import {
  prepareSchematicSheet,
  projectSchematicPages,
  projectSchematicSymbols,
  schematicSheetDimensions,
} from '../../../lib/kicad-project';
import { maxSchematicPages, type SheetPage } from '../../../lib/schematic-hierarchy';
import { prepareSchematicSection } from '../../../lib/schematic-section';
import { child, children, val } from '../../../lib/sexpr';
import { symbolBodyBounds } from '../../../lib/symbol-bounds';
import { type CopperConnectionBranch, reduceCopperNetwork } from './connection-simplification';
import { measureLayoutParasitics, type ParasiticsMeasurementInput } from './measurement';
import { extractLayoutParasiticsNetwork, type ParasiticsNetworkInput } from './network';
import { parasiticBlockInset, parasiticBlockOrigin } from './schematic-placement';
import { findCopperTerminal } from './terminal-labels';

const PARASITICS_SCHEMATIC_BRANCH_LIMIT = 1000; // Two symbols per branch, 2,000 symbols total.

export function parasiticsSchematicBranchCapacity(pages: readonly SheetPage[]) {
  if (pages.length >= maxSchematicPages) return 0;
  const partCount = pages.reduce((count, { circuit }) => count + circuit.parts.length, 0);
  const wireCount = pages.reduce((count, { circuit }) => count + circuit.wires.length, 0);
  return Math.max(
    0,
    Math.min(
      PARASITICS_SCHEMATIC_BRANCH_LIMIT,
      Math.floor((2000 - partCount) / 2),
      Math.floor((10000 - wireCount) / 3),
    ),
  );
}

export type ParasiticsSchematicImportInput = { boardId: string; parentSchematicId?: string } & (
  ParasiticsNetworkInput | ParasiticsMeasurementInput
);

const frequencyTitleUnits = [
  [1e9, 'GHz'],
  [1e6, 'MHz'],
  [1e3, 'kHz'],
] as const;

function importTitle(netName: string, frequencyHz: number, qualifier: string) {
  const label =
    netName
      .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, ' ')
      .trim()
      .slice(0, 64) || 'Net';
  const [scale, unit] = frequencyTitleUnits.find(([scale]) => frequencyHz % scale === 0) ?? [1, 'Hz'];
  const frequencyLabel = frequencyHz > 0 ? ` · ${frequencyHz / scale} ${unit}` : '';
  return `Inherited R/L · ${label}${qualifier}${frequencyLabel}`;
}

const engineeringPrefixes = ['f', 'p', 'n', 'µ', 'm', '', 'k', 'M', 'G'];

function partValue(value: number, unit: 'Ω' | 'H') {
  if (!Number.isFinite(value) || value <= 0)
    throw new Error('A copper branch has an invalid electrical value.');
  const rounded = value.toExponential(1);
  const [coefficient, power] = rounded.split('e');
  const exponent = Number(power);
  const group = Math.floor(exponent / 3);
  const prefix = engineeringPrefixes[group + 5];
  if (prefix === undefined) return `${rounded} ${unit}`;
  const shift = exponent - group * 3;
  const digits = (Number(coefficient) * 10 ** shift).toFixed(Math.max(0, 1 - shift));
  return `${digits} ${prefix}${unit}`;
}

const grid = snap(1);
const roundUpToGrid = (size: number) => snap(Math.ceil((size - 1e-8) / grid) * grid);
// Account for the different font sizes of endpoint labels and symbol annotations.
const endpointCharacterWidth = 1;
const schematicCharacterWidth = 1.14;

function placePart(template: Part, reference: string, value: string, x: number, y: number): Part {
  return {
    ...template,
    id: uid(),
    ref: reference,
    value,
    x: snap(x),
    y: snap(y),
    fields: { ...template.fields },
  };
}

const shortLabel = (sample: string) =>
  sample.replace(/[^A-Za-z0-9.-]+/g, '_').slice(0, 12) || 'pad';

function distinctPortLabels(ports: ReadonlyMap<string, string>) {
  const reserved = new Set(Array.from(ports.values(), (label) => label.toUpperCase()));
  const issued = new Set<string>();
  const labels = new Map<string, string>();
  for (const [id, base] of ports) {
    const key = base.toUpperCase();
    let label = base;
    if (issued.has(key)) {
      let index = 2;
      while (reserved.has(`${key}_${index}`)) index++;
      label = `${base}_${index}`;
      reserved.add(label.toUpperCase());
    }
    labels.set(id, label);
    issued.add(key);
  }
  return labels;
}

type ImportModel = {
  netName: string;
  frequencyHz: number;
  branches: Pick<CopperConnectionBranch, 'from' | 'to' | 'resistanceOhm' | 'inductanceNh'>[];
  labels: Map<string, string>;
  portCount: number;
  approximated: boolean;
};

function netImport(board: PCB, schematic: Circuit, input: ParasiticsNetworkInput): ImportModel {
  const network = extractLayoutParasiticsNetwork(board, schematic, input);
  const reduced = reduceCopperNetwork(network);
  const branches = reduced.branches;
  const endpoints = new Set(branches.flatMap(({ from, to }) => [from, to]));
  const labels = new Map(
    network.nodes.flatMap(({ id, pad }) =>
      pad && endpoints.has(id)
        ? [[id, `${shortLabel(pad.reference)}.${shortLabel(pad.number)}`]]
        : [],
    ),
  );
  for (const [id, { name }] of reduced.junctions) labels.set(id, name);
  return {
    netName: network.netName,
    frequencyHz: network.frequencyHz,
    branches,
    labels,
    portCount: reduced.ports.filter((port) => endpoints.has(port)).length,
    approximated: reduced.approximatedIslands.size > 0,
  };
}

function terminalLabel(board: PCB, schematic: Project['schematic'], id: string) {
  const terminal = findCopperTerminal(board, schematic, id);
  if (!terminal) throw new Error('The selected terminal no longer exists on the PCB.');
  return terminal.kind === 'via'
    ? `Via_${terminal.x}_${terminal.y}`
    : `${shortLabel(terminal.reference)}.${shortLabel(terminal.number)}`;
}

function terminalImport(
  board: PCB,
  schematic: Circuit,
  input: ParasiticsMeasurementInput,
): ImportModel {
  const { startId, endId } = input;
  const { netName, frequencyHz, shortestResistanceOhm, routeSelfInductanceNh } =
    measureLayoutParasitics(board, input);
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
      [startId, terminalLabel(board, schematic, startId)],
      [endId, terminalLabel(board, schematic, endId)],
    ]),
    portCount: 2,
    approximated: false,
  };
}

function importPart(schematic: Circuit, kind: 'R' | 'L', valueLength: number) {
  const part = createPart(schematic, kind, 0, 0);
  const library = schematic.libraries[part.libId];
  const definitions = unitGraphics(library, 1).flatMap((body) => children(body, 'pin'));
  const numberSet = new Set(definitions.map((pin) => val(child(pin, 'number'))));
  const template: Part = {
    ...part,
    rotation: 90,
    excludeFromSimulation: true,
    fields: { ...part.fields, Footprint: '' },
  };
  const [left, right] = pinPositions(template, library).sort((a, b) => a.x - b.x);
  if (
    definitions.length !== 2 ||
    !numberSet.has('1') ||
    !numberSet.has('2') ||
    definitions.some((pin) => val(pin) !== 'passive') ||
    left.y !== 0 ||
    right.y !== 0 ||
    !(left.x < 0 && right.x > 0)
  )
    throw new Error(`${part.libId} must have two opposite passive pins to import copper R/L.`);
  // The horizontal pose maps the library's local (x, y) to (y, -x).
  const body = symbolBodyBounds(library);
  const bounds = {
    left: Math.max(-left.x, body ? -body.y : 0),
    right: Math.max(right.x, body ? body.y + body.height : 0),
    above: body ? body.x + body.width : 0,
    below: body ? -body.x : 0,
  };
  for (const [field, length] of [
    ['Reference', 5], // The symbol limit keeps new R/L references to four digits.
    ['Value', valueLength],
  ] as const) {
    const at = symbolAnnotation(template, library, field);
    if (!at) continue;
    const width = length * schematicCharacterWidth;
    const before = at.anchor === 'start' ? 0 : at.anchor === 'end' ? width : width / 2;
    bounds.left = Math.max(bounds.left, before - at.x);
    bounds.right = Math.max(bounds.right, at.x + width - before);
    bounds.above = Math.max(bounds.above, 1.5 - at.y);
    bounds.below = Math.max(bounds.below, at.y + 0.5);
  }
  return { template, bounds, leftPin: left.x, rightPin: right.x };
}

/** Create an independent child sheet with the reduced current PCB network. */
export function prepareParasiticsSchematicImport(
  project: Project,
  { boardId, parentSchematicId = project.schematic.id, ...input }: ParasiticsSchematicImportInput,
) {
  if (project.pcb?.id !== boardId) throw new Error('This PCB layout is no longer in the project.');
  const pages = projectSchematicPages(project);
  const parent = pages.find(({ circuit }) => circuit.id === parentSchematicId)?.circuit;
  if (!parent) throw new Error('Choose a current parent schematic.');
  if (pages.length >= maxSchematicPages)
    throw new Error('The project already has the maximum number of schematic sheets.');
  const symbols = projectSchematicSymbols(project);
  const terminal = !('netId' in input);
  const {
    netName,
    frequencyHz,
    branches: modelBranches,
    labels: portNames,
    portCount,
    approximated,
  } = terminal
    ? terminalImport(project.pcb, symbols, input)
    : netImport(project.pcb, symbols, input);
  if (!modelBranches.length)
    throw new Error('There are no copper branches between connected pads.');
  const limit = parasiticsSchematicBranchCapacity(pages);
  if (modelBranches.length > limit)
    throw new Error(`The schematic has room for up to ${limit} more copper R/L branches.`);
  const qualifier = terminal ? ' · Terminal' : approximated ? ' · Equiv.' : '';
  const title = importTitle(netName, frequencyHz, qualifier);
  const siblings = new Set(
    pages.filter(({ parentId }) => parentId === parent.id).map(({ name }) => name),
  );
  let blockTitle = title;
  for (let index = 2; siblings.has(blockTitle); index++) blockTitle = `${title} (${index})`;
  const sheet = emptyCircuit();
  const used = new Set(symbols.parts.map(({ ref }) => ref.toUpperCase()));
  const labels = distinctPortLabels(portNames);
  const imported: string[] = [];
  const connect = (a: Point, b: Point) => {
    sheet.wires.push({ id: uid(), a, b });
  };
  const branches = modelBranches.map((branch) => ({
    ...branch,
    resistorValue: partValue(branch.resistanceOhm, 'Ω'),
    inductorValue: partValue(branch.inductanceNh * 1e-9, 'H'),
  }));
  const resistor = importPart(sheet, 'R', Math.max(...branches.map((b) => b.resistorValue.length)));
  const inductor = importPart(sheet, 'L', Math.max(...branches.map((b) => b.inductorValue.length)));
  const labelWidth = (end: 'from' | 'to') =>
    Math.max(...branches.map((branch) => labels.get(branch[end])!.length)) * endpointCharacterWidth;
  // Both leads clear the larger symbol or annotation overhang beyond the outer pins.
  const terminalLead = roundUpToGrid(
    Math.max(resistor.bounds.left + resistor.leftPin, inductor.bounds.right - inductor.rightPin) +
      grid,
  );
  const resistorOffset = roundUpToGrid(labelWidth('from') - resistor.leftPin + terminalLead);
  const inductorOffset =
    resistorOffset + roundUpToGrid(resistor.bounds.right + inductor.bounds.left + grid);
  const branchWidth = inductorOffset + inductor.rightPin + terminalLead + labelWidth('to');
  const columnWidth = roundUpToGrid(branchWidth + 2 * grid);
  const above = Math.max(3, resistor.bounds.above, inductor.bounds.above);
  const below = Math.max(0.5, resistor.bounds.below, inductor.bounds.below);
  const rowHeight = roundUpToGrid(above + below + grid);
  const columns = Math.max(
    1,
    Math.round(Math.sqrt((branches.length * rowHeight * 1.6) / columnWidth)),
  );
  const rows = Math.ceil(branches.length / columns);
  const firstRow = roundUpToGrid(above + parasiticBlockInset);
  const width = roundUpToGrid((columns - 1) * columnWidth + branchWidth + 2 * parasiticBlockInset);
  const height = roundUpToGrid(firstRow + (rows - 1) * rowHeight + below + parasiticBlockInset);
  let reference = 1;
  for (const [index, branch] of branches.entries()) {
    while (used.has(`R${reference}`) || used.has(`L${reference}`)) reference++;
    const x = (index % columns) * columnWidth + parasiticBlockInset;
    const y = Math.floor(index / columns) * rowHeight + firstRow;
    const r = placePart(
      resistor.template,
      `R${reference}`,
      branch.resistorValue,
      x + resistorOffset,
      y,
    );
    const l = placePart(
      inductor.template,
      `L${reference}`,
      branch.inductorValue,
      x + inductorOffset,
      y,
    );
    reference++;
    sheet.parts.push(r, l);
    imported.push(r.id, l.id);
    const [rIn, rOut] = pinPositions(r, sheet.libraries[r.libId]).sort((a, b) => a.x - b.x);
    const [lIn, lOut] = pinPositions(l, sheet.libraries[l.libId]).sort((a, b) => a.x - b.x);
    const start = { x: Number(fmt(rIn.x - terminalLead)), y: rIn.y };
    const finish = { x: Number(fmt(lOut.x + terminalLead)), y: lOut.y };
    connect(start, rIn);
    connect(rOut, lIn);
    connect(lOut, finish);
    sheet.labels.push(
      { id: uid(), ...start, text: labels.get(branch.from)!, rotation: 180 },
      { id: uid(), ...finish, text: labels.get(branch.to)! },
    );
  }

  const filenames = new Set(
    project.nativeFiles?.files.map(({ name }) => name.split('/').at(-1)!.toLowerCase()),
  );
  const rootName = project.name?.toLowerCase() ?? '';
  let fileName = 'copper-rl.kicad_sch';
  for (let index = 2; filenames.has(fileName) || fileName === rootName + '.kicad_sch'; index++)
    fileName = 'copper-rl-' + index + '.kicad_sch';
  const created = prepareSchematicSheet(project, {
    schematicId: parent.id,
    name: blockTitle,
    fileName,
    position: parasiticBlockOrigin(parent, schematicSheetDimensions(blockTitle, [])),
    pins: [],
  });
  const child = findSchematic(created.project, created.schematicId)!;
  const schematic = prepareSchematicSection(
    { ...sheet, id: child.id, title: child.title, original: child.original },
    imported,
    'simulation',
  );
  return {
    project: replaceSchematic(created.project, schematic),
    schematicId: child.id,
    blockId: created.blockId,
    blockTitle,
    bounds: { x: 0, y: 0, width, height },
    branchCount: branches.length,
    portCount,
    frequencyHz,
  };
}
