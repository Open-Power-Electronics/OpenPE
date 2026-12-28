import { uid, type Point } from './circuit';
import type { BoardLine, Footprint, FootprintModel, Pad, PCB } from './pcb/board';
import { assertPCBLockedEdits } from './pcb/lock';
import { padCopperLayers } from './pcb/connectivity';
import { padApertureLayers, padHasElectricalPin } from './pcb/pad-role';
import {
  insidePolygon,
  pointSegmentDistance,
  segmentDistance,
  trackTouchesPolygon,
} from './pcb/collision';
import { padPolygon } from './pcb/polygons';
import { validateCustomPad } from './pcb/custom-pad';
import { runPCBDesignRules } from './pcb/checks/drc';
import { flipPCBFootprint, footprintPoint, padDrillLine, readLibraryFootprint } from './pcb/layout';
import { validateComponentStepBodies, type ComponentStepBody } from './assembly/component-step';
import { padDrillClearance } from './pcb/drill';
import { pcbArc, pcbArcBoundsPoints, validatePCBPadTrapezoid } from './pcb/geometry';
import { pcbViaCopperLayers } from './pcb/native-via';

export type FootprintDrawing = {
  pads: (Omit<
    Pad,
    | 'id'
    | 'netId'
    | 'locked'
    | 'unconnected'
    | 'heatsink'
    | 'teardrops'
    | 'nativeCustomPad'
    | 'nativeConnect'
    | 'nativeRoundDrillY'
    | 'fabricationProperty'
    | 'keepEndLayers'
    | 'zoneLayerConnections'
    | 'postMachining'
    | 'dieLength'
    | 'dieDelay'
  > & {
    id?: string;
  })[];
  graphics: (Omit<BoardLine, 'id' | 'locked' | 'textBox' | 'roundedRectRadius' | 'polygonArcs'> & {
    id?: string;
  })[];
};

type Shape = { properties: Record<string, unknown>; required: string[] };

/** The generator remains the single owner of canonical PCB record shapes. */
export function footprintDrawingSchema(schemas: { pad: Shape; graphic: Shape }) {
  const editable = (schema: Shape, excluded: string[]) => ({
    ...schema,
    properties: Object.fromEntries(
      Object.entries(schema.properties).filter(([key]) => !excluded.includes(key)),
    ),
    required: schema.required.filter((key) => key !== 'id' && !excluded.includes(key)),
  });
  return {
    type: 'object',
    properties: {
      pads: {
        type: 'array',
        maxItems: 2000,
        items: editable(schemas.pad, [
          'netId',
          'locked',
          'unconnected',
          'heatsink',
          'teardrops',
          'nativeCustomPad',
          'nativeConnect',
          'fabricationProperty',
          'keepEndLayers',
          'zoneLayerConnections',
          'postMachining',
          'dieLength',
          'dieDelay',
        ]),
      },
      graphics: {
        type: 'array',
        maxItems: 10000,
        items: editable(schemas.graphic, ['locked', 'textBox', 'roundedRectRadius', 'polygonArcs']),
      },
    },
    required: ['pads', 'graphics'],
    additionalProperties: false,
  };
}

/** Return an independent local-coordinate drawing, without connectivity authority. */
export function readFootprintDrawing(footprint: Footprint): FootprintDrawing {
  return structuredClone({
    pads: footprint.pads.map(
      ({
        netId: _net,
        locked: _lock,
        unconnected: _nc,
        heatsink: _heatsink,
        teardrops: _teardrops,
        nativeCustomPad: _nativeCustomPad,
        nativeConnect: _nativeConnect,
        nativeRoundDrillY: _roundDrillY,
        drillOffset,
        fabricationProperty: _property,
        keepEndLayers: _keepEndLayers,
        zoneLayerConnections: _zoneLayerConnections,
        postMachining: _postMachining,
        dieLength: _dieLength,
        dieDelay: _dieDelay,
        ...pad
      }) => (pad.type !== 'smd' && drillOffset ? { ...pad, drillOffset } : pad),
    ),
    graphics: footprint.graphics.map(
      ({
        locked: _lock,
        textBox: _textBox,
        roundedRectRadius: _radius,
        polygonArcs: _arcs,
        ...graphic
      }) => graphic,
    ),
  });
}

