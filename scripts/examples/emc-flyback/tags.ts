import type { Project } from '../../../lib/project/model';
import { projectSchematicSymbols, setProjectComponentTags } from '../../../lib/kicad/project';

const flybackTags = [
  ['primary-loop', 'Primary loop', '#ffac35', ['C5', 'C6', 'T1', 'Q1', 'R4']],
  ['gate-charge', 'Gate charge', '#60a5fa', ['C8', 'C9', 'U1', 'RG', 'R5', 'Q1', 'R4']],
  ['secondary-loop', 'Secondary loop', '#34d399', ['T1', 'D3', 'D7', 'C20', 'C21']],
  // Follow the turn-off pulse into C15. R9, R10 and R20 discharge it separately.
  ['rcd-clamp', 'RCD clamp', '#a78bfa', ['T1', 'D2', 'C15']],
] as const;

/** Resolve the example's physical tags against the converted schematic and PCB. */
export function tagEmcFlyback(project: Project) {
  const { parts } = projectSchematicSymbols(project);
  const componentId = (ref: string) => {
    const matches = parts.filter((part) => part.ref === ref);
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
  return setProjectComponentTags(project, generated);
}
