import { projectComponentTags, setProjectComponentTags } from '../lib/kicad-project';
import type { Project } from '../lib/project';

const flybackTags = [
  ['primary-loop', 'Primary loop', '#ffac35', ['C5', 'C6', 'T1', 'Q1', 'R4']],
  ['gate-charge', 'Gate charge', '#60a5fa', ['C8', 'C9', 'U1', 'RG', 'R5', 'Q1', 'R4']],
] as const;

/** Resolve the example's physical tags against the converted schematic and PCB. */
export function tagEmcFlyback(project: Project) {
  const componentId = (ref: string) => {
    const matches = project.schematic.parts.filter((part) => part.ref === ref);
    if (
      matches.length !== 1 ||
      project.pcb?.footprints.filter((f) => f.symbolId === matches[0].id).length !== 1
    )
      throw new Error('Missing or ambiguous Flyback loop component ' + ref);
    return matches[0].id;
  };
  const generated = flybackTags.map(([id, name, color, refs]) => ({
    id: 'flyback-' + id,
    name,
    color,
    componentIds: refs.map(componentId),
  }));
  const ids = new Set(generated.map((tag) => tag.id));
  const others = projectComponentTags(project.nativeFiles).filter((tag) => !ids.has(tag.id));
  return setProjectComponentTags(project, [...generated, ...others]);
}