/** Prepare editable package geometry for a fresh front-side placement. */
export function copyFootprintDrawing(footprint: Footprint): FootprintDrawing {
  if (
    footprint.zones?.length ||
    footprint.pads.some(
      (pad) =>
        pad.nativeCustomPad ||
        pad.nativeConnect ||
        pad.postMachining ||
        (footprint.side === 'back' && pad.padstack),
    ) ||
    footprint.graphics.some(
      (graphic) =>
        graphic.textBox || graphic.roundedRectRadius || graphic.polygonArcs?.length ||
        graphic.kind === 'dimension',
    )
  )
    fail('This package uses native geometry that the drawing editor cannot copy.');
  const drawing = readFootprintDrawing(
    footprint.side === 'back' ? flipPCBFootprint({ ...footprint, locked: undefined }) : footprint,
  );
  return {
    pads: drawing.pads.map(({ id: _id, ...pad }) => pad),
    graphics: drawing.graphics.map(({ id: _id, ...graphic }) => graphic),
  };
}

export function readLibraryFootprintDrawing(detail: Parameters<typeof readLibraryFootprint>[0]) {
  const { referencePoints, ...geometry } = readLibraryFootprint(detail);
  return {
    drawing: copyFootprintDrawing({
      ...geometry,
      id: detail.id,
      libraryId: detail.id,
      symbolId: null,
      x: 0,
      y: 0,
      rotation: 0,
      side: 'front',
    }),
    referencePoints: referencePoints?.map(({ id: _id, ...point }) => point),
  };
}

/** Editable contact estimates in the untransformed STEP frame, never a package specification. */
export function estimateFootprintContacts(footprint: Footprint): ComponentStepBody[] {
  const front = footprint.side === 'front';
  const bodies = footprint.pads
    .filter((p) => p.number && p.type !== 'np_thru_hole')
    .map((p): ComponentStepBody => {
      const through = p.type === 'thru_hole';
      const at = through && p.drillOffset ? footprintPoint(p, p.drillOffset) : p;
      const diameter = through ? Number((p.drill! * 0.8).toFixed(6)) : 0;
      return {
        kind: through ? 'cylinder' : 'box',
        position: { x: at.x, y: (front ? -at.y : at.y) || 0, z: through ? -0.5 : 0.1 },
        size: through ? { x: diameter, y: diameter, z: 3 } : { x: p.size.x, y: p.size.y, z: 0.2 },
        rotation: through ? 0 : (front ? p.rotation : -p.rotation) % 360 || 0,
      };
    });
  return bodies.length ? validateComponentStepBodies(bodies) : [];
}

export type FootprintDrawingInput = {
  footprintId?: string;
  partId?: string;
  /** Used for a newly created embedded package; existing library identity is retained. */
  name: string;
  position?: Point;
  reference?: string;
  value?: string;
  models?: FootprintModel[];
  referencePoints?: Omit<NonNullable<Footprint['referencePoints']>[number], 'id'>[];
  drawing: FootprintDrawing;
};

const equal = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const padCopperInput = (pad: Pad) => ({
  x: pad.x,
  y: pad.y,
  rotation: pad.rotation,
  size: pad.size,
  type: pad.type,
  shape: pad.shape,
  trapezoidDelta: pad.trapezoidDelta,
  outline: pad.outline,
  drill: pad.drill,
  drillOffset: pad.type === 'smd' ? undefined : pad.drillOffset,
  drillSlot: pad.drillSlot,
  roundrectRatio: pad.roundrectRatio,
  chamferRatio: pad.chamferRatio,
  chamfer: pad.chamfer,
  layers: pad.layers,
});
function fail(message: string): never {
  throw new Error(`Footprint drawing: ${message}`);
}
const finiteCoordinate = (value: number) =>
  Number.isFinite(value) &&
  Math.abs(value) <= 100000 &&
  Math.abs(value * 1e6 - Math.round(value * 1e6)) < 0.0001;

