import { uid } from '@/lib/circuit';
import { type ComponentStepBody, validateComponentStepBodies } from '@/lib/assembly/component-step';
import {
  modelCadShape,
  validateModelCadObject,
  type ModelCadObject,
} from '@/lib/assembly/cad/geometry';

// IDs live only in the open drawing. The component service receives geometry
// and local poses, never a project CAD object or a fabricated board.
export type ComponentDraft = {
  bodies: ComponentStepBody[];
  ids: string[];
  selected: number;
};

export function componentBodyName(body: ComponentStepBody, index?: number) {
  const name = { box: 'Box', cylinder: 'Cylinder', sphere: 'Sphere', cone: 'Cone', extrusion: 'Extrusion', boolean: 'Solid' }[
    body.kind
  ];
  return index === undefined ? name : name + ' ' + (index + 1);
}

export function componentCadSeed(kind: 'box' | 'cylinder' | 'extrusion'): ModelCadObject {
  return {
    id: uid(),
    kind,
    name: kind === 'extrusion' ? 'Extrusion' : 'Solid',
    position: { x: 0, y: 0, z: 1 },
    rotation: { x: 0, y: 0, z: 0 },
    size: { x: 4, y: kind === 'cylinder' ? 4 : 3, z: 2 },
    material: 'plastic',
    opacity: 1,
    ...(kind === 'extrusion' && { profile: { kind: 'rectangle' as const } }),
  };
}

/** Fine leads and tube primitives retain their dedicated editor and open bore. */
export function componentCadObject(body: ComponentStepBody, id: string, index: number) {
  if (body.bore !== undefined || Math.min(body.size.x, body.size.y, body.size.z) < 0.5) return null;
  return validateModelCadObject({
    ...modelCadShape(body),
    id,
    name: componentBodyName(body, index),
    position: { ...body.position },
    rotation: { x: body.rotationX ?? 0, y: body.rotationY ?? 0, z: body.rotation },
    material: 'plastic',
    opacity: 1,
  });
}

export function componentBodyFromCad(object: ModelCadObject): ComponentStepBody {
  const { position, rotation } = validateModelCadObject(object);
  return {
    ...modelCadShape(object),
    position: { ...position },
    rotation: rotation.z,
    ...(rotation.x !== 0 && { rotationX: rotation.x }),
    ...(rotation.y !== 0 && { rotationY: rotation.y }),
  };
}

/** A sketch, a Boolean replacement and a parameter edit each occupy one local undo step. */
export function applyComponentCad(
  draft: ComponentDraft,
  object: ModelCadObject,
  replace: readonly string[],
): ComponentDraft {
  const body = componentBodyFromCad(object);
  const remove = new Set(replace);
  const target = replace.length ? draft.ids.indexOf(replace[0]) : draft.ids.length;
  if (
    target < 0 ||
    replace.some((id) => !draft.ids.includes(id)) ||
    (draft.ids.includes(object.id) && !remove.has(object.id))
  )
    throw new Error('The component drawing changed. Start the operation again.');
  const ids = draft.ids.filter((id) => !remove.has(id));
  const bodies = draft.bodies.filter((_, i) => !remove.has(draft.ids[i]));
  const selected = draft.ids.slice(0, target).filter((id) => !remove.has(id)).length;
  ids.splice(selected, 0, object.id);
  bodies.splice(selected, 0, body);
  validateComponentStepBodies(bodies);
  return { ids, bodies, selected };
}
