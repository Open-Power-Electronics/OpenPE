# Uniform API contract

[Documentation](../README.md) · [API reference](../API.md)

Use these rules for every [registered feature](../API.md#find-an-interface). For the design transaction behind an edit, see [Core](../CORE.md).

[Discovery](#selective-discovery) · [Host methods](#host-methods) · [Validation and lifecycle](#validation-and-lifecycle) · [Common notation and data](#common-notation-and-data) · [Examples](#examples) · [Sources and maintenance](#sources-and-maintenance)

[`api/capabilities.ts`](../../api/capabilities.ts) exports `createCapabilityHost()` and the capability types. Workbench creates one host per project and supplies its Core revision getter. Callers receive JSON copies, not mutable Core objects or reusable native file handles/grants. Native model references can still contain path-like design metadata.

## Selective discovery

| ID | Owner and kind | Optional input | Result |
| --- | --- | --- | --- |
| `capabilities.list` | `api` query | `{ids?:string[],prefix?:string,kind?:'query'/'command',includeSchema?:boolean}` | Matching capability descriptions with live availability, including the discovery query itself. |

Omit the input for full discovery, equivalent to `catalog()`. To look up a subset, first request a compact index with `includeSchema:false`. It omits `inputSchema`. Then request full schemas for the returned IDs you need before constructing arguments.

- `prefix` matches a literal prefix of 1–160 characters. Use `kind` to select only queries or commands.
- `ids` accepts 1–64 unique, exact IDs of 1–160 characters each. If any ID is unregistered, the request fails and lists the missing IDs. Refresh the index using a prefix or kind.
- All supplied filters must match. Unknown fields are rejected. The same authorization rules apply to every selection.

### Reusing known schemas

Live Agent instructions reuse the discovered index and complete tool definitions
within the current turn, batching schema requests for required IDs not yet known.
Accepted edits, revision changes and an active simulation do not invalidate
argument schemas. Refresh only for an unseen capability, explicit registration
or plugin-lifecycle changes, or a host error reporting a missing, changed or
unavailable capability; scope the refresh to affected IDs or a domain. The host checks availability, schema, revision and lifecycle at every invocation.

## Host methods

| Method | Result and behaviour |
| --- | --- |
| `register(definition)` | Returns an unregister function. Rejects duplicate/invalid IDs, invalid owner/level combinations and unsupported schemas. Unregister aborts requests owned by that registration. |
| `catalog()` | Returns `CapabilityDescription[]` with current availability. Equivalent discovery is `query('capabilities.list')`. |
| `query(id, input?, options?)` | Returns `Promise<unknown>` for a registered query after JSON, schema and availability checks. Omitted input becomes `{}`. |
| `execute(id, input?, options?)` | Returns `Promise<unknown>` for a registered command after revision, JSON, schema and availability checks. The handler performs domain/native checks. |
| `emit(type, data)` | Publishes a bounded JSON event. Type starts with a letter and uses letters, digits, `.`, `_`, `:`, `-`, up to 128 characters. |
| `subscribe(listener)` | Returns an unsubscribe function. Receives ordered event copies; observer errors cannot interrupt other observers or committed edits. |
| `observe(after = 0)` | Returns `{cursor, events, truncated}`. `after` must be a nonnegative safe integer. Truncation requires a fresh state query. |
| `suspend(reason)` | Makes commands unavailable and aborts active requests; query handlers retain their own availability gates. Used while closing a project. |
| `resume()` | Restores a suspended host after a failed/cancelled close. |
| `dispose()` | Revokes registrations, aborts requests and clears observers/events. |

```ts
type CapabilityOptions = {
  signal?: AbortSignal;
  actor?: 'human' | 'agent' | 'system'; // Defaults to human.
  requestId?: string;
  expectedRevision?: string;
  resultDelivery?: Promise<boolean>; // Adapter acknowledgement for deferred lifecycle actions.
  onAfterResult?: (completion: Promise<void>) => void; // Drain accepted lifecycle actions at normal EOF.
  onProgress?: (data: JsonValue) => void; // Receive bounded progress for this Human invocation.
};

type CapabilityDescription = {
  id: string;
  kind: 'query' | 'command';
  description: string;
  inputSchema: Record<string, unknown> | boolean;
  mutation: false | 'document' | 'session' | 'external';
  review: 'none' | 'optional' | 'required';
  revision: 'project' | 'independent';
  owner: 'core' | 'host' | 'plugin' | 'api';
  level?: 'object' | 'operation' | 'task';
  plugin?: string;
  available: boolean;
  reason?: string;
};

type CapabilityEvent = {
  seq: number;
  time: string; // ISO timestamp.
  type: string;
  data: JsonValue;
};
```

Registration additionally supplies `handler(input, context)`, optional `available() => true | false | string`, and required owner and optional mutation/review/revision/level/plugin metadata. Handler context contains `signal`, `actor`, `requestId`, optional `expectedRevision`, `emit` and `afterResult(action)`. A command may defer one workspace lifecycle action until its result is delivered; queries cannot defer actions. Omitted mutation/review/revision default to `false`/`none`/`project`; every registration must declare its owner explicitly. Only session commands may declare `revision: 'independent'`; unknown policies fail registration. Plugin ownership requires a nonblank plugin ID, and other owners cannot declare one. Queries cannot declare a truthy mutation.

`owner` identifies the implementing layer; `level` identifies a domain abstraction. Neither grants permission. `mutation` describes possible effects rather than promising that every call changes a document. A no-op can leave the revision/undo unchanged. The [feature API tables](../API.md#find-an-interface) use `O` for object-level, `P` for operation-level and `—` for no level. There are no task-level registrations. Commands that change designs, Source/ordinary-file drafts, applied rule severities or external files declare `review: 'optional'`. Presentation controls declare `review: 'none'`. The Agent adapter enforces Review and Auto.

## Validation and lifecycle

The numeric schema subset includes positive finite `multipleOf`, using the document
validators' four-decimal quotient tolerance for binary division noise. PCB
property schemas in [`core/layout-property-schemas.ts`](../../core/layout-property-schemas.ts)
are generated from the canonical definitions in `scripts/build-format.mjs`.
Repeated shapes use functions that return independent objects. Generation
checks the expanded JSON against every canonical field before registration. Complete Core
validation still checks object associations, aggregate limits and native geometry.

Inputs/results must be finite JSON. Defaults are 32 MiB per input/result, nesting depth at most 128, 64 KiB per event and 256 retained events. Host options can change `maxDataBytes`, `maxEventBytes`, `eventLimit` (clamped to 1–2,000), `now` and `revision`. Inputs use the bounded interpreted JSON Schema subset in [`api/capability-schema.ts`](../../api/capability-schema.ts); unsupported keywords fail registration. Results are checked as bounded JSON; there is no registered output-schema field.

The mounted host rejects a project-dependent command whose supplied `expectedRevision` differs from the current Core revision, checking again after synchronous availability and start observers before calling the handler. Core checks direct calls too; asynchronous library handlers recheck after loading. `simulation.cancel` and `powerSimulation.cancel` declare `revision: 'independent'`: Stop changes only the originating project's simulation session and ignores project revision hints, while retaining schema, review, availability, cancellation and close/disposal gates. Other commands retain the default project policy. Revisions are **strings at this boundary**, including changes to Source drafts and editing barriers. A revision does not version all presentation/plugin state. Actor metadata does not bypass review, Source gates, plugin lifecycle or native grants.

Successful invocation emits `capability.started` and then `capability.completed`; handler failure/cancellation emits `capability.failed`/`capability.cancelled`. These events contain `{id, requestId, actor}` and failure/cancellation adds a bounded `message`. Pre-handler validation failures can reject before `started`. Registration, unregistration, suspension and resumption emit their own events. Cancellation is cooperative: adapters must honour the supplied signal; it is not a rollback of completed external writes.

A Human caller may register `onProgress` for a single invocation. Its handler
can deliver bounded JSON through `context.reportProgress` while that call is
active. Progress stays with the caller and is omitted from observation and
Agent transport.

Unknown IDs, wrong query/command kind, invalid input, stale revisions, unavailable handlers and domain failures reject the promise with an `Error`. Cancellation commonly uses `AbortError`. There is no uniform typed error-code enumeration across all capabilities.

## Common notation and data

In tables, `?` means optional, `{}` means no input fields, `string[]` means an array and unions use `/` to keep cells readable. Except where specified, schemas reject extra properties. Numbers are finite. Geometry uses millimetres, angles degrees and simulation time seconds. Callers should use the intended editor grid (1.27 mm in Schematic). Placement, Properties, wire and annotation handlers apply their shared domain snapping rules; do not assume every movement delta or explicit pivot is snapped by the API. The Layout host does not inject its displayed spacing into command arguments.

```ts
type JsonValue = null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue };
type Point = { x: number; y: number };
type RevisionResult = { revision: string };
type EditResult = RevisionResult & { selection?: string[] };
type NativeFiles = {
  entry: string;
  files: { name: string; source: string; encoding?: 'latin1' | 'fcstd' }[];
};
type CoreMetadata = {
  revision: string;
  editingBlocked: string | null;
  sourceDraft: string | null;
  sourceError: string;
  canUndo: boolean;
  canRedo: boolean;
  undoDepth: number;
  redoDepth: number;
};
type ProjectSnapshot = CoreMetadata & { project: CanonicalProject | null };
```

Canonical component simulation records include optional `modelSource: "basic" | "external"` for the active model choice, optional `passiveModel: "R" | "C" | "L"` (native `OpenPE.PassiveModel`), optional sourceType: "DC" | "PULSE" | "SIN" (native OpenPE.SourceType) for the intrinsic voltage waveform, and optional `initialVoltage` (capacitors) and `initialCurrent` (inductors) string parameters. Properties and Agent field edits retain these through the existing `part.properties` command and native fields; no separate execution permission is added.

`CanonicalProject` means the validated private JSON query/snapshot representation defined by [Project files and Source](../projects/README.md) and [`lib/project/document.ts`](../../lib/project/document.ts). A single-file query returns a canonical project containing that schematic. It is not a public on-disk design format. Native user projects remain KiCad file sets. `project.source` and `source.get().source` serialize this private representation; `source.files` supplies the actual native text files shown in Source.

Agent observations omit optional native backing from canonical projects and
historical Source; `source.files` excludes model/log bodies. Human GUI reads retain
complete native data. Agent result envelopes report `sourcePending` and
`draftCharacters` with `sourceDraft:null` and generic Source diagnostics, so invalid
aggregate drafts cannot expose private parser excerpts. Explicit native design
text remains available through `source.files`.

Agent project/Source replacements reject explicitly supplied model/log bodies and
retain protected native files internally from accepted Core state when omitted.
This preserves exact bytes without returning them or introducing placeholder data.
Protected GUI Source drafts require review in the editor before Agent commands
can apply/discard them or implicitly apply them through Save/view/export. Known
history restoration and native resource pickers remain bounded host operations.

Core IDs are generally 1–200 characters; Core `Point` coordinates are bounded to ±100,000 mm. Specific operations can impose narrower bounds. Discover the full `inputSchema` for exact lengths, enums and nested limits.

## Examples

These examples run inside an adapter that already holds the originating project's `CapabilityHost`. They do not create a second document host or bypass Agent review.

### Discover and edit a component

```ts
const catalog = await host.query('capabilities.list');
const snapshot = (await host.query('project.snapshot')) as ProjectSnapshot;
// schematicId and partId come from this project's current query results.
const result = await host.execute(
  'part.properties',
  { schematicId, partId, value: '10k' },
  { actor: 'human', expectedRevision: snapshot.revision },
);
```

### Edit one native Source file

```ts
const files = (await host.query('source.files')) as NativeFiles;
const selected = files.files.find((file) => file.name === selectedNativeName);
if (!selected) throw new Error('Select a loaded native file.');
const before = (await host.query('project.snapshot')) as ProjectSnapshot;
await host.execute(
  'source.updateFile',
  {
    name: selected.name,
    source: editedNativeText,
  },
  { expectedRevision: before.revision },
);

// Draft changes also advance the revision. Read it again before Apply.
const pending = (await host.query('project.snapshot')) as ProjectSnapshot;
await host.execute('source.apply', {}, { expectedRevision: pending.revision });
```

### Submit an Agent command

Invoke `openpe_execute` against the current project state; no revision argument is accepted. Use `schematic.drag` to reposition a component and retain its wired connections; `schematic.move` leaves unselected wires in place. Deltas are millimetres. Placeholder IDs below must be replaced with the queried project identities.

```json
{
  "name": "schematic.drag",
  "input": {
    "schematicId": "<schematic-id>",
    "ids": ["<part-id>"],
    "delta": { "x": 1.27, "y": 0 }
  }
}
```

### Open and configure simulation

```ts
await host.execute('simulation.show');
const catalogAfterMount = await host.query('capabilities.list');
// Confirm simulation.configure/run are registered and currently available.
await host.execute('simulation.configure', {
  config: { stop: 0.01, step: 0.0000002 },
});
// Invoke Run against the current project state after configuration.
```

## Sources and maintenance

| Interface | Implementation source |
| --- | --- |
| Host, catalog, JSON bounds and schema interpreter | [`api/capabilities.ts`](../../api/capabilities.ts), [`api/capability-schema.ts`](../../api/capability-schema.ts) |
| Core registration, query/command schemas and results | [`core/register-project.ts`](../../core/register-project.ts), [`core/project-core.ts`](../../core/project-core.ts), [`core/layout-commands.ts`](../../core/layout-commands.ts) |
| Rule-check results, thresholds and engines | [`lib/design-rule-checks.ts`](../../lib/design-rule-checks.ts), [`lib/schematic/erc.ts`](../../lib/schematic/erc.ts), [`lib/pcb/checks/drc.ts`](../../lib/pcb/checks/drc.ts) |
| Workspace/native/history ports | [`lib/workbench-capabilities.ts`](../../lib/workbench-capabilities.ts), [`components/Workbench.tsx`](../../components/Workbench.tsx) |
| Official libraries | [`lib/library-capabilities.ts`](../../lib/library-capabilities.ts), [`lib/library/catalog.ts`](../../lib/library/catalog.ts) |
| Embedded symbol/footprint authoring | [`lib/schematic/symbol-drawing.ts`](../../lib/schematic/symbol-drawing.ts), [`lib/footprint-drawing.ts`](../../lib/footprint-drawing.ts) |
| Bundled/provider lifecycle | [`lib/workbench-plugins.ts`](../../lib/workbench-plugins.ts), [`lib/provider-plugin-capabilities.ts`](../../lib/provider-plugin-capabilities.ts) |
| Resident simulation and waveform handlers | [`plugins/spice-simulation/renderer/simulation-capabilities.ts`](../../plugins/spice-simulation/renderer/simulation-capabilities.ts), [`plugins/spice-simulation/renderer/SimulationDialog.tsx`](../../plugins/spice-simulation/renderer/SimulationDialog.tsx), [`components/analysis/SimulationWaveforms.tsx`](../../components/analysis/SimulationWaveforms.tsx) |
| Resident Pulsim handlers | [Power simulation](../../plugins/power-simulation/renderer/power-capabilities.ts) and [shared waveform commands](../../components/analysis/waveform-capabilities.ts) |
| Resident Layout Thermal handlers | [`plugins/layout-thermal/renderer/thermal-capabilities.ts`](../../plugins/layout-thermal/renderer/thermal-capabilities.ts), [`plugins/layout-thermal/renderer/ThermalSimulation.tsx`](../../plugins/layout-thermal/renderer/ThermalSimulation.tsx), [`plugins/layout-thermal/domain/thermal.ts`](../../plugins/layout-thermal/domain/thermal.ts) |
| Layout Parasitics | [`plugins/layout-parasitics/renderer/capabilities.ts`](../../plugins/layout-parasitics/renderer/capabilities.ts), [`domain/copper-sheet.ts`](../../plugins/layout-parasitics/domain/copper-sheet.ts), [`domain/analysis.ts`](../../plugins/layout-parasitics/domain/analysis.ts), [`domain/network.ts`](../../plugins/layout-parasitics/domain/network.ts), [`LayoutParasiticsPanel.tsx`](../../plugins/layout-parasitics/renderer/LayoutParasiticsPanel.tsx) |
| Power Integrity | [Queries](../../plugins/power-integrity/renderer/capabilities.ts), [DC model](../../plugins/power-integrity/domain/dc.ts), [field model](../../plugins/power-integrity/domain/field.ts) |
| EMC Analysis | [Queries and export](../../plugins/emc-analysis/renderer/capabilities.ts), [layout](../../plugins/emc-analysis/domain/layout.ts), [review](../../plugins/emc-analysis/domain/review.ts) |
| Agent tool envelopes and review | [`server/agent/agent-capabilities.mjs`](../../server/agent/agent-capabilities.mjs), [`lib/agent/chat-stream.ts`](../../lib/agent/chat-stream.ts) |
| Agent identities and connection labels | [`lib/agent/providers.ts`](../../lib/agent/providers.ts); generated [`server/generated/agent-provider-format.mjs`](../../server/generated/agent-provider-format.mjs) |
| Local HTTP and native bridge | [`server/index.mjs`](../../server/index.mjs), [`electron/preload.cjs`](../../electron/preload.cjs), [`lib/bridge.ts`](../../lib/bridge.ts) |

Update this reference when registered IDs, schemas, metadata, results, routes, bridge methods or lifecycle gates change. Runtime `capabilities.list` remains authoritative for an individual mounted project's schema and availability. Architecture diagram nodes describe responsibilities; callable interfaces use the exact registered IDs. No `/api/capabilities` route is registered. Keep [Core](../CORE.md), [Architecture](../ARCHITECTURE.md) and the relevant subsystem contract aligned with the implementation.
