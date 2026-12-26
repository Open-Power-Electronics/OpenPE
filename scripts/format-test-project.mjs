import { tsImport } from 'tsx/esm/api';

// Plain Node checks share one TypeScript entry point for the native fixtures.
export const { readExampleProject, createHomeExample } = await tsImport(
  './read-example-project.ts',
  import.meta.url,
);
const { exampleProject } = await tsImport('../lib/project-example.ts', import.meta.url);
const { serializeProject } = await tsImport('../lib/project.ts', import.meta.url);

/** Only workspace, recovery and IPC fixtures need a serialized document. */
export function exampleWorkspaceSource(id) {
  return serializeProject(readExampleProject(id));
}

/** Small programmatic format fixture, with no independent example files. */
export function formatTestProjectSource() {
  return serializeProject(exampleProject());
}
