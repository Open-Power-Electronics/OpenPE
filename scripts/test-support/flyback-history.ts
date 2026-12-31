import assert from 'node:assert/strict';
import { cp, lstat } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { modelCadFromProject } from '../../lib/assembly/cad/geometry';
import { serializeProject, projectFromNativeFiles } from '../../lib/project/model';
import type { KiCadProjectFiles } from '../../lib/kicad/project';
import { ProjectHistory } from '../../server/project-history.mjs';

const require = createRequire(import.meta.url);
const { FileGrants } = require('../../electron/file-grants.cjs');
const { readNativeProject } = require('../../electron/native-project.cjs');

// Offline test fixture only. Use the same command registrations for both scripted
// actors. The original Home project, the user's profile and providers stay out of it.
export async function prepareFlybackHistory(directory: string) {
  const design = path.join(directory, 'design');
  const profile = path.join(directory, 'profile');
  const original = path.resolve('examples/emc-flyback');
  await cp(original, design, {
    recursive: true,
    force: false,
    errorOnExist: true,
    filter: async (file) => {
      const item = await lstat(file);
      if (item.isSymbolicLink() || (!item.isFile() && !item.isDirectory()))
        throw new Error('Expected regular EMC Flyback fixture files.');
      return (
        !['schematic-spice', 'datasheets'].includes(path.basename(file)) &&
        !file.endsWith('.kicad_prl')
      );
    },
  });
  const file = path.join(design, 'emc-flyback.kicad_pro');
  const native: KiCadProjectFiles = await readNativeProject(file, process.cwd());
  const project = projectFromNativeFiles(native);
  const board = project.pcb!;
  const grants = new FileGrants();
  const id = grants.create(file);
  const git = new ProjectHistory(profile, grants);
  const steps: { name: string; input: object }[] = [];
  function command(name: string, input: object) {
    steps.push({ name, input });
  }
  const part = (reference: string) => {
    const symbol = project.schematic.parts.find((part) => part.ref === reference);
    assert.ok(symbol, 'Missing ' + reference);
    return symbol;
  };
  const drag = (refs: string[], x: number, y: number) => {
    const selection = refs.map((ref) => {
      const footprint = board.footprints.find((item) => item.symbolId === part(ref).id);
      assert.ok(footprint, 'Missing footprint for ' + ref);
      return { kind: 'footprint', id: footprint.id };
    });
    return command('layout.drag', {
      boardId: board.id,
      selection,
      delta: { x, y },
      clearance: 0.2,
      footprintPlacement: 'free',
    });
  };
  try {
    await git.create(id, serializeProject(project), 'EMC Flyback · reference');
    // Replace the lower GATE branch, moving R7 with its RG3 connection intact.
    const schematicId = project.schematic.id;
    const leads = project.schematic.wires.filter(
      ({ a, b }) =>
        (a.y === 137.16 && b.y === 137.16 && a.x === 184.15 && b.x === 187.96) ||
        (a.x === 187.96 && b.x === 187.96 && a.y === 127 && b.y === 137.16),
    );
    assert.equal(leads.length, 2);
    command('schematic.delete', { schematicId, ids: leads.map((w) => w.id) });
    command('schematic.drag', { schematicId, ids: [part('R7').id], delta: { x: 0, y: 5.08 } });
    command('schematic.wire', {
      schematicId,
      points: [
        { x: 184.15, y: 142.24 },
        { x: 187.96, y: 142.24 },
        { x: 187.96, y: 127 },
      ],
    });
    for (const [ref, value] of [
      ['R5', '6.8R'],
      ['R6', '33R'],
    ] as const)
      command('part.properties', { schematicId, partId: part(ref).id, value });
    drag(['R5', 'R6', 'R7'], 0, -0.75);
    drag(['L2'], 0, -3);
    drag(['J2'], 0, 3);
    drag(['U4', 'C23', 'C24'], -1.5, 0);
    drag(['C18'], 2, 0);
    const cover = modelCadFromProject(project)?.objects.find(
      (item) => item.name === 'Transparent cover',
    );
    assert.ok(cover);
    for (const z of [38, 30])
      command('modelCad.update', {
        boardId: board.id,
        object: { ...cover, position: { ...cover.position, z } },
      });
    const savedEntries = async () => {
      const reader = new ProjectHistory(profile, grants);
      try {
        return (await reader.list(id)).commits;
      } finally {
        reader.close();
      }
    };
    return { design, profile, file, steps, savedEntries };
  } finally {
    git.close();
  }
}
