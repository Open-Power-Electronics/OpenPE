import { createReferenceExample, referenceExampleSource } from './reference-examples';
import { copyExampleSource } from './example-copy';
import emcSource from './emc-flyback-example.json';
import pfcSource from './pfc-boost-stm32-example.json';
import powerSources from './power-examples.json';
import { serializeProject } from './project';
import { parseCircuitTree } from './circuit';
import { parseOwnedSExpr } from './sexpr';
import { homeExampleCatalog, type HomeExampleId } from './home-examples';
import { ownProjectData } from './immutable-project';
import {
  projectFromNativeFiles,
  type KiCadProjectFile,
  type KiCadProjectFiles,
} from './kicad-project';

type ExampleSource = { nativeFiles: { files: Pick<KiCadProjectFile, 'name' | 'source'>[] } };
// Keep only native records for the dense boards. Their editable projections
// are reconstructed on open, never while displaying a thumbnail.
const powerProjects = new Map(Object.entries(powerSources as Record<string, KiCadProjectFiles>));
const projectSources = new Map<HomeExampleId, ExampleSource>([
  ['emc-flyback-demo', emcSource],
  ['pfc-boost-stm32', pfcSource],
]);

export function createHomeExample(id: HomeExampleId, mapIdentifier?: (sourceId: string) => string) {
  const native = powerProjects.get(id);
  if (native)
    return copyExampleSource(serializeProject(projectFromNativeFiles(native)), mapIdentifier);
  const source = projectSources.get(id);
  return source
    ? copyExampleSource(JSON.stringify(source), mapIdentifier)
    : createReferenceExample(id, mapIdentifier);
}

/** Bundled thumbnails only. Opening still validates an independent project. */
export function previewHomeExample(id: HomeExampleId) {
  const entry = homeExampleCatalog.find((item) => item.id === id);
  if (!entry) throw new Error('Unknown example project.');
  const nativeFiles: ExampleSource['nativeFiles'] =
    powerProjects.get(id) ??
    projectSources.get(id)?.nativeFiles ??
    JSON.parse(referenceExampleSource(id)).nativeFiles;
  const sheet = nativeFiles.files.find((file) => file.name === entry.file + '.kicad_sch');
  if (!sheet) throw new Error('Missing example schematic.');
  return ownProjectData(parseCircuitTree(parseOwnedSExpr(sheet.source)));
}
