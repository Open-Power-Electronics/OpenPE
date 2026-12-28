import { Euler, Vector3 } from 'three';
import {
  modelCadBooleanOperand,
  modelCadGeometryKey,
  modelCadShape,
  validateModelCadObject,
  type ModelCadShape,
  type ModelCadObject,
  type ModelCadOperand,
  type ModelCadBooleanOperation,
} from '@/lib/assembly/cad/geometry';

import { machiningShape } from '@/lib/assembly/cad/machining';
import { extrudeModelCadSketch, type ModelCadSketchContour } from '@/lib/assembly/cad/sketch';
import { parseNumericInput as numeric } from '../../numeric-input';

export const booleanOperations: { value: ModelCadBooleanOperation; label: string }[] = [
  { value: 'union', label: 'Union' },
  { value: 'difference', label: 'Difference' },
  { value: 'intersection', label: 'Intersection' },
];

function hexagon(flats: number, height: number) {
  return machiningShape({ kind: 'hexagon', acrossFlatsMm: flats, heightMm: height });
}

export function hexagonContours(flats: number, bore?: number): ModelCadSketchContour[] {
  if (!Number.isFinite(flats) || flats < 0.5 || (2 * flats) / Math.sqrt(3) > 1000)
    throw new Error('Enter a valid distance across flats.');
  const shape = hexagon(flats, 1);
  const position = { x: 0, y: 0 };
  const contours: ModelCadSketchContour[] = [
    {
      operation: 'union',
      profile: shape.profile!,
      size: { x: shape.size.x, y: shape.size.y },
      position,
    },
  ];
  if (bore !== undefined) {
    if (bore < 0.5 || bore >= flats)
      throw new Error(
        'Bore diameter must be at least 0.5 mm and smaller than the distance across flats.',
      );
    contours.push({
      operation: 'difference',
      profile: { kind: 'circle' },
      size: { x: bore, y: bore },
      position: { ...position },
    });
  }
  return contours;
}

// Expose one face only when a centred straight cut spans the entire section.
// Blind, offset, treated and tapered cuts retain their independent controls.
export function extrusionFace(shape: ModelCadShape) {
  const operands = shape.boolean?.operands;
  const outer = operands?.[0].shape ?? shape;
  if (outer.kind === 'sphere' || outer.kind === 'cone') return null;
  const hole = operands?.[1].shape;
  if (operands && hole) {
    if (
      shape.boolean?.operation !== 'difference' ||
      outer.boolean ||
      outer.edgeTreatment ||
      outer.topDiameterMm !== undefined ||
      hole.edgeTreatment ||
      hole.topDiameterMm !== undefined ||
      !(hole.kind === 'cylinder' || hole.profile?.kind === 'circle') ||
      operands.some(
        (op) =>
          Object.values(op.position).some((v) => v !== 0) ||
          Object.values(op.rotation).some((v) => v !== 0),
      ) ||
      hole.size.z < outer.size.z ||
      hole.size.x >= Math.min(outer.size.x, outer.size.y) ||
      (['x', 'y', 'z'] as const).some((axis) => shape.size[axis] !== outer.size[axis])
    )
      return null;
  }
  const regular =
    outer.profile?.kind === 'polygon' &&
    modelCadGeometryKey({ ...outer, edgeTreatment: undefined }) ===
      modelCadGeometryKey(hexagon(outer.size.y, outer.size.z));
  if (!regular && (!hole || outer.profile?.kind === 'polygon')) return null;
  return { outer, hole, regular };
}

export function geometryChoices(body: ModelCadObject) {
  const choices: { value: string; label: string; description?: string }[] = [];
  function add(shape: ModelCadShape, path: string, role: string) {
    const kind = shape.boolean
      ? booleanOperations.find((item) => item.value === shape.boolean!.operation)!.label
      : {
          rectangle: 'Rectangle',
          circle: 'Circle',
          polygon: 'Polygon',
          box: 'Box',
          cylinder: 'Cylinder',
          sphere: 'Sphere',
          cone: 'Cone',
          boolean: 'Boolean',
          extrusion: 'Extrusion',
        }[shape.profile?.kind ?? shape.kind];
    const label = path
      ? path
          .split('')
          .map((i) => Number(i) + 1)
          .join('.') +
        ' · ' +
        role +
        ' · ' +
        kind
      : 'Result';
    choices.push({
      value: path,
      label,
      description: path
        ? [shape.size.x, shape.size.y, shape.size.z].map((n) => Number(n.toFixed(3))).join(' × ') +
          ' mm'
        : undefined,
    });
    shape.boolean?.operands.forEach((operand, i) =>
      add(
        operand.shape,
        path + i,
        i === 0 ? 'Base' : shape.boolean!.operation === 'difference' ? 'Cut' : 'Tool',
      ),
    );
  }
  add(body, '', '');
  return choices;
}

