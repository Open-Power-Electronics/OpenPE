import { sectionSegments } from './model-cad-extrusion';
import type { Point } from '@/lib/circuit';
import type { ModelCadObject, ModelCadVector } from '@/lib/assembly/cad/geometry';
import {
  cutPatternPlacements,
  rotateCutPoint,
  roundSlotCuts,
  slotEnds,
  wallProfileEdges,
  type CutPattern,
} from '@/lib/assembly/cad/cut-layout';
import {
  machiningShape,
  type MachiningCut,
  type MachiningPart,
  type MachiningShape,
} from '@/lib/assembly/cad/machining';
import {
  modelCadSketchContourOutline,
  modelCadSketchTargets,
  type ModelCadSketchContour,
} from '@/lib/assembly/cad/sketch';
import type { ModelCadSketch, ModelCadSketchPlane } from './ModelCadSketchPanel';
import type { SketchDimension, SketchOutline } from './ModelSketchOverlay';

export const profileAxes = {
  XY: ['x', 'y', 'z'],
  XZ: ['x', 'z', 'y'],
  YZ: ['y', 'z', 'x'],
} as const;
export type MachiningProfile = {
  kind: 'rectangle' | 'circle' | 'hexagon' | 'slot' | 'notch' | 'countersink';
  plane: ModelCadSketchPlane;
  u: number;
  v: number;
  offset: number;
  width: number;
  height: number;
  depth: number;
  angle?: number;
  topDiameter?: number;
  cone?: { base: number; top: number; depth: number; offset: number };
  edgeTreatment?: MachiningShape['edgeTreatment'];
};
export type ProfileGroup = {
  /** Stock is row zero. Cutter indices start at one, just like the machining editor. */
  row: number;
  count: number;
  profile: MachiningProfile;
};

const zero = { x: 0, y: 0, z: 0 };
export function stockPlacement(part: MachiningPart, body: ModelCadObject) {
  const c = part.stock.center;
  return [
    { position: body.position, rotation: part.rotation },
    { position: { x: -c.x, y: -c.y, z: -c.z }, rotation: zero },
  ];
}
const straight = (rotation: ModelCadVector) => !rotation.x && !rotation.y && !rotation.z;
export function canRotateCut(p: MachiningProfile) {
  return (
    p.plane === 'XY' &&
    (p.kind === 'slot' ||
      (p.kind === 'rectangle' && !p.edgeTreatment?.edges.some((id) => !id.startsWith('side:'))))
  );
}

export function patternCopies(p: MachiningProfile, pattern: CutPattern) {
  const locations = cutPatternPlacements({ x: p.u, y: p.v }, pattern);
  return locations.slice(1).map(({ x, y, turn }) => {
    const copy = { ...p, u: x, v: y };
    if (turn && canRotateCut(p)) {
      const angle = ((p.angle ?? 0) + turn) % 360;
      if (angle) copy.angle = angle;
      else delete copy.angle;
    }
    return copy;
  });
}
export function profileCutCount(kind: MachiningProfile['kind']) {
  if (kind === 'slot') return 3;
  if (kind === 'notch' || kind === 'countersink') return 2;
  return 1;
}
export function planeVector(
  plane: ModelCadSketchPlane,
  u: number,
  v: number,
  offset: number,
): ModelCadVector {
  if (plane === 'XZ') return { x: u, y: offset, z: v };
  if (plane === 'YZ') return { x: offset, y: u, z: v };
  return { x: u, y: v, z: offset };
}
function normalRotation(plane: ModelCadSketchPlane) {
  return { x: plane === 'XZ' ? -90 : 0, y: plane === 'YZ' ? 90 : 0, z: 0 };
}
export function changeProfilePlane(profile: MachiningProfile, plane: ModelCadSketchPlane) {
  const { u, v, offset, width, height, depth } = profile;
  const center = planeVector(profile.plane, u, v, offset);
  const size = planeVector(profile.plane, width, height, depth);
  const [a, b, n] = profileAxes[plane];
  const extent =
    profile.kind === 'rectangle' ? { width: size[a], height: size[b], depth: size[n] } : {};
  return { ...profile, plane, u: center[a], v: center[b], offset: center[n], ...extent };
}

