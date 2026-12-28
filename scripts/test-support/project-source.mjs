import { tsImport } from 'tsx/esm/api';

// Plain Node checks share one TypeScript entry point for the native fixtures.
export const { readExampleProject, createHomeExample } = await tsImport(
  '../read-example-project.ts',
  import.meta.url,
);
const { exampleProject } = await tsImport('../../lib/project/example.ts', import.meta.url);
const { serializeProject } = await tsImport('../../lib/project/model.ts', import.meta.url);

/** Only workspace, recovery and IPC fixtures need a serialized document. */
export function exampleWorkspaceSource(id) {
  return serializeProject(readExampleProject(id));
}

// Prepare the native copies in Node. Browser fixtures receive only the
// serialized projects, never the filesystem-backed Home reader.
export async function modelParameterSources(...types) {
  const { parameterizedHomeProject } = await tsImport(
    '../../tests/fixtures/model-parameters.ts',
    import.meta.url,
  );
  return Object.fromEntries(
    types.map((type) => [type, serializeProject(parameterizedHomeProject(type))]),
  );
}

/** Small programmatic format fixture, with no independent example files. */
export function formatTestProjectSource() {
  return serializeProject(exampleProject());
}