export function geometryAt(body: ModelCadObject, path: string) {
  let target: ModelCadOperand = { shape: body, position: body.position, rotation: body.rotation };
  for (const side of path) {
    const child: ModelCadOperand | undefined = target.shape.boolean?.operands[Number(side)];
    if (!child) throw new Error('Select an available solid.');
    target = child;
  }
  return target;
}

/** Native operand coordinates are relative to their immediate parent. */
export function sketchPlacement(body: ModelCadObject, path: string) {
  const placement = [{ position: body.position, rotation: body.rotation }];
  let shape: ModelCadShape = body;
  for (const side of path) {
    const operand: ModelCadOperand | undefined = shape.boolean?.operands[Number(side)];
    if (!operand) throw new Error('Select an available solid.');
    placement.push({ position: operand.position, rotation: operand.rotation });
    shape = operand.shape;
  }
  return placement;
}

function resize(node: ModelCadShape, operation: ModelCadBooleanOperation) {
  const bounds = modelCadBooleanOperand(...node.boolean!.operands, operation);
  for (const axis of ['x', 'y', 'z'] as const) {
    const extent = bounds.shape.size[axis] + 2 * Math.abs(bounds.position[axis]);
    if (Math.abs(node.size[axis] - extent) > 1e-8) node.size[axis] = extent;
  }
}

export function geometryDraft(body: ModelCadObject | null, path = '') {
  const target = body && geometryAt(body, path);
  const shape = target?.shape;
  const bore = shape?.boolean ? extrusionFace(shape)?.hole : undefined;
  return {
    path,
    taper: shape?.topDiameterMm !== undefined,
    finishDistances: shape?.finishes?.map((finish) => String(finish.distanceMm)) ?? [],
    operation: shape?.boolean?.operation,
    values: {
      top: String(shape?.topDiameterMm ?? (shape?.size.x ?? 6) / 2),
      length: String(shape?.size.x ?? 20),
      width: String(shape?.size.y ?? 20),
      height: String(shape?.size.z ?? 10),
      bore: String(bore?.size.x ?? 0),
      x: String(target?.position.x ?? 0),
      y: String(target?.position.y ?? 0),
      z: String(target?.position.z ?? 0),
      rx: String(target?.rotation.x ?? 0),
      ry: String(target?.rotation.y ?? 0),
      rz: String(target?.rotation.z ?? 0),
      distance: String(shape?.edgeTreatment?.distanceMm ?? 0),
      opacity: String((body?.opacity ?? 1) * 100),
    },
  };
}