export function validFootprintArc(arc: Pick<BoardLine, 'start' | 'mid' | 'end'>) {
  return (
    !!pcbArc(arc) &&
    pcbArcBoundsPoints(arc).every(({ x, y }) => Math.abs(x) <= 100000 && Math.abs(y) <= 100000)
  );
}

function validatePad(pad: Pad, previous?: Pad) {
  if (![pad.x, pad.y, pad.rotation].every(finiteCoordinate))
    fail('Pad positions and rotation must be finite at 0.000001 precision.');
  const minimumSize = pad.customAnchor === 'circle' ? 0.000001 : 0.0001;
  if (![pad.size?.x, pad.size?.y].every((n) => Number.isFinite(n) && n >= minimumSize && n <= 1000))
    fail(`Pad sizes must be between ${minimumSize} and 1000 mm.`);
  if (!['smd', 'thru_hole', 'np_thru_hole'].includes(pad.type)) fail('Unsupported pad type.');
  if (!['rect', 'circle', 'oval', 'roundrect', 'trapezoid', 'custom'].includes(pad.shape))
    fail('Unsupported pad shape.');
  validatePCBPadTrapezoid(pad, fail);
  validateCustomPad(pad, fail);
  if (pad.shape === 'circle' && pad.size.x !== pad.size.y)
    fail('Circular pads require equal width and height.');
  if (pad.type === 'smd' && (pad.drill !== undefined || pad.drillSlot !== undefined))
    fail('SMD pads cannot have drills.');
  if (
    pad.type !== 'smd' &&
    (!Number.isFinite(pad.drill) || pad.drill! < 0.0001 || pad.drill! > 1000)
  )
    fail('Through-hole pads require a positive drill.');
  if (pad.type === 'thru_hole' && !pad.outline && pad.drill! >= Math.min(pad.size.x, pad.size.y))
    fail('A plated drill must be smaller than its pad.');
  if (
    pad.type === 'thru_hole' &&
    !pad.nativeCustomPad &&
    (pad.drillOffset || pad.drillSlot) &&
    (!previous || !equal(padCopperInput(previous), padCopperInput(pad))) &&
    padDrillClearance(pad) <= 1e-12
  )
    fail('A plated hole or slot must stay inside its copper pad.');
  if (
    pad.shape === 'roundrect' &&
    (pad.roundrectRatio === undefined || pad.roundrectRatio < 0 || pad.roundrectRatio > 0.5)
  )
    fail('Rounded pads require a corner ratio between 0 and 0.5.');
}

/** Guard fixed route contacts while editing a local package; copper is never moved. */
function hasRoutedContact(board: PCB, footprint: Footprint, pad: Pad, spend: () => void) {
  if (!pad.netId || pad.type === 'np_thru_hole') return false;
  const layers = padCopperLayers(board, footprint, pad);
  const polygon = padPolygon(footprint, pad);
  for (const track of board.tracks) {
    spend();
    if (
      track.netId === pad.netId &&
      layers.includes(track.layer) &&
      trackTouchesPolygon(track, polygon, spend)
    )
      return true;
  }
  for (const via of board.vias) {
    spend();
    if (
      via.netId !== pad.netId ||
      !pcbViaCopperLayers(board.layers, via).some((layer) => layers.includes(layer))
    )
      continue;
    if (insidePolygon(via, polygon, spend)) return true;
    for (let i = 0; i < polygon.outer.length; i++) {
      spend();
      if (
        pointSegmentDistance(
          via,
          polygon.outer[i],
          polygon.outer[(i + 1) % polygon.outer.length],
        ) <=
        (via.diameter / 2) ** 2
      )
        return true;
    }
  }
  return false;
}

