import { emptyCircuit } from '../circuit';
import { defaultComponentTag } from '../component-tags';
import { projectNativeFiles, setProjectComponentTags } from '../kicad/project';
import { createEmptyPCB } from '../pcb/layout';
import { createProject, type Project } from './model';

export const DEFAULT_PROJECT_NAME = 'Untitled project';
export const DEFAULT_PROJECT_FILENAME = 'untitled.kicad_pro';

export function createBlankProject(): Project {
  const schematic = emptyCircuit();
  schematic.title = 'Schematic 1';
  const project = {
    ...createProject(schematic),
    name: DEFAULT_PROJECT_NAME,
    pcb: createEmptyPCB(),
  };
  return setProjectComponentTags(
    { ...project, nativeFiles: projectNativeFiles(project, DEFAULT_PROJECT_FILENAME) },
    [defaultComponentTag()],
  );
}
