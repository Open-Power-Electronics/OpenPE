import { createReferenceExample, referenceExampleSource } from './reference-examples';
import { copyExampleSource } from './example-copy';
import emcSource from './emc-flyback-example.json';
import pfcSource from './pfc-boost-stm32-example.json';
import { parseCircuitTree } from './circuit';
import { parseOwnedSExpr } from './sexpr';
import { homeExampleCatalog, type HomeExampleId } from './home-examples';
import { ownProjectData } from './immutable-project';
import type { KiCadProjectFile } from './kicad-project';

type ExampleSource = { nativeFiles: { files: Pick<KiCadProjectFile, 'name' | 'source'>[] } };
const projectSources = new Map<HomeExampleId, ExampleSource>([
  ['emc-flyback-demo', emcSource],
  ['pfc-boost-stm32', pfcSource],
]);

export function createHomeExample(id: HomeExampleId, mapIdentifier?: (sourceId: string) => string) {
  const source = projectSources.get(id);
  return source
    ? copyExampleSource(JSON.stringify(source), mapIdentifier)
    : createReferenceExample(id, mapIdentifier);
}

/** Bundled thumbnails only. Opening still validates an independent project. */
export function previewHomeExample(id: HomeExampleId) {
  const entry = homeExampleCatalog.find((item) => item.id === id);
  if (!entry) throw new Error('Unknown example project.');
  const { nativeFiles }: ExampleSource =
    projectSources.get(id) ?? JSON.parse(referenceExampleSource(id));
  const sheet = nativeFiles.files.find((file) => file.name === entry.file + '.kicad_sch');
  if (!sheet) throw new Error('Missing example schematic.');
  return ownProjectData(parseCircuitTree(parseOwnedSExpr(sheet.source)));
}
