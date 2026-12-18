import {
  modelCadShape,
  type ModelCAD,
  type ModelCadShape,
  type ModelCadObject,
  type ModelCadVector as V,
} from './model-cad';
import { machiningShape, modelCadMachining, unionMachiningTools } from './model-cad-machining';
import { minus, rotate, zero, type Pose } from './freecad-placement';

// FreeCAD Part primitives use a corner or the base centre as their origin.
// The model in Assembly uses a centred local frame for every operand.
export function primitiveOffset({ kind, size }: ModelCadShape): V {
  return {
    x: kind === 'box' ? size.x / 2 : 0,
    y: kind === 'box' ? size.y / 2 : 0,
    z: kind === 'sphere' ? 0 : size.z / 2,
  };
}

// Part::Box enumerates the two YZ sides first, then the four X edges.
// This map applies only to the native, unmodified box.
export const freeCadBoxEdges = [
  'side:0',
  'profile:top:3',
  'side:3',
  'profile:bottom:3',
  'side:1',
  'profile:top:1',
  'side:2',
  'profile:bottom:1',
  'profile:bottom:0',
  'profile:top:0',
  'profile:bottom:2',
  'profile:top:2',
];

type Feature = {
  name: string;
  label: string;
  shape: ModelCadShape;
  pose: Pose;
  offset: V;
  body?: ModelCadObject;
} & (
  | { type: 'Part::Feature' | 'Part::Box' | 'Part::Cylinder' | 'Part::Cone' | 'Part::Sphere' }
  | { type: 'Part::Fillet' | 'Part::Chamfer'; base: string; edges: number[]; distance: number }
  | { type: 'Part::MultiFuse'; tools: string[] }
  | { type: 'Part::Cut'; base: string; tool: string }
);
export type FreeCadFeature = Feature;

const identity = () => ({ position: zero(), rotation: zero() });
const plain = (shape: ModelCadShape) =>
  !shape.finishes &&
  (shape.kind === 'box' ||
    (!shape.edgeTreatment && ['sphere', 'cone', 'cylinder'].includes(shape.kind)));

function primitive(name: string, label: string, shape: ModelCadShape, pose: Pose): Feature[] {
  const offset = primitiveOffset(shape);
  const type =
    shape.kind === 'box'
      ? 'Part::Box'
      : shape.kind === 'sphere'
        ? 'Part::Sphere'
        : shape.kind === 'cone' || shape.topDiameterMm !== undefined
          ? 'Part::Cone'
          : 'Part::Cylinder';
  const geometry = { ...shape };
  delete geometry.edgeTreatment;
  const feature: Feature = {
    name,
    label,
    type,
    shape: geometry,
    offset,
    pose: {
      position: minus(pose.position, rotate(offset, pose.rotation)),
      rotation: pose.rotation,
    },
  };
  if (!shape.edgeTreatment) return [feature];
  const treatment = shape.edgeTreatment;
  const base = name + 'Box';
  return [
    { ...feature, name: base, label: label + ' block' },
    {
      type: treatment.kind === 'fillet' ? 'Part::Fillet' : 'Part::Chamfer',
      base,
      edges: treatment.edges.map((id) => freeCadBoxEdges.indexOf(id) + 1),
      distance: treatment.distanceMm,
      name,
      label,
      shape,
      pose: identity(),
      offset: pose.position,
    },
  ];
}

// The final feature carries the recipe, identity and display material. Its
// hidden stock and tools are real Part features. Both editors can resize them.
function part(body: ModelCadObject, i: number, available: number): Feature[] {
  const shape = modelCadShape(body),
    pose = { position: body.position, rotation: body.rotation };
  const name = 'Solid' + (i + 1),
    label = body.name;
  const fixed: Feature = { name, label, body, pose, shape, type: 'Part::Feature', offset: zero() };
  if (!body.boolean && !body.finishes) {
    // A one-contour extrusion can be dimensioned using FreeCAD's native
    // primitive. OpenPERecipe retains the sketch and its editing mode.
    const simple: ModelCadShape =
      shape.profile?.kind === 'rectangle' || shape.profile?.kind === 'circle'
        ? {
            kind: shape.profile.kind === 'rectangle' ? 'box' : 'cylinder',
            size: shape.size,
            ...(shape.edgeTreatment && { edgeTreatment: shape.edgeTreatment }),
          }
        : shape;
    if (!plain(simple)) return [fixed];
    if (!simple.edgeTreatment) return [{ ...primitive(name, label, simple, pose)[0], body }];
    if (!available) return [fixed];
    const [base, finish] = primitive(name, label, simple, identity());
    return [base, { ...finish, pose, body }];
  }
  if (!body.boolean || body.finishes) return [fixed];
  const machining = modelCadMachining(body);
  if (!machining?.cuts.length) return [fixed];
  const stock = machiningShape(machining.stock.shape);
  const cuts = machining.cuts.map((cut) => ({
    shape: machiningShape(cut.shape),
    position: cut.center,
    rotation: cut.rotation,
  }));
  const helpers =
    1 +
    Number(!!stock.edgeTreatment) +
    Number(cuts.length > 1) +
    cuts.reduce((n, cut) => n + 1 + Number(!!cut.shape.edgeTreatment), 0);
  if (helpers > available) return [fixed];
  if (
    !plain(stock) ||
    cuts.some(
      (cut) =>
        !plain(cut.shape) ||
        (cut.shape.edgeTreatment && (cut.rotation.x || cut.rotation.y || cut.rotation.z)),
    )
  )
    return [fixed];
  const base = name + 'Stock',
    features = primitive(base, label + ' stock', stock, identity());
  const tools = cuts.map((cut, j) => {
    const id = name + 'Tool' + (j + 1);
    features.push(...primitive(id, `${label} cut ${j + 1}`, cut.shape, cut));
    return id;
  });
  let tool = tools[0];
  if (tools.length > 1) {
    const group = unionMachiningTools(cuts);
    // Extremely spread-out cutters can exceed the editable shape envelope.
    if (Object.values(group.shape.size).some((extent) => extent > 1000)) return [fixed];
    tool = name + 'Tools';
    features.push({
      name: tool,
      label: label + ' cuts',
      type: 'Part::MultiFuse',
      tools,
      shape: group.shape,
      pose: identity(),
      offset: group.position,
    });
  }
  features.push({ ...fixed, type: 'Part::Cut', base, tool });
  return features;
}

export function assemblyFeatures(model: ModelCAD): Feature[] {
  // Reserve every final part before expanding dependencies. Dense projects
  // keep their complete recipes even when a tree needs too many helpers.
  let available = 256 - model.objects.length;
  const nodes = model.objects.flatMap((body, i) => {
    const tree = part(body, i, available);
    available -= tree.length - 1;
    return tree;
  });
  for (const node of nodes) {
    if (!node.body && node.label.length > 80) node.label = node.name;
  }
  return nodes;
}

// Part::PropertyFilletEdges stores the edge ID and two end distances.
export function freeCadEdges(feature: Feature) {
  if (!('edges' in feature)) return;
  const data = new Uint8Array(4 + feature.edges.length * 20);
  const view = new DataView(data.buffer);
  view.setUint32(0, feature.edges.length, true);
  feature.edges.forEach((id, i) => {
    view.setUint32(i * 20 + 4, id, true);
    view.setFloat64(i * 20 + 8, feature.distance, true);
    view.setFloat64(i * 20 + 16, feature.distance, true);
  });
  return { name: feature.name + 'Edges', bytes: data };
}
