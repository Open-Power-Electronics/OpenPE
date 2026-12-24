import assert from 'node:assert/strict';
import { projectSchematicPages, withEditedNativeSchematic } from '../lib/kicad-project';
import type { Project } from '../lib/project';

// The balancer root only has sheet blocks. Always exercise a real drawing change.
export function firstExampleComponent(project: Project) {
  for (const page of projectSchematicPages(project)) {
    const part = page.circuit.parts.find((candidate) => !candidate.ref.startsWith('#'));
    if (part) return { page, part };
  }
  assert.fail('Expected a fitted component in ' + project.name);
}

export function moveExampleComponent(project: Project) {
  const { page, part } = firstExampleComponent(project);
  const schematic = {
    ...page.circuit,
    parts: page.circuit.parts.map((item) => (item === part ? { ...item, x: item.x + 1.27 } : item)),
  };
  if (!page.parentId) return { ...project, schematic };
  const moved = withEditedNativeSchematic(project, schematic);
  assert.notEqual(moved.nativeFiles, project.nativeFiles);
  return moved;
}