/** Prepare one complete package drawing. Core owns final project validation/fills/undo. */
export function prepareFootprintDrawing(
  board: PCB,
  input: FootprintDrawingInput,
): { board: PCB; footprintId: string } {
  const original = input.footprintId
    ? board.footprints.find((footprint) => footprint.id === input.footprintId)
    : undefined;
  if (input.footprintId && !original) fail('The package no longer exists.');
  if (original && input.models !== undefined)
    fail('Change models on an existing footprint through its model assignments.');
  if (original && input.referencePoints !== undefined)
    fail('Change reference points on an existing footprint through native Source.');
  if (!Array.isArray(input.drawing?.pads) || !Array.isArray(input.drawing.graphics))
    fail('Supply complete pads and graphics arrays.');
  if (input.drawing.pads.length > 2000 || input.drawing.graphics.length > 10000)
    fail('The package exceeds its geometry limit.');
  if (!original && !/^[A-Za-z0-9][A-Za-z0-9_.-]{0,79}$/.test(input.name))
    fail('Use a package name of 1–80 letters, digits, dots, underscores or hyphens.');
  if (!original && input.partId && board.footprints.some((f) => f.symbolId === input.partId))
    fail('This component already has a package.');
  if (original && input.partId !== undefined && input.partId !== original.symbolId)
    fail('An existing package cannot be reassigned to another component.');
  const position = original ?? input.position ?? { x: 0, y: 0 };
  if (![position.x, position.y].every(finiteCoordinate)) fail('The package origin is invalid.');
  const used = new Set<string>();
  const preparedPads = input.drawing.pads.map((drawing): Pad => {
    if ('netId' in drawing || 'locked' in drawing || 'unconnected' in drawing)
      fail('Pad connectivity and locks are not drawing fields.');
    if ('heatsink' in drawing || 'fabricationProperty' in drawing)
      fail('Pad fabrication properties are preserved from native data.');
    if ('nativeCustomPad' in drawing || 'nativeConnect' in drawing)
      fail('Native pad primitives and connector attributes belong to native Source.');
    if ('nativeRoundDrillY' in drawing)
      fail('The second native round drill dimension belongs to native Source.');
    if (drawing.type === 'smd' && drawing.drillOffset !== undefined)
      fail('SMD land offsets belong to native Source.');
    if ('teardrops' in drawing) fail('Pad teardrop settings are preserved from native data.');
    const byId = drawing.id ? original?.pads.find((pad) => pad.id === drawing.id) : undefined;
    if (drawing.id && !byId) fail('A pad ID is not part of this package; omit IDs for new pads.');
    const electrical = padHasElectricalPin(drawing);
    const apertureLayers = padApertureLayers(drawing);
    const sameNumber =
      original?.pads.filter(
        (pad) =>
          pad.number === drawing.number &&
          padHasElectricalPin(pad) === electrical &&
          padApertureLayers(pad)?.toSorted().join(',') === apertureLayers?.toSorted().join(','),
      ) ?? [];
    const matches = sameNumber.filter((pad) => !used.has(pad.id));
    if (!drawing.id && matches.length > 1)
      fail('Repeated pad numbers require their existing pad IDs.');
    const previous = byId || (matches.length === 1 ? matches[0] : undefined);
    if (previous && used.has(previous.id)) fail('A pad can appear only once in a drawing.');
    if (previous) used.add(previous.id);
    if (previous?.netId && drawing.number !== previous.number)
      fail('A connected pad number cannot change.');
    if (previous?.netId && drawing.type === 'np_thru_hole')
      fail('A connected pad cannot become a mechanical hole.');
    if (previous?.netId && apertureLayers)
      fail('A connected pad cannot become a mask or paste aperture.');
    const netId = previous?.netId ?? sameNumber[0]?.netId ?? null;
    const next: Pad = {
      ...previous,
      ...structuredClone(drawing),
      id: previous?.id ?? uid(),
      netId: electrical ? netId : null,
    };
    if (next.shape !== 'custom' && drawing.outline === undefined) delete next.outline;
    if (next.shape !== 'custom' && drawing.customAnchor === undefined) delete next.customAnchor;
    if (next.shape !== 'trapezoid' && drawing.trapezoidDelta === undefined)
      delete next.trapezoidDelta;
    if (next.type === 'smd') {
      if (drawing.drill === undefined) delete next.drill;
      if (previous?.type !== 'smd' && drawing.drillOffset === undefined) delete next.drillOffset;
    }
    // Footprint drawings replace the complete local hole shape, including a return to round.
    if (drawing.drillSlot === undefined) delete next.drillSlot;
    if (next.type !== 'smd' && drawing.drillOffset === undefined) delete next.drillOffset;
    if (next.drill !== previous?.drill || next.drillSlot) delete next.nativeRoundDrillY;
    if (next.shape !== 'roundrect') {
      if (
        [drawing.roundrectRatio, drawing.chamferRatio, drawing.chamfer].some(
          (value) => value !== undefined,
        )
      )
        fail('Corner overrides require a rounded rectangular pad.');
      delete next.roundrectRatio;
      delete next.chamferRatio;
      delete next.chamfer;
    }
    validatePad(next, previous);
    return previous && equal(previous, next) ? previous : next;
  });
  const pads =
    original &&
    original.pads.length === preparedPads.length &&
    preparedPads.every((pad, index) => pad === original.pads[index])
      ? original.pads
      : preparedPads;
  const preparedGraphics = input.drawing.graphics.map((drawing): BoardLine => {
    if ('locked' in drawing) fail('Graphic locks are not drawing fields.');
    if ('textBox' in drawing) fail('PCB text boxes are preserved from native Source.');
    if ('roundedRectRadius' in drawing)
      fail('PCB rounded rectangle radii are preserved from native Source.');
    if ('polygonArcs' in drawing)
      fail('PCB curved polygon contours are preserved from native Source.');
    if ((drawing.kind === 'arc') !== (drawing.mid !== undefined))
      fail('Arcs require exactly one middle point.');
    if (drawing.points !== undefined && drawing.kind !== 'polygon' && drawing.kind !== 'curve')
      fail('Only polygon and Bézier graphics accept intermediate points.');
    if (drawing.kind === 'curve' && drawing.points?.length !== 2)
      fail('Bézier graphics require exactly two control points.');
    if (drawing.kind === 'polygon' && !drawing.points?.length)
      fail('Polygon graphics require at least three vertices.');
    if ((drawing.kind === 'text') !== (drawing.text !== undefined))
      fail('Text graphics require text properties.');
    if (drawing.fill !== undefined && drawing.kind !== 'circle' && drawing.kind !== 'polygon')
      fail('Only circles and polygons support fill.');
    const previous = drawing.id
      ? original?.graphics.find((graphic) => graphic.id === drawing.id)
      : undefined;
    if (drawing.id && !previous)
      fail('A graphic ID is not part of this package; omit IDs for new graphics.');
    const next = { ...previous, ...structuredClone(drawing), id: previous?.id ?? uid() };
    if (
      next.kind === 'arc' &&
      (previous?.kind !== 'arc' ||
        !equal(previous.start, next.start) ||
        !equal(previous.mid, next.mid) ||
        !equal(previous.end, next.end)) &&
      !validFootprintArc(next)
    )
      fail('An arc requires three distinct non-collinear points and a bounded sweep.');
    if (next.kind === 'dimension')
      fail('Footprint dimensions are unsupported; use board dimensions.');
    if (previous && previous.kind !== next.kind) {
      if (next.kind !== 'arc') delete next.mid;
      if (next.kind !== 'polygon' && next.kind !== 'curve') delete next.points;
      if (next.kind !== 'text') delete next.text;
      if (next.kind !== 'circle' && next.kind !== 'polygon') delete next.fill;
    }
    if (used.has(next.id)) fail('A graphic can appear only once in a drawing.');
    used.add(next.id);
    return previous && equal(previous, next) ? previous : next;
  });
  const graphics =
    original &&
    original.graphics.length === preparedGraphics.length &&
    preparedGraphics.every((graphic, index) => graphic === original.graphics[index])
      ? original.graphics
      : preparedGraphics;
  const reference =
    input.reference ??
    `FP${Array.from({ length: board.footprints.length + 1 }, (_, i) => i + 1).find((n) => !board.footprints.some((f) => f.reference === `FP${n}`))}`;
  const footprint: Footprint = original
    ? { ...original, pads, graphics }
    : {
        id: uid(),
        libraryId: `OpenPE:${input.name}`,
        symbolId: input.partId ?? null,
        x: position.x,
        y: position.y,
        rotation: 0,
        side: 'front',
        pads,
        graphics,
        ...(input.models?.length ? { models: structuredClone(input.models) } : {}),
        ...(input.referencePoints?.length
          ? { referencePoints: input.referencePoints.map((point) => ({ ...point, id: uid() })) }
          : {}),
        ...(input.partId ? {} : { reference, value: input.value ?? input.name }),
      };
  if (original) {
    let work = 0;
    const spend = () => {
      if (++work > 2_000_000) fail('Route contact checks exceed the geometry limit.');
    };
    for (const pad of original.pads) {
      const next = pads.find((candidate) => candidate.id === pad.id);
      if (!next && pad.netId) fail('A connected pad cannot be removed from the package.');
      if (
        next &&
        !equal(padCopperInput(pad), padCopperInput(next)) &&
        hasRoutedContact(board, original, pad, spend)
      )
        fail('A routed pad cannot change its copper geometry in the package drawing.');
    }
  }
  if (original && equal(original, footprint)) return { board, footprintId: original.id };
  const next = {
    ...board,
    footprints: original
      ? board.footprints.map((candidate) => (candidate === original ? footprint : candidate))
      : [...board.footprints, footprint],
  };
  assertPCBLockedEdits(board, next);
  const changed = new Set([
    ...pads
      .filter((pad) => {
        const before = original?.pads.find((item) => item.id === pad.id);
        return !before || !equal(padCopperInput(before), padCopperInput(pad));
      })
      .map((pad) => pad.id),
    ...graphics
      .filter(
        (graphic) =>
          graphic.layer.endsWith('.Cu') &&
          !equal(
            original?.graphics.find((item) => item.id === graphic.id),
            graphic,
          ),
      )
      .map((graphic) => graphic.id),
  ]);
  if (changed.size) {
    // NPTH holes contain no copper, so they need the same explicit hole overlap
    // guard as via placement rather than relying on copper DRC bodies.
    const holes = [
      ...next.footprints.flatMap((owner) =>
        owner.pads.flatMap((pad) =>
          pad.drill ? [{ id: pad.id, line: padDrillLine(owner, pad), radius: pad.drill / 2 }] : [],
        ),
      ),
      ...next.vias.map((via) => ({ id: via.id, line: [via, via] as const, radius: via.drill / 2 })),
    ];
    let holeWork = 0;
    for (const hole of holes.filter((hole) => changed.has(hole.id)))
      for (const other of holes) {
        if (++holeWork > 2_000_000) fail('Drill collision checks exceed the geometry limit.');
        if (
          hole.id !== other.id &&
          segmentDistance(hole.line[0], hole.line[1], other.line[0], other.line[1]) <
            (hole.radius + other.radius - 0.000001) ** 2
        )
          fail('Drilled holes cannot overlap existing pad or via holes.');
      }
    const checked = runPCBDesignRules(next);
    if (checked.truncated || checked.issues.some((issue) => issue.ruleId === 'pcb.geometry-limit'))
      fail('Copper collision checks exceed the supported geometry limit.');
    const blocked = checked.issues.find(
      (issue) =>
        [
          'pcb.short',
          'pcb.clearance',
          'pcb.unassigned-copper',
          'pcb.copper-edge',
          'pcb.copper-hole',
          'pcb.keepout',
          'pcb.unsupported-copper',
        ].includes(issue.ruleId) && issue.objectIds.some((id) => changed.has(id)),
    );
    if (blocked) fail(`Copper is blocked: ${blocked.message}`);
  }
  return { board: next, footprintId: footprint.id };
}
