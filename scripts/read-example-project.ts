import { copyNativeExample, exampleNativeFiles } from '../lib/example-copy';
import { projectFromNativeExample } from '../lib/kicad-project';
import { exampleProvenance, readStandardExample } from './standard-examples.mjs';

export function readExampleFiles(id: string) {
  return exampleNativeFiles(readStandardExample(id));
}

/** Read the reviewed originals directly, preserving all native identities. */
export function readExampleProject(id: string) {
  return projectFromNativeExample(readExampleFiles(id), exampleProvenance(id));
}

/** Exercise the browser's fresh-identity copy operation without loading a build. */
export function createHomeExample(id: string) {
  return copyNativeExample(readExampleFiles(id), undefined, exampleProvenance(id));
}
