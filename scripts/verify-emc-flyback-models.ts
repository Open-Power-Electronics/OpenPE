import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readExampleProject } from './read-example-project';
import { homeExampleNativePath } from '../lib/home-examples';
import { projectSchematicPages } from '../lib/kicad-project';
import { readProjectModelFile } from '../server/project-model-files.mjs';
import {
  spiceCircuitForPages,
  simulationSupportError,
} from '../plugins/spice-simulation/domain/spice';
import models from '../resources/emc-flyback-models-lock.json';

export async function verifyEmcFlybackModels(project = readExampleProject('emc-flyback-demo')) {
  const filename = path.resolve(homeExampleNativePath('emc-flyback-demo'));
  assert.deepEqual(project.simulationModels, models.models);
  for (const model of models.models) {
    if (!(await readProjectModelFile(filename, model)))
      throw new Error(
        'Missing EMC Flyback library ' + model.file + '. Restore the checked-in file.',
      );
  }
  assert.equal(simulationSupportError(spiceCircuitForPages(projectSchematicPages(project))), '');
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  await verifyEmcFlybackModels();