/** Group only exact cutter patterns. The assembly keeps all original primitive rows. */
function readProfile(cut: MachiningCut): MachiningProfile | null {
  const { shape, rotation, center } = cut;
  let plane: ModelCadSketchPlane = 'XY';
  if (shape.kind === 'box' && rotation.z && !rotation.x && !rotation.y) {
    if (shape.edgeTreatment?.edges.some((id) => !id.startsWith('side:'))) return null;
  } else if (!straight(rotation)) {
    if (shape.kind === 'box' || rotation.z !== 0) return null;
    if (rotation.y === 90 && !rotation.x) plane = 'YZ';
    else if (rotation.x === -90 && !rotation.y) plane = 'XZ';
    else return null;
  } else if (shape.kind === 'box' && shape.edgeTreatment) {
    const edges = shape.edgeTreatment.edges;
    if (edges.every((e) => /^profile:(top|bottom):[13]$/.test(e))) plane = 'XZ';
    else if (edges.every((e) => /^profile:(top|bottom):[02]$/.test(e))) plane = 'YZ';
  }
  const [a, b, n] = profileAxes[plane];
  const position = {
    u: center[a],
    v: center[b],
    offset: center[n],
    plane,
    ...(shape.edgeTreatment && { edgeTreatment: shape.edgeTreatment }),
  };
  if (shape.kind === 'box')
    return {
      ...position,
      kind: 'rectangle',
      ...(rotation.z && { angle: rotation.z }),
      width: shape.size[a],
      height: shape.size[b],
      depth: shape.size[n],
    };
  if (shape.kind === 'hexagon')
    return {
      ...position,
      kind: 'hexagon',
      width: (2 * shape.acrossFlatsMm) / Math.sqrt(3),
      height: shape.acrossFlatsMm,
      depth: shape.heightMm,
    };
  return {
    ...position,
    kind: 'circle',
    width: shape.diameterMm,
    height: shape.diameterMm,
    depth: shape.heightMm,
    ...(shape.topDiameterMm !== undefined && { topDiameter: shape.topDiameterMm }),
  };
}

// A balanced union may recenter the ends in different local frames. Allow
// only floating point round-off from those translations, never a design gap.
function matchesSlot(p: MachiningProfile, q: MachiningProfile, r: MachiningProfile) {
  const ends = slotEnds({ x: p.u, y: p.v }, p.width, p.angle ?? 0);
  const tolerance =
    32 * Number.EPSILON * Math.max(1, p.width, Math.abs(p.u), Math.abs(p.v), Math.abs(p.offset));
  return [q, r].every(
    (end, index) =>
      end.plane === 'XY' &&
      end.width === p.height &&
      end.depth === p.depth &&
      Math.abs(end.offset - p.offset) <= tolerance &&
      Math.abs(end.u - ends[index].x) <= tolerance &&
      Math.abs(end.v - ends[index].y) <= tolerance,
  );
}