export type GeometryDraft = ReturnType<typeof geometryDraft>;
export function editFinishDistances(shape: ModelCadShape, draft: GeometryDraft) {
  shape.finishes?.forEach((finish, index) => {
    const label = finish.kind === 'fillet' ? 'Fillet radius' : 'Chamfer distance';
    finish.distanceMm = numeric(draft.finishDistances[index], label);
  });
}
export function editedGeometry(body: ModelCadObject, draft: GeometryDraft) {
  const result = structuredClone(body);
  const { path, values } = draft;
  const { shape, position, rotation } = geometryAt(result, path);
  for (const axis of ['x', 'y', 'z'] as const) {
    position[axis] = numeric(values[axis], axis.toUpperCase() + ' position');
    rotation[axis] = numeric(values[`r${axis}`], axis.toUpperCase() + ' rotation');
  }
  const originalOperation = shape.boolean?.operation;
  const face = extrusionFace(shape);
  if (shape.kind === 'sphere') {
    const diameter = numeric(values.length, 'Diameter');
    shape.size = { x: diameter, y: diameter, z: diameter };
  } else if (shape.boolean && !face) {
    if (!draft.operation) throw new Error('Choose a Boolean operation.');
    shape.boolean.operation = draft.operation;
  } else {
    const outer = face?.outer ?? shape;
    const { size } = outer;
    const depth = numeric(values.height, face ? 'Extrusion distance' : 'Height');
    if (face?.regular) {
      const flats = numeric(values.width, 'Across flats');
      if (flats !== size.y) {
        const resized = hexagon(flats, depth);
        outer.profile = resized.profile;
        size.x = resized.size.x;
        size.y = resized.size.y;
      }
    } else {
      const circle =
        outer.kind === 'cylinder' || outer.kind === 'cone' || outer.profile?.kind === 'circle';
      size.x = numeric(values.length, circle ? 'Diameter' : 'Length');
      size.y = circle ? size.x : numeric(values.width, 'Width');
    }
    if (face?.hole) {
      const bore = numeric(values.bore, 'Bore diameter');
      if (bore < 0.5 || bore >= Math.min(size.x, size.y))
        throw new Error(
          'Bore diameter must be at least 0.5 mm and smaller than the outer profile.',
        );
      const tool = face.hole.size;
      tool.x = tool.y = bore;
      if (size.z !== depth) tool.z = depth + (tool.z - size.z);
      shape.size.x = size.x;
      shape.size.y = size.y;
    }
    shape.size.z = size.z = depth;
    if (draft.taper) shape.topDiameterMm = numeric(values.top, 'Top diameter');
    else delete shape.topDiameterMm;
  }
  if (shape.edgeTreatment)
    shape.edgeTreatment.distanceMm = numeric(values.distance, 'Edge distance');
  editFinishDistances(shape, draft);
  if (shape.boolean && originalOperation !== shape.boolean.operation)
    resize(shape, shape.boolean.operation);
  return finishEdit(body, result, path);
}

function finishEdit(body: ModelCadObject, result: ModelCadObject, path: string) {
  // Update only affected envelopes. Retain the local frames and sibling poses.
  if (path && modelCadGeometryKey(result) !== modelCadGeometryKey(body)) {
    for (let i = path.length - 1; i >= 0; i--) {
      const parent = geometryAt(result, path.slice(0, i)).shape;
      resize(parent, parent.boolean!.operation);
    }
  }
  return validateModelCadObject(result);
}

export type SolidSketch = {
  path: string;
  size: ModelCadShape['size'];
  contours: ModelCadSketchContour[];
};

// A native Sketch extrusion is a left-associated sequence of planar operations.
// Reopen all its contours together only when compiling them reproduces the exact
// saved object. Independent cutters and rotated operands keep their own frames.
function planarContours(body: ModelCadObject, target: ModelCadShape) {
  const contours: ModelCadSketchContour[] = [];
  function read(
    shape: ModelCadShape,
    x: number,
    y: number,
    operation: ModelCadBooleanOperation,
  ): boolean {
    if (shape.size.z !== target.size.z) return false;
    if (shape.boolean) {
      const [a, b] = shape.boolean.operands;
      if (
        b.shape.boolean ||
        [a, b].some(
          (o) => o.position.z !== 0 || Object.values(o.rotation).some((angle) => angle !== 0),
        )
      )
        return false;
      return (
        read(a.shape, x + a.position.x, y + a.position.y, operation) &&
        read(b.shape, x + b.position.x, y + b.position.y, shape.boolean.operation)
      );
    }
    if (!shape.profile || shape.edgeTreatment?.edges.some((edge) => !edge.startsWith('side:')))
      return false;
    const edge = shape.edgeTreatment;
    contours.push({
      operation,
      profile: shape.profile,
      position: { x, y },
      size: { x: shape.size.x, y: shape.size.y },
      ...(edge
        ? {
            cornerTreatment: {
              kind: edge.kind,
              distanceMm: edge.distanceMm,
              corners: edge.edges.map((id) => Number(id.slice(5))),
            },
          }
        : {}),
    });
    return true;
  }
  if (!read(target, 0, 0, 'union')) return null;
  try {
    const rebuilt = extrudeModelCadSketch({
      id: body.id,
      name: 'Extrusion',
      material: body.material,
      opacity: body.opacity,
      origin: { x: 0, y: 0, z: 0 },
      plane: 'XY',
      direction: 'symmetric',
      distance: target.size.z,
      contours,
    });
    return Object.values(rebuilt.position).every((v) => v === 0) &&
      modelCadGeometryKey(rebuilt) === modelCadGeometryKey(target)
      ? contours
      : null;
  } catch {
    // A valid 3D operand may exceed the Sketch corner or profile limits.
    return null;
  }
}

