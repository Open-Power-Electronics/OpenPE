import assert from 'node:assert/strict';
import { pinPositions, type Circuit } from '../../lib/circuit';
import { projectSchematicPages, withEditedNativeSchematic } from '../../lib/kicad/project';
import type { Project } from '../../lib/project/model';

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

export function connectorRowSeparator(circuit: Circuit) {
  const connectors = circuit.parts.filter(
    (part) => /^J\d+$/.test(part.ref) && /^Connector(?:_|:)/.test(part.libId),
  );
  const connectorIds = new Set(connectors.map((part) => part.id));
  const rowBottom = Math.max(
    ...connectors.flatMap((part) =>
      pinPositions(part, circuit.libraries[part.libId]).map((pin) => pin.y),
    ),
  );
  const circuitTop = Math.min(
    ...circuit.parts
      .filter((part) => !connectorIds.has(part.id) && !part.libId.startsWith('power:'))
      .flatMap((part) => [
        part.y,
        ...pinPositions(part, circuit.libraries[part.libId]).map((pin) => pin.y),
      ]),
  );
  assert.ok(circuitTop > rowBottom, 'The connector row is separate from the physical circuit.');
  return (rowBottom + circuitTop) / 2;
}