export function profileGroups(part: MachiningPart) {
  const stock = readProfile({ ...part.stock, rotation: zero })!;
  const groups: ProfileGroup[] = [{ row: 0, count: 1, profile: stock }];
  const cuts = part.cuts.map(readProfile);
  for (let i = 0; i < cuts.length; i++) {
    const p = cuts[i],
      q = cuts[i + 1],
      r = cuts[i + 2];
    if (!p) continue;
    const row = i + 1;
    if (!p.edgeTreatment && q && !q.edgeTreatment && p.topDiameter === undefined) {
      if (
        p.kind === 'rectangle' &&
        p.plane === 'XY' &&
        q.kind === 'circle' &&
        r?.kind === 'circle' &&
        !r.edgeTreatment &&
        q.topDiameter === undefined &&
        r.topDiameter === undefined &&
        matchesSlot(p, q, r)
      ) {
        groups.push({ row, count: 3, profile: { ...p, kind: 'slot', width: p.width + p.height } });
        i += 2;
        continue;
      }
      if (
        p.kind === 'circle' &&
        q.kind === 'circle' &&
        p.plane === 'XY' &&
        q.plane === 'XY' &&
        p.u === q.u &&
        p.v === q.v &&
        q.topDiameter !== undefined &&
        q.width > p.width &&
        q.topDiameter < p.width &&
        Math.abs(p.offset - q.offset) < (p.depth + q.depth) / 2
      ) {
        groups.push({
          row,
          count: 2,
          profile: {
            ...p,
            kind: 'countersink',
            cone: { base: q.width, top: q.topDiameter, depth: q.depth, offset: q.offset },
          },
        });
        i++;
        continue;
      }
      if (
        p.kind === 'circle' &&
        p.plane === 'YZ' &&
        q.kind === 'rectangle' &&
        !q.angle &&
        q.plane === 'XY' &&
        q.width === p.depth &&
        q.height === p.width &&
        p.offset === q.u &&
        p.u === q.v &&
        q.depth >= p.width / 2 &&
        Math.abs(q.offset - (p.v + q.depth / 2)) <=
          8 * Number.EPSILON * Math.max(1, Math.abs(q.offset), q.depth)
      ) {
        groups.push({ row, count: 2, profile: { ...p, kind: 'notch', height: q.depth } });
        i++;
        continue;
      }
    }
    groups.push({ row, count: 1, profile: p });
  }
  return groups;
}

export function profileCuts(profile: MachiningProfile): MachiningCut[] {
  const { kind, plane, u, v, width, height, depth, offset, cone, topDiameter, edgeTreatment } =
    profile;
  const edge = edgeTreatment ? { edgeTreatment } : {};
  const angle = profile.angle ?? 0;
  if (!Number.isFinite(angle) || Math.abs(angle) > 360 || (angle && !canRotateCut(profile)))
    throw new Error('Use an XY rectangle or slot angle from −360° to 360°.');
  const box = (w: number, h: number, y = v): MachiningCut => ({
    center: planeVector(plane, u, y, offset),
    rotation: angle ? { ...zero, z: angle } : zero,
    shape: { kind: 'box', size: planeVector(plane, w, h, depth), ...edge },
  });
  const circle = (
    diameterMm: number,
    x = u,
    base = offset,
    length = depth,
    top = topDiameter,
  ): MachiningCut => ({
    center: planeVector(plane, x, v, base),
    rotation: normalRotation(plane),
    shape: {
      kind: 'cylinder',
      diameterMm,
      heightMm: length,
      ...(top !== undefined && { topDiameterMm: top }),
      ...edge,
    },
  });
  switch (kind) {
    case 'rectangle':
      return [box(width, height)];
    case 'circle':
      return [circle(width)];
    case 'hexagon':
      return [
        {
          center: planeVector(plane, u, v, offset),
          rotation: normalRotation(plane),
          shape: { kind: 'hexagon', acrossFlatsMm: height, heightMm: depth, ...edge },
        },
      ];
    case 'slot': {
      if (plane !== 'XY') throw new Error('Round-ended slots require the XY plane.');
      return roundSlotCuts({ x: u, y: v, z: offset }, width, height, depth, angle);
    }
    case 'notch': {
      if (plane !== 'YZ' || height < width / 2)
        throw new Error('Opening height must reach the top of the round end.');
      return [circle(width), box(width, height, (v + (v + height)) / 2)];
    }
    case 'countersink': {
      if (
        !cone ||
        plane !== 'XY' ||
        cone.base <= width ||
        cone.top >= width ||
        Math.abs(cone.offset - offset) >= (depth + cone.depth) / 2
      )
        throw new Error('The taper must cross the bore diameter and overlap its depth.');
      return [circle(width), circle(cone.base, u, cone.offset, cone.depth, cone.top)];
    }
  }
}

