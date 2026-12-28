import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readExampleProject } from './read-example-project';
import { homeExamples, homeExampleNativePath } from '../lib/home-examples';
import { projectSchematicPages } from '../lib/kicad/project';
import { readProjectModelFile } from '../server/project/model-files.mjs';
import {
  spiceCircuitForPages,
  buildSpiceDeck,
  defaultTransient,
} from '../plugins/spice-simulation/domain/spice';
import models from '../resources/power-models-lock.json';

export async function verifyPowerModel(
  { id, file }: { id: string; file: string },
  project = readExampleProject(id),
) {
  const model = models.projects[file as keyof typeof models.projects];
  assert.ok(model, file);
  assert.deepEqual(project.simulationModels, [model], file);
  const filename = path.resolve(homeExampleNativePath(id));
  if (!(await readProjectModelFile(filename, model)))
    throw new Error(`Missing ${file} library ${model.file}. Restore the checked-in file.`);
  const circuit = spiceCircuitForPages(projectSchematicPages(project));
  assert.deepEqual(buildSpiceDeck(circuit, defaultTransient(circuit)).modelIds, [model.id], file);
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  for (const entry of homeExamples) await verifyPowerModel(entry);
