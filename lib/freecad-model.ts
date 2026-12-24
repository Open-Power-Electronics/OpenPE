import {
  modelCadColor,
  newModelCadBooleanObject,
  validateModelCad,
  validateModelCadObject,
  type ModelCadShape,
  type ModelCadObject,
  type ModelCadVector as V,
} from './model-cad';
import { modelCadMachining, updateMachinedSolid, type MachiningCut } from './model-cad-machining';
import { freeCadBoxEdges, primitiveOffset } from './freecad-features';
import {
  add,
  composePose,
  minus,
  rotate,
  similar,
  xyz,
  type Pose,
  type Quaternion,
} from './freecad-placement';
import { modelCadBoundary, type AnalyticEdge } from './model-cad-boundary';

export type FreeCadNode = {
  key: string;
  label: string;
  id: string;
  original?: ModelCadObject;
  color?: number;
  transparency?: number;
  position: V;
  quaternion: Quaternion;
} & (
  | { kind: 'feature' }
  | { kind: 'primitive'; shape: ModelCadShape }
  | {
      kind: 'fillet' | 'chamfer';
      base: string;
      distance: number;
      edges: number[];
      curves?: AnalyticEdge[];
    }
  | { kind: 'union' | 'difference'; inputs: string[] }
  | { kind: 'intersection'; inputs: string[]; combineTools?: boolean }
);

const fail = (text: string): never => {
  throw new Error(text);
};
const snap = (v: V, original?: V) =>
  original && similar(v, original)
    ? original
    : {
        x: Number(v.x.toFixed(12)),
        y: Number(v.y.toFixed(12)),
        z: Number(v.z.toFixed(12)),
      };
const poseOf = (node: FreeCadNode): Pose => ({
  position: node.position,
  rotation: xyz(node.quaternion, node.original?.rotation),
});
function style(node: FreeCadNode, body: ModelCadObject) {
  const next = { ...body, name: node.label };
  if (node.color !== undefined && node.color !== modelCadColor(body))
    next.color = '#' + node.color.toString(16).padStart(6, '0').toUpperCase();
  if (node.transparency !== undefined && node.transparency !== Math.round((1 - body.opacity) * 100))
    next.opacity = (100 - node.transparency) / 100;
  const before = node.original;
  if (before) {
    next.position = snap(next.position, before.position);
    next.rotation = snap(next.rotation, before.rotation);
  }
  return validateModelCadObject(next);
}
function located(body: ModelCadObject, pose: Pose) {
  const { position, rotation } = composePose(pose, body);
  return {
    ...body,
    position: snap(position, body.position),
    rotation: snap(rotation, body.rotation),
  };
}
function localBoundary(curve: AnalyticEdge, body: ModelCadObject) {
  const local = (point: V) => rotate(minus(point, body.position), body.rotation, true);
  const start = local(curve.start);
  return modelCadBoundary(
    curve.kind === 'line'
      ? { kind: 'line', start, end: local(curve.end) }
      : {
          ...curve,
          start,
          center: local(curve.center),
          axis: rotate(curve.axis, body.rotation, true),
        },
  );
}
function cutPart(
  base: ModelCadObject,
  cutters: ModelCadObject[],
  original?: ModelCadObject,
): ModelCadObject | null {
  const part = modelCadMachining(base);
  if (!part || base.finishes) return null;
  const prior = original && modelCadMachining(original);
  for (const tool of cutters) {
    const definition = modelCadMachining(tool);
    if (!definition || definition.cuts.length || tool.finishes) return null;
    const relative = composePose(base, tool, true);
    const previous = prior?.cuts[part.cuts.length];
    const cut: MachiningCut = {
      shape: definition.stock.shape,
      center: snap(relative.position, previous?.center),
      rotation: snap(relative.rotation, previous?.rotation),
    };
    part.cuts.push(cut);
  }
  // Recover the original grouping, sketch and exact coordinates when those
  // fields are unchanged. Rebalance only when the number of cuts changes.
  if (original && prior) {
    part.id = original.id;
    part.name = original.name;
    part.material = original.material;
    part.opacity = original.opacity;
    part.footprintId = original.footprintId;
    if (original.labels) part.labels = original.labels;
    part.color = original.color;
    if (!part.footprintId) delete part.footprintId;
    if (!part.color) delete part.color;
    return updateMachinedSolid(original, part);
  }
  return updateMachinedSolid(base, part);
}
const dependencies = (node: FreeCadNode) =>
  'inputs' in node ? node.inputs : 'base' in node ? [node.base] : [];

