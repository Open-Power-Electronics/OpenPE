import manifest from '../resources/example-catalog/manifest.json';

// The list needs only names and descriptions until a project is selected.
export type ReferenceExampleId = (typeof manifest.examples)[number]['id'];
export const referenceExamples = manifest.examples;