export function withMachiningProfile(
  part: MachiningPart,
  group: ProfileGroup,
  profile: MachiningProfile,
  copies: readonly MachiningProfile[] = [],
) {
  // Keep nested translations byte-exact when returning from an unchanged view.
  const original =
    group.profile.kind === 'rectangle'
      ? changeProfilePlane(group.profile, profile.plane)
      : group.profile;
  // A typed angle can be added after the dimensions, while a reopened
  // cut reads it from the pose. Compare primitive geometry in either case.
  const next = profileCuts(profile);
  const unchanged = group.count && JSON.stringify(profileCuts(original)) === JSON.stringify(next);
  if (unchanged && !copies.length) return part;
  if (!group.row) {
    if (copies.length) throw new Error('Only cuts can be repeated.');
    if (next.length !== 1 || !straight(next[0].rotation))
      throw new Error('Use an unrotated profile for the stock.');
    const { center, shape } = next[0];
    return { ...part, stock: { center, shape } };
  }
  const cuts = part.cuts.slice();
  const start = group.row - 1;
  const seed = unchanged ? cuts.slice(start, start + group.count) : next;
  cuts.splice(start, group.count, ...seed, ...copies.flatMap(profileCuts));
  if (cuts.length > 31) throw new Error('This profile exceeds the 31-cut limit.');
  return { ...part, cuts };
}

const cornerEdges = {
  XY: ['side:0', 'side:1', 'side:2', 'side:3'],
  XZ: ['profile:bottom:3', 'profile:bottom:1', 'profile:top:1', 'profile:top:3'],
  YZ: ['profile:bottom:0', 'profile:bottom:2', 'profile:top:2', 'profile:top:0'],
};
export function profileCornerEdges(plane: ModelCadSketchPlane, allCorners = false) {
  return plane === 'XY' ? cornerEdges.XY.slice() : wallProfileEdges(plane, allCorners);
}

export function profileDimension(profile: MachiningProfile): SketchDimension {
  const { kind, u, v, width, height } = profile;
  const notch = kind === 'notch';
  const diameter = kind === 'circle' || kind === 'countersink';
  const acrossPoints = (height * 2) / Math.sqrt(3);
  const rotatedHex = kind === 'hexagon' && profile.plane === 'YZ';
  const edge = profile.edgeTreatment;
  const index =
    kind === 'rectangle' && edge
      ? cornerEdges[profile.plane].findIndex((id) => edge.edges.includes(id))
      : -1;
  return {
    position: { x: u, y: notch ? v + (height - width / 2) / 2 : v },
    ...(profile.angle && { angle: profile.angle }),
    size: {
      x: rotatedHex ? height : kind === 'hexagon' ? acrossPoints : width,
      y: rotatedHex ? acrossPoints : diameter ? width : notch ? height + width / 2 : height,
    },
    diameter,
    ...(edge &&
      index >= 0 && {
        corner: { index, kind: edge.kind, distance: edge.distanceMm, editable: true },
      }),
    ...(notch && { root: width / 2, verticalLabel: 'Opening' }),
    ...(kind === 'slot' && { horizontalLabel: 'Length', verticalLabel: 'Width' }),
    ...(kind === 'hexagon' &&
      (rotatedHex
        ? {
            horizontalLabel: 'Across flats',
            verticalLabel: 'Across corners',
            driven: 'height' as const,
          }
        : {
            horizontalLabel: 'Across corners',
            verticalLabel: 'Across flats',
            driven: 'width' as const,
          })),
  };
}

