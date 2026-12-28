# Sheet hierarchy and connectivity

[Documentation](../README.md) · [Schematic](README.md)

[Sheet navigation](README.md#sheet-navigation) explains the controls. [Native hierarchy](../projects/electrical.md#schematic-hierarchy) covers file preservation. These rules describe how Core prepares each edit.

[Sheet hierarchy and extraction](#sheet-hierarchy-and-extraction) · [Schematic edits and connectivity](#schematic-edits-and-connectivity) · [Sheet connectivity and highlighting](#sheet-connectivity-and-highlighting) · [Verification](#drafting-verification)

## Sheet hierarchy and extraction

The schematic hierarchy is derived from the accepted KiCad file set. The root
keeps the existing canonical projection and each child instance is projected
from its native file and path. Core creates the parent block and child file together and
commits child drawing edits through the same revision, validation and undo
path. Workbench owns the current sheet, path, hierarchy navigation and retained
cameras. [Native hierarchy](../projects/electrical.md#schematic-hierarchy) owns file admission.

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
resize gesture and sheet resize command share `lib/schematic/sheet-resize.ts`.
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
transaction. [Capability contract](../plugins/ANALYSIS-API.md#layout-parasitics-capabilities)

## Schematic edits and connectivity

Schematic section edits use the pure `lib/schematic/section.ts` preparation and
shared `part.section` command. Native board-inclusion flags, Footprint assignment,
linked package removal and complete-project undo remain Core data.
[Project files and Source](../projects/records.md) defines native membership and
[Design](README.md#real-and-virtual-sections) describes placement.

GUI design operations and Agent commands share domain preparation, not only the
final validator. Label placement/Properties and no-connect placement use
`saveLabel`/`placeNoConnect`. Native annotation and outline Properties share
`prepareSchematicNoteProperties` for exact positions, dimensions and applicable
text and stroke fields. Text placement and wire simplification use the canvas
functions. Layout pad and track-endpoint Properties use `lib/pcb/properties.ts`;
via edits and footprint side/model changes share its preparation with GUI
Properties. Boundary resizing and official footprint placement reuse the canvas
geometry functions. Discoverable object queries supply retained native metadata.
Generated PCB command schemas reuse canonical format definitions rather than a
second document validator. [API](../API.md) owns exact command parameters/results.

`schematic.drag` shares canvas connection-preserving geometry, while `schematic.move` leaves unselected wires. Both use the same revision/Source gates and preserve no-op/rejection atomicity. An unpinned T contact follows its moving lead along an existing continuous straight trunk, carrying its junction and attached annotations without moving the trunk's subdivisions, stationary pins or other branches. Crossing contacts and contacts outside that trunk retain anchored rerouting. Track locks, connected drag, collapse handling and automatic copper refresh follow [Layout](../layout/README.md).

Coincident pin endpoints form a native electrical connection through the schematic geometry. A connected drag may join the two existing nets at that destination pin contact. Pulling the pins apart with connected drag routes an orthogonal lead in the same edit, using native wire segments and retaining stationary pin positions.

## Sheet connectivity and highlighting

Workbench navigates the sheet tree from the accepted native file set. Core
prepares both files for sheet commands through `lib/kicad/project.ts`, which
projects repeated sheets by instance path and writes each drawing once.
[Native schematic comparison](../../lib/kicad/schematic-comparison.ts) determines
when that writer can retain original sheet bytes. [Core](../CORE.md#immutable-data-and-bounded-caches)
describes the checks and caching rules.
`lib/schematic/sheet-extract.ts` partitions the selection and checks connectivity.
`lib/schematic/hierarchy.ts` projects the native interface
geometry used by the canvas and wire tools.
[Schematic contacts](../../lib/schematic/contacts.ts) index the wires on each
sheet. Local cells and long spans filter candidates. The distance and
endpoint tests decide contact. Grouping scans each coordinate once, with
a limit of 10 million candidate checks. Connectivity visits every anchor
and shares a budget of five million checks across sheets. ERC keeps its
separate search budget. Single-sheet SPICE shares the anchor groups but
uses its own contact predicate.

With the [kernel](../architecture/host.md) ready, the
[Schematic adapter](../../lib/kernel/schematic.ts) sends only numeric
wire endpoints, lengths and anchors for a sheet with 64 to 30,000 anchors,
at most 10,000 wires and coordinates within ±10⁹. Rust matches the
four-decimal coordinate keys, including negative values that round to
zero. The [sheet index](../../rust/schematic/index.rs) stores one candidate
list per occupied cell. It uses a flat directory when the bounding grid
fits within four cells per anchor and a sparse map otherwise. Spans over
256 cells enter the shared long-wire list before clipping to the anchor
extent. Rust returns prior anchors, candidate counts and hits in wire order.
The caller applies joins and traces in order, including the first
over-budget charge. Other sizes use the same tests in TypeScript.
Labels, UUIDs, hierarchy and net identity stay in the compiler.

`lib/schematic/connectivity.ts` adds cross-sheet links for PCB synchronization,
ERC, KiCad XML, hierarchical SPICE and schematic highlighting. Native PCB paths use the
project-wide symbol index from `lib/kicad/project.ts`.

The mounted Schematic visualization requests [net and tag highlights](README.md#schematic-canvas)
from `lib/schematic/net-highlight.ts` on demand. It observes wire contacts
and logical links during that same compilation. It shares name priority and
generated pin names with PCB sync and isolates conflicting references as in ERC.
The inspector splits each wire at contacts and visits physical neighbors before
following labels, shared pins or sheet ports. For each net shared by distinct
tagged components it traces the tree back from tagged pins to the first one.
Only physical spans receive paint. Their fractional positions follow the
displayed wires during movement. Both drawing backends use these spans.
The inspector reports a warning above 150,000 wire contacts or when connectivity
cannot be compiled. Component tags remain visible without wire paths.
Workbench holds hidden schematic connections against the current sheet set.
Drawing, picking and wire targeting use the same excluded object IDs.
Only the base layer preferences reach saved appearance.

## Drafting verification

Follow the [verification requirements](../../AGENTS.md#verification-and-delivery) for real providers and graphical checks.

`tests/schematic/drafting.test.ts` checks bounded physical-island evidence and
transformed native geometry; `tests/schematic/drafting-capabilities.test.ts`
checks ordered canvas/batch native-byte parity, one undo, field-position IDs
and rejection gates.

`node scripts/check-schematic-drafting-agent.mjs --run-agent`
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
