import { lstat, readFile, realpath } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { homeExampleCatalog, homeExampleNativePath } from '../lib/home-examples';
import { referenceExamples } from '../lib/reference-catalog';
import { readExampleProject } from './read-example-project';
import { prepareReferenceModels } from './download-example-models';
import { verifyEmcFlybackModels } from './verify-emc-flyback-models';
import {
  prepareExampleFootprints,
  verifyExampleFootprints,
} from '../server/example-footprints.mjs';
import { readProjectModelFile } from '../server/project-model-files.mjs';
import { prepareStepPreviews } from './prepare-step-meshes.mjs';

const workspace = fileURLToPath(new URL('../', import.meta.url));
const normalize = (file: string) => (process.platform === 'win32' ? file.toLowerCase() : file);

async function prepareDefaultExamples(sidecars: boolean) {
  const footprints = await verifyExampleFootprints();
  const previews = await prepareStepPreviews();
  const notice = path.join(workspace, 'public/licenses/ti-models.txt');
  const noticeInfo = await lstat(notice);
  if (
    !noticeInfo.isFile() ||
    noticeInfo.isSymbolicLink() ||
    noticeInfo.size < 1 ||
    noticeInfo.size > 128_000 ||
    normalize(await realpath(notice)) !== normalize(notice)
  )
    throw new Error('The original model notice must be a bounded regular build asset.');
  await readFile(notice);
  for (const entry of homeExampleCatalog) {
    const destination = path.join(workspace, homeExampleNativePath(entry.id));
    const project = readExampleProject(entry.id);
    if (sidecars) await prepareExampleFootprints(project, destination);
    if (entry.id === 'emc-flyback-demo') {
      await verifyEmcFlybackModels(project);
      continue;
    }
    if (referenceExamples.some((reference) => reference.id === entry.id)) {
      await prepareReferenceModels(project, entry.id, sidecars);
      if (!sidecars) continue;
    }
    for (const model of project.simulationModels ?? [])
      if (!(await readProjectModelFile(destination, model)))
        throw new Error(
          `Missing prepared example model ${model.id}. Run npm run simulation:download-examples.`,
        );
  }
  return { examples: homeExampleCatalog.length, footprints, previews };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const sidecars = process.argv.length === 3 && process.argv[2] === '--sidecars';
  if (process.argv.length > 2 && !sidecars)
    throw new Error('Usage: node --import tsx scripts/prepare-default-examples.ts [--sidecars]');
  const result = await prepareDefaultExamples(sidecars);
  console.log(
    `Verified ${result.examples} original native examples, ${result.footprints} pinned footprint/model assets and ${result.previews} STEP preview meshes.`,
  );
}