function arc(x: number, y: number, r: number, start: number) {
  return Array.from({ length: 49 }, (_, i) => {
    const angle = start + (Math.PI * i) / 48;
    return { x: x + Math.cos(angle) * r, y: y + Math.sin(angle) * r };
  });
}
function profileGeometry(p: MachiningProfile) {
  const geometry = localProfileGeometry(p);
  const angle = p.angle ?? 0;
  if (!angle) return geometry;
  function rotate(point: Point) {
    const local = rotateCutPoint({ x: point.x - p.u, y: point.y - p.v }, angle);
    return { x: local.x + p.u, y: local.y + p.v };
  }
  return {
    paths: geometry.paths.map((path) => path.map(rotate)),
    targets: {
      centers: geometry.targets.centers.map(rotate),
      vertices: geometry.targets.vertices.map(rotate),
    },
  };
}
function localProfileGeometry(p: MachiningProfile) {
  const { kind, u, v, width, height, edgeTreatment } = p;
  if (kind === 'slot') {
    const d = (width - height) / 2;
    const ends = [
      { x: u - d, y: v },
      { x: u + d, y: v },
    ];
    return {
      paths: [
        [...arc(u + d, v, height / 2, -Math.PI / 2), ...arc(u - d, v, height / 2, Math.PI / 2)],
      ],
      targets: {
        centers: [{ x: u, y: v }, ...ends],
        vertices: ends.flatMap(({ x }) => [
          { x, y: v - height / 2 },
          { x, y: v + height / 2 },
        ]),
      },
    };
  }
  if (kind === 'notch') {
    const left = { x: u - width / 2, y: v + height },
      right = { x: u + width / 2, y: v + height };
    return {
      paths: [[left, ...arc(u, v, width / 2, Math.PI), right]],
      targets: {
        centers: [{ x: u, y: v }],
        vertices: [left, right, { x: left.x, y: v }, { x: right.x, y: v }],
      },
    };
  }
  const { position, size } = profileDimension(p);
  const contour: ModelCadSketchContour = {
    position,
    size,
    operation: 'union',
    profile: { kind: 'circle' },
  };
  if (kind === 'rectangle') {
    contour.profile = { kind: 'rectangle' };
    if (edgeTreatment) {
      const corners = cornerEdges[p.plane].flatMap((edge, index) =>
        edgeTreatment.edges.includes(edge) ? [index] : [],
      );
      if (corners.length)
        contour.cornerTreatment = {
          kind: edgeTreatment.kind,
          distanceMm: edgeTreatment.distanceMm,
          corners,
        };
    }
  } else if (kind === 'hexagon') {
    contour.profile = machiningShape({
      kind: 'hexagon',
      acrossFlatsMm: height,
      heightMm: p.depth,
    }).profile!;
    if (p.plane === 'YZ' && contour.profile.kind === 'polygon') {
      // +90° about Y maps the original X vertices to -Z and the flats to Y.
      contour.profile.points = contour.profile.points.map(({ x, y }) => ({ x: y, y: -x }));
    }
  }
  const paths = [modelCadSketchContourOutline(contour)];
  const taper = kind === 'countersink' ? p.cone?.base : p.topDiameter;
  if (taper) paths.push(modelCadSketchContourOutline({ ...contour, size: { x: taper, y: taper } }));
  return { paths, targets: modelCadSketchTargets(contour) };
}

/** A finished profile still lies in its drawing plane until Extrude starts. */
export function finishedSectionGuides(outlines: readonly ProfileOutline[]) {
  return outlines
    .filter(({ role }) => role === 'selected')
    .flatMap(({ points }) =>
      points.flatMap((point, index) => [
        { ...point, z: 0 },
        { ...points[(index + 1) % points.length], z: 0 },
      ]),
    );
}

/** Drafting guides show the two section limits while the prepared mesh is loading. */
export function profileGuides(p: MachiningProfile, originOffset: number) {
  function section(path: Point[], offset: number, depth: number, ratio?: number) {
    const center = offset - originOffset;
    return sectionSegments(
      path,
      center - depth / 2,
      center + depth / 2,
      ratio === undefined ? undefined : { center: { x: p.u, y: p.v }, ratio },
    );
  }
  const [outline, cone] = profileGeometry(p).paths;
  const vertices = section(
    outline,
    p.offset,
    p.depth,
    p.topDiameter === undefined ? undefined : p.topDiameter / p.width,
  );
  if (p.cone && cone)
    vertices.push(...section(cone, p.cone.offset, p.cone.depth, p.cone.top / p.cone.base));
  return vertices;
}

