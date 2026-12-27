# Core and shared capabilities

Each open project has one framework-independent `ProjectCore`. Human edits and Agent tools share its validation and transaction owner. [Architecture](ARCHITECTURE.md) defines host/storage boundaries; [Format](FORMAT.md) defines native files; [API](API.md) owns capability schemas and transports.

## Document ownership

`core/project-core.ts` owns immutable project state, its canonical private snapshot, Source drafts/errors, revision and bounded whole-project undo/redo. It imports pure domain functions, never React or Node I/O. Workbench subscribes through `useSyncExternalStore` and retains presentation, native/service adapters, CodeMirror histories and the current dirty-comparison baseline. DesktopWorkspace selects open projects and queues recovery writes.

A successful changed design creates one undo step, including PCB, extensions and model references. No-op or rejected commands leave design and history unchanged. Source drafts are separate from accepted content; applying them validates the complete native file set and commits once. Pending Source blocks conflicting edits, undo/redo and Git creation/restoration. Revisions also advance for draft/barrier changes, protecting newer work from stale preparation. [Source transactions](FORMAT.md#source-transactions) defines file editing.

`previewSource()` validates the Source candidate without changing the draft, error, revision or history. Native application retains project identity and unrelated extensions while reading the explicit native project name. Native file drafts cannot add, replace or remove the read-only Assembly member. Whole-project restore validates the complete design. Project renaming is one validated whole-project edit behind the Source and close barriers; undo restores its previous name and native bytes.

`lib/create-blank-project.ts` supplies new-project admission with one empty schematic and PCB. The first solid creates the Assembly document. Core validates this complete candidate as the initial clean baseline; opening Layout or Assembly adds no design transaction. [Format](FORMAT.md#document-ownership) defines the initial native files.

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

For workspace admission, `importDocumentForAdmission` can freeze the freshly
reconstructed JSON model while checking its bounds. It accepts only text.
The original snapshot schema, canonical size, complete editor and native file
checks still run. The temporary handoff binds an owned project to its
workspace ID and exact input string. Recovery stages the accepted source
after reacquiring its location or detaching it. The title and first Core
mount share that result until registration. Drafts and baselines remain
separate. Ordinary imports return independently editable data.

Caches are private derivations, never alternate document stores:

- Reuse canonical fingerprints, parsed/materialized trees, native chunks, pin transforms and validated file packets only for exact owned immutable inputs and their current context.
- An owned symbol library retains at most three unit selections. Its read-only pin lists keep shared bodies, duplicates and native order. Pin transforms return independent points. Caller-owned libraries are rescanned even if their outer array is frozen.
- Connected schematic motion pairs the original endpoint keys, pin positions and incident wires with the source net identities only after a successful pose. A new sheet object rebuilds the index. Moving targets and adjusted markers use their current coordinates. Unchanged wires remain obstacles throughout routing.
- Preserve unchanged schematic/PCB records and fills. Each owned board can retain one validated merge for the same native packet and exact generated PCB text, including linked captions, schematic title and identity. A board-only packet also requires the same receiving project. Destination names and complete file sets still validate.
- Different lengths or differing embedded native text can rule out equal snapshots. Equality still requires the complete canonical Source, including private fields. Comparisons never materialize another destination.
- Properties and participation commands copy only matching component units and changed raw-field containers, retaining unrelated owned libraries and geometry through the normal validation/undo gate.
- Native schematic fingerprints project the canonical sheet directly and normalize equivalent hidden-field syntax in copied field-layout containers; unchanged embedded libraries are never parsed again. Projection and normalization cannot mutate owned or caller data.
- Bound indentation/destination variants to three. Public project conversion detaches the complete grouped document once, including nested metadata and copper. A cached board projection requires both the exact owned board and the exact owned root part list.
- The ownership registry records at most one successful schema function per exact owned node. A different function checks the node again. Failed checks leave the last success intact. The editor checks nets, tracks, arc tracks, vias, graphics and zones per record. Changed data, project UUID/reference/pin associations, file membership/collisions and aggregate bounds still validate.
- Board synchronization limits its Source-keyed snapshot table to 12 entries of at most 1,000,000 characters each. Larger sources skip both lookup and insertion. Identity-based checks still apply.
- Native parsing uses the exact owned file packet. Each import shares a private parse across validation and child-sheet lookup. Bundled browser examples attach detached conversion provenance before this validation. An editable import releases that parse before returning independent data. The receiving project checks its own hierarchy, group locks, UUIDs and footprint links.
- Snapshot reconstruction consumes a fresh JSON parse and the checked schematic in editor order. Paste reads a detached public projection. Paste and duplicate append copies to one detached sheet, allocating the first free suffix per prefix across the live sheet, copied references and other sheets. Copied units retain their grouping.
- Field movement materializes the affected symbol with the native writer. Graphical history compares the materialized schematic trees and the embedded library of each instance. Neither operation reparses a whole schematic to read live symbol properties.
- A board edit may reuse successful Model CAD parameter checks and canonical Assembly XML for the exact internally owned extension. Replacing the extension requires a fresh check.
- An owned footprint retains one successful local validation for the exact schematic symbols, nets, layer stack and native PCB availability. Replacement or changed context rechecks the affected package. The board pass checks symbol links and UUID order and replays charges for custom pads, cached text and saved copper. It publishes these results only after the remaining board checks succeed. Whole-board reuse also requires unchanged native PCB availability.
- Validator generation rejects unfamiliar/context-dependent transformations and performs no runtime compilation under renderer CSP.
- Optional preparation failures remain retryable and cannot reject a valid unchanged import. Clean baseline preparation retains original bytes.
- Recovery may reuse the recorded save Source only when its embedded native packet is exactly the packet for the current entry name. Generated or redirected entries materialize their own validated bytes. A new baseline replaces the prepared recovery value.

Schematic motion, filled board edits and free footprint placement can prepare an owned candidate in
steps with `prepareProjectSource`. The synchronous serializer drains those
same checks. The Workbench schedules short tasks between phases. A new input,
Save or close inspection can finish a pending schematic motion immediately.
Only the final transaction changes Source, revision, dirty state or undo.

Workbench uses the same scheduling port for free footprint placement on
every board. Core can hold one unpublished candidate and its serialization
steps for a settled position. A new pose, cancellation or any published
revision discards that preparation. A placement may consume it once, only for
the identical owned board, unchanged native files and free placement origin.
Partially completed work resumes at the next check. On a miss, the ordinary
transaction prepares the submitted board. After validation the adapter may
start read-only display work. Source, revision, cancellation, lock and close
checks still guard publication. A placement retains saved copper and bypasses
the fill solver.

For a checked board edit, Core validates the candidate and determines the
affected copper layers and target zones. Its calculation port receives an
independent plan. `lib/pcb-fill-preparation.ts` checks the returned zone
identities, contour framing, point counts and coordinates. The decoder builds
fresh frozen points and arrays without retaining the transfer buffer. Only
those arrays can use the fixed three-node charge per point during the document
size check. Only the requested fill fields can change. Core validates the
complete resulting project before one publication. Cancellation, a
superseding revision, pending Source or an
editing barrier invalidates the calculation. A failed attempt can be retried.
Presentation caches and preview fills never supply accepted copper.

The workspace checks its 12-open-project limit before handing detached validated entries to the first Core mount through exact Source-bound identities. Registration and removal release them. Missing or mismatched entries use ordinary import. Recovery stores Source. Private parsing can certify primitive-source arrays within the applicable structural bounds. Public parsing remains mutable and independent.

Private snapshots are limited to 8 MB and 300,000 nodes. Snapshots that carry a native PCB and its projection support up to 48 MB and three million nodes. Both use exact UTF-8 bytes, including surrogate replacement, and a depth limit of 80. File-set validation retains its 96 MB aggregate limit even when exact owned file-local checks are reused.

Catalog package resolution is asynchronous host work. Only a still-current result may materialize packages and prepared native library sidecars into its originating edit without another undo step. STEP preparation stages immutable bytes; Core owns the portable native references, and Save publishes the bytes through host grants. Pending Source, close barriers and newer identities reject stale results. A clean baseline advances only after accepted adoption; loaded PCB authority follows the schematic’s physical fingerprint.

## Query, command and event contract

`api/capabilities.ts` owns registration, discovery, interpreted schemas, dispatch, cancellation, ordered events and suspend/dispose. [Host methods](API.md#host-methods) defines signatures/defaults; the catalog is authoritative for live support.

Options identify actor, request, cancellation and optional expected revision. Actors do not bypass validation or permissions. Capability revisions are strings; in-process Core revisions are numeric. Workbench supplies the revision getter: a mismatched command `expectedRevision` fails before its handler, with Core/direct/asynchronous preparation checks as well. The revision does not version every camera or plugin setting.

Inputs/results are independent finite JSON, normally bounded to 32 MiB. Events are small summaries: default retention 256 (configurable 1–2,000), default payload 64 KiB. Query current state after an event or cursor truncation. Observers cannot interrupt a committed edit. Unregistering aborts only that registration's requests.

Every registration explicitly declares `owner` as `core`, `host`, `plugin` or `api`; plugin ownership requires a plugin ID. Missing ownership is rejected. Ownership is independent of mutation/review/permissions. Core design commands classify `level` as `object` or `operation`; queries/infrastructure/view controls omit it. No task-level design automation is registered.

Close approval blocks Core writes and rule checks, suspends commands and aborts active requests before asynchronous recovery/removal. Failed close resumes the host with drafts/history intact. Native IPC already in progress follows its native completion boundary.

Reviewed datasheets are host references outside Core native files, drafts, undo and recovery. Submission and scoped queries share catalog/controller matching. [Datasheets](DATASHEETS.md#submission-and-on-demand-context) owns reference access.

## Registered capabilities

`core/register-project.ts` binds document commands/queries/events; `lib/*-capabilities.ts` binds host, library and plugin ports. Exact IDs/schemas/results belong in [API](API.md), avoiding a second catalog here.

| Group                  | Responsibility                                                                           |
| ---------------------- | ---------------------------------------------------------------------------------------- |
| Project/Source/history | Canonical reads/replacement, Source draft/apply/discard and project undo/redo            |
| Schematic              | Component/property/connectivity edits, wires/labels/transforms and ERC |
| Layout                 | Board queries, checked routing/vias/transforms/drag, zones/fills/properties and DRC      |
| Model CAD              | Independent solids, analytic sketch Boolean extrusion and prepared edits                 |
| Host/library           | Verified placement/assignment, UI context, native save/export and local Git              |
| Plugin                 | Lifecycle, SPICE, Layout Thermal, PCB guidance, Layout Parasitics and EMC Analysis       |

Commands identify the schematic sheet or PCB explicitly. Replacement validates the complete canonical project, and native access uses [host grants](FORMAT.md#native-access-and-writes).

The schematic hierarchy is derived from the accepted KiCad file set. The root
keeps the existing canonical projection and each child instance is projected
from its native file and path. Core creates the parent block and child file together and
commits child drawing edits through the same revision, validation and undo
path. Workbench owns the current sheet, path, hierarchy navigation and retained
cameras. [Native hierarchy](FORMAT.md#schematic-hierarchy) owns file admission.

A sheet block edits through the same schematic pose and deletion commands as a
component. Move, rotate and mirror update the frame, properties and parent pin
positions together. Moving the sheet name uses the shared text pose and
updates its parent `Sheetname` position in one undo edit. Connected drag of
the block reroutes attached parent wires. When a projected lead blocks another
lead, a retry reserves stationary spans and future endpoints, reroutes the
affected spans, and checks the parent net partition. For blocked pointer and
pickup requests, the canvas probes nearby grid positions along the movement
from the last legal pose and can continue along an available axis. Each probe
uses the original drawing and the same connected move validation. Release or
confirmation commits the displayed candidate for the current cursor request.
Direct commands still validate the exact requested pose. The
resize gesture and sheet resize command share `lib/schematic-sheet-resize.ts`.
The opposite edges stay fixed. Pins on a moving edge follow that edge, with
their other coordinate retained unless they lie on both moving edges. The
minimum size leaves 1.905 mm between a moving edge and the centre of a
stationary pin in its path. An existing smaller clearance is retained
when the edge reaches its limit.
Outward pointer motion stays on the near side of a stationary contact on a
straight attached lead.
Resize reuses connected rerouting, preserves existing wire segments and
checks the parent net partition before accepting the exact preview. When a
pointer request reaches a size or connection limit, the gesture searches
nearby grid sizes with the same exact validation. Release accepts only the
displayed candidate for the current cursor request. The
pin move gesture and command share the same edge projection, routing and net
partition check. A move along the same edge uses the component drag geometry
to slide free bends and eligible T contacts. Redundant segments simplify in the
affected route. A snapped corner keeps the pin's existing edge when that edge
shares the corner. The lead leaves the frame outward. A move to another edge
or a blocked slide compares exterior routes to the fixed contact and to a
retained part of the old lead. It ranks candidates by length plus one grid step
per turn, and rejects overlaps with unchanged wires on the net.
Other parent pins and the child port keep their coordinates. Deleting a block
removes its subtree and
prunes its parent wire leads through the shared deletion rules in one undo edit.
Deleting a parent pin on a single-use child removes matching ports and prunes
leads on both sheets. A shared child's interface stays intact. The shared deletion rules preserve surviving anchors and
branches. The parent and child changes share one revision and undo step.

Extraction moves selected symbols, selected notes, internal wire networks and
eligible short terminal leads into a new native child. Placement first fits the
frame to the extracted symbols and the existing branch directions. An unanchored
terminal segment can end at the new frame edge and keep its far end, wire UUID
and direction. Where that placement has insufficient room, the planner tries
nearby frames within 24 grid steps of the initial candidate pose. It compares
straight runs, one-bend routes and bounded detours to contacts on the same net.
It ranks routes by length plus one grid step per turn and omits redundant
collinear vertices. Unfilled
polylines and rectangles reserve only their outline segments, so a sheet frame
can be placed or grown inside them. The remaining parent wire and each
moved child contact reach their respective interface through native orthogonal
wire segments. Child ports sit outside the moved geometry with room for their
leads and captions. Deliberate branches split wires through the ordinary wire
commit. Routes avoid symbol bodies and unintended joins and reject the edit
when they exceed the geometry budget or no candidate fits. The existing labels
are retained, and new interfaces use matching sequential names (`Pin 1`,
`Pin 2`, and so on) on the parent and child. An otherwise unnamed net can take
its name from the child port. Port types follow
unambiguous symbol pin types with passive as the default. Pin captions can grow
the frame into clear space at an unpinned edge, keeping all attachment
coordinates. Extraction and sheet properties validate the before/after
partition of existing anchors, retain
symbol, pin and wire identities and commit once.

Layout Parasitics prepares a native child sheet and its parent block using the
shared sheet creation path. ProjectCore commits both files in one validated
transaction. [Capability contract](API.md#layout-parasitics-capabilities)

Schematic section edits use the pure `lib/schematic-section.ts` preparation and
shared `part.section` command. Native board-inclusion flags, Footprint assignment,
linked package removal and complete-project undo remain Core data.
[Format](FORMAT.md#document-ownership) defines native membership and
[Design](../DESIGN.md#real-and-virtual-sections) describes placement.

GUI design operations and Agent commands share domain preparation, not only the
final validator. Label placement/Properties and no-connect placement use
`saveLabel`/`placeNoConnect`. Native annotation and outline Properties share
`prepareSchematicNoteProperties` for exact positions, dimensions and applicable
text and stroke fields. Text placement and wire simplification use the canvas
functions. Layout pad and track-endpoint Properties use `lib/pcb-properties.ts`;
via edits and footprint side/model changes share its preparation with GUI
Properties. Boundary resizing and official footprint placement reuse the canvas
geometry functions. Discoverable object queries supply retained native metadata.
Generated PCB command schemas reuse canonical format definitions rather than a
second document validator. [API](API.md) owns exact command parameters/results.

`schematic.drag` shares canvas connection-preserving geometry, while `schematic.move` leaves unselected wires. Both use the same revision/Source gates and preserve no-op/rejection atomicity. An unpinned T contact follows its moving lead along an existing continuous straight trunk, carrying its junction and attached annotations without moving the trunk's subdivisions, stationary pins or other branches. Crossing contacts and contacts outside that trunk retain anchored rerouting. Track locks, connected drag, collapse handling and automatic copper refresh follow [Layout](LAYOUT.md).

Coincident pin endpoints form a native electrical connection through the schematic geometry. A connected drag may join the two existing nets at that destination pin contact. Pulling the pins apart with connected drag routes an orthogonal lead in the same edit, using native wire segments and retaining stationary pin positions.

`modelCad.add/update/remove/duplicate`, `modelCad.sketch.extrude` and `modelCad.boolean` are ordinary whole-project Core transactions. Boxes, cylinders, spheres, cones, extrusions and Boolean results live in `org.openpe.model-cad`. Validation checks finite bounded geometry and global UUIDs; duplication allocates fresh body IDs. Model CAD permits up to 64 bodies; sketch extrusion accepts up to six ordered analytic contours and shares the prepared Boolean-solid path. Dedicated local-hole fields are rejected. Identical replacements are clean; read-only CAD queries remain available with pending Source. Rendering and analytical STEP share geometry; CAD adds no electrical/thermal simulation. [Format](FORMAT.md#model-cad-parameters) defines the separate `.FCStd` backing. Removing the last body removes that member in the same transaction.

Opening a [saved companion](FORMAT.md#model-cad-parameters) initializes the
new project's native baseline. Its supported features participate in ordinary
Assembly edits and undo. Closing a project ends that undo history.

Solid Properties and `modelCad.update` share footprint link validation.
Ordinary board deletion and schematic synchronization detach removed
footprints from their CAD bodies in the originating edit. Undo restores
the links and packages together. Duplicated solids start unlinked.
Boolean results carry the target's link. Whole-example copies remap links
to the copied footprint UUIDs.

`modelCad.machine` builds one stock body with subtractive cutters per
transaction. The [machining parameters](API.md#model-cad-capabilities) use
the same pure construction and exact geometry gate for GUI and Agent.
`modelCad.machining` reads supported operands for editing. A pose or
appearance edit preserves the existing native recipe when the reconstructed
shape key matches. When a reopened stock stays centered and the cutter
count is unchanged, updates preserve the exact local operands of each
unchanged cutter group. A changed group is rebuilt from its ordered cuts.
Updates to rectangular or circular extrusion stock
retain its analytic sketch profile when adding cuts. The key includes the
optional cylinder top diameter at any operand depth.

### Component drawing transactions

Custom component drawings use pure `lib/symbol-drawing.ts` and
`lib/footprint-drawing.ts` through `schematic.symbol.draw` and
`layout.footprint.draw`. GUI and Agent submit the same complete local drawing.
Symbols fork an embedded definition for the edited instance, preserving other
instances, native fields and fixed numbered connected terminals. Footprints
retain package/pad/graphic identities, nets, models and native metadata; new
records receive fresh IDs. Routed contacts and bounded copper collisions reject
the complete drawing. Assignment changes share the originating board edit and
whole-project undo. Accepted fills still refresh through central commit.

The drawing editor prepares selected catalog geometry in a local draft and
submits it to the same creation commands with no existing-object target.
Symbols use the single-unit editable primitive subset. Footprints use validated
front-side geometry with fresh pad, graphic and reference point identities at
commit. Unsupported geometry is rejected before replacing the draft. Catalog
browsing and loading geometry stay local until project Save or Place commits a
custom drawing. Project Save prepares pending drafts through the same revision-
checked capabilities before writing native files. Separate accepted drawings
remain individually undoable and pending drafts remain available if a later
drawing or the native write fails.
New drawings use the shared component name. The editor derives bounded native
footprint and STEP names from it before invoking the existing creation commands.
Blank names use a numbered Comp name. New drawing advances the number, and
reopening a project continues beyond its saved numbered drawings.
For a linked catalog import, the drawing editor fetches the original footprint
and previews its model references. The existing library package service prepares
portable STEP references before commit. Core commits a paired symbol and
footprint with those references in one transaction. Its board assignment and
fill validation are shared with ordinary footprint edits.

`layout.footprint.get` projects the same editable drawing as the inspector.
Optional contact estimates and the local 3D preview have no document authority.
The read-only `layout.model.transform` query and the editor use the same pure
solid operations. Shared Assembly feature tools in Model return an exact
validated shape to the local drawing. Prepared shapes require the matching
geometry key before acceptance. A combination consumes just its two operands.
Only the editor holds drawing IDs, pending fields and local undo. Neither
sketch completion nor accepting a local extrusion changes the project Assembly.
After the host prepares a [component STEP](API.md#component-step-models),
`layout.model.draw` rechecks revision, active project, destination, Source,
cancellation and close state. One `layout.footprint.properties` transaction
assigns the portable reference. Undo restores the previous model list.

## Component tags

Core exposes two permanent [simulation tags](FORMAT.md#component-tags) independently of plugin state. A mixed sheet assignment updates native SPICE flags and stored memberships in the same commit. Removing the last member leaves each system tag available.

Component Properties, Visualization and Agent use [`part.tags`](API.md#component-tags) to
assign or remove a tag or edit its shared name and color in one transaction
with the usual revision, Source and close gates. The [native variable](FORMAT.md#component-tags)
participates in Save, recovery and history. Highlighting is presentation only.

[`project.tags.delete`](API.md#component-tags) removes the named custom tag ID and
all its memberships, including unresolved ones, in one project edit. Other
tags, symbols and connections remain intact. Clearing the last tag removes
the native variable. Unknown IDs reject the edit.

[`schematic.tags.assign`](API.md#component-tags) adds memberships for a single
sheet. Core validates the complete batch against that sheet and the shared
project tag limits before publishing it. Units share their component's owner.
Existing tags keep their names, colors and members. A batch that adds nothing
leaves the revision and history unchanged.

New projects start with an empty **Default** tag (`default`, `#0aab86`).
[Bundled examples](EXAMPLES.md#editing-and-agent-access) omit this initial tag.
When an edit adds components on any sheet, Core adds them to that tag in
the same undo step. This includes duplicates, pasted components and virtual
parts. Copies receive only this initial stored membership and retain their native SPICE flag. Adding another unit
of an existing component preserves its current assignments.

The tag keeps its ID through name and color edits. If that ID is absent,
Core reuses a tag named **Default** under the normal name comparison rules
or creates one on the next addition. Removing a membership or deleting the
tag leaves previous components unassigned to it. Opening a project never
adds memberships. Only explicit assignments contribute to counts, highlighting
and tagged route analysis. Exceeding a [tag limit](FORMAT.md#component-tags)
rejects the whole edit.

A component can belong to several tags. Distinct units of the same symbol
with a shared reference use the lowest unit number as owner. Ordinary deletion
keeps the assignment on a surviving unit or removes it in the same undo edit.
Copies have fresh IDs. Layout and Assembly follow the footprint's native
symbol link. A board-only footprint has no schematic tag target.
Source and history restore their supplied assignments directly.

## Net deletion

The [preview and command](API.md#net-deletion) use the same project-wide
schematic contacts as net highlighting. The chosen name must be unique on
the requested side. Match the other side by exact name or by physical pin
and pad number through linked footprints, checking both directions.
Generated wire numbers cannot link by name. Ambiguous references, splits
and merges block deletion. A net present on only one side can be removed there.

Use `removeSelection` on each affected sheet for wires, junctions, labels
and single-pin power inputs that name the net. Keep sheet interfaces and
physical components. Reject remaining direct pin contacts, implicit
connections and power markers bound to footprints. Remove the PCB net,
its tracks, vias and board copper zones, clear pad assignments and refresh
affected fills. Preserve footprints, pads and unrelated routing. Locked
objects, unsupported copper edits and failed fills block the whole change.

ProjectCore keeps one immutable prepared candidate for the current revision
and returns only counts and names. The preview creates no history. The
command rechecks the edit gates and retains the prepared board in one
whole-project undo step. A revision change invalidates the candidate.

## Read-only rule checks

`schematic.erc` and `layout.drc` are Core queries with mutation `false`, review `none` and no level/plugin requirement. They lazily load pure engines, capture immutable identity/revision and recheck cancellation, pending Source and close/edit barriers after loading. Superseded content rejects. The desktop DRC port can terminate a running Worker. Direct synchronous geometry loops finish before cancellation can be observed. Query options do not impose command-style `expectedRevision`.

ERC returns the checked revision and the requesting sheet identity. An issue in a multi-sheet project also carries the sheet for its location. DRC returns the revision, board and effective settings. Stable object IDs and millimetre positions support locating, while issue IDs belong to that report only. The mounted capability adapter supplies the applied Workbench severity map when the caller omits it. Document or applied settings changes require a fresh matching report.

Checks never apply drafts, mutate Core, emit design changes, advance revision, create undo, write files or refill zones. Capability invocation events still occur. Reports and markers stay in the workbench session. DRC reads its board thresholds and component and pad placement rules from the same accepted native project revision.

`layout.drc.settings` commits board thresholds and the inherited minimum
Euclidean component clearance together. The component Setup tab, pad Rule tab and Agent use
`part.rules` and `pad.rules` to replace the owner's rules after the same target,
distance type and bound validation. Euclidean and routed bounds are validated
independently. [Design rules](DESIGN-RULES.md#placement-distance-types) owns
measurement and coverage.
Component targets resolve to primary-schematic identities. Explicit pad targets
resolve to native PCB identities from other footprints, including before the
owner is placed. Ordinary PCB edits that delete target pads remove affected
component-owned rules in the same transaction.
These edits use the normal Source, close, whole-project undo and dirty-state
gates. Schematic edits that remove components reconcile their persisted rules
in the same transaction. Surviving units keep their physical component's rules.
Source Apply and history restore use the accepted native content directly.

Layout pad Properties and Agent edits replace the selected pad's rules through
`pad.rules`. Core validates native PCB identities and numerical intervals in
the same transaction that updates project settings. PCB edits that remove pads
or footprints remove affected live rules in the originating undo edit. Source
and history retain the rules supplied by the accepted native content.

[Design rules](DESIGN-RULES.md) owns coverage: physical connectivity is independent of simulation participation; unsupported pin/geometry coverage is explicit. Reports cap at 1,000 issues and mark truncation incomplete. `complete:true` means the implemented bounded rules completed, not KiCad parity or hardware qualification.

## Agent transport and review

[Raw KiCad mode](ARCHITECTURE.md#raw-kicad-chat) suspends each retained Core and capability host. Raw chat frames selected file text for the provider and shares the question bridge. Workbench context capture, capability calls and proposal interpretation stay outside this path.

Workbench prepares the accepted project snapshot when a Chat submission or progressive observation first needs it. An accepted Source change invalidates that preparation. The snapshot is private to that Workbench and reused only for its exact current Core Source. Opening leaves Agent execution idle. Send combines the prepared design data with the current sheet, active view, selection, Source metadata and analysis status. Turns with a capability bridge read detailed presentation and analysis only through scoped queries. Turns without a bridge capture those observations at Send. Scoped queries read current state and return independent results. Inactive-project observations cannot capture another project's visible controls. A project switch while references load rejects the observation before visible controls are captured. [API](API.md#chat-requests-and-sse) owns the validated provider projection.

Conversation drafts and user messages retain each selected design reference as a kind, sheet ID, object ID, label and starting offset. Recovery checks bounded, ordered, non-overlapping spans against the literal text independently of current object availability. Only explicit submission resolves the selected targets into [provider context](API.md#chat-requests-and-sse). The picker and navigation use the originating project's accepted schematic pages. Neither grants access to other documents or modifies the design.

On a full submission, Send includes every eligible message from the active conversation in its original order. Failed replies are excluded, and stopped replies contribute their retained partial text. Prior attachments contribute only their metadata. Workbench keeps validated file snapshots with the originating draft or user message in conversation recovery. Reading files and restoring them through Edit never changes project data, undo or the dirty baseline. Only explicit submission includes their content. A queued follow-up reads the conversation when it dispatches. On a native continuation, Send delivers the new message, current attachments and fresh bounded project context. The runtime can compact its own context. The Workbench transcript stays complete, and the per-turn tool bridge always receives new credentials. A native session can retain inputs and tool results already delivered within that conversation. [API](API.md#chat-requests-and-sse) owns admission and invalidation.

**Agent actions** starts a separate request with empty history, the current
sheet ID, the configured Agent, an optional prompt and the selected command
schema. It requests low reasoning effort when the cached model supports it.
The action limits discovery and queries, accepts at most one successful
command on the starting sheet and rechecks the original Core revision.
Cancellation or a view change blocks late edits. Each change is one undo step.

**Organize schematic** supplies bounded geometry and accepts `schematic.organize`.
The command routes to the final component and block positions once and checks
the project-wide net partition. **Assign tags** supplies bounded component,
sheet-local net and tag summaries and accepts only `schematic.tags.assign`.
It can request `schematic.drafting` for the sheet and `part.tags.get` for
components on it. A blank prompt asks for functional groups or current loops.

All Workbench adapters use the same scoped query, execute and observe handlers when the turn has a capability bridge. [Agent tools](API.md#agent-tools) owns the provider transports and admission rules. Provider shell, web and unrelated tools stay blocked. Plugin installation does not expand OpenPE permissions. A Workbench turn without a capability bridge can use its submitted context and bounded schematic proposals. Unnamed conversations can request a bounded topic title in the same reply. Successful, origin-bound suggestions update only the existing session name. Manual names take precedence. Reserved title metadata is hidden in presentation and excluded from history replay, while raw reply text is retained. This introduces no Core command or additional tool authority.

`server/schematic-drafting.mjs` supplies fixed schematic drafting methodology to every Agent prompt, independently of the optional PCB guidance plugin. It applies to creation and requested redraws, preserving existing drawings for value/model-only tuning. Live Agents plan functional blocks, inspect the read-only `schematic.drafting` anchors/advisories, and use explicit local wire paths through the shared wire commands before reviewing the drawing and separate ERC evidence. Labels remain available for power notation, interfaces and justified distant connections. Selective discovery and accepted-edit revision reuse reduce unnecessary transport without changing design operations. A Workbench turn without a capability bridge describes the plan and its proposal limits. This guidance adds no file, tool or mutation authority. [API](API.md#schematic-and-component-capabilities) owns the query and wire-command contracts.

The Agent transport also owns a separate question bridge (`server/agent-questions.mjs`) with single-use run/session/Origin-bound answers. All adapters share its bounded presentation protocol. Questions cannot execute capabilities or grant host permissions. User questions have no response deadline. Cancellation and completion revoke pending answers. Progress and question UI remain outside Core, undo, recovery and history replay. The runtime receives only answers submitted to the bound question. [API](API.md#chat-requests-and-sse) owns schemas and limits.

Chat owns each mounted conversation's transient follow-up queue. Enqueue captures immutable message text, chosen reference identities, attachments and provider/model/effort/proposal-approval choices; dispatch captures fresh bounded design/workspace context and revision, then uses normal admission, history and capability gates. Only successful completion advances the queue; Stop/failure pauses remaining entries. Live capability permissions still follow the current mode. `server/agent-input.mjs` separately binds text steering to the originating run/session/Origin and an ephemeral token. Codex alone registers a native `turn/steer` handler after a turn ID exists; acknowledgment appends a normal user message to conversation history. Steering neither restarts the provider nor changes the original submission basis, grants or tools. Rejected/uncertain delivery retains draft/queue text, and repeated request IDs cannot inject duplicate input. Completion/Stop/disconnect revoke the handler. Queues and bridge identities remain outside design, Core, undo and recovery; only accepted inputs enter conversation history. [Design](../DESIGN.md#agent-conversation) owns controls and settings; [API](API.md#chat-requests-and-sse) owns transport limits.

Each bridge binds run/conversation/origin with per-turn and single-use response tokens. Renderer results require process authentication; the CLI helper gets only its scoped bridge token. Cancellation/disconnect/completion revoke the bridge. [Agent tools](API.md#agent-tools) define the envelope, per-turn call and delivery-deadline limits. Commands retain subsystem deadlines; solver execution has no runtime timeout.

Live requests use the current permissions mode. Review resolves current command discovery metadata: queries/observation and commands with review none execute immediately; document edits, Source/ordinary-file draft changes and external writes require confirmation. Agent navigation that would apply Source rejects pending drafts rather than applying them implicitly; apply Source as a separate reviewed command. Unknown or unavailable commands fail without creating a review. Agent commands and manual Apply execute against the current project state without a submission, observation or review revision precondition. Review captures immutable arguments; its transient GUI record separately retains the checked command discovery description for display, outside the executable command/result. This text grants no permission and is not an edit preview; Apply rechecks schema, availability, targets, domain constraints, Source, cancellation and close gates. Auto invokes the same handler and never executes previously queued reviews. Workbench shares one `agentCapabilitiesForHost` adapter across its conversations: document mutations are dispatched in arrival order, starting each handler on current Core data. Failed or cancelled calls do not block later edits; queued calls recheck cancellation before reaching the host. Queries and session/external operations remain outside that document queue so simulation Stop and lifecycle controls can still run. Core retains transaction/preparation revision checks within an executing operation and exact-preview GUI guards. Fenced proposals retain their separate originating sheet/fingerprint and completion gates. [API](API.md#agent-tools) owns tool envelopes.

Each turn permits 32 reviews. A mounted conversation keeps up to 64 review records and 32 MiB of captured arguments. When a new review needs space, release the oldest settled captures first. Their outcomes and bounded previews remain in tool history. Pending reviews and commands being applied retain their complete arguments. Apply has independent cancellation and may remain manually actionable after bridge completion, subject to current validation. Reviews never persist. Fenced schematic proposals require successful completion, matching originating sheet/fingerprint and submission-time mode.

The Workbench Agent adapter observes the first design publication inside
each serialized document command. It compares the accepted project identities
and checks the returned revision against that publication. Undo and Redo
return a boolean, and a simulation run must add model references. A successful
edit counts even if result delivery fails or a later edit supersedes it.
Queries, navigation, drafts, external writes, unchanged designs and unsuccessful
commands contribute nothing. Fenced proposals keep their separate Apply state.
For batches, use returned identities or compare affected records in the two
accepted designs. Match component operations by native ID, including additions,
removals and changes to Value or its bound `Sim.Params`. Read the committed
Footprint field to distinguish assignment from clearing. Resolve a rectangle
on the original board before comparing its edges, polygon or zone. Count new
tag members by component owner and lock edits by the changed lock flag.
Skip missing inputs and unchanged members.

Chat appends the [change summary](../DESIGN.md#agent-conversation) to the
originating assistant message's local display state, including manual Apply
after completion. Each entry retains the operation, a target caption shortened
to 80 characters before the group count, the sheet or board identity and up to
eight distinct object IDs with a flag for a longer group. A deleted tag also
keeps its tag ID. Resolve current geometry by identity at activation. If an
object has left its original sheet, require a unique match by native ID in
this project before navigating to another sheet. The mounted conversation
keeps these entries independently of evicted tool previews and review arguments.
They never enter provider history, recovery, design or undo.

## Plugin boundary

Simulation attributes and verified portable model references are Core data. Mounted
solver handlers use the same capability host as human controls. Session settings,
probes and waveform/field data stay outside Core. Completed desktop records use
the owning plugin's project directory and can restore a session through the
grant-bound host without changing Source, undo or dirty state. [Plugin lifecycle](PLUGINS.md#bundled-workbench-lifecycle)
· [SPICE results](SIMULATION.md#execution-streaming-and-completed-results)
· [Thermal results](THERMAL.md#completed-desktop-records)

## Verification

Core tests cover structural sharing, result isolation, native materialization,
revision/Source/close gates and cancellation. See [Architecture verification](ARCHITECTURE.md#verification)
for GUI/Agent parity and lifecycle checks, and [Design rules](DESIGN-RULES.md#verification)
for bounded ERC/DRC checks.

`tests/schematic-drafting.test.ts` checks bounded physical-island evidence and
transformed native geometry; `tests/schematic-drafting-capabilities.test.ts`
checks ordered canvas/batch native-byte parity, one undo, field-position IDs
and rejection gates. `node scripts/check-schematic-drafting-agent.mjs --run-agent`
opts into a real Codex redraw of the recorded LM25017 demo fixture. It writes a
new isolated native candidate, verifies input/supporting/PCB bytes and complete
component semantics/pin partitions, and compares fixture-relative drafting
metrics. It requires the existing demo fixture and configured provider; it starts
no Electron or solver. Those metrics do not certify visual quality or establish
a new simulation result. Inspect the rendered drawing separately.
`node scripts/render-schematic-review.mjs --before=<native.kicad_pro> --after=<native.kicad_pro> --output=<review-directory>`
captures both native drawings with the production schematic renderer, styles and
PNG exporter in headless Chromium. It starts no provider, Electron or solver and
never writes either input project; keep its output outside their directories.

`tests/capability-discovery.test.ts` checks compact filters, isolation and live
availability without adding document operations.
