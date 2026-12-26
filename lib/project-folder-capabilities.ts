import type { CapabilityHost } from '../api/capabilities';
import type { ProjectFolderQuery } from './project-folder';

export type ProjectFolderPorts = {
  available: () => boolean | string;
  query: (query: ProjectFolderQuery, signal: AbortSignal) => Promise<unknown>;
};

const name = { type: 'string', minLength: 1, maxLength: 1024 };
const position = { type: 'integer', minimum: 1 };
const definitions = [
  {
    kind: 'list',
    description:
      'List one level of the project folder the user chose, or of a folder inside it. Hidden files, links and files ignored by Git are left out.',
    properties: { folder: name },
    required: [],
  },
  {
    kind: 'search',
    description:
      'Search the project folder for one literal phrase, ignoring case. By content it covers text, PDF, .docx and .xlsx files and returns each file with its line, page, or sheet and row. By name it matches file paths. Try short key terms. With complete:false or a note, some files were not searched.',
    properties: {
      query: { type: 'string', minLength: 1, maxLength: 200 },
      by: { enum: ['content', 'name'], default: 'content' },
      folder: name,
    },
    required: ['query'],
  },
  {
    kind: 'read',
    description:
      'Read part of one file in the project folder, by exact name. start and end count lines in text and .docx files, pages in a PDF and rows in a sheet. A call returns at most 400 lines or rows and 64 KiB.',
    properties: {
      name,
      sheet: { type: 'string', minLength: 1, maxLength: 100 },
      start: position,
      end: position,
    },
    required: ['name'],
  },
] as const;

/** Queries only. A project registers them while it has a project folder. */
export function registerProjectFolderCapabilities(
  host: CapabilityHost,
  ports: () => ProjectFolderPorts,
) {
  const disposers = definitions.map(({ kind, description, properties, required }) =>
    host.register<Record<string, unknown>>({
      id: `project.folder.${kind}`,
      kind: 'query',
      owner: 'host',
      description,
      inputSchema: {
        type: 'object',
        properties,
        required: [...required],
        additionalProperties: false,
      },
      available: () => ports().available(),
      handler: (input, { signal }) =>
        ports().query({ ...input, kind } as ProjectFolderQuery, signal),
    }),
  );
  return () => {
    for (const dispose of disposers) dispose();
  };
}