// A transient outline locates a feature in the installed part without
// entering the drawing tool, moving the camera or requesting a new mesh.
export function profileInspection(
  part: MachiningPart,
  body: ModelCadObject,
  profile: MachiningProfile,
): ModelCadSketch {
  return {
    phase: 'profile',
    plane: profile.plane,
    origin: planeVector(profile.plane, 0, 0, profile.offset),
    placement: stockPlacement(part, body),
    guides: profileGuides(profile, profile.offset),
    shape: 'rectangle',
    points: [],
    contours: [],
    closed: true,
    cursor: null,
  };
}

// Both rims of a tapered copy drag the same instance. Each instance still
// shares the seed's row and dimensions until the pattern is committed.
export type ProfileOutline = SketchOutline & { copyIndex?: number };
export function machiningOutlines(
  groups: readonly ProfileGroup[],
  active: ProfileGroup,
  showActive = true,
  copies: readonly MachiningProfile[] = [],
): ProfileOutline[] {
  const { plane, offset } = active.profile;
  const outlines: ProfileOutline[] = [];
  function append(group: ProfileGroup, selected: boolean, copyIndex = 0) {
    let p = group.profile;
    if (p.plane !== plane) {
      if (p.kind !== 'rectangle' || p.angle) return;
      p = changeProfilePlane(p, plane);
    }
    const intersects = !group.row || Math.abs(p.offset - offset) <= p.depth / 2;
    // On a side wall a second, coincident back-wall socket cannot be selected
    // reliably from the front. It remains accessible in the profile selector.
    if (plane === 'YZ' && !intersects && p.kind !== 'rectangle') return;
    const role = selected ? 'selected' : !intersects ? 'reference' : group.row ? 'cut' : 'stock';
    const dimension = profileDimension(p);
    const { paths, targets } = profileGeometry(p);
    const [main, rim] = paths;
    const identity = { row: group.row, ...(copyIndex && { copyIndex }) };
    outlines.push({ points: main, role, ...identity, dimension, targets });
    const d = p.kind === 'countersink' ? p.cone?.base : p.topDiameter;
    if (rim && d) {
      // The second circle belongs to the same cut, but measures a different diameter.
      outlines.push({
        points: rim,
        role,
        ...identity,
        targets,
        dimension: {
          ...dimension,
          size: { x: d, y: d },
          driven: 'width',
          horizontalLabel: p.kind === 'countersink' ? 'Base Ø' : 'Top Ø',
        },
      });
    }
  }
  for (const group of groups) if (group.row !== active.row) append(group, false);
  if (showActive) {
    // Measure the seed by default. All instances share its dimensions until Apply.
    append(active, true);
    copies.forEach((profile, index) => append({ ...active, profile }, true, index + 1));
  }
  return outlines;
}

export function pickProfile(outlines: readonly ProfileOutline[], point: Point, tolerance: number) {
  let nearest = tolerance;
  let hit: ProfileOutline | undefined;
  for (const outline of outlines) {
    const { points } = outline;
    for (let i = 0; i < points.length; i++) {
      const a = points[i],
        b = points[(i + 1) % points.length];
      const dx = b.x - a.x,
        dy = b.y - a.y;
      const t = Math.max(
        0,
        Math.min(1, ((point.x - a.x) * dx + (point.y - a.y) * dy) / (dx * dx + dy * dy || 1)),
      );
      const d = Math.hypot(point.x - a.x - t * dx, point.y - a.y - t * dy);
      if (d <= nearest) {
        nearest = d;
        hit = outline;
      }
    }
  }
  return hit;
}
