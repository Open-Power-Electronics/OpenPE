import type { Project } from '@/lib/project/model';

// Before a project has been read, keep dots in the name and drop only the
// native file extension. A saved title takes precedence as soon as it is known.
export function projectDisplayName(filename: string, project?: Project | null) {
  return (
    project?.name?.trim() ||
    project?.schematic.title.trim() ||
    filename.replace(/\.kicad_(?:pro|sch|pcb)$/i, '')
  );
}
