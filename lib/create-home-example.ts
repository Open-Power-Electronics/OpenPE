import { createReferenceExample, referenceExampleSource } from './reference-examples';
import { copyExampleSource } from './example-copy';
import emcSource from './emc-flyback-example.json';
import { parseCircuitTree } from './circuit';
import { parseOwnedSExpr } from './sexpr';
import { homeExampleCatalog, type HomeExampleId } from './home-examples';
import { ownProjectData } from './immutable-project';
import type { KiCadProjectFiles } from './kicad-project';

export function createHomeExample(id: HomeExampleId, mapIdentifier?: (sourceId: string) => string) {
  return id === 'emc-flyback-demo'
    ? copyExampleSource(JSON.stringify(emcSource), mapIdentifier)
    : createReferenceExample(id, mapIdentifier);
}

/** Bundled thumbnails only. Opening still validates an independent project. */
export function previewHomeExample(id: HomeExampleId) {
  const entry = homeExampleCatalog.find((item) => item.id === id);
  if (!entry) throw new Error('Unknown example project.');
  const { nativeFiles }: { nativeFiles: KiCadProjectFiles } =
    id === 'emc-flyback-demo' ? emcSource : JSON.parse(referenceExampleSource(id));
  const sheet = nativeFiles.files.find((file) => file.name === entry.file + '.kicad_sch');
  if (!sheet) throw new Error('Missing example schematic.');
  return ownProjectData(parseCircuitTree(parseOwnedSExpr(sheet.source)));
}
