# Core and shared capabilities

[Documentation](README.md)

Each open project has one framework-independent `ProjectCore`. It validates edits from both the GUI and Agent and commits them to the same history. See [Architecture](ARCHITECTURE.md) for host and storage boundaries, [Project files and Source](projects/README.md) for the original files and [API](API.md) for schemas and transports.

[Ownership](#document-ownership) · [Admission](#workspace-admission-and-snapshot-limits) · [Caches](#immutable-data-and-bounded-caches) · [Preparation](#preparing-a-transaction) · [Transactions](#query-command-and-event-contract) · [Capabilities](#registered-capabilities) · [Agent review](agent/tools.md#review-and-execution) · [Plugins](#plugin-boundary) · [Verification](#verification)

## Document ownership

`core/project-core.ts` owns immutable project state, its canonical private snapshot, Source drafts/errors, revision and bounded whole-project undo/redo. It imports pure domain functions, never React or Node I/O. Workbench subscribes through `useSyncExternalStore` and retains presentation, native/service adapters, CodeMirror histories and the current dirty-comparison baseline. DesktopWorkspace selects open projects and queues recovery writes.

A successful changed design creates one undo step, including PCB, extensions and model references. No-op or rejected commands leave design and history unchanged. Source drafts are separate from accepted content; applying them validates the complete native file set and commits once. Pending Source blocks conflicting edits, undo/redo and Git creation/restoration. Revisions also advance for draft/barrier changes, protecting newer work from stale preparation. [Source transactions](projects/source.md#source-transactions) defines file editing.

An accepted design change publishes internal `ProjectCoreEvent.edit` metadata with its initiating actor and command. The registered handler carries the actor through preparation, including deferred copper fills, to the actual publication. Direct editor actions default to human. Undo and redo identify their own initiator. Draft, barrier and materialization events carry no edit. Workbench uses this signal for [in-memory playback](projects/version-history.md#review-mode). Workbench owns the recording and Git stays behind the host ports.

[Restore this point](projects/version-history.md#restoring-a-point-on-the-timeline) truncates the session. Core ties each in-memory point to an accepted immutable project and its bounded undo stack by object identity. Loading a project invalidates prior points. Workbench checks the exact recording and target, then Core checks the revision, Source and close gates before reinstating the project and earlier undo stack. One `history.changed` event updates subscribers without recording a new edit. The restore clears redo and preserves the Save baseline. No point enters recovery, Git or Agent capabilities.

`previewSource()` validates the Source candidate without changing the draft, error, revision or history. Native application retains project identity and unrelated extensions while reading the explicit native project name. Native file drafts cannot add, replace or remove the read-only Assembly member. Whole-project restore validates the complete design. Project renaming is one validated whole-project edit behind the Source and close barriers; undo restores its previous name and native bytes.

`lib/project/blank.ts` supplies new-project admission with one empty schematic and PCB. The first solid creates the Assembly document. Core validates this complete candidate as the initial clean baseline; opening Layout or Assembly adds no design transaction. [Project files and Source](projects/records.md) defines the initial native files.

Advanced Model CAD uses a pure admission gate. `previewModelCadCommand()` returns an independent validated `{project,input}` candidate, materializing a Boolean result ID without publishing. The host prepares pending advanced shapes through its fixed CAD kernel and admits exact canonical keys with `acceptPreparedModelCadGeometry()`. The per-Core registry owns cloned geometry and is bounded to 64 entries/two million key characters. Central commit/materialization guards compare candidate shapes with current owned geometry or these proofs; direct commands, Source apply and `project.replace` cannot bypass preparation. Metadata/top-level pose and duplicates reuse unchanged shape keys. Native load is structurally validated, rejects obsolete recipes and clears prior proofs; undo/redo restore internally owned accepted snapshots. Preflight rechecks revision, Source and lifecycle state before the exact command commits once.

Dirty state compares native bytes at the current destination to the open/save baseline plus pending Source and ordinary-file drafts. Import metadata is not the dirty baseline. The private snapshot is for queries/IPC/recovery, while `source.files` supplies actual native Source. Public queries omit private backing snapshots, host filesystem destinations and grants; legitimate native model paths and portable relative references remain design data.

Workbench records the accepted open/save snapshot in Core for Revert project to last save. The operation restores this exact owned snapshot, including saved native bytes and fills, and clears native Source drafts in one publication. The accepted design before the revert remains available as one undo step. Only the current baseline is retained outside bounded undo history. A dirty project can recover its recorded baseline without restoring a destination or grant. Recovery without an accepted baseline must be saved before the action is available. The operation performs no native writes and exposes no Agent capability.

### Immutable data and bounded caches

Core detaches caller inputs and shares unchanged internally owned subtrees.
For a cloned draft, the copier compares the prototype, array length, ordered
keys and recursively detached values with the previous owned node. It only
allocates a replacement when they differ. Caller-supplied freezing establishes
no ownership. New preparation results are detached and validated before
publication. Canvas previews can submit complete private schematic/PCB candidates
through this same owner. Undo/redo reuse accepted snapshots and canonical Source.

#### Workspace admission and snapshot limits

For workspace admission, `importDocumentForAdmission` can freeze the freshly
reconstructed JSON model while checking its bounds. It accepts only text.
The original snapshot schema, canonical size, complete editor and native file
checks still run. The temporary handoff binds an owned project to its
workspace ID and exact input string. Desktop recovery checks every snapshot
and the complete envelope before exposing any handoff. The first snapshot
prepares its editor caches immediately. Later snapshots freeze the checked
tree and retain the private native parse, then register editor subtrees and
validate the owned project when its grant is ready. Reopening consumes
each private check once, after reacquiring the location or detaching the
project. A different ID or source requires a fresh parse. A failed reopen
discards the check and keeps the original recovery data. The title and first Core
mount share that result until registration. Drafts and baselines remain
separate.

An ordinary editable snapshot with a sheet hierarchy uses a private immutable
copy of its native file set for the duration of validation. Native checks and
the cross-sheet symbol index share one parse of those exact files. The returned
files stay independently editable. Editing a child requires fresh validation.

The workspace checks its 12-open-project limit before handing detached validated entries to the first Core mount through exact Source-bound identities. Registration and removal release them. Missing or mismatched entries use ordinary import. Recovery stores Source. Private parsing can certify primitive-source arrays within the applicable structural bounds. Public parsing remains mutable and independent.

Private snapshots are limited to 8 MB and 300,000 nodes. Snapshots that carry a native PCB and its projection support up to 48 MB and three million nodes. Both use exact UTF-8 bytes, including surrogate replacement, and a depth limit of 80. File-set validation retains its 96 MB aggregate limit even when exact owned file-local checks are reused.

#### Reuse and validation

Reuse canonical fingerprints, parsed/materialized trees, native chunks, pin transforms and validated file packets only for exact owned immutable inputs and their current context.

- The ownership registry records at most one successful schema function per exact owned node. A different function checks the node again. Failed checks leave the last success intact. The editor checks parts, wires, junctions, no-connects, labels, nets, tracks, arc tracks, vias, graphics and zones per record. Changed data, project UUID/reference/pin associations, file membership/collisions and aggregate bounds still validate.
- Validator generation rejects unfamiliar/context-dependent transformations and performs no runtime compilation under renderer CSP.
- An owned footprint retains one successful local validation for the exact schematic symbols, nets, layer stack and native PCB availability. Replacement or changed context rechecks the affected package. The board pass checks symbol links and UUID order and replays charges for custom pads, cached text and saved copper. It publishes these results only after the remaining board checks succeed. Whole-board reuse also requires unchanged native PCB availability. After a successful UUID comparison, a larger board can retain the complete set of project, CAD and schematic IDs. A different set repeats the ordered collision check.
- An edit that retains the same owned Model CAD extension can reuse its parameter checks and canonical Assembly XML. A replacement repeats preflight. Only identical owned bodies can reuse a geometry key, and changed advanced shapes still require exact host preparation.

#### Source, history and recovery

- The snapshot formatter reuses JSON-escaped field names during one encoding, with at most 256 names shorter than 64 characters. It retains up to three indentation depths per eligible owned node, with one entry per depth actually used. Values and key order come from the current input, including coordinates written in reverse key order.
- Active revisions retain the complete canonical Source string. Moving a project into undo or redo releases the cache's reference to that string. The validated JSON body retains shared chunks. Reading the revision again appends the final newline without reformatting the project. Open snapshots and saved baselines keep their own text.
- A generated root schematic or merged board shares rendered and JSON-escaped subtrees. Clean schematic preparation can prime those children without replacing the original file. The writer measures exact UTF-8 bytes including the final newline. Only its own NUL-free output can supply this measurement to file validation. Destination names, file membership and aggregate limits still apply.
- Inactive revisions retain the exact bodies and weak references to live writer packets. Reading a destination restores missing packets with the final newline in their original positions. Original files retain their unchanged text and metadata.
- On a board change, history keeps the accepted contours and drops cached generated and merged syntax trees for replaced filled zones, including their enclosing footprints. Records shared with the active board retain their trees. A new edit after undo can rebuild missing syntax from the immutable records.
- Each privately parsed native set records the declared root, project name and simulation model bindings. The writer edits a fresh settings object only when those fields or the destination filename change.
- Different lengths or differing embedded native text can rule out equal snapshots. Equality still requires the complete canonical Source, including private fields. Comparisons never materialize another destination.
- [Workbench dirty checks](../lib/project/native-dirty.ts) index one destination baseline by exact filename. File order can differ. The entry, full file set, text and encoding must match. A completed comparison applies only to the same internally owned project. A different saved Source or destination clears the index and its comparisons. Failed reads remain retryable.
- Bound indentation/destination variants to three. Public project conversion detaches the complete grouped document once, including nested metadata and copper. A cached board projection requires both the exact owned board and the exact owned root part list.
- A footprint record also checks its position in board order and whether it stores an explicit symbol link. Geometry determines network membership on every changed sheet. The same board can reuse a net record only with the same ordered drawing or when both projections have no drawing. A text record can reuse its own participation metadata only when it is the first occurrence of its UUID.
- Native parsing uses the exact owned file packet. Each import shares a private parse across validation and child-sheet lookup. Bundled browser examples attach detached conversion provenance before this validation. An editable import releases that parse before returning independent data. The receiving project checks its own hierarchy, group locks, UUIDs and footprint links.
- For a synchronous snapshot of an editable native project, the native writer validates the project and assembles the file set in the same call. The grouped snapshot undergoes its own schema, association and size checks. Every subsequent call checks the mutable input again.
- Optional preparation failures remain retryable and cannot reject a valid unchanged import. Clean baseline preparation retains original bytes.
- Recovery may reuse the recorded save Source only when its embedded native packet is exactly the packet for the current entry name. Generated or redirected entries materialize their own validated bytes. A new baseline replaces the prepared recovery value.

#### Schematic and board data

- For a native schematic or PCB root with at least 128 entries, owned child lists are indexed by tag in file order. Callers receive independent lists. Owned text notes return independent metadata and color values.
- The schematic writer shares the library block for the same owned library map. The reader reuses a symbol with an existing UUID only for the same owned syntax, library definition and instance path. Each read returns an independent part.
- An owned symbol library retains at most three unit selections. Its read-only pin lists keep shared bodies, duplicates and native order. SPICE can reuse the signature of that exact owned pin list. Pin transforms return independent points. Caller-owned libraries are rescanned even if their outer array is frozen.
- Connected schematic motion pairs the original endpoint keys, pin positions and incident wires with the source net identities only after a successful pose. A new sheet object rebuilds the index. Moving targets and adjusted markers use their current coordinates. Unchanged wires remain obstacles throughout routing.
- Properties and participation commands copy only matching component units and changed raw-field containers, retaining unrelated owned libraries and geometry through the normal validation/undo gate.
- During native opening, the root schematic can be the private parse itself. That exact identity needs no self-comparison. Editable imports detach from the parse. [Native schematic comparison](../lib/kicad/schematic-comparison.ts) projects distinct sheets before checking for changes. For an owned project, different titles, part counts, rotations or coordinates at the writer's precision rule out an exact match. All remaining candidates compare the complete fingerprint, normalizing equivalent hidden-field syntax in copied field-layout containers. Unchanged embedded libraries avoid reparsing. Projection and normalization preserve owned and caller data.
- Snapshot reconstruction consumes a fresh JSON parse and the checked schematic in editor order. Paste reads a detached public projection. Paste and duplicate append copies to one detached sheet, allocating the first free suffix per prefix across the live sheet, copied references and other sheets. Copied units retain their grouping.
- Field movement materializes the affected symbol with the native writer. Graphical history compares the materialized schematic trees and the embedded library of each instance. Neither operation reparses a whole schematic to read live symbol properties.
- Preserve unchanged schematic/PCB records and fills. Each owned board can retain one validated merge for the same native packet and exact generated PCB text, including linked captions, schematic title and identity. A board-only packet also requires the same receiving project. Destination names and complete file sets still validate.
- Board synchronization limits its Source-keyed snapshot table to 12 entries of at most 1,000,000 characters each. Larger sources skip both lookup and insertion. Identity-based checks still apply.

### Preparing a transaction

Schematic motion, filled board edits and free footprint placement can prepare an owned candidate in
steps with `prepareProjectSource`. The synchronous serializer drains those
same checks. The Workbench schedules short tasks between phases. A new input,
Save or close inspection can finish a pending schematic motion immediately.
Only the final transaction changes Source, revision, dirty state or undo.

Workbench uses the same scheduling port for free footprint placement on
boards without active teardrops. Core can hold one unpublished candidate and its serialization
steps for a settled position. A new pose, cancellation or any published
revision discards that preparation. A placement may consume it once, only for
the identical owned board, unchanged native files and free placement origin.
Partially completed work resumes at the next check. On a miss, the ordinary
transaction prepares the submitted board. After validation the adapter may
start read-only display work. Source, revision, cancellation, lock and close
checks still guard publication. A placement retains saved copper and bypasses
the fill solver. On boards with active teardrops, positioning follows the checked
copper path so moved connections cannot leave stale flares.

#### Checked copper edits

For a checked board edit, Core validates the candidate and determines the
affected copper layers and target zones. Its calculation port receives an
independent plan. `lib/pcb/fill/preparation.ts` checks the returned zone
identities, contour framing, point counts and coordinates. The decoder builds
fresh frozen points and arrays without retaining the transfer buffer. Only
those arrays can use the fixed three-node charge per point during the document
size check. Only the requested fill fields can change. Core validates the
complete resulting project before one publication. Cancellation, a
superseding revision, pending Source or an
editing barrier invalidates the calculation. A failed attempt can be retried.
Presentation caches and preview fills never supply accepted copper.
An explicit `layout.fill` uses its solved board as the baseline for further
native checks. [Teardrops](layout/zones.md#teardrops) has a separate private
preparation tied to the exact owned board and clearance rules. Both the
GUI candidate and `layout.teardrops` pass through this gate. Ordinary
board replacement validates existing attachments against the prior project.
The domain checks each immutable board against its own rules, so a temporary
pose cannot evict its accepted basis. Reuse across an ordinary refill requires
identical immutable copper inputs, ordered keepouts and teardrops, and
matching rules. These checks stay in memory. A reopened project must verify
its attachments again.

#### Library and STEP preparation

Catalog package resolution is asynchronous host work. Only a still-current result may materialize packages and prepared native library sidecars into its originating edit without another undo step. STEP preparation stages immutable bytes; Core owns the portable native references, and Save publishes the bytes through host grants. Pending Source, close barriers and newer identities reject stale results. A clean baseline advances only after accepted adoption; loaded PCB authority follows the schematic’s physical fingerprint.

## Query, command and event contract

`api/capabilities.ts` owns registration, discovery, interpreted schemas, dispatch, cancellation, ordered events and suspend/dispose. [Host methods](api/contract.md#host-methods) defines signatures/defaults; the catalog is authoritative for live support.

Options identify actor, request, cancellation and optional expected revision. Actors do not bypass validation or permissions. Capability revisions are strings; in-process Core revisions are numeric. Workbench supplies the revision getter: a mismatched command `expectedRevision` fails before its handler, with Core/direct/asynchronous preparation checks as well. The revision does not version every camera or plugin setting.

Inputs/results are independent finite JSON, normally bounded to 32 MiB. Events are small summaries: default retention 256 (configurable 1–2,000), default payload 64 KiB. Query current state after an event or cursor truncation. Observers cannot interrupt a committed edit. Unregistering aborts only that registration's requests.

Every registration explicitly declares `owner` as `core`, `host`, `plugin` or `api`; plugin ownership requires a plugin ID. Missing ownership is rejected. Ownership is independent of mutation/review/permissions. Core design commands classify `level` as `object` or `operation`; queries/infrastructure/view controls omit it. No task-level design automation is registered.

Close approval blocks Core writes and rule checks, suspends commands and aborts active requests before asynchronous recovery/removal. Failed close resumes the host with drafts/history intact. Native IPC already in progress follows its native completion boundary.

Reviewed datasheets are host references outside Core native files, drafts, undo and recovery. Submission and scoped queries share catalog/controller matching. [Datasheets](components/datasheets.md#submission-and-on-demand-context) owns reference access.

## Registered capabilities

`core/register-project.ts` binds document commands, queries and events.
The [file](../lib/project/file-capabilities.ts) and
[folder](../lib/project/folder-capabilities.ts) adapters bind the project host ports.
Other `lib/*-capabilities.ts` adapters bind Workbench, library and plugin ports.
[API](API.md) defines the exact IDs, schemas and results.

| Design concern | Owning contract |
| --- | --- |
| Native documents and history | [Source](projects/source.md) · [Save](projects/save.md) · [Git restore](projects/version-history.md) |
| Sheets and wiring | [Hierarchy and connectivity](schematic/connectivity.md) · [Tags and net deletion](schematic/nets.md) |
| Embedded assets | [Component drawing transactions](components/publishing.md#component-drawing-transactions) |
| Board editing | [Layout operations](layout/README.md) · [Rules and read-only reports](rules/README.md) |
| Assembly | [CAD and transaction gates](assembly/cad.md) |
| Agent and plugins | [Review and execution](agent/tools.md#review-and-execution) · [Plugin API](plugins/API.md) |

Commands identify the schematic sheet or PCB explicitly. Replacement validates the complete canonical project, and native access uses [host grants](projects/save.md).

## Plugin boundary

Simulation attributes and verified portable model references are Core data. Mounted
solver handlers use the same capability host as human controls. Session settings,
probes and waveform/field data stay outside Core. Completed desktop records use
the owning plugin's project directory and can restore a session through the
grant-bound host without changing Source, undo or dirty state. [Plugin lifecycle](plugins/MAINTENANCE.md#bundled-workbench-lifecycle)
· [SPICE results](plugins/spice-simulation.md#execution-streaming-and-completed-results)
· [Thermal results](plugins/layout-thermal.md#completed-desktop-records)

## Verification

Core tests cover structural sharing, result isolation, native materialization,
revision/Source/close gates and cancellation. See [focused verification](development/verification.md)
for GUI/Agent parity and lifecycle checks, and [Design rules](rules/README.md#verification)
for bounded ERC/DRC checks.

See [schematic drafting checks](schematic/connectivity.md#drafting-verification) for command parity and optional redraw checks.

`tests/core/capability-discovery.test.ts` checks compact filters, isolation and live
availability without adding document operations.
