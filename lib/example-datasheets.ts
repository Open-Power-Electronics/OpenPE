import catalog from '../resources/example-catalog/ic-datasheets.json';
import { projectSchematicPages, type Project } from './project/model';
import { partFootprint } from './library/catalog';
import { child, val } from './kicad/sexpr';

export type ICDatasheetRecord = {
  $schema: string;
  schema_version: string;
  example: { id: string; file: string; title: string; topology: string };
  ic: {
    manufacturer: string;
    family: string;
    reference: string;
    schematic_value: string;
    symbol_library_id: string;
    footprint: string;
    package: string;
    datasheet_variant: string;
  };
  datasheet: {
    title: string;
    document_number: string;
    revision: string | null;
    published_month: string;
    product_url: string;
    source_url: string;
    filename: string;
    sha256: string;
    bytes: number;
    page_count: number;
    downloaded_on: string;
  };
  extraction: { method: string; reviewed_on: string; scope: string; notes: string[] };
  parameters: Record<
    string,
    {
      category: string;
      unit: string;
      values: { min: number | null; typ: number | null; max: number | null };
      conditions: string;
      source: { page: number; section: string; row: string };
      notes?: string;
    }
  >;
};

export type ProjectDatasheetContext = {
  version: 1;
  projectId: string | null;
  exampleId: string | null;
  status: 'available' | 'not-example' | 'controller-mismatch';
  basis: 'validated-project';
  bindings: { schematicId: string; partId: string; reference: string }[];
  record: ICDatasheetRecord | null;
};

// Imported lazily by the workbench; build-format validates these exact records.
// There is no filesystem, URL resolver, model compiler or editable data owner here.
// JSON array inference adds optional undefined keys across differing parameter
// maps; build-format validates every record against the exact record schema.
const records = catalog as unknown as readonly ICDatasheetRecord[];

/** Fixed host resource identity; never accepts a path or download URL. */
export function datasheetRecord(id: string): ICDatasheetRecord | null {
  const record = records.find((record) => record.example.id === id);
  return record ? structuredClone(record) : null;
}

export function projectDatasheetContext(project: Project | null): ProjectDatasheetContext {
  const identity = (part: NonNullable<Project['schematic']['parts']>[number]) =>
    (part.raw && val(child(part.raw, 'lib_id'))) || part.libId;
  const parts = project
    ? projectSchematicPages(project).flatMap(({ circuit }) =>
        circuit.parts.map((part) => ({ part, schematicId: circuit.id })),
      )
    : [];
  const matches = (part: Project['schematic']['parts'][number], record: ICDatasheetRecord) =>
    identity(part) === record.ic.symbol_library_id &&
    part.value === record.ic.schematic_value &&
    partFootprint(part) === record.ic.footprint;
  const candidates = records.filter((item) =>
    parts.some(({ part }) => identity(part) === item.ic.symbol_library_id),
  );
  const matching = candidates.filter((item) => parts.some(({ part }) => matches(part, item)));
  // A singular record cannot represent multiple different controllers. Native
  // identity, rather than private example provenance, selects reviewed evidence.
  const record =
    matching.length === 1 ? matching[0] : candidates.length === 1 ? candidates[0] : null;
  const bindings = record
    ? parts
        .filter(({ part }) => matches(part, record))
        .map(({ part, schematicId }) => ({
          schematicId,
          partId: part.id,
          reference: part.ref,
        }))
    : [];
  return {
    version: 1,
    projectId: project?.id ?? null,
    exampleId: record?.example.id ?? null,
    status: !record ? 'not-example' : bindings.length ? 'available' : 'controller-mismatch',
    basis: 'validated-project',
    bindings,
    // Return independent wrappers; callers cannot mutate the bundled catalog.
    record: record && bindings.length ? structuredClone(record) : null,
  };
}
