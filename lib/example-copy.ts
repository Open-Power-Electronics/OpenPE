import { uid } from './circuit';
import { assemblyModel, readAssemblyArchive } from './assembly/freecad/document';
import { projectFromNativeExample, type KiCadProjectFiles } from './kicad/project';

/** Decode only the catalog's native UTF-8 files and bounded FreeCAD archives. */
export function exampleNativeFiles({
  entry,
  files,
}: {
  entry: string;
  files: { name: string; bytes: Uint8Array }[];
}): KiCadProjectFiles {
  const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
  return {
    entry,
    files: files.map(({ name, bytes }) =>
      name.endsWith('.FCStd')
        ? { name, source: readAssemblyArchive(bytes), encoding: 'fcstd' as const }
        : { name, source: decoder.decode(bytes) },
    ),
  };
}

/** Rebind drawing UUIDs, sheet paths, component tags and Assembly links before
 * parsing. The native reader then derives the matching board, net and project
 * identities from the new root sheet. No editable projection is serialized. */
export function copyNativeExample(
  native: KiCadProjectFiles,
  mapIdentifier: (sourceId: string) => string = uid,
  provenance: Record<string, unknown> = {},
  mode: 'editable' | 'admission' = 'editable',
) {
  const identifiers = new Map<string, string>();
  const collect = (id: string) => {
    if (!identifiers.has(id)) identifiers.set(id, mapIdentifier(id));
  };
  for (const file of native.files) {
    if (file.encoding === 'fcstd') {
      for (const body of assemblyModel(file.source).objects) collect(body.id);
    } else if (/\.kicad_(sch|pcb)$/.test(file.name)) {
      for (const [, id] of file.source.matchAll(
        /\(uuid\s+"?([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})"?\s*\)/gi,
      ))
        collect(id);
    }
  }
  return projectFromNativeExample(
    {
      entry: native.entry,
      files: native.files.map((file) => ({
        ...file,
        source: file.source.replace(
          /\b[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\b/gi,
          (id) => identifiers.get(id) ?? id,
        ),
      })),
    },
    provenance,
    mode,
  );
}
