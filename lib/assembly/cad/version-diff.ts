import type { Project } from '../../project/model';
import { fmt } from '../../circuit';
import { modelCadFromProject, type ModelCadObject } from './geometry';

type BodyChange = {
  kind: 'added' | 'removed' | 'changed';
  name: string;
  detail?: string;
};

function movement(before: ModelCadObject, after: ModelCadObject) {
  const axes = (['x', 'y', 'z'] as const).filter(
    (axis) => before.position[axis] !== after.position[axis],
  );
  if (axes.length !== 1) return;
  const axis = axes[0];
  return `${axis.toUpperCase()} ${fmt(before.position[axis])} → ${fmt(after.position[axis])} mm`;
}

/** Model CAD is stored separately from footprint assignments and board geometry. */
export function compareModelCadVersions(before: Project, after: Project) {
  const previous = modelCadFromProject(before);
  const next = modelCadFromProject(after);
  const changes: BodyChange[] = [];
  if (previous === next) return changes;
  const bodies = new Map(previous?.objects.map((item) => [item.id, item]));
  for (const body of next?.objects ?? []) {
    const old = bodies.get(body.id);
    bodies.delete(body.id);
    if (!old) changes.push({ kind: 'added', name: body.name });
    else if (old !== body && JSON.stringify(old) !== JSON.stringify(body))
      changes.push({ kind: 'changed', name: body.name, detail: movement(old, body) });
  }
  for (const body of bodies.values()) changes.push({ kind: 'removed', name: body.name });
  return changes;
}