// Only explicit FreeCAD links form the operation tree. Display order,
// visibility and generated object names never identify a shape or cutter.
export function freeCadModel(nodes: FreeCadNode[]) {
  const index = new Map(nodes.map((node) => [node.key, node]));
  const parents = new Map<string, string>();
  if (index.size !== nodes.length || !nodes.some((node) => node.original))
    return fail('Open the .FCStd saved from this Assembly.');
  for (const node of nodes) {
    for (const ref of dependencies(node)) {
      if (!index.has(ref) || parents.has(ref))
        return fail('Missing or shared FreeCAD input. Each tool must have one owner.');
      parents.set(ref, node.key);
    }
  }
  const roots = nodes.filter((node) => !parents.has(node.key));
  if (!roots.length || roots.length > 64)
    return fail('FreeCAD must contain 1–64 independent parts.');
  // A cut added in FreeCAD keeps the identity and ordering of its target.
  // Never rely on a new document UUID, array index or an editable label.
  const rank = new Map<string, number>();
  for (const node of nodes) {
    let name = node.key;
    for (let depth = 0; parents.has(name); depth++) {
      if (depth >= 36) return fail('Cyclic or excessively deep FreeCAD operation.');
      name = parents.get(name)!;
    }
    if (!rank.has(name)) rank.set(name, rank.size);
  }
  roots.sort((a, b) => rank.get(a.key)! - rank.get(b.key)!);
  const consumed = new Set<string>();
  const check = (node: FreeCadNode) => {
    if (consumed.has(node.key)) return fail('Duplicate FreeCAD input.');
    consumed.add(node.key);
  };
  function tools(key: string): ModelCadObject[] {
    const node = index.get(key)!;
    if (node.kind !== 'union') return [read(node)];
    check(node);
    return node.inputs.flatMap(tools).map((tool) => located(tool, poseOf(node)));
  }
  function read(node: FreeCadNode): ModelCadObject {
    check(node);
    const { original } = node;
    const pose = poseOf(node);
    if (node.kind === 'feature') {
      if (!original) return fail('Unrecognized FreeCAD shape. Keep its OpenPE feature properties.');
      return style(node, { ...original, ...pose });
    }
    if (node.kind === 'primitive') {
      const shape = node.shape;
      const profile = original?.profile;
      const sketch =
        (shape.kind === 'box' && profile?.kind === 'rectangle') ||
        (shape.kind === 'cylinder' &&
          shape.topDiameterMm === undefined &&
          profile?.kind === 'circle');
      const taper =
        original &&
        (original.kind === 'cone' || original.topDiameterMm !== undefined) &&
        (shape.kind === 'cone' || shape.topDiameterMm !== undefined);
      if (
        original &&
        (original.finishes ||
          original.edgeTreatment ||
          (!sketch && !taper && original.kind !== shape.kind))
      )
        return fail('The FreeCAD primitive no longer matches its Assembly part.');
      const initial = original ?? {
        id: node.id,
        name: node.label,
        material: 'aluminium' as const,
        opacity: 1,
      };
      const position = add(pose.position, rotate(primitiveOffset(shape), pose.rotation));
      const body = {
        ...initial,
        ...shape,
        position: snap(position, original?.position),
        rotation: pose.rotation,
      };
      if (sketch) body.kind = 'extrusion';
      if (shape.topDiameterMm === undefined) delete body.topDiameterMm;
      return style(node, body);
    }
    if ('base' in node) {
      const base = read(index.get(node.base)!);
      if (node.curves) {
        const finish = {
          kind: node.kind,
          distanceMm: node.distance,
          edges: node.curves.map((curve) => localBoundary(curve, base)),
        };
        return style(
          node,
          located({ ...base, finishes: [...(base.finishes ?? []), finish] }, pose),
        );
      }
      if (base.kind !== 'box' || base.edgeTreatment || base.finishes)
        return fail('This FreeCAD edge treatment needs a plain box.');
      const edges = node.edges.map(
        (id) => freeCadBoxEdges[id - 1] ?? fail('Unknown FreeCAD box edge.'),
      );
      const edgeTreatment = { kind: node.kind, distanceMm: node.distance, edges };
      if (
        original &&
        (!original.edgeTreatment ||
          (original.kind !== 'box' && original.profile?.kind !== 'rectangle'))
      )
        return fail('The FreeCAD treatment no longer matches the original stock.');
      const stock = original
        ? { ...original, size: base.size, position: base.position, rotation: base.rotation }
        : base;
      return style(node, located({ ...stock, edgeTreatment }, pose));
    }
    const base = read(index.get(node.inputs[0])!);
    let operands =
      node.kind === 'difference'
        ? tools(node.inputs[1])
        : node.inputs.slice(1).map((key) => read(index.get(key)!));
    // FreeCAD's CommonOfFirstAndRest computes A ∩ (B ∪ C), while
    // CommonOfAllShapes intersects each input in order.
    if (node.kind === 'intersection' && node.combineTools) {
      operands = [operands.reduce((a, b) => newModelCadBooleanObject(a, b, 'union', a.id))];
    }
    let body = node.kind === 'difference' ? cutPart(base, operands, original) : null;
    if (!body) {
      if (original) return fail('The FreeCAD cut no longer fits its Assembly stock.');
      body = operands.reduce(
        (target, tool) => newModelCadBooleanObject(target, tool, node.kind, target.id),
        base,
      );
    }
    return style(node, located(body, pose));
  }
  const model = validateModelCad({ version: 1, objects: roots.map(read) });
  if (consumed.size !== nodes.length)
    return fail('An unlinked FreeCAD feature cannot be imported.');
  return { model, roots: roots.map((node) => node.key) };
}
