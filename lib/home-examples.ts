import manifest from '../resources/example-catalog/home-manifest.json';

// The list needs only metadata. Cards load drawings separately from editable projects.
export const homeExamples = manifest.examples;
export const homeReferences = manifest.references;
export const homeExampleCatalog = [...homeExamples, ...homeReferences];
export type HomeExampleId = (typeof homeExampleCatalog)[number]['id'];

// Catalog directories are independent of the retained native project stems.
export function homeExampleNativePath(id: HomeExampleId) {
  const entry = homeExampleCatalog.find((entry) => entry.id === id);
  if (!entry) throw new Error('Unknown example project.');
  const sourceRoot = manifest.sourceRoots[entry.root as keyof typeof manifest.sourceRoots];
  if (!sourceRoot) throw new Error('Unknown example source root.');
  return `${sourceRoot}/${entry.directory}/${entry.file}.kicad_pro`;
}