export function regularHexagon(contour: ModelCadSketchContour) {
  if (contour.profile.kind !== 'polygon' || contour.profile.points.length !== 6) return false;
  const exact = hexagon(contour.size.y, 1);
  return (
    exact.size.x === contour.size.x &&
    JSON.stringify(exact.profile) === JSON.stringify(contour.profile)
  );
}

export function hasSolidSketch(shape: ModelCadShape) {
  while (shape.boolean) shape = shape.boolean.operands[0].shape;
  return shape.kind !== 'sphere' && shape.kind !== 'cone';
}

// Read actual operand profiles. A mixed-depth Boolean opens the selected
// operand (the base by default) instead of projecting unrelated solids.
export function solidSketch(body: ModelCadObject, path = ''): SolidSketch {
  let target = geometryAt(body, path).shape;
  if (!hasSolidSketch(target)) throw new Error('This solid has no planar sketch.');
  while (true) {
    if (target.boolean || target.edgeTreatment) {
      const contours = planarContours(body, target);
      if (contours) return { path, size: target.size, contours };
    }
    if (!target.boolean || extrusionFace(target)) break;
    path += '0';
    target = target.boolean.operands[0].shape;
  }
  const face = extrusionFace(target);
  const contour = (
    shape: ModelCadShape,
    operation: ModelCadBooleanOperation,
  ): ModelCadSketchContour => ({
    operation,
    size: { x: shape.size.x, y: shape.size.y },
    position: { x: 0, y: 0 },
    profile: shape.profile ?? { kind: shape.kind === 'cylinder' ? 'circle' : 'rectangle' },
  });
  const contours = [contour(face?.outer ?? target, 'union')];
  if (face?.hole) contours.push(contour(face.hole, 'difference'));
  return { path, size: target.size, contours };
}

// The standard Sketch compiler produces a centred, local XY extrusion.
// Reapply it in the chosen operand's frame, retaining downstream features.
export function replaceSketch(
  body: ModelCadObject,
  source: SolidSketch,
  extrusion: ModelCadObject,
) {
  const result = structuredClone(body);
  const { shape, position, rotation } = geometryAt(result, source.path);
  const next = modelCadShape(extrusion);
  const face = extrusionFace(shape);
  function preserveBase(old: ModelCadShape, replacement: ModelCadShape) {
    if (
      (old.kind === 'box' && replacement.profile?.kind === 'rectangle') ||
      (old.kind === 'cylinder' && replacement.profile?.kind === 'circle')
    ) {
      replacement.kind = old.kind;
      delete replacement.profile;
    }
    if (old.finishes) replacement.finishes = structuredClone(old.finishes);
    if (old.topDiameterMm !== undefined) {
      if (replacement.kind !== 'cylinder')
        throw new Error('Remove the taper before changing the profile type.');
      replacement.topDiameterMm = old.topDiameterMm;
    }
    if (old.edgeTreatment && !source.contours[0].cornerTreatment) {
      if (replacement.boolean || replacement.edgeTreatment)
        throw new Error('The existing edge treatment cannot be combined with this profile.');
      replacement.edgeTreatment = old.edgeTreatment;
    }
  }
  if (
    face?.hole &&
    next.boolean?.operation === 'difference' &&
    next.boolean.operands[1].shape.profile?.kind === 'circle'
  ) {
    const [base, cut] = next.boolean.operands;
    preserveBase(face.outer, base.shape);
    preserveBase(face.hole, cut.shape);
    cut.shape.size.z += face.hole.size.z - face.outer.size.z;
  } else preserveBase(shape, next);
  if (modelCadGeometryKey(shape) !== modelCadGeometryKey(next)) {
    delete shape.boolean;
    delete shape.profile;
    delete shape.edgeTreatment;
    delete shape.topDiameterMm;
    Object.assign(shape, next);
  }
  const rad = Math.PI / 180;
  const delta = new Vector3(
    extrusion.position.x,
    extrusion.position.y,
    extrusion.position.z,
  ).applyEuler(new Euler(rotation.x * rad, rotation.y * rad, rotation.z * rad, 'XYZ'));
  position.x += delta.x;
  position.y += delta.y;
  position.z += delta.z;
  return finishEdit(body, result, source.path);
}
