# Layout and Assembly

Layout and Assembly share the native PCB linked to the schematic tree. Opening a
view does not create board data or dirty the project. New projects include an empty PCB. The first
solid adds the [Assembly file](FORMAT.md#model-cad-parameters). Layout displays
two to 32 ordered copper layers in supported KiCad 10 boards. Manual stack
creation offers two or four layers. Bounded manual editing covers embedded
footprints, straight tracks, through vias, polygon zones and saved fills.
Loaded supported artwork, holes,
pads, keepouts, dimensions and model transforms survive round trips. There is no
general importer, autorouter or full KiCad manufacturing-rule implementation.
Use the explicit [DRC report](DESIGN-RULES.md); structural acceptance, airwires,
routing checks and export do not establish manufacturing readiness.

[DESIGN.md](../DESIGN.md) owns visual/interaction conventions,
[FORMAT.md](FORMAT.md) native preservation and Source, and [CORE.md](CORE.md)
shared validation, revision and undo.

Agent object Properties expose the same pad preparation, exact track endpoints,
via edits, footprint flips/model transforms, board drawing records and boundary
resize functions as the GUI. Official footprint placement shares the chooser's
bounded parser and one assignment/board undo transaction. [API](API.md#layout-object-properties)
documents the direct commands and generated property schemas; these do not add
collision checks to numerical Properties beyond their documented Core validation.
The pad Properties **Rule** tab accepts other PCB pads and components as
placement targets. [Pad placement rules](DESIGN-RULES.md#pad-placement-rules)
owns their Agent and DRC semantics.
Catalog placement accepts front or back SMD copper with explicit same-side mask
and paste membership. Unnumbered SMD apertures on same-side mask, paste or both
layers keep their native shape and are visible and selectable on those layers.
They have no schematic pin, net or copper. Plated round drills and straight slots retain their
all-copper layers with optional mask membership on either or both sides. Numbered and unnumbered
non-plated holes retain their mask layers. Round mechanical holes that match
their drill size may also carry KiCad's `F&B.Cu` or `*.Cu` marker and produce no
copper flash.
Pads with native silkscreen membership display their shape in each assigned
silkscreen pass. Copper ownership and labels use the electrical pad pass.
An oval opening must contain its non-plated slot, including any offset.
Non-plated hole numbers remain mechanical identifiers through schematic
synchronization, including when they match an electrical pad number. Blank copper
pad numbers retain their geometry as unassigned copper. Linking a catalog
footprint to a symbol requires at least one numbered electrical pad, and every
numbered electrical pad must match a symbol pin.
A plated drill must stay inside its copper outline. Pad drill offsets and slot
axes use the unrotated pad coordinates. The slot length includes
both round ends. Layout, clearance checks and fills use the slot's full extent.
Catalog rounded corners, chamfers and pad paste margins retain their dimensionless ratios.
Chamfers retain their selected corners. Copper shape
rendering and clearance checks traverse those corners in the same order
as the native pad outline.
Simple custom pad polygons accept 3–128 vertices and retain their concave or
convex edges in Layout, selection, routing clearance, copper fills and
manufacturing output. Flipping a footprint mirrors its pad-local polygon.
The polygon must contain its rectangular or circular anchor. Up to 16 filled,
unstroked axis-aligned rectangular primitives can join a rectangular anchor on
the native nanometre grid when their union forms one outline without holes. A native
circular anchor can use a diameter down to 0.000001 mm.
The board permits a combined sum of squared custom pad vertex counts of up to
4,000,000.

Compound native pads can retain multiple outlines, rounded strokes and the
native anchor. Layout displays the saved primitives and Assembly uses a tessellated
preview. Edit their copper geometry in native Source. The
[DRC rules](DESIGN-RULES.md#layout-drc) and
[manufacturing export](FORMAT.md#manufacturing-export) define supported checks
and plotting limits.

Native net-tie groups preserve the listed electrical pad numbers and copper.
Edit these groups in native Source. [DRC](DESIGN-RULES.md#layout-drc) uses the
declared pad groups and their physical copper on each layer.

Layout paints matching cached outlines on board text using the saved geometry.
Footprint labels use ordinary text presentation and keep their native font cache
for Save. Named-font fabrication output stays in KiCad. PCB checks that rely
on stroke geometry report unsupported text instead of drawing replacement ink.
Layout displays board-level [PNG references](FORMAT.md) on their associated
layers and includes visible references when fitting all items. Edit the
reference records in native Source. The artwork does not affect copper,
connectivity, physical board boundaries or manufacturing output.
Board-level tables show native borders, separators and cell text on their
associated layers. Use native Source to edit tables. Boards with tables on
fabrication layers use native Source for copper edits and KiCad for artwork
checks and Gerber plotting.
Supported catalog cutouts retain footprint-local Edge.Cuts contours. The
board outline, copper fills, Assembly and profile export use their placed
coordinates. Filled catalog rectangles use four exact corners in the board's
polygon representation. Filled mask and paste artwork retains its native layer
and requires a zero stroke. Catalog graphics and text retain supported native
drawing, comment, ECO and numbered user layers.
Footprint text with native free rotation keeps its angle relative to the
footprint for display and selection. Its orientation and editing lock are
independent.
Catalog placement retains explicit footprint-level solder mask margin, solder
paste margin and paste margin ratio independently of pad-level values.
Pads retain KiCad's native `pad_prop_heatsink` fabrication property.

### Imported routing

Native board and footprint Bézier artwork uses its exact cubic path in Layout.
Hit testing and board-surface previews use a bounded tessellation. OpenPE uses
the stored curves for board-edge DRC, Gerber artwork and exact DXF splines.
Bézier copper and Edge.Cuts geometry can be edited in native Source. Checked
routing and refill retain their own bounded geometry coverage.

Native arc tracks appear in Layout and round-trip as circular arcs. DRC uses
their path for physical checks and connectivity. Gerber plots their analytical
curves. Edit the arc records in native Source. Non-copper edits and ordinary Save
retain the arc records. Copper-changing Workbench commands, routing previews,
airwires, refill and PCB thermal, EMC and parasitics analysis require their own
supported routing geometry.

Native teardrop settings and their generated copper contours are preserved and
shown with the saved copper. Active teardrops and generated teardrop zones keep
their copper fixed during Workbench editing. Use KiCad to regenerate the
teardrops after changing their routing or settings in native Source. Disabled
settings alone do not restrict ordinary copper editing.

Native length-tuning patterns retain supported settings and UUID references to
their existing same-layer tracks. Their members keep accepted copper geometry.
Change length tuning in native Source or KiCad.

Layout shows imported via backdrills as rings at the saved diameters, using the
entry and must-cut layer colours. Properties shows each drill record. Edit the
records in native Source. DRC applies each cutter and its layer span to the bore
and retained plated barrel. The [manufacturing export](FORMAT.md#manufacturing-export)
uses the same native drill records for separate Excellon programs.

## Custom component drawings

Draw component has three tabs. Symbol and Footprint use shared Core commands
to create or edit native embedded symbols and footprints. Symbol drawing
supports one unit with rectangles, circles,
polylines and typed/numbered pins, up to 256 graphics and 256 pins. Unsupported
primitives or multiple units fail before editing; Source retains the original.
Existing connected numbered terminals cannot move or disappear, and assigned
simulation pin numbers remain. Other instances retain their own definitions.

Copy existing uses a placed project's editable symbol or footprint geometry as
the basis for a new local drawing. Footprint copies use front-side local geometry
and receive fresh pad and graphic IDs when committed. Source connectivity, assignments,
locks and STEP links stay with the original. The drawing editor rejects copies
whose native geometry it cannot reproduce. Saving or placing a new footprint
commits its link to the selected eligible schematic component.

Footprint drawing uses package-local pads and artwork, up to 2,000 pads and
10,000 graphics. Canonical pad/graphic schemas remain authoritative. New packages
can be board-only or linked to an unassigned primary-sheet component. Editing
retains package pose/side/library identity, IDs, net assignments, models, zones
and hidden native properties. Connected pad numbers/removal and routed pad
copper geometry changes are blocked. Changed copper is checked against the
existing bounded DRC engine and default thresholds, including hidden/fixed
geometry; unrelated pre-existing violations do not prevent artwork-only edits.
This does not establish full DRC coverage or manufacturing readiness.

The Model tab starts a local STEP drawing. It shares Assembly's
[Model CAD](#model-cad) sketch tools, machining profiles, planar Boolean
regions, edge treatments and solid combinations. It also retains the small
box, cylinder and tube tools for pins and contacts. Solids below the Assembly
minimum dimension and tubes use the dedicated numeric editor. Start before
linking a footprint. A linked footprint supplies pad guides, contact estimates
and alignment targets. Saving or placing a model requires one unlocked
footprint to own the native model reference.
Centers use local millimetres with +Y up and +Z away from the PCB.
Z = 0 is the mounting plane for a new link. Back-side pad guides undo the
native mirror. Existing slots retain their scale, rotation and offset.
The bore runs through the cylinder along its local axis before rotation.
Seating places the lowest point of a rotated untreated primitive or extruded
profile on local Z = 0. For Boolean and edge-treated bodies use the Z field.
Pad alignment and contact estimates use the untransformed mounting frame.
Separate solids may overlap in the analytical STEP. Combine consumes the two
chosen operands in the local drawing.

In Model, sketch references are footprint pads, imported instances and local
bodies. The grid setting supplies drawing and move increments. Pad snap uses
the installed pad or drill center in drawing coordinates. **Measure distance**
or M on the idle Model canvas measures visible mesh surfaces in the local
STEP frame. Vertex snapping and Alt follow Assembly. Measurement and visibility
stay outside history. The seven view presets and projection button retain the
orbit target. Sketching temporarily uses an orthographic workplane.

Advanced solids require an exact prepared preview from the local CAD service.
Each accepted feature changes the drawing in one local step. The draft keeps
up to 32 history entries. Project publication uses the existing
[component drawing transaction](CORE.md#component-drawing-transactions).
The saved STEP contains geometry and the native reference retains placement.
Individual shape history, display materials and draft IDs stay local.

Estimate contacts from pads uses numbered electrical pads for a new link.
SMD contacts start as 0.2 mm thick boxes matching each pad’s local size and
rotation. Plated leads start as 3 mm cylinders centered on the drill at
Z = −0.5 mm, with diameter 80% of the drill width. These are editable
approximations. Check package dimensions and clearances against the datasheet.
The editor does not reconstruct solids from existing STEP files. See
[component STEP models](API.md#component-step-models) for geometry bounds.

## Project integrity and schematic synchronization

Every edit and accepted synchronization is a complete-project Core transaction.
Entering Layout/Assembly validates pending Source first; invalid drafts remain
editable and block entry/writes. Navigation alone creates no undo edit.

Automatic synchronization includes every sheet in the accepted native tree.
Contacts are sheet-local. Matching parent pins and child ports connect through
their containing sheet block. Global labels and global power symbols can join
across sheets, while local labels are scoped to their sheet. Linked footprints
retain the native instance path through each sheet block to the symbol UUID.
The path resolves with or without a leading root schematic UUID. Layout and Assembly resolve captions and navigation through
that association. A sheet block highlights the linked footprints across its
subtree. Deleting a sheet block removes those packages in the same edit and
retains existing copper under the schematic deletion rules. Connected sheet
ports can supply alternate names for one net.
Global names and names from higher sheets take precedence.

Subsheet extraction updates the native footprint instance paths for moved
symbols and retains accepted package placement, nets, tracks and fills. A
synchronized board retains its authority through sheet property edits.

Loaded boards stay authoritative until relevant schematic inputs change.
Opening, saving and board-only edits do not refetch packages or normalize nets. Ordinary Value, simulation and custom captions retain PCB
network names, fills and packages while updating linked captions.
Participation-only edits retain PCB bytes. Isolated elements marked `on_board no`
and their annotations do not change the physical source. Connectivity shared with
board-included pins, power-symbol rail names, references, assignments, geometry
and embedded libraries of board-included symbols remain synchronization inputs.
Repeated preparation of one Core-owned project can reuse its physical
comparison against the loaded board. The key includes the complete project
because linked packages affect the comparison. Failed connectivity walks
and missing package lookups remain retryable.
The connectivity walk checks up to 2,000 symbols, 10,000 wires, 30,000 anchors
and five million indexed anchor/wire candidates across the project. The spatial index filters candidates before
the exact geometric contact check.

Relevant edits automatically synchronize even while Layout is hidden; there is
no Update PCB action. The host resolves catalog footprints with at most three
concurrent requests, then Core validates the prepared complete project.
Unsupported geometry/ambiguous connectivity fails atomically; Source, revisions
and close gates reject stale work. Save/export wait for required synchronization.
Cached success applies only to internally owned immutable inputs; missing results
and mutable inputs retry/revalidate.

Layout and Assembly show pending or failed package synchronization. Entering
either view retries a failed preparation. Pending Source and close gates block
retry. Online package preparation adds its native footprint library and any
portable model references to the originating edit. [Libraries](LIBRARIES.md#catalog-service-and-chooser)
owns resource delivery and offline local package reuse.

A nonblank assigned Footprint makes an instance physical. Unassigned instances
create no package or missing-package warning. Clearing assignment or deleting a
part removes its linked package and retains copper in the same undo edit.
Layout placement updates the assignment; deleting a linked package clears it.
This classification never changes simulation participation.

Synchronization retains package UUID, placement, rotation and side; replacement
retains matching pad UUIDs. Source aliases keep embedded geometry until explicit
reassignment. New packages appear beside the board. Physical pin numbers, units,
labels and power pins determine nets; incidental crossings remain separate.
Net islands containing only power symbols or `on_board no` symbols do not create
PCB nets. Their connections into board-included pins still determine physical
nets. Pad nets are read-only. Conflicts/no-connect errors require schematic fixes.
Unambiguous net merges/renames carry copper; splits retain previous copper nets
with a review notice. Replacement never moves track endpoints.

## Object locking

Properties exposes one Locked control at the right of the object identity/title row for footprints, individual pads, tracks,
vias, graphics, text, dimensions, copper zones, rule areas and mixed selections.
`lib/pcb-lock.ts` prepares the same atomic change for GUI Properties and
`layout.lock`. Canonical `locked:true` is serialized using the native KiCad lock
flag; unlocked objects omit it. Native parsing and retained-source merging keep
unchanged lock spelling while accepting explicit lock/unlock edits.
Locked items gates all supported categories, including point and marquee picks.
Locking the current selection retains its Properties and selection for immediate
unlocking. Explicit filter changes still clear ineligible selections.
All supported locked objects use brightness-aware purple canvas paint; footprint
locks also colour their visible artwork, captions, pads and embedded zones.
Selected locked geometry changes contrast within purple. Original layer paint,
drill voids, widths and fill opacity remain intact for image exports.
Locked footprint pads inherit their owner's editing barrier; pad-local locks
protect edits within the footprint without preventing its owner's movement.
Core board replacement and object commands reject locked geometry/property
changes and removal; Source remains explicit native editing. Lock-only changes
retain saved copper fills, identifiers and whole-project undo.
`tests/pcb-object-lock.test.ts` and `tests/gui-agent-parity.test.ts` cover native
reopening, selection, rejected edits, fills and GUI/Agent lock parity.

## Layout tools and navigation

Lazy Layout stays mounted with selection, camera and tool preferences. Hidden
presentation defers rebuilding until reveal, while Core/query/synchronization
state stays current. Leaving cancels gestures; modal input suspension retains
them. Display/navigation state stays outside native content, undo and dirty state.

When Layout has no board-level Edge.Cuts, Assembly previews a rectangle around
the placed pads, drills and footprint graphics with 0.5 mm on each side.
Labels and dimensions do not enlarge it. A footprint without geometry contributes
its origin. With no footprints, the preview is 10 × 10 mm centered at the origin.
Footprint cutouts remain open. This surface exists only in the preview and never
supplies an outline for Layout, copper fills, DRC, Save or fabrication export.
Explicit board edges take precedence, including errors for unfinished contours.
Assembly fits the scene again when switching to or from an automatic surface
with no overlap with the previous one, including the first package placement.

Equal X/Y millimetre scaling and the current SVG transform govern pointers,
hit geometry, annotations and export. Camera scale uses CSS 96 px/in, independently
of monitor calibration. Resize retains scale. Space/Home and the canvas-menu Fit board action use closed Edge.Cuts;
Ctrl/Cmd+Home fits visible objects. These camera bindings remain available during
thermal probing. Middle/right drag pans; a stationary right click opens canvas actions without changing design geometry.
The drawing reports absolute mm in its status bar and distance through a scale bar.
In a status bar at least 48 em wide, the live coordinates reserve 32 ch of
intrinsic width and one line of height. A change of digits then lays out
only the readout. Narrower bars keep their content-sized middle column.
Horizontal-only wheel input does not zoom. Bounded zoom retains its
pointer or centre anchor, and pan retains tool world coordinates.

The canvas menu follows the current selection. Board outline strokes are object
targets and their open interiors remain available for blank-space commands.
Footprint selections offer Flip
and show Drag when at least one selected footprint has a
net-assigned copper pad. Track-only selections offer Drag tracks and Drag corner.
Select connected applies to track and via selections. Duplicate copies eligible
unlocked copper, graphics, zones and board-only footprints by 5 mm on each axis,
selecting the copies. It assigns fresh IDs and mechanical package references.
Highlight nets requires
net-bearing copper targets. Individual pads offer Properties and Lock/Unlock,
plus Highlight nets when assigned. A single via has no Rotate command. A group
can rotate around its shared pivot. Fillet corners applies to a single polygon
or region. Fill/Refill applies to a single copper zone. Mixed selections show
object actions that apply to the entire group.

The [shared 2D renderer](ARCHITECTURE.md#shared-2d-drawing) paints the grid,
straight and curved tracks, ordinary copper pad bodies, vias and accepted
polygon fills. Each physical copper layer retains the order of its fills,
zone outlines, tracks, pads and vias. Silkscreen, fabrication, courtyard and
board outline passes draw solid lines, circles, open arcs, straight-edged
polygons and native rectangles on their own layers. A filled rectangle
aligned with its local axes uses one WebGPU instance for body and border.
A hollow rectangle with square or rounded corners can use one instance
when its short and long sides span at most 16 and 64 stroke widths
respectively. Larger square-cornered frames use four edges and larger
rounded frames retain SVG paint to avoid shading the empty interior.
Copper pad numbers and net names share the
pad pass at ordinary scales and return to native text for close inspection.
Layout shapes SVG pad labels and PCB captions at a fixed 64-unit em with
geometric precision. Their transforms supply physical dimensions, rotation
and mirroring. Line offsets stay in board coordinates. A camera scale change
can reuse glyph metrics without rounding submillimetre fonts to CSS pixels.
Cached native text polygons keep their original coordinates.

During wheel zoom, WebGPU can also draw ordinary centred captions, round
drill openings and dashed straight-edged copper zone outlines. Each pass
keeps its original position in the layer stack. Silkscreen and fabrication
layers can place their final run of plain board text immediately before
the footprint captions. A barcode on that layer prevents the grouping.
Text boxes, cached board text polygons and intervening graphics end the
run. Both board and footprint captions support horizontal mirroring.
Styled, multiline or synthetic footprint captions keep the caption pass
in SVG.

Trimmed coincident outlines share the visible strokes with SVG and restart
the dash pattern at each new subpath. The complete outline remains available
for picking. The CPU carries dash phase across corners in double precision,
clips blank ends and splits long strips in a gap every 256 periods. The
WebGPU fragment shader computes coverage for the 0.5 mm stroke and 0.35 mm
gap over each pixel, including when a pixel spans several periods.
The transient pass declines arc and circle outlines and bounds the estimated
dash count at 65,536 per layer. Drills use the same visible pad layers and
vias as the vector pass. Slots, offsets, backdrills, machined openings and
dimmed non-plated outlines keep the drill pass in SVG. A placement or a
separate footprint motion overlay disables these temporary passes.
Only adjacent, unmasked WebGPU fill, outline and track passes on the same
copper layer can [share a zoom canvas](ARCHITECTURE.md#shared-2d-drawing).
Pads and native overlays keep their independent paint order. Settling or
flushing the camera restores the original vector details.

Other text, custom pad primitives, chamfered pads, dashed artwork and
complex curves keep their SVG geometry. Saved contours
above the fill analysis bound, complex preview masks and replacement worker
paths retain exact even-odd vector paint. Display tessellation never refills a zone. On first
entry, [display preparation](ARCHITECTURE.md#shared-2d-drawing) reads the saved
geometry and the editor measures its viewport before mounting the board layers.

The camera updates GPU viewports and root SVG/grid/hit bindings independently of drawing trees.
After mount, the active binding owns the native viewport, grid and frame attributes.
Ordinary edits retain these attributes when the displayed and numerical cameras
agree. A stale or transient pose settles before a drawing replay.
Each editor registers mounted track hit lines and drops them on removal.
Coordinate-only changes retain the same nodes. New or resized spans receive
the current hit width without a full SVG query. Zoom uses the live set,
including separate passes for the same track.
The camera verifies ancestor transforms before paint or on an earlier explicit
flush. Viewport, non-track geometry or copper-parent changes replace the binding.
Pan and wheel update numerical camera state immediately and share one animation
frame callback that presents the latest pose and updates visible readouts and
overlays. A separate layout container keeps changes in the scale bar's width
local to the readout. Pointer mapping rebases the displayed
transform to that numerical pose, preserving wheel anchors and pan coordinates.
Initial application, resize and drawing replays stay synchronous. Straight airwires
retain their world positions. Only coincident-endpoint rings
and nonempty visible overlays subscribe to camera scale.

Within an unchanged, untransformed viewport, bounded transient navigation uses a
root CSS matrix. The editor keeps an identity matrix at rest and the unscaled
canvas wrapper clips the drawing throughout navigation. Changing only the matrix
values avoids rebuilding the SVG layout when a new wheel burst begins. The
WebGPU viewport hints that its SVG transform can change during motion. If
the root shrinks by more than one CSS pixel in width, the editor removes its
hint so the browser can rasterize newly revealed SVG details at the displayed
scale. The guard keeps subpixel reversals from toggling the hint. A scheduled pose inside a
verified frame reserve rechecks the applied matrix, root size and viewport
clipping after layout and before paint. Fractional display scaling can round a
ResizeObserver content box differently from a client rectangle. Each binding
records the observer size once against the original unscaled client
rectangle. If motion starts before the first measurement, the stationary
wrapper supplies that rectangle only when both observed boxes match exactly.
Scheduled motion checks subsequent observer
sizes against that exact pair of dimensions. Native checks continue to use
the unscaled client rectangle. Failed checks
restore the native camera. The camera leaves any external `will-change` hint untouched.
Pure translation skips visible stroke metrics. Scaling queries only visible
non-scaling strokes and updates compensation when scale
changes. Transparent picking targets are excluded from that traversal and retain
their native hit padding during transient motion. Native rebasing restores their
exact current padding; native fallback updates it synchronously.

Clipped background, grid and interaction bounds initially reserve twice the native
viewport width and height. Navigation and flushes retain a cover that includes both
native and requested viewports. If needed, it adjusts with at least one CSS pixel
of margin, bounded to four times either viewport's dimensions. When zooming
out beyond the native view, the cover can reserve up to twice the requested
span within that bound so several steps share the same rectangles. Poses that
cannot share that cover rebase the native camera. During continuous scheduled zoom,
a verified change of up to a factor of two can use the preceding visible pose
as the new native origin. The next matrix and bounded cover are applied in the
same frame. A reversal can return through the previous scale without a second
rebase. Other transitions recentre the reserve. Drawing replays
repair the bounds. Foreign transforms or clipping, viewport changes and disposal restore
exact viewport bounds. Export and annotation clones normalize their background
and grid independently of the live reserve.

Ordinary navigation schedules a native viewBox rebase after 120 ms idle. A queued
pose cancels the previous timer immediately. When scheduled Layout zoom steps
arrive more than 60 ms and at most 300 ms apart, the delay follows the observed
interval plus 60 ms, rounded up and capped at 300 ms. This keeps the moving
view available during slow wheel reversals. Longer pauses return to the ordinary
delay. Zoom rebases run on the next animation frame after
the delay so incoming wheel events can supersede them. Only captured pans with
pure translation can pause the timer. Picking, commands, drawing commits,
captures and disposal consume the pending pose and flush the
native camera. Pan release, cancellation, capture loss, blur and deactivation also
flush. One binding owns each SVG; replacement retires its predecessor before
viewport/style capture and discards obsolete queued poses.

Native rebasing checks the physical viewport before camera writes when ownership
permits, using verified positive-scale bounds or restoring owned styles before
measuring the old native viewport. During a scheduled zoom rebase and at idle,
a scaled size discrepancy below 0.01 CSS pixel per axis can wait for ResizeObserver.
The native camera, picking targets
and GPU crops share one layout. Before paint the restored styles and unscaled
bounds must pass the original full checks. Explicit flushes always verify
synchronously. A successful check is reusable only by its matching reserve update;
ordinary native replays still detect resize before ResizeObserver delivery.
Eligibility reads fresh Typed OM values with resolved-style
fallback; foreign transforms/priorities and large jumps use native updates.
Current world transforms and Agent observations remain authoritative.

Selection updates affected records; unchanged geometry/captions/controls retain
their presentation. Ordered zone fills and outlines retain their preparation
through track-only previews; zone, layer, owner and selection changes refresh it.
Nets retains a detached net-membership snapshot when only airwire endpoints
change. Each airwire uses the current solver result. The editor retains its
SVG element only when the edge ID, net, endpoints, label, emphasis and
camera inputs match. Moving airwires between viewports leaves the stationary
layer tree intact. Properties options reuse only exact internally owned net
and layer arrays. During Move the footprint form stays bound to the committed
selection. Changes to its subject, edit gates, grid or host callbacks refresh it.
Owned immutable connectivity and fill results may be cached. Native copper
restrictions reuse per-predicate results only on exact owned collections.
A changed collection or caller-frozen input is checked again. Public result containers remain
independent. These presentation caches never replace Core electrical validation.
Connectivity, routing and Shove share private pad contours for exact internally
owned footprints. Shove borrows frozen contacts only on an owned board and still
checks the complete anchor bounds.
For track, chain and joint drags, each fixed contact keeps the bounds of
all rings on its private snapshot. A distant segment can skip the exact
contact test only beyond the track radius, tolerance and rounding margin.
A miss still charges the two outer-ring scans and every boundary edge.
Raw obstacle outlines retain their solid copper coverage; contact
contours retain drill holes. Routing may retain boundary edges and unexpanded
horizontal, vertical and diagonal bounds with each frozen solid pad outline.
It still charges all vertices and applies the current track width and local
clearance separately. Equal overall margins do not make those settings
interchangeable. Each exact owned net list retains only its latest successful
connectivity partition. On boards with package-local zones the exact package
array scopes the partition instead, including transforms of padless pours.
Track Properties and connected
drag share the owned stationary geometry after saved-fill invalidation.
Hovering a track in Shove mode can prepare private pad contours and routing
bounds. Selecting a footprint can prepare airwire contact indexes for individual
pads of up to 512 contour vertices. Both use 3 ms idle slices between pads,
stop during camera motion and stop at the first pad that reaches 60,000 vertices
in total. Actual contacts charge the original index construction work.
Once the pad pass finishes, a selected unlocked package on a board with at
most 2,048 pads, vias and tracks combined can use two further idle callbacks.
With at least 12 ms remaining the first can prepare its connected drag. Only
the next matching gesture on the same owned board, package and clearance can
consume that engine. With at least 16 ms remaining the second can prepare
fill-free connectivity for Move. These are scheduling thresholds. Both tools
can start immediately without preparation and use the same geometry limits.
Neither idle task solves fills or publishes a pose.
While a track is held at pickup, idle time can prepare the stationary Shove
obstacles and fill-free airwire partitions for that exact owned board. A press
alone never starts a pointer drag. Each Shove validator checks the ordered
foreign tracks, layer, net and width in its gesture before reusing a router.
The original contact partition for a single span and its attached ends can
also be prepared within 100,000 work units. Reuse requires an exact match to
the affected track IDs and charges the original work against the gesture
limit. Movement can run immediately without prior preparation.
Unchanged networks reuse private
airwires only for the same layer stack and exact ordered copper and fill inputs.
Each pad depends on the exact owning footprint, including its world transform.
Changed networks recompute all contacts and connections, including splits and removals.
Filled networks require the same complete owned board-zone array. Empty
native zones and inactive local layers can be omitted from world geometry,
so its array indices cannot identify the original zone records.
Every analysis checks aggregate pad/body/fill bounds and charges cached networks'
original work against its two-million-operation limit. Exact owned pad and
saved-copper contours retain private edges, bounds and trees with the same construction-work
charge. Tracks and vias retain immutable points, edges and bounds only for the
same owned source and layer stack, publishing after complete successful analysis.
Their Body wrappers and tree work ledgers remain fresh for every analysis.
Connected-drag deduplication reuses normalized copper identity strings only for
exact owned tracks. Each preview retains a fresh candidate set and all exact
collision checks; changed, mutable and caller-frozen tracks recompute their keys.
Failed calculations remain retryable. Public airwire anchors and
track-contact polygons stay independent; mutable and caller-frozen inputs
recompute their geometry and connectivity.
Track and boundary gestures update geometry immediately on the renderer thread
and calculate actual fill paths in a dedicated renderer Worker using the same
pure fill preparation as Core. The worker retains one gesture basis with one
request in flight and only the latest pending candidate. Request IDs and gesture
generations reject obsolete outputs. The newest completed output can advance
the displayed copper while a newer candidate is pending, so continuous motion
does not starve fill updates. Returning to the exact same immutable track
pose before completion reuses that response only within its gesture generation.
While a result is pending, lightweight conservative masks adapt the latest
solved fill to current geometry. Masks cut clearances around changed foreign
tracks, pads, vias and keepouts and clip to current zone and board outlines.
For an unchanged ordered stack of accepted fills with straight zone outlines,
WebGPU can clip the retained triangles against the current board,
zone rings and round-ended track clearances. Only the mask uniforms change.
Each layer has 128 four-float rows for the header, ordered zone slots, edges
and track segments. An unsupported or oversized mask, changed stack, missing
boundary or replacement fill uses the complete SVG mask for that layer.
For each internally owned net list, the last successfully parsed clearance
sources can be reused with the same owned zones and footprints and the same
project and rule texts. Each evaluation creates fresh operands, courtyard
tests and work counters. Track and via comparisons use identity and ordered
IDs before indexing reordered spans. Neither optimization changes saved fills.
Mask preparation retains private transformed outlines, comparison keys, paths
and bounds for exact internally owned zone and footprint arrays, with only the
latest footprint variant per zone array. Track poses reuse these derivations;
changed or caller-owned sources rebuild them. Every call returns independent
mask containers and computes blockers from the current pose.
Vacated gaps and expanded areas update with the next completed fill. Airwires
use fill-free candidate geometry on the renderer thread during motion.
Preview output and masks never enter native files, connectivity or
capability data. Source, revision, visibility, cancellation and disposal gates
discard inapplicable results. Cancellation restores the original display without
writes. Placement asks Core for a separate solve using the exact proposed
geometry and the current rule context. A pending placement keeps one stationary
copy of that pose visible and blocks further canvas edits. Escape cancels the calculation.
Only Core can commit the checked geometry and its final contours, together
in one undo edit. Failure preserves the accepted board. Airwire analysis retains
its two-million-operation bound. Divider resize cursors release on cancellation,
deactivation and unmount.

Manual tools place/move/rotate footprints, route, place vias and draw closed
rectangles or polygons on the selected layer. Properties assigns networks and
fills selected regions. Appearance's Visualization contains Layers, Objects, Nets and Tags. Display choices, layer visibility and selection filters remain presentation
state. See [dock behavior](../DESIGN.md#properties-visualization-and-selection)
and [Layout controls](../DESIGN.md#layout-editor) for the shared panels and controls.

Layer rows, display modes and canvas picking follow the
[active layer and selection rules](#layers-labels-and-selection).

Properties uses shared labelled rows and sections for footprints, pads, tracks,
vias, board graphics/text/dimensions, zones, rule areas and board settings.
An edit that needs new copper uses the same checked calculation as placement.
The submitted field stays disabled until completion. Enter, blur and Save
share one pending acceptance. Escape can cancel while the disabled field
is releasing focus and after focus reaches the document. A Save shortcut
from the field waits for success before saving. Rejection or cancellation keeps the input available for retry
without writing. Applying a corner fillet also waits for acceptance.
Linked footprints share Schematic's symbol identity, editable Reference/Value,
field table and Footprint chooser. SPICE controls belong only to Schematic's
installed and enabled SPICE plugin. Layout and Assembly retain
native simulation attributes with participation in Setup and simulation parameter tabs in Schematic. PCB pose and side follow
the shared form, with Delete in the upper-right action row. Empty inspection uses the same
icon and placeholder layout. Other object fields retain their labelled sections.
Controls share typography, spacing and surfaces with 12 px content insets.
Layers and Objects use the same swatch/name rows and right-aligned eye controls.
Read-only metadata uses plain 30 px rows with muted labels and right-aligned
tabular values rather than separate filled or bordered cards.
Board-only footprints use the same identity strip and insets with their actual
footprint artwork as the thumbnail; they acquire no schematic symbol or link.
Layout chooser assignments preflight the complete replacement before committing
once. Unsupported choices leave both assignment and PCB unchanged. Existing
package identity, pose, side, matching pad identities/nets and unrelated copper
survive replacement; already-filled enabled zones refresh in that same undo edit.
Pads belong to footprints: surface-mount pads, plated through-hole pads and
non-plated mechanical holes are distinct from independent through vias.
Pad number, type, layer membership and schematic-derived net are read-only;
local position/rotation, shape, size, drill/offset and supported fabrication
overrides are editable. Blank mask/paste/thermal overrides retain inheritance.
Circle edits keep equal dimensions; rounded corners retain compatible metadata.
The owning footprint remains directly accessible from pad Properties.

Track endpoint fields edit that segment explicitly and respect its lock.
Footprint side changes use the same mirrored geometry as Flip. Graphic fields
edit native geometry, layer, stroke/fill and text; dimension override edits update
both the native override and stored caption, retaining affixes and unit settings.
Dimension styles expose fields applicable to their type. Zone fields include bounds, fill rules and individual
rule-area exclusions; native corners/cutouts are retained without coordinate lists. These fields retain UUIDs, pin/net associations and
unrelated records. Geometry/copper edits refresh already-filled enabled zones in the same Core undo;
readouts, unchanged fields and viewing create no transaction. Dimension metadata
is preserved in native output; the bounded preview does not render all native
dimension decorations or recalculate its stored caption from formatting rules.

Selection independently gates footprints, tracks, vias, pads, text,
graphics (including dimensions), zones and rule areas. These categories default
checked, so All items starts checked and reports a mixed state only when their
eligibility differs. Locked items defaults unchecked, independently gates picking
locked footprints, pads, tracks, vias, graphics, text, dimensions, zones and rule areas without unlocking them, and is excluded from All items.
[Native Source](FORMAT.md#document-ownership)
retains fabrication reference points. Fitting all visible elements includes
these points even when a footprint has no other artwork. Point picking works through disabled
categories and footprint overlays. Explicit inspection reveals a collapsed dock.

Place footprint opens an independent centered component/library chooser with
2D/3D previews. Its confirmation starts placement; the edit commits only on canvas
after rechecking that the target exists and is unplaced. Cancelling a reopened
chooser retains the preview.
Library placement retains coordinates through six decimal places and supports
rectangular, circular, oval and rounded rectangular pads with an explicit
0–0.5 corner ratio. Pad positions, corner ratios and straight artwork remain
exact through native Save and reopening; unsupported geometry is rejected.
Placement creates native Reference and Value fields with stable IDs so the
captions are selectable immediately.
Route tracks uses a compact nonmodal horizontal panel 8 px below the drawing top
and 12 px from its left edge. Its width follows the content up to 720 px, with a
Track width prefix, three inline numeric fields and pinned Close. The width, via
diameter and via drill remain available before a via transition. The Net-prefixed
via strip follows the same content-sized layout, exposing net, diameter and
smaller drill. The rectangle and polygon strips share Net and Layer selectors with only a pinned × close action. Net defaults to Unassigned and remains optional on copper; it is disabled on other layers. The layer starts from the selected display priority or retained copper layer. Selecting a layer in the strip reveals it and sets its display priority. Both tools retain the presets. Width is edited afterward in Properties; new copper regions use 0.2 mm minimum thickness and other regions use 0.05 mm line width. Parameters scroll horizontally within the drawing width. Activation reveals the drawing layer. Rectangle uses two opposite corners; polygon uses at least three corners. First-corner closure, Enter and double-click publish one closed region without duplicate vertices. Copper output is a native zone with the chosen net and fill disabled; other output is an unfilled native polygon. Both select the accepted region and restore canvas focus. Properties subsequently edits net, layer, width and fill.

Net/layer changes, unrelated board revisions and cancellation discard the complete preview without partial writes. Escape clears a draft before idle Escape exits. Polygon Backspace removes one corner. Rejection retains its exact draft for retry. Same-layer endpoints attract within eight screen pixels; Shift bypasses attraction and Ctrl/Cmd bypasses grid snapping. Preview and native output use the same layer/coordinates; hidden-layer drafts cannot commit. Edge.Cuts uses a 0.05 mm display floor, retaining native widths. Number-field Escape restores accepted input/canvas focus. Selector Escape closes options first; IME composition, including code 229, cannot apply or cancel.

Closed-region interiors are fallback point targets behind precise copper and strokes, respecting visible outlines, filters and cutouts. See [Object Properties](../DESIGN.md#object-properties) for field grouping, draft retention and actions. Pad inspection remains distinct from object selection and does not expose owner deletion.

### Rectangular outline editing

Selected axis-aligned rectangular Edge.Cuts polygons and closed four-line frames
expose eight corner/edge resize handles and X/Y/Width/Height Properties. Resizing
retains native object UUIDs, ordering, widths and metadata, and moves only the
frame vertices. Fixed opposite edges retain exact coordinates; dragged axes use
the selected grid (Ctrl/Cmd bypasses it). Four-pixel jitter remains clean and
crossing an opposite edge clamps to a positive size. Pointer preview does not
write; release commits its exact checked bounds and refreshed enabled fills once
in that undo. Escape, pointer cancellation, layer/tool/board changes and deactivation
cancel without writes. Source and Core revision gates still reject publication.
Nonrectangular/open/branched outlines retain ordinary graphic editing.

Selected board copper zones and rule areas use the same handles and numeric
bounds. Resize their polygon and hole vertices together within the new bounding
rectangle, preserving shape proportions on each axis, UUID, net, layer and rules.
Board edges, components and other copper do not scale. Existing vertex fields
remain available. Worker-prepared fills follow the resized area; temporary masks
clip the latest solved fill while newer geometry is pending. Placement validates
and fills the exact current area. Unfilled/disabled zones stay
unfilled. Embedded footprint zones retain
footprint ownership rather than acquiring independent box handles.

`tests/pcb-outline-resize.test.ts` covers geometry, metadata and Core undo;
`node scripts/check-layout-outline-resize-ui.mjs` checks actual LM2596 native
Source, both frame representations, zones, handles, numeric sizing and cancellation
in an isolated renderer.

### Thermal result presentation

[Layout Thermal](THERMAL.md) owns analysis and results in the
[shared Layout sidebar](../DESIGN.md#analysis-dock). Layout consumes a generic
field/readout at actual PCB coordinates using its existing camera. Front/Back
share one complete-result scale; probes
pick real solved surface nodes and ignore holes/outside clicks. Escape/another
tool exits probing; camera navigation remains available. Pending Source and stale
origin/destination/visibility suppress the field. Temperature display never edits
the PCB.

### Grid and placement

Spacing defaults to 0.5 mm, with 0.1/0.2/0.25/0.5/1 mm and Off. Off hides dots
but retains snapping. Layout, Schematic and Assembly share grid visibility with separate
persisted spacing; Schematic snapping stays at 1.27 mm. Layout/Schematic display dots thin to power-of-two
multiples at least 6 px apart, retaining origin/snap interval and a half-pixel
minimum radius. Export clones derive density from their own scale. Retired
0.05 mm preferences are rejected.

Placement/coordinates/arrows use selected spacing; Shift arrows use ten steps.
Exact pad centres/track projections take precedence for routing. Properties
shows accepted snapped coordinates after commit while untouched off-grid native
coordinates remain exact. Invalid/rejected drafts remain retryable. Grid changes
never move existing objects.

### Placement suggestions

A completed marquee of two to eight footprints wholly outside closed board
material can preview an on-board placement. It samples on-grid positions
across the board and refines near electrical anchors and free space around
existing packages. The planner uses actual pad endpoints from the current
airwires regardless of layer visibility. Without anchors it starts near the
center of the largest board region. It tries the largest packages first and,
when the order differs, the most electrically anchored packages first. It
ranks complete alternatives by the total length of affected airwires. Each
footprint can retain its orientation or take a quarter or half turn.

The complete group must fit inside the native outline, clear cutouts and
footprint keepouts, and leave the standard Layout clearance between same-side
body bounds. Connected drag validates pad and drill clearance and preserves
routed connectivity. A locked footprint, a footprint with copper artwork,
its own board edge or a zone, or a footprint requiring track rerouting blocks
the whole suggestion. A group with any on-board footprint, an open outline
or no complete legal plan leaves Tab available for focus navigation.
Search is bounded to eight board regions, 1,024 combined outline and footprint
keepout segments, 6,000 placement objects, and 24 validated poses per
footprint in each order. The planner checks nearby high-ranked poses first,
then visits different board regions so congestion near an anchor cannot use
the entire validation budget. Placement objects include footprints, pads,
graphics, zones, tracks and vias.

Tab submits the exact shown positions and rotations through the existing board transaction.
Core refreshes affected enabled fills in the same undo edit. The preview has
no picking, export or native-file effect. A new selection gesture, tool or
layer change, grid spacing change, document revision, pending Source, close
barrier or leaving the active Layout discards it.

Agent preview and application use the same placement planner and Core board
transaction. The Layout preference controls automatic marquee previews.
[Layout capabilities](API.md#layout-capabilities) defines the inputs and the
exact pose check.

### Layers, labels and selection

Layout starts in All with the physical paint order and no prioritized layer.
F.Cu is the initial routing layer. Selecting a layer row prioritizes its layer.
Selecting the highlighted row again or choosing **All** restores the default
view and preserves the current routing layer, layer visibility and object selection.
Each visible layer paints its copper, pads,
artwork and captions together. Prioritizing a layer moves its side's layers
above unrelated layers and places that layer on top. Through pads and vias paint
once at the highest visible copper pass, with drill voids above artwork. Airwires remain an
overlay. Layer eyes control visibility independently of the active layer.

Point, containment, crossing and Select all picks use all visible layers.
Prioritizing a layer retains the selection and eye settings. Category filters
and selection modifiers still apply. Select all adds eligible objects to the
existing selection. Hidden geometry still obstructs electrical routing.

Point selection collects eligible copper and artwork within three screen pixels.
With either silkscreen layer active, eligible independent silk on either side
takes precedence.
Keep hits within one pixel of the best surface hit, then
retain the smallest coverage group up to the first adjacent 1.5× size gap.
Track coverage uses width squared, pad coverage uses its shape area, and
supported silk text uses the bundled stroke glyphs. An explicit layer choice
or Dim/Solo focus breaks ties after those comparisons. Remaining competing
objects offer choices on click. With Locked items enabled, the object chooser
also lists eligible locked geometry directly under the pointer, including
footprint bodies beneath pads or tracks. Size and layer priority still determine
the preferred hit. Track-tool pickup retains its nearest-segment ordering. Broad footprint,
unfilled region and saved-fill interiors are fallback targets behind precise
hits. Fill contours stay lazy until needed. Footprint priority follows local
body geometry. Non-plated holes are represented on Edge.Cuts.

Copper row selection also chooses the routing layer. A noncopper row
retains the copper tool layer and exits active copper drawing
so its artwork can be selected. Opening copper tools or refilling zones retains
the active layer. New zones require an active copper layer. An explicit routing
anchor or via transition may activate its actual copper layer.

Native footprint Reference, Value and user text are independent Text targets.
Their hits use the displayed caption and its own layer, including when
Footprints is unchecked. Rendered text hits supplement geometric candidate
collection. Marquees include eligible text whose owner is outside the selection.
Hidden or locked captions follow the corresponding visibility and selection
gates, including the owning footprint's lock. Selection highlights the caption
alone. Move and Rotate edit its local geometry through the shared board
transaction, preserving the owner, pads and tracks. Delete hides native fields
and removes ordinary user text. In Properties, **Text content** on a Reference
or Value field edits the owning schematic component or board-only footprint
through its property command, retaining the text's native geometry and identity.
Editing a linked Reference changes the component designator in both views.
Pad numbers/net names have independent switches, fitted labels and full-name
inspection. Source-hidden fields remain hidden. Selection preserves layer hues,
uses theme-aware contrast and retains widths/geometry; exports omit selected
paint. Properties and locked-track changes use ordinary Core undo. Native locked
tracks stay fixed during canvas edits/Shove until explicitly unlocked.

### Airwires and copper display

Airwires show gaps between physical groups of pads on a net. Connectivity
uses the saved copper, including hidden layers. The **Filled zones** control
shows saved fills independently of the outlines. Selected fills retain their
layer hues. Changing visibility or highlights never refills a zone, rewrites
a net or marks the design dirty. Use [DRC](DESIGN-RULES.md) for rule checks.

The normal view, [tags](#tag-connections) and whole-net inspection share a
minimum spanning tree. Each step joins the closest remaining island by
squared pad-center distance. Equal distances keep the first pad pair found
and the original island order. For 512 through 2,000,000 cross-island pairs
and up to 15,000 pads, the available [Rust module](ARCHITECTURE.md#process-and-trust-boundaries)
receives island sizes and ordered centers. It returns pairs of indices.
TypeScript owns pad identities and computes the tree outside that range or
before module installation. Both paths charge each cross-island pair once
against the caller's existing work limit. A limit failure produces no partial tree.

### Tag connections

**Visualization → Tags** lists project tag names with their color swatches.
One tag can be highlighted across the three editors. Selecting a different
tag replaces the highlight. Selecting the active tag again clears it.
Only pads from at least two distinct tagged footprints on the same net qualify.
The [airwire analysis](#airwires-and-copper-display) partitions those pads by
physical copper. Dashed lines connect separate islands using the tagged pad
centers. The normal airwire and net visibility controls apply.

Within each physical island, the search connects tagged footprints in a tree.
[Assembly Nets](#assembly-tag-inspection) uses the same search with each pad
as a separate terminal. Both merge touching saved fills on the same layer
and net. Each connected polygon acts as one junction. All contacts on
that sheet can reach each other without assigning a distance or choosing a
line across the sheet. No linear length is reported for a connection that
uses a sheet. Separate islands need actual connecting copper. Layer changes
require a plated contact.

The search minimizes travel outside sheets along traces and land contacts.
On ties it prefers smaller unpainted land offsets, then fewer sheets.
It prefers trace centerlines that meet each other and enter the land. Width-only
contacts remain eligible when needed, so a rounded end grazing a pad leaves
a routed bend visible. Competing terminals on one footprint can
use different pads. Untagged copper can carry a connection, but unused
branches and longer alternatives stay dim.

Per-layer traces split at junctions, land contacts and fill boundaries.
After the tree selects a sheet's entry and exit, a second search follows
actual traces between those contacts on that layer. If the pour alone
bridges a gap, the entering and leaving segments continue to their own
ends inside the sheet. No stroke spans missing track geometry. Each
interval retains its native trace ID, layer, centerline and width. The
[layer-colored edge](../DESIGN.md#properties-visualization-and-selection)
continues around the pad shape on that layer. For a pad on several layers,
Layout prefers a visible layer where the path enters the pad, giving priority
to the emphasized layer. Assembly draws each land on its own layer. Via rings
and holes use their board dimensions. Layout and Assembly shade each
participating sheet once, even when several connections share it. Holes,
clearances and unvisited islands remain unshaded. Hiding fills in Layout
removes the sheet overlay and keeps the routed strokes. Viewing never edits copper.
The geometry does not measure current distribution, impedance or DRC routed length.

The [layer key](../DESIGN.md#properties-visualization-and-selection) in Layout
Parasitics emphasizes one layer at a time without changing
board visibility. Layout Parasitics lists the pads in reference order. Each
chain starts in the first pair's measurement order. Within a tag, two routes
meeting at one pad continue in the same direction. Two ends on distinct nets
at a footprint also share a reference direction when they are its only participating ends.
Forks start separate references. The static paths terminate at their contacts.
Geometry alone cannot determine conduction through a component, operating
current, magnitude or phase. Layer emphasis and visibility leave measurement
terminals, R/L, SPICE and imports unchanged.

The worker uses the connectivity support and work limits, plus 150,000 candidate
paths per search, 16 million work units per tag and net, and 60 million per
request. Unsupported or unresolved geometry produces a warning. A failed
copper search does not turn a connected pair into an airwire.

## Routing and copper zones

### Bounded Walk Around routing

Source copper supplies a route's net; Appearance and layer keys select the active
copper layer. Routes start from assigned pads/tracks/vias or a selected net.
Walk Around checks H/V/45 detours against foreign/netless copper, supported
artwork/dimension strokes, holes, keepouts and closed edges/cutouts, including
hidden geometry. Same-net contact respects SMD layers/through-hole anchors.
Standalone copper text/dimension captions are omitted from new-track checks;
via/drag checks retain conservative lettering envelopes. Saved pours do not
obstruct routes; accepted copper changes refresh already-filled enabled zones.
Manual routing uses Walk Around with H/V/45 segments and a fixed 0.25 mm clearance
plus half track width. Colliding drafts cannot commit. New-track Shove is
unsupported; interactive connected track drag uses Shove independently.
Absent outlines permit early routing,
broken outlines fail.

For a closed outline the router takes a private numeric snapshot of the
outer rings and cutouts. The Rust WebAssembly kernel checks endpoint
containment and edge clearance. For a swept region it also checks for cutouts
entirely inside the motion. It skips distant groups of 16 edges while charging
the same visits in the same order. Only the router's own counters batch these
charges. Caller callbacks can stop on any visit, including on a cache hit.
A different snapshot replaces the current one in that realm. TypeScript owns
the routing decision, work limit and cancellation, and runs the same geometry
checks directly when the kernel is unavailable.

Routers capture obstacle support planes during construction. Private detour
hulls are clipped from that numeric snapshot only when search needs them;
direct checks retain their exact geometry and work bounds. Successful hints
stay local to that router, and failed preparation remains retryable.

Click locks waypoints; Backspace removes one; `/` changes bend posture. Connecting
same-net copper or Finish commits all legs once. Blocked heads cannot commit.
Enter uses the current live head and retains a blocked draft. X starts from
hovered visible assigned copper at its exact anchor/net/layer, even beneath
artwork; empty/Shift-bypassed targets only select Route. Repeating X retains a
route. Net/different Priority changes cancel without partial writes.

Every manual route starts with the configured track width, including starts from
existing tracks. Editing width revalidates the current route without rewriting
existing copper. Track width and via sizes survive completion and cancellation.

Anchor preparation is independent of SVG stacking/selection filters. Magnetic
attraction is eight screen pixels, prioritizing compatible net/layer targets;
foreign/netless/wrong-layer targets error. Shift disables object attraction;
Ctrl/Cmd disables grid snapping. Exact off-grid anchors survive. Preview, click,
Enter and double-click share checks; unchanged resolved heads retain previews.

Obstacle searches use up to 32 nearby records, expanding to 56 plus up to 64
checked intersections from 128 local corners. Exact collision checks remain
authoritative; complex passages may need shorter waypoints. Bounds are 15,000
copper objects, 120,000 pad vertices, 512 nearby anchors and two million work
units. Drafts allow 15,000 points and 64 layer transitions.

V previews a through via at the head; V again cancels that via.
PageUp/PageDown or +/− selects destination. Click/Enter locks it and continues
on that layer; finishing commits all tracks/vias once. Backspace can undo the
transition; Escape cancels all. Existing legs/vias revalidate current
width/clearance. Locked vias retain their size; changed sizes affect future ones.
Through vias check full diameter/clearance across every copper layer and
via-specific keepouts; track-only keepouts do not block them. Standalone vias
share checks. With a closed board outline, standalone and route-transition via circles hide outside the board material, including cutouts; placement remains blocked there. Inside-board collisions retain their blocked preview. Manual routes leave existing tracks fixed. Canvas placement and `layout.route` share final leg and transition validation and publish the accepted copper in one edit.

### Connected footprint drag

In the default left-button mode, pressing on the footprint body, a pad,
silkscreen or courtyard and moving more than four screen pixels starts **Move**.
Like M and the canvas-menu **Move** action, it translates the selected objects
independently and leaves unselected tracks fixed. A stationary ambiguous click
still opens Choose layout object. Selection-only mode does not move on press.

Press D with footprints selected or choose **Drag** in the canvas menu to carry
attached native track ends by their pad offsets on the connected copper layers.
A track with both ends on moved pads translates
with them. The original track keeps its ID, layer, width and net, and new elbows
receive fresh IDs. Unselected footprints, vias, locked tracks and remote
endpoints stay fixed. Existing routed contacts must remain connected.

The GUI accepts the requested pose at the current snap setting, including
overlaps, keepouts, cutouts and positions outside the board outline. Single-ended
leads use direct 45-degree reconnects, with `/` switching the elbow posture.
Existing routed connections are preserved and new same-net contacts are allowed.
The canvas shows the translated footprint, replacement tracks and moving
ratsnest endpoints over the committed board. Release, click or Enter commits the
current pose in one undo edit. GUI drag and **Move** (M or the canvas menu)
retain saved contours in preview and on commit whenever the selection contains
a footprint. Agent commands select the same behavior with
`footprintPlacement: "free"` on `layout.drag`, `layout.move` or `layout.pose`.
Use **Fill all zones** or the zone's **Refill** action to recalculate
the copper. The normal cancellation, lock, Source and revision gates apply.

Moving whole footprints on an owned board retains the unchanged track, via,
graphic and zone arrays. Selecting one unlocked package gives its artwork,
pads and nearby same-net tracks independent SVG paint within their normal
layers. The track filter uses endpoints within the projected package bounds
plus half the track width. It skips locked tracks and keeps dense groups
over 256 candidates on WebGPU. This filter affects paint only. The drag
engine determines actual attached leads, including any outside this set.

Pure translations reuse the package's drawing elements in an SVG viewport
that isolates changing geometry from the board's layout. D and M prepare
the viewport at pickup. Pointer Move still requires the movement threshold.
Committed node references hide just the original package passes, drills,
captions, body targets, attached leads and their mask openings. Returning
to the origin restores the original lead geometry within the viewport.
The GPU retains stationary layers between poses. On placement or Undo, the
editor can reuse the previous pad and artwork passes when the remaining
ordered layers, owned package records and pads are identical. Selection,
visibility and color inputs still apply. During the gesture it parks
the zoom surfaces for captions, drills and outlines. Their SVG elements keep
the same individual visibility through wheel and pan updates. Hiding a package
invalidates the fill pass only if it owns a displayed zone. Move updates the translated
body targets and airwires. Its airwire calculation uses a private immutable
pose with stale fills excluded. The candidate for placement keeps the saved
contours. A turn, flip, local zone or board edge uses the full
Move drawing. Each body target retains its camera padding while its keyed
local bounds stay identical. Only a board without footprint-local zones may
reuse displayed copper meshes by the exact owned board-zone array. While a
placement is pending, the canvas retains the submitted pose and Esc can cancel
it. The dirty indicator follows the accepted edit.

After 80 ms without a pose change, an active, visible editor may start
[preparing that exact position](CORE.md#immutable-data-and-bounded-caches).
This applies to connected package drag and plain package translation on
owned boards with at most 8,000,000 characters of project Source. A moving
camera, pending commit, blocked pose or project file operation prevents
speculative work. A click at different coordinates computes the requested
pose again. Preparation cannot change the drawing, dirty state or history.

The GUI and `layout.drag` share attachment and geometry preparation through
`createPCBInteractiveDrag`. Preparation is bounded to 256 footprints, 256
attached tracks, 15,000 copper objects, 120,000 anchor vertices and two million
geometry work units. The checked `layout.drag` command validates pads, drills
and 45-degree Walk Around reconnects against copper, artwork, board edges,
cutouts and keepouts. It rejects new same-net joins and refreshes saved pours on
commit. Footprints with copper artwork, board edges or rule areas use
`layout.move` for translation. Omit `obstacleMode` or supply `walk-around`
for checked footprint drag. `constrain:true` explicitly enables the bounded
placement search described below.

With the [PCB module](ARCHITECTURE.md#process-and-trust-boundaries) installed,
Rust matches both endpoints of unlocked candidate tracks to selected pads in
net and board order. Batches retain the complete copper layer mask, plated
drill test, finite trace width, short-circuit order and work charges.
Connectivity and checked routing use the same Rust squared segment distance
for copper contacts and clearance. The TypeScript calculation remains available
before the module loads. Both paths preserve endpoint order and work charges.
TypeScript owns selection, replacement IDs, clearance rules, routing and the
final connectivity decision.

Checked preparation keeps a private router session. The first
preparation of each clearance key stores the stationary obstacle tree, board
outline and successful stationary segment results. Later poses rebuild obstacles
only for the moved footprints and replacement tracks, and recheck clearance only
for pairs that involve those records. A moved-copper partition starts from the
stationary groups and unions only the moved pads and replacement tracks. Both
results match a full rebuild of the same pose. Walk Around runs for each
placement probe that needs a detour. Stationary segment results occupy at most
32,768 slots per session. A hit requires both exact endpoints in the same
order and the same stationary geometry identity. The hash selects a slot only.
Reuse charges the original geometry work, including any early exit at the first
endpoint. The session ends with the preparation.

### Connected track drag

D starts selected/hovered track drag; pointer track-only selection uses the same
connected 45-degree engine after its threshold. Layout exposes no separate
left-button, track-drag behavior, obstacle-mode or drag-clearance controls. It
retains the shared left-button preference configured in Schematic; drag
clearance is fixed at 0.25 mm. Mixed selections fail. M is independent move; G is
free-angle corner editing. D/G resolves visible eligible tracks through footprint
overlays. Connected pickup projects onto the exact native track before movement;
subsequent destinations use the selected grid, with Ctrl/Cmd bypass. An off-grid
pickup must not offset the requested line from the current cursor.

Interactive D/mouse drag assembles an unbranched, same-net/layer/width H/V/45
chain up to its fixed terminals, branch contacts or locked copper. A single
leader slides normal to its original line, reconfiguring adjacent leads when
old bends contract. Multiple selected spans in the same chain share one leader
nearest the pickup; its cursor point remains a vertex when reconnecting a terminal.
Other supported groups retain bounded rigid translation. Interior branches and
width contacts use the existing selected-span planner. Pads/vias, locked tracks
and remote chain endpoints stay fixed; hidden copper supplies contacts and
obstacles, while other-layer SMD pads are unrelated.

Current-cursor paths first retain the neighbouring line directions. Checked
H/V/45 departure alternatives handle contracted leads. Local hull walks preserve
the requested spine before and after an obstruction instead of moving a long
straight run away from it. Hull intersections may cross an existing elbow; both
walk directions are checked against the complete board. Search is bounded to
64 candidates and 32 wraps per path. Clear original portions remain in place;
colliding or exhausted paths cannot authorize a preview. Original track UUIDs,
array order, widths and metadata survive. When a bend disappears, a surviving
straight span may be split to retain its original UUIDs without zero-length
copper; additional spans append fresh IDs.

Shove may reroute unlocked neighbouring tracks while preserving terminals and
contacts. When fixed copper blocks it, the same chain is replanned against the
complete stationary board. Both paths share final clearance and copper-partition
checks, rejecting lost contacts or new joins to unrelated same-net islands.
Retained leads must touch annular copper even when ending at drill centres.
Gesture caches reuse only unchanged stationary geometry and retain exact checks
for moved/added copper. Track drag opens no floating card or Selection settings.
The retained stationary partition indexes X intervals for nets with more than
64 bodies in their existing contact order; smaller nets retain the ordered scan.
Queries skip disjoint ranges while preserving the same inclusive
epsilon comparisons, exact contact candidates, visit order and geometry-work
charges. A changed stationary body set rebuilds this private broad phase; it
cannot certify connectivity or authorize an edit.

GUI and Agent `layout.drag` share `createPCBInteractiveDrag` for connected
chain reshaping, local avoidance, picked corners, posture and full-board
checks. Connected track mode defaults to Shove. Walk Around replans against stationary
copper. The command accepts the exact pickup and a corner endpoint tolerance
(default 0.5 mm); corner mode requires one track and pickup. Exact placement is
the default. Explicit `constrain:true` uses the canvas boundary planner with an
optional revalidated `previousDelta`, and returns requested/applied displacements,
constraint status/reason and changed IDs. No blocked or stale preview can commit.
Routing checks include hidden copper, holes, artwork, closed edges/cutouts and
keepouts; selected nets also check each other. A failed reconnect blocks the edit.

Pointer motion publishes the first pose in a frame immediately and any later
pose in that frame on the next animation frame. Arrows update immediately.
Release and click revalidate the pointer's exact pose, including a pose not yet
published, and commit that result once. Enter commits the published preview.
A blocked request cannot commit an older valid preview.
`/` changes reconnect posture;
click/Enter commits once. Re-selecting the current copper layer preserves the
gesture while setting its display priority. Escape, tool/layer/filter changes, replacement or
deactivation cancels without writes. If current-cursor replanning cannot produce
a valid route, interactive D/G and mouse track drags stop at a validated
**Stopped at obstacle** boundary for collisions, collapse/reversal and lost
contacts. Revalidate the last displayed valid displacement, then test
up to eight poses toward the current cursor; without a valid prior displacement,
start from the original pose. Never rebound past that valid displacement just
because a far cursor exhausts the probes. Rerouting may be nonmonotone, so this
bounded search does not promise a globally nearest legal point. Release/click/
Enter commits the exact displayed, revalidated boundary once. Engine, posture,
project or gesture replacement cannot reuse old displacement history. Setup,
range and budget failures remain blocked; `layout.drag` rejects an invalid
exact requested pose unless the caller explicitly requests a constrained result.

Pours are neither obstacles nor fixed contacts; accepted edits refresh already-filled
enabled zones in the same transaction. Bounds: 256 selected tracks, 15,000 copper objects, 512 reconnect sites,
120,000 anchor vertices and two million work units. Shove additionally limits
256 displaced tracks/512 fixed sites and eight directional attempts per span.
Interactive chain assembly retains at most 512 spans; each planner uses its own
two-million-unit work bound.

### Free-angle track corners

G picks the nearest selected/hovered track. Within six screen pixels of an
endpoint it moves the shared same-net/layer joint, including hidden incident
tracks; an interior pickup splits a new bend. Remote/fixed contacts remain
anchored through direct checked reconnects. Arms may use arbitrary angles,
without Walk Around/Shove. Coincidence tolerance is 0.000001 mm, retaining exact
native coordinates on zero displacement.

Connected-drag clearance, preview/commit/cancellation and bounds apply, including
256 incident tracks/512 sites. Widths/UUID/order survive and fresh arms append.
No-op stays clean; collapsed/blocked arms use the same interactive boundary
preview and exact commit checks. `/` posture belongs only to D.

### Saved zone fills

Round corners accepts one unlocked board zone, rule area or polygon graphic.
The outer ring must be simple and convex, with no collinear corners; cutouts
remain unchanged and must stay strictly inside the rounded ring. One positive
radius up to 1,000 mm applies to every corner. Overlapping fillets, precision
collapse, more than 10,000 resulting vertices or two million geometry operations
reject the edit without changing accepted geometry. Preview and
`layout.region.fillet` share `lib/pcb-region-fillet.ts`: native straight polygon
vertices approximate circular fillets within 0.01 mm, including six-decimal
coordinate rounding. This is polygonal rounding, not native analytical arcs.
Object IDs, layers, rules and unrelated records survive. Core refreshes previously
filled enabled zones in the same undo edit; fill failure rejects the complete edit.

Zone completion by Enter/double-click/closed polygon commits once and
restores canvas focus; rejection retains the draft/focus for retry. Properties
edits net/layer, clearance, minimum width, thermals, priority, island area and
bounds.

Enabling unfilled copper zones is explicit and undoable. Already-filled enabled
zones refresh automatically on copper geometry, board boundary and effective
zone-rule edits, including footprint-owned zones. [GUI footprint Move and drag](#connected-footprint-drag)
retain the saved contours. Edits that refresh fills validate and commit the
geometry and contours in one Core revision and undo transaction. Eligible
interactive motion uses worker-prepared fills and temporary conservative masks.
Core calculates accepted contours independently at placement. For internally owned snapshots,
track-only changes recalculate affected copper layers and retain other-layer
contours and rules, including when an intermediate candidate cleared its fills.
Unrelated captions, models, locks, viewing, opening and saving retain native fills;
Source applies the entered native contours without automatic refill.
Incremental refresh reuses contours only for exactly matching pour inputs.
Each recalculated pour retains the complete horizontal clipping sweep across
its vertical span. Even an obstacle to the far left or right can introduce
scanlines that affect integer-edge rounding. A solve can reuse offsets of the
same private pad or drill shape at the exact same clearance.

The PCB module filters offset obstacles by vertical extent, prunes narrow
cores and joins holes with doubled bridges at native six-decimal precision.
For pour subtraction and complex priority offsets, Rust enumerates crossings
of each inverted integer scanline in stable adjacent-exchange order.
After the initial pass, only edges that moved left in the previous pass
can cross another predecessor. Rust uses the emitted pairs to revisit those
edges in order. This takes at most one comparison per edge plus one per
crossing, with limits of 1,000,000 edges and 500,000 pairs per row.
The private adapter in `lib/pcb-clearance-sweep.ts` uses the pinned
`clipper-lib` 6.4.2 engine for intersection coordinates, winding, ties and
polygon construction. It never changes a shared prototype. A row exceeding
the scratch budget produces no pairs and runs through the original clipping
engine as a whole. On ordinary closed 2D rows with at most one continuing
non-horizontal edge ending at this height, the adapter reuses the rounded
top coordinates already computed for crossings. Maxima, horizontal changes,
multiple endings and strict simplicity keep the library's full top pass.
Recheck this adapter when changing the clipping library.

On hosts with nested Workers and at least four logical processors, a checked
whole-board fill can clip the last pour on two different layers concurrently.
Both jobs must include a higher-priority clearance offset of at least 2,048
vertices and each must fit within 100,000 input vertices. All rule evaluation,
obstacle ordering and work limits remain common to the serial path. The
transaction retains the larger job and restores both results in priority order
before applying the shared island policy. Targeted fills, partial layer refresh
and preview calculations stay serial. Failure of either job rejects the fill
and keeps the previous copper.

Bounded Clipper geometry clips closed
edges/cutouts, subtracts foreign copper and drill exclusions, resolves priority
and creates solid/thermal contacts. Same-net plated drills remain separate
from the stored zone contours. Each rule area's **Pour clearance (mm)** in
**Fill** extends its copper-pour exclusion on the same layer by 0–1,000 mm.
At 0 mm the exclusion follows the rule area outline. The setting applies when
**Keep out copper pours** is enabled and is independent of zone-to-copper
spacing and the other rule-area flags. Changing it refreshes existing enabled
fills as part of the same undo edit, and temporary masks use the same margin.
Curves use nominal 0.01 mm tessellation within caps. Copper avoidance uses
finer round offsets and expands the exclusion polygons to cover chord and
coordinate rounding. Circular pads and vias use enclosing polygons. Minimum-width
pruning also removes short remnants before the surviving copper expands. For
zones with an island rule, a bounded same-net copper
partition finds pieces connected to pads through tracks, plated pads, vias and
other pours. When a zone has a connected piece, Always drops its disconnected
pieces, Never keeps them with native island markers, and Below area limit keeps
and marks islands at or above the threshold. Island area excludes holes. An
omitted island rule defaults to Always, and the default area threshold is 10 mm².
A wholly disconnected zone retains its pieces. Refill uses bounded contours.
Invalid, open or excessive geometry fails.

Right-click blank space in idle Layout to access **Fill all zones** when at least one copper pour is enabled. The keyboard context menu offers it with an empty selection. It fills every enabled pour across layers in one undo edit, including enabled pours without saved contours. There is no standalone fill toolbar button or settings strip. The Properties Fill/Refill icon enables and fills the selected zone as one transaction. Its hover title and accessible name distinguish Fill from Refill; it disables during calculation and normal edit barriers. The zone header has no Filled checkbox; unfilled contours use the Fill action above the fields. The explicit Fill default minimum clearance is 0.25 mm; each enabled zone retains the larger existing rule, measured from copper edges. Automatic refresh retains positive zone clearances down to the supported 0.0001 mm minimum; native zero uses the 0.25 mm default on recalculated layers. Selected-zone fill respects the complete board's priorities, obstacles and enabled zones. It solves previously filled same-layer neighbours with the selected zone so new copper cannot intrude into their accepted clearances. Enabling a target or changing effective zone rules refreshes previously filled affected pours in the same transaction. Unfilled peers remain unfilled. Adding, removing, assigning or reshaping fill-disabled zone outlines preserves existing pours, including overlaps and embedded zones. Rule areas remain obstacles regardless of their fill flag. Failed calculation leaves all design data unchanged and the edit remains retryable. The `layout.fill` command accepts an optional board zone ID; omitting it explicitly fills all enabled zones. Valid command minima remain 0.0001–1,000 mm. Viewing and Properties disclosure never calculate fills.

Manual fill, automatic Core refresh and renderer Worker previews share native board copper/edge/hole minima and the supported clearance sources in [Design rules](DESIGN-RULES.md#layout-drc). A pad inherits copper clearance and connection mode from its footprint unless it has an explicit override. A positive local clearance takes precedence over the supported conditional and net-class values, with board and requested zone minima as floors. A pad's explicit zero skips the footprint override and falls through to the rules. Pad thermal gap and spoke width can override the zone's values. Rule-text, net-name and relevant courtyard-reference changes invalidate prepared fills. The bounded fill rejects unsupported rule sources and courtyard predicates evaluated on Zone operands before publication. Courtyard predicates on pad, track and via operands use their current geometry. Check-only source overrides and disabled checks leave native fill constraints intact.

`filledPolygons` allows up to 400,000 saved vertices across a native board.
An absent field means unfilled; an empty list records a completed empty fill.
Native contours retain holes through doubled bridges. Viewing and saving retain
the current contours. Refill estimates work across affected layers up to
1,500,000 units. Copper/rule edits replace stale contours with refreshed fills
in the same transaction.
Dense refreshed contours can exceed the separate airwire-analysis operation limit;
Layout retains their copper and reports unavailable connectivity without clearing fills.

## Distance measurement

Layout and Assembly share the bounded two-point presentation store in
`lib/canvas-measurement.ts`. It reports Euclidean distance and signed native-axis
deltas in millimetres, copies endpoints and rejects nonfinite/coincident completion.
An invalid surface hit clears the pending endpoint so Enter cannot fix an older
preview. Two clicks complete a measurement; a new click replaces the prior result.
Escape clears first and exits when empty, with composition barriers on canvas.
Layout and idle Assembly place the ruler in a Measurement group before History.
In Assembly the sheet opens before the first pick. Its close button clears the measurement and exits the tool.
The upper-left readout shows distance and, in Layout, angle from native +X toward +Y
above **Start**, **End** and **Offset** rows. These show native X/Y coordinates
and signed ΔX/ΔY in mm to three decimal places. Assembly adds Z and ΔZ and omits angles.
Undefined Layout angles show an em dash.
Estimated bodies retain an Estimated suffix. The readout wraps in narrow editors.
Measurement never calls Core or changes native data/history.

Layout converts through the exact current camera transform. It reuses the visible
copper anchor resolver and prepares visible native component placement centers
and exact drawing anchors with
`lib/pcb-measurement.ts`; candidates within eight screen pixels attract endpoints,
otherwise the selected grid applies. The nearest candidate wins across centers,
copper and drawing anchors. Hidden component bodies provide no center. Assembly
attracts to the visible rendered component body bounds center within eight screen
pixels before trying the hit triangle's visible vertices. A center's projection must
hit that same component first; vertices recheck surface visibility at the candidate.
Alt bypasses attraction and grid snapping. A dashed ring previews the candidate
before either endpoint is fixed. World-space SVG markers retain screen-size paint during
camera changes and are excluded from exports. Both overlays draw perpendicular
unnumbered equal-length graduations. `canvasScaleLength` selects the same length
as the lower-left Layout scale bar (the largest supported length within 100 px).
Each tick interval equals one scale-bar length, without minor subdivisions. Assembly uses the same selection with
the camera-target units per pixel and projects interpolated XYZ points, retaining
true spatial spacing. Very long offscreen rulers thin intervals by powers of
ten to at most 201 ticks. Assembly's `lib/model-measurement.ts`
uses the same displayed scene ray, rejecting hidden ancestors, helper geometry
and CAD previews. Text-plane alpha samples reject transparent background pixels.
Points use native XYZ axes; measurements of estimated component
bodies are explicitly labelled. They describe rendered mesh surfaces, not analytical
CAD tolerances. A projected SVG overlay follows camera changes without entering
scene picking, physical bounds, screenshots exported from the viewport or saved annotations.
Navigation remains available. Display/document changes and deactivation clear the
readout; other tools remain exclusive, and unapplied CAD property drafts block entry.

## Assembly rendering and lifetime

The Assembly canvas budgets the vertices of each surface preparation stage and the
coordinates and instances of detailed component meshes. The board and available
components remain visible when a surface or detailed model exceeds the preview
budget. The Assembly Rule report identifies omitted detail. Settings → Workspace → Assembly preview
adjusts surface vertices, detailed model instances and mesh coordinates
independently. Each field accepts a whole number within its supported range
and applies and saves valid edits immediately. Invalid drafts show a range
message beside the field and the preview keeps the last accepted value.

Browser development connects CAD preview through the same-origin authenticated preview transport described in [API](API.md#browser-development-preview-transport). The existing kernel prepares exact Boolean/extrusion geometry for EMC Flyback's base and cover as well as other supported CAD solids. Preview meshes remain presentation data; native project parameters and undo retain their existing ownership. Missing/changed bundled resources produce retryable errors rather than substitute geometry.

### Assembly tag inspection

The interactive Assembly view uses the [same static tag paths](#tag-connections)
and single tag selection as Layout.

**Nets** shares Layout's search, board order, airwire counts and eye controls.
Both editors offer the same [project-wide deletion](CORE.md#net-deletion)
as Schematic through the net row's context menu.
An eye toggles that net's dashed links in both Nets and Tags within Assembly.
It leaves the count, copper and highlight selection intact. Each editor keeps its
own visibility settings. Select a net name to trace all its pads, including
separate pins on the same package and pads on board-only footprints.
Single pads still receive a highlight. As in Layout, net inspection preserves
the native colors. Components retain their material colors. Traces, lands,
plated walls, participating pours and exploded pin guides use the Assembly copper
material color. Dashed gaps use Layout's focused airwire color.
The [tag connection search](#tag-connections) also supplies the net's
routed intervals inside pours, shared sheet contours and airwires.
Net focus is local to Assembly. The [shared highlight rules](../DESIGN.md#properties-visualization-and-selection)
apply when switching between nets and tags.

**Settings → Workspace → Highlight transparency** adjusts Tags and Nets in the interactive
view. The three sliders run from 0% to 100% in 1% steps. Reset restores
**Highlighted parts** to 64%, **Other parts** to 88% and **Copper layers**
to 40%. Each setting updates during a drag and is saved locally for all
Assembly views, including projects opened later. The settings stay outside
the design, undo and recovery.

At 0% transparency a part keeps its authored opacity. At 100% the body is
fully transparent. Intermediate values reduce the authored opacity
proportionally. In Tags, matching components receive the highlight tint.
Others keep their original color. Faded components disable depth writes. Detailed
models inherit the settings when they replace estimates. The copper slider
affects the projected highlight, including plated walls. For a selected net,
the board body, underlying copper, silkscreen and exploded mask backing
use 20% of their original opacity. Board surfaces retain depth writes
to occlude far-side labels. CAD solids and reference labels keep their own appearance.
Clearing the last highlight restores the original materials and preserves
ordinary selection. Up to 32 highlighted footprints receive reference labels
on visible bodies. Overlapping labels are
suppressed. Hiding Components also hides these labels.

The inspection overlay projects the routes through the model bodies and mask
so buried connections stay visible. It follows the camera and the displayed
Z of each copper layer, including during explosion. Traces, lands and via
rings share one opacity setting per layer so the tint stays uniform
where they meet.
Pad lands, ring diameters and drill openings use board geometry. The projection
extrudes each highlighted via and plated pad's drill contour between its
displayed copper faces. It
preserves round holes, rotated slots and drill offsets. Separate shading
shows the inner wall, outer wall and open rim. Each barrel composites
once at the same opacity as the copper traces. Wall thickness is a 0.025 mm
display assumption around the opening. The projection omits unplated holes.
The same airwire analysis limits apply, including the exclusion of blind and
buried vias.
The inspection geometry leaves the measured route and board stack unchanged.

With a tag or net highlighted, orbit, pan, zoom and explosion changes keep
the overlay at display resolution. On high-density screens the underlying
WebGPU scene temporarily uses one raster pixel per CSS pixel with four
samples. After 150 ms without another change, the scene returns to its
normal pixel ratio (up to 2). PNG and annotation capture always use the
normal ratio. This adjustment does not apply to Render.

Explosion adds a guide from each terminal land to the matching contact on the
displaced footprint. It applies the visible model's actual vertical
translation to the pad or drill center at the mounting surface. These anchors
represent footprint pins. The viewer does not identify pin faces in STEP files
or connect pins through a body. Hiding Components removes the guides
and keeps the board paths. Airwires join the projected terminal pads.
Hiding Copper hides the paths, contacts and gaps. The overlay
has no picking, Fit, measurement or export geometry. Render omits tag paint.

### Exploded presentation

In **Visualization → Views**, Explosion starts off with the board assembled
and the settings collapsed. Switching it on first separates the layers by
2 mm and reveals the Distance ruler and editable quantity (0–1,000 mm).
The ruler gives more travel to small distances. At zero, the assembled
pose returns and the ruler stays open. Switching Explosion off restores
the assembled pose and hides the controls. Switching back on resumes
the last accepted distance, including zero.

Component separation automatically evaluates transformed STEP triangles in the assembled PCB frame, including nested rotation, offset, positive scale and back-side flipping. There is no component-side setting. Triangle surface area is clipped against the two laminate surfaces, avoiding vertex-density bias. More than 10% of total surface area must lie outside the laminate and one side must exceed the other by more than 3:1 before geometry determines the side. Otherwise, missing, balanced, embedded or estimated bodies automatically retain the native footprint side. This is a bounded side estimate, not semantic body/pin recognition, collision checking or validated disassembly.
All real model instances of one footprint contribute to the same side decision. Components keep their assembled X and Y coordinates. Geometry summaries are cached per immutable scene instance; newly loaded instances update the combined decision. Every instance returns to its exact assembly pose before the decision is applied, so repeated settings and late model loading cannot feed exploded coordinates into classification. Hidden estimates do not vote. No board, reference or package names determine direction.
PCB copper layers always separate along native Z in physical front-to-back order,
with front/back solder mask and silkscreen outside the copper. Tracks, pad/via
annuli and saved pours on one copper layer share one displacement. Four-layer
boards include both internal copper layers; their assembled display Z positions
are evenly spaced within the board thickness, not a material stackup calculation.
Exploded solder mask retains the assembled transparent multiply-blended lacquer over a dedicated opaque backing using the same laminate color, roughness and lighting as the board. The backing shares the coating geometry and transform, including pad/drill apertures, supplies its own depth, and is hidden at zero distance. Detaching the coating cannot expose unrelated layers or substitute the brighter raw lacquer color. Both material identities and shader settings remain stable; no geometry is rebuilt or repeatedly recompiled. The coating owns picking; the backing is paint only.
The existing laminate core remains fixed. Components separate toward their resolved
side beyond the corresponding layer stack. CAD solids, including the EMC Flyback channel, hardware and cover,
retain their original assembly poses, geometry and visibility.

`lib/model-exploded-view.ts` owns only scene-local offsets. Reapplying settings
cannot accumulate movement; late STEP instances follow their footprint and
zero distance restores exact current assembly poses. Category visibility,
selection highlighting, edge picking, measurement, Fit, clipping, image export
and annotation capture use the displayed positions. Changing the explosion clears
measurements and updates annotation fingerprints without moving the camera.
Settings survive hidden views in the mounted project, outside native data, undo
and recovery. Board thickness remains editable during exploded inspection through the same validated PCB transaction as assembled editing; project Undo/Redo stays available without collapsing the explosion. Source, stale-board, close, active-tool and Properties-draft barriers still apply. The refreshed scene recalculates laminate, copper/coating depths and component bases from the new thickness, reapplies the current explosion distance and restores the retained camera. Other geometry editing is disabled during exploded inspection; camera, visibility, selection and measurement remain available. Pending CAD drafts or
active tools block changing the settings. No Core edit or STEP output is changed.
`tests/model-exploded-view.test.ts` covers restoration, physical layer order,
transformed geometry, opposite-side bodies, fine-tessellated leads, ambiguous/estimated bodies, combined late models, scene bounds, picking and stationary CAD edge identities.

### Scene lifetime and rendering

Assembly uses bounded STEP parsing/Three.js without installed KiCad. It renders
board thickness, closed edges/cutouts, through drills, ordered copper layers, pads, silk and
available packages in mm. Clicking visible laminate, copper, mask or silk selects the board in Assembly and exposes its thickness field; Layout empty Properties has no thickness setting. Component/CAD occlusion and the body filter govern board picking. The field uses the existing validated PCB replacement transaction with the exact current board and Source/close guards, retaining its draft while hidden. Native thickness, 3D geometry and whole-project undo stay in agreement. Neutral fallback bodies are estimates; late real
models replace them without camera movement. Filled silk and mask artwork retain
their native stroke as well as their interior; closed strokes keep their inner
clearance. Supported silkscreen text uses the same pinned Newstroke stroke
layout as Gerber. Assembly clips the ink geometry to the board and drill holes,
using the resolved caption, placement, justification and stroke width. The
vector pass processes up to 8,192 UTF-16 code units and 8,192 stroke segments
per side. Other captions retain the bounded local-font texture presentation.
Orthographic projection/silk default on. Fit includes visible world geometry,
including transparent covers, and excludes hidden groups; empty scenes retain
a finite fallback.
Fit shares the Isometric preset's equal-axis direction and native-Z up vector;
both discard orbit inertia before applying the exact orientation. Fit centres
and scales visible bounds while view presets retain their target and zoom.
Space on the active canvas invokes this same Fit action without changing
projection, selection, drafts or undo. Modified/repeated/composing keys, inputs,
overlays and held pointer gestures cannot trigger it.

Native model links retain offsets/scales/rotations/hidden state and optional
opacity 0–1. Per-instance material copies preserve templates, other instances,
geometry and opacity through selection/export. CAD uses outward-facing surfaces
to avoid touching transparent cover/wall flicker without changing solid geometry.
For translucent PMMA, the editor approximates angle-dependent transmission
with a clearer face-on surface and a reflective rim. This preserves the saved
opacity and does not simulate refraction. Fully opaque solids stay opaque.
PCB coatings and text composite before transparent component and CAD
assemblies, which retain depth sorting among themselves. Camera clipping follows
cached visible physical bounds so perspective views resolve the thin copper,
mask and silk layers without clipping the assembly during orbit or zoom.

Assembly Board properties also changes the solder-mask tint of both PCB faces.
The mounted project retains this presentation setting across view and sidebar
switches. The preview updates the existing coating materials in place, including
in exploded views. Render uses the same tint and restarts accumulation. PNG
export uses the current finish. The setting stays outside native files, recovery
and undo.

Click selects visible eligible models; Shift adds, Ctrl/Cmd toggles and both
subtract. Empty/Escape clears. Camera drags do not select. Ordinary picking uses
one depth-ordered scene ray for CAD/components with distinct visibility
and occlusion rules; drills/annotations use their own current rays. Selection
uses hue-preserving contrast without boxes or native edits; export restores
original paint.

[Assembly Visualization](../DESIGN.md#assembly-view) opens on Views. Presets
retain the orbit target, zoom and projection mode and explicitly redraw the
current scene, including after view or project restoration. Orthographic
projection, Render and [Explosion](#exploded-presentation) have independent
pressed states.

Render enables progressive, multi-bounce GPU path tracing. A separate presentation
scene copies the current visible physical meshes into render-only PBR materials,
with studio softboxes, a procedural HDR environment and a matte floor below the
assembly. Reflections, indirect illumination and soft shadows are sampled from
that scene; no native Blender process or downloaded environment is used. Material
interpretation is a display approximation, not measured optical data or a promise
of matching Blender/Cycles output. Component colours, maps and authored opacity
remain represented without inventing a measured glass or metal classification.
The camera-visible floor keeps its full shading and contact shadows within one
assembly span of the centre. It fades to the studio background by three spans,
well inside the geometry boundary. Direct camera rays beyond the fade skip
floor shading. The responsive raster preview shares the fade distance and keeps
the private floor visible through the assembly camera's far clip.
The board worker emits no surface when clipping removes every polygon.
For example, the two short In5.Cu tracks in Battery Balancer lie entirely
inside a via drill. The via ring, pads and filled copper remain separate
surfaces. Render and the editing viewport skip meshes with zero drawable
vertices or an empty index. Nonempty malformed triangle buffers still fail
validation. No clipping result changes the stored board.

Render owns independent geometry, material and texture-state copies. Only image
bytes are shared read-only with the ordinary preview. Authored face groups are
partitioned into single-material render meshes before tracing, preserving STEP
face colours and material indices. The geometry worker decodes normalized and
half-float attributes, transforms positions and normals into world space,
reverses triangle winding for mirrored parts and retains explicit vertex alpha.
It expands RGB to float RGBA with unit alpha. Mixed painted and unpainted meshes
remain independent of merge order. The tracer follows the entry and exit faces
of closed PMMA solids using a display-only acrylic interpretation with
transmission 0.92 and refractive index 1.49. When a support touches a cover,
the tracer gives the support precedence within one ray-origin offset of the
acrylic exit. It retains the actual intersection point and depth. The same
rule applies to lighting, shadows and reconstruction guides. A ray entering
a cut edge can undergo up to 16 total internal reflections in PMMA in
addition to the ordinary surface and transmission budget. Each reflection
samples the material roughness and stays inside the solid. Longer trapped
paths stop contributing. This display approximation does not alter CAD
clearances, the editing mesh or STEP.
Generic translucent STEP surfaces retain alpha without inferring a medium.
Enabling Render while component or advanced CAD models are importing retains
the request and shows import progress. Scene copying, BVH generation, texture
uploads and tracing pipeline compilation begin only after those imports finish.
Only successfully linked compute pipelines are reused for later Render sessions
on the same device. The pipelines contain no geometry, bindings or accumulated
samples. A replacement device links its own programs. Assigned
models that fail to import block Render until a successful retry. Re-enter
Assembly to retry failed imports.
Estimates for intentionally unassigned components remain supported. PNG export can
wait through import publication, then through convergence. Disabling Render,
hiding the view or changing the view/design basis cancels that export. Hidden
views do not start a queued Render until reactivated.
Board copper, laminate, silkscreen and multiply-painted solder mask receive
render-only physical shading. The current visible native tracks, pads, vias and pours
remain in the render scene as opaque copper. The mask is a thin pigmented
dielectric with transmission 0.26, refractive index 1.55, zero modelled thickness
and clearcoat, so covered copper remains visible through the coating. Existing
native mask apertures expose bare pads; opaque FR4 blocks internal and underside
layers. These bounded optical approximations do not change authored material records.
Vector silkscreen enters Render as physical geometry, so small ink strokes and
letter counters are sampled directly along with the surrounding board surface.

`components/model-copper-relief.ts` derives owned mask normal and clearcoat-normal
maps from the union of actual visible outer-copper triangles. Pairing requires
explicit `F.Mask`/`F.Cu` or `B.Mask`/`B.Cu` tags. The 35 µm shading height is a
display assumption, not native copper thickness or a measured stackup. It changes
normals only; vertex positions, UVs, native content and STEP geometry stay unchanged.
Each mask's optional refinement is bounded to 1,024 px longest side, 250,000
triangles, one million scanlines and 96 million filled pixels. Unsupported UVs or
layer tags and excessive work omit that normal-map refinement while preserving
the full physical geometry for path tracing.

Settings → Render controls the studio across Assembly views. When Render
is on, Views also exposes samples per pixel, resolution scale and light
rotation on ticked rulers. Dragging previews the selected value. Releasing
the pointer or adjusting by keyboard updates the same preference and
restarts active rendering with the camera unchanged. Escape or an interrupted
drag discards the preview. Hiding the controls retains confirmed values.
The Settings dialog applies its own edits on Apply or Done.

Still images default to 64 samples per pixel and a 2× working scale. The sample choices
are 8, 16, 32, 64, 128, 256, 512 and 1024. Higher counts reduce noise while increasing
the work before completion. Each path allows up to three surface bounces
and three additional optical traversals. Each block of 64 samples uses a
fresh scramble of the light and optical sampling patterns.

Background and floor colours follow canvas brightness until overridden.
Key, fill and rim lights each have a colour and intensity. Rotation moves
the three lights together around the vertical axis in 15° steps. The three
intensities and ambient light range from 0% to 200% of their studio defaults.
Hidden views wait until visible and ordinary editing views keep their existing lighting.

The private camera includes the studio floor without changing the fitted
view. Movement, projection, size, visibility, explosion and actual
geometry or material changes restart accumulation. Selection reuses it.
Orbit, pan and wheel changes retain geometry, light maps and the acceleration
tree. Idle views resume accumulation 150 ms after the last camera change.
This allows rapid wheel events to share a live preview.

Assembly uses WebGPU from the first ordinary drawing through orbit, pan,
zoom, selection, studio preview, tracing, reconstruction and display. One
device serves the view. The rasterizer follows visible scene groups and
material ranges, depth and transparent ordering. It resolves four samples
per pixel for interactive meshes and draws the controls and selection
feedback on the same surface. The shared camera supplies exact CPU ray
queries. A point pick tests conservative world boxes first, then intersects
the remaining candidates in order of possible depth. Equal depths keep
scene order. Measurements still use all hits.

After sorting, the rasterizer submits consecutive ranges as one instanced
draw when primitive, range, pipeline, geometry, indices and texture bindings
match. Each instance reads its own transform and material. Points already
use instances for billboards and keep separate draws. Draw counts measure
actual submissions to the render pass. Triangle counts include every instance.
Open strips and closed loops can share a vertex buffer. Their index buffers
are created on demand and remain live together until the geometry changes
or is disposed.

The editing view outlines translucent PMMA solids and previews with
depth-tested lines along mesh boundaries and creases of at least 30°.
Selection strengthens these lines. They stay outside Fit, picking, measurements,
annotations, Render, PNG and STEP. A 2D sketch uses its profile outlines instead.

After the editing viewport becomes available, an idle callback can compile
the common opaque and transparent WebGPU preview pipelines and the shadow
pipeline. This does not start ray tracing or allocate a shadow map. Render
checks the actual scene variants, including mirrored surfaces, and retries
failed speculative compilations.

The compute path builds a flat bounding
volume hierarchy (BVH) using a binned surface-area heuristic on all three
axes. On a miss, an escape offset skips the entire subtree. Leaves index
triangles in traversal order with edges, material slots and texture coordinates.
All triangles are retained, including coincident geometry. Each input
must fit the available storage limits. The compute texture path accepts
clamped RGBA8 colour and tangent-space normal maps up to 2,048 px per side.
The [shared 3D viewport](ARCHITECTURE.md) retries device loss once on the same
canvas. An active Render discards old samples and starts again from the current
view. Missing WebGPU, unsupported editing materials, a viewport over the device
limit or a failed recovery produce a visible 3D preview error. Re-entering
Assembly prepares the view again. A tracing-only storage, material or preparation error stops
Render and returns to editing. The user can retry with the Render button.
Neither error changes the project.

The compute integrator combines softbox samples and visible GGX normal
sampling with multiple importance sampling, a generated linear environment
and a matte plane with direct shadow rays and approximate ambient light.
Each group of four chooses the key light twice, the fill once and the rim
once. Each light has its own shifted Hammersley points. Both direct and
reflected estimates include the light selection probability. Separate
stratified choices control transmission and reflection at optical surfaces.
Lower-energy non-metal paths use compensated Russian roulette. At most one
batch of interleaved tile rows or whole samples is outstanding. A 4 × 8
workgroup traces adjacent pixels. Each submission takes entire eight-row
strips, with bounds checks on incomplete edge tiles. Queue completion
can start the next batch before another display refresh. Measured duration
controls batching between full samples. A pause, camera change or disposal
blocks further submissions from that generation. The full-precision running
mean stays on the device. At presentation intervals, compute passes filter a
packed half-float image. A draw samples the filtered buffer directly into
the WebGPU canvas texture. Ordinary frames require no CPU readback. The batch
size limits queued work but cannot guarantee a fixed GPU execution time.

The integrator traces the centre ray through paired CAD acrylic interfaces
before the first sample. Separate device buffers cache full-precision view
normals and depth, half-float albedo and optical strength at working resolution.
Other transparent surfaces retain their own guides. These centre samples
approximate subpixel coverage and do not resolve multiple overlapping plates.
Camera, scene and working-size changes invalidate the guides.
Four 5×5 passes at strides 1, 2, 7 and 3 reconstruct linear radiance with
normal, tangent-plane distance, albedo and perceptual-colour weights. Local
agreement among immediate neighbours reduces isolated bright samples. At
guide boundaries the wide kernel stops and a one-pixel filter distinguishes
similar paint and normals from other surfaces. Its colour window narrows
with sample count. Edge refinement reaches full strength at 64 samples.
As noise falls, local radiance variation can
also stop the wide kernel at detail behind a translucent cover or in a
reflection. On the first pass, the horizontal and vertical colour gradients
must agree with the surrounding rows and columns before this test can
preserve a radiance edge. Later passes also require local colour deviation
above 30% of the mean in perceptual space. This reduces isolated bright and
dark speckles on reflective surfaces without blurring the geometry guides.
Thin details, specular reflections, translucent
surfaces and indirect shadows remain approximations. Filtering never feeds
back into the accumulation.

The working grid uses 0.75×, 1×, 1.25×, 1.5×, 1.75×, 2×, 2.5× or 3× as a
limit relative to both the CSS and drawing-buffer sizes. It preserves the
aspect ratio within a 2,560 px long edge and 3,686,400 total pixels. This
allows 2,560 × 1,440 in landscape and 1,920 × 1,920 for square views.
Larger grids resolve down using the area of every overlapping source pixel.
Smaller grids use range-limited cubic reconstruction when the drawing
buffer fits the same long-edge limit. The final linear image
uses neutral tone mapping. Selection outlines, the viewport and PNG capture
share that image and retain the drawing-buffer dimensions up to the export
limit. The live preview remains until the first eight samples. Filtering
and presentation then advance in eight-sample intervals to the selected count.
Accumulation-only ticks reuse the last presentation. Explicit view updates and captures repaint,
including after reactivation and drawing-buffer-only resizes.

The live preview uses analytical softboxes and a cached depth map
for contact and penumbra shading. The floor uses mipmapped coverage at three
caster heights. Metallic surfaces reflect an analytical estimate of floor
lighting with softened occlusion across the assembly bounds. The approximation
requires no extra scene draw. WebGPU prepares shadow and lighting pipelines
for the scene. The ordinary view remains navigable during preparation.
Motion uses approximate alpha and shading.
Hidden views pause submissions. The engineering reference plane and editing
overlays are omitted from the path-traced image, while their ordinary-view settings
and the editable scene remain retained.

Render is available only without an active
CAD tool or unapplied CAD geometry draft. Starting a tool or creating such a draft
switches Render off so the editing preview remains visible. Camera, visibility,
projection and explosion remain interactive. Render defaults off and belongs only to
the mounted project's presentation through navigation. It changes no native
geometry, material records, revision, undo or recovery data. Preparation, sampling and export progress share the center of the drawing’s bottom
status row, independent of the selected Visualization tab. Completion clears the
render status text while retaining the rendered image and active mode. The Render button
retains its busy and pressed states. Errors use the [operation notice](../DESIGN.md)
above the lower-right corner of the status bar. Dismissing an error preserves
the settings. Turn Render on again to retry. Disabling Render or disposing the view releases its GPU resources.

The renderer stages visible material groups within a 7 ms frame budget, checked
between groups and during large indexed copies. A camera move retains this work.
Changed geometry, paint or framing bounds discard the unfinished partition.
The visible assembly is replaced only after the new partition is complete.

The preparation jobs live in private, disposable module workers. One rasterizes
the mask relief and environment. A second transforms and merges mesh attributes,
builds the BVH and returns transferable geometry. Both receive snapshots of
the visible render scene. Uniforms and texture storage are private to the view.
Replies never replace ordinary meshes, own a document or publish to a different
generation. A synchronous implementation uses the same algorithms in workerless
tests. Device initialization, editing pipeline warmup and live shader preparation
each have a 10-second deadline. Compute initialization has a 120-second deadline.
Disabling Render cancels preparation. These deadlines do not limit total render
time. Packed material records preserve authored UV transforms and texture slots.

The Assembly view and Render implementation load together when Assembly is first
opened. Render creates its scene and GPU resources only when enabled and model
imports have completed; retained callbacks never start a dynamic import across
a development hot update.
The retained scene also tracks its component implementation and view-ref identity,
so a hot update disposes old native callbacks and rebuilds presentation without
resetting the mounted component's drafts or external camera state.
`components/model-render-environment.ts` converts linear studio radiance
to half-float pixels without modifying the source image.

Tabs support arrow keys and Home/End and retain
their selection across drawer, view and project switches. Only the active panel
is exposed. The Objects tab ends with a Reference plane eye control and a 14 px grid icon,
using the same row spacing without a separate divider and defaulting to visible.
The fixed XY plane stays below the PCB. This per-project presentation setting retains
the camera, native bytes, undo and model resources through tab/view/sidebar
switches. The Objects tab uses the shared compact rows, colour swatches and
eye controls for CAD solids, components, board body, copper, solder mask and
silkscreen. Copper jointly controls tracks, pads, vias and filled zones on all
copper layers. Each category controls both board sides
and defaults visible. `lib/model-board-display.ts` defines the board material
palette and scene-local groups; swatches share the rendered material colours.
The CAD solids row has one visibility toggle and a swatch reflecting the
current solid colours. The component models entry uses the neutral
fallback-body colour without recolouring
loaded packages. Visibility updates existing groups without rebuilding geometry,
refetching assets, changing the camera or editing native content. Hidden surfaces
cannot occlude picks or contribute to Fit; annotation display fingerprints include
every board category. Mask and silk groups preserve their compositing order before
transparent assemblies. View,
projection and visibility actions keep Visualization expanded. Selection uses the shared two-column
checkbox grid with 14 px checkboxes, 30 px rows and 8 px label gaps: All items,
Solids, Faces and Edges. All items reflects the mixed state of those three filters.
Solids permits whole CAD bodies and component instances. Faces and Edges apply
to visible CAD geometry. Edges includes straight segments, arcs and complete
rims. Right-click a filter to isolate it. Component Properties uses the same `layout.delete` command
as Agent/Layout to remove the selected footprint, clear its linked assignment and
retain copper in one undo edit. PCB surfaces and CAD subentities do not delete
their owner implicitly. CAD body deletion uses `modelCad.remove`; all three
Properties views share the Delete object button. Assembly components place it beside the tabs when available, and solid Properties pins Delete beside General.
Automatic picking prefers eligible edges, then solids. Alt gives faces priority over solids. These checkboxes are the sole user-facing
selection controls; there is no separate type mode. Active edge-treatment and
Boolean tools restrict picking to their eligible operands only while active.
Filtering clears only ineligible selections, exits Pan and cancels conflicting gestures/tools
without hiding geometry or changing native data. Whole-solid and subentity
operations require eligible selection; creating geometry remains independent and
does not enable filters or select an ineligible result. Unapplied Properties
drafts and busy commits disable filter changes so input remains retryable.
Visibility and selection eligibility remain independent; filtering retains the
same depth and transparent-cover occlusion rules.

See [conversation and right docks](../DESIGN.md#conversation-and-right-docks)
and [independent windows and status](../DESIGN.md#independent-windows-and-status)
for the shared editor layout and Assembly's footer controls.

### Retained scenes and requests

Assembly retains each project's scene/camera/projection/visibility across
navigation. Hiding pauses rendering/new requests and defers rebuilds; reveal
reads current board/captions/CAD/Source/revision guards. Unrelated schematic
poses retain geometry. Solid pose/name changes retain meshes; changed shape,
holes or appearance replace only affected resources. Commit/preview groups own
separate resources. Replacement/close aborts obsolete work and disposes GPU
resources. Missing models leave the board usable. The [Assembly Rule Check](DESIGN-RULES.md#assembly-checks)
shows model and preview findings in Rule and the footer Error/Warning summary.
Read-only history retains a lower-right expandable
Error/Warning summary with a height-bounded scrollable list inside the drawing bounds. The lower-left 3D ruler shows native
X/Y/Z axes with rounded strokes and one circular labelled endpoint per axis,
following camera orientation and scaling around a fixed overlay origin.
The overlay sits 4 px above the drawing bottom. Its 112 × 116 px area uses
preferred engineering lengths to retain 28–42 px arms before camera projection
at all camera scales, matching Assembly measurement tick intervals. Axis strokes
are 1.25 px with 5.5 px radius endpoint markers. Its
number uses the same font size, family and weight as the Layout scale. Its millimetre label stays centered below the axes, 18 px above the drawing bottom.
Camera-target-plane units per pixel follow zoom, projection and resize through
an isolated readout, outside scene geometry, picking and image
export. A preview failure appears in a dismissible notice at the bottom right.
Correct the geometry or reopen the view to retry. The notice has no refresh button.

Board preparation and WebGPU setup start together after the first active
checkpoint. A dedicated worker drills the substrate, clips saved copper,
prepares solder mask and silkscreen and triangulates the surfaces. The view
acknowledges checkpoints between stages, pausing hidden work and cancelling a
replaced build. The worker returns the original position, normal, UV and
index buffers with their draw groups. A workerless view runs the same stages
locally and yields to input between them. Geometry failures remain visible.
Shader preparation precedes readiness and component requests. Failure or the
ten-second timeout disposes the affected renderer and rejects late completion.
These boundaries do not promise graphics-driver latency. Shared CPU caches and
worker limits belong in
[Libraries](LIBRARIES.md#assembly-lifetime-and-caches).

### Model CAD

Save and close the project before editing its [companion](FORMAT.md#model-cad-parameters)
in FreeCAD. Save and close the external document, then open the project again.
Supported features use the same Properties controls, geometry preparation
and whole-project undo as local edits.
See the [EMC Flyback walkthrough](EMC-FLYBACK.md#edit-in-freecad-and-return-to-assembly).

Assembly and Draw component → Model use the same sketch and feature tools.
Toolbar commands open at the top left of the canvas. Expanded tool sheets
can collapse to reach geometry underneath. Boolean and edge operations fit
on a compact row. Reopening a collapsed sheet retains its draft. The right sidebar
keeps the selected object's Properties above the list of profiles, when present.
Property tabs remain available for inspection during tool use. Finish or cancel
the operation to edit the selected object in Properties. When directly editing
an existing cut, Geometry follows each new profile selection and shows its saved
dimensions. Choosing a different feature in Properties leaves the draft alone.
Hiding the sidebar leaves the active tool available. Only planar drawing shows
Sketch commands and reference controls. Assembly keeps the main toolbar in place
and shows phase commands in the tool sheet. Plane setup, completed profiles and
extrusion have a drawer with Views and Objects.
Switching views or projects, or opening a dialog, suspends the tool.
Returning to the same revision restores the workplane, fields including
invalid values, local history and current measurement. Pointer drags end
on suspension. The solid preview is withdrawn until editing resumes.
If the project revision changes, the fields stay readable, the preview and
measurement clear and the draft cannot be applied. Cancel the stale draft
and reopen the current geometry. These drafts stay out of project recovery.
Extrude becomes available after finishing a valid profile.
[Design](../DESIGN.md#toolbar-and-retained-view) owns the phase-specific controls.

Assembly shows a finite XY reference plane in ordinary 3D, finished
profiles and extrusion, 0.05 mm below the PCB bottom face. Its frame uses native
axes, including reflected native Y. Its position is independent of CAD/component
bounds and board visibility. Minor/major
lines, a boundary and thicker colored axis strips follow the current theme: X
is red and Y green. There are no letter annotations on the plane. Axis strips use flat meshes
for consistent width across graphics devices. The ground
grid and axis intersection are centered on the PCB outline bounds. Plane size
comes from those same bounds; its exact symmetric world-space edges remain
fixed through zoom and grid-density changes, independent of component/CAD bounds. This display reference
does not change native coordinates. Ground resources are retained outside the
physical scene group, so they cannot affect picking, measurement or
Fit. The finite floor's corners extend the camera depth range separately. When
the nearest corner lies behind the orthographic orbit eye, the display camera
backs away along its view axis to include it while preserving framing and the
retained orbit pose. PNG export includes the visible ground. Plane setup replaces
the ground with its translucent workplane surface and boundary/axes. Sketch drawing uses intersecting lines
aligned and anchored to that workplane, excluding its transient grid from exports.
The footer Grid selector remains available throughout Assembly and uses independently
saved 0.5/1/2/5/10 mm spacing, default 0.5 mm, and the shared Off setting. Off hides
reference grid lines while retaining its surface/axes, or hides the sketch grid
while drawing. Reference plane visibility independently hides its complete
surface, grid and axes. Visibility enters annotation fingerprints
and stays outside project recovery. Visibility changes reuse retained grid resources. Lines coarsen by powers of two for
the current camera scale; bounded geometry is retained between unchanged updates.
Grid visibility/density never changes CAD's 0.5 mm snap, native files or undo.
The finite workplane boundary extends camera clipping during setup and
drawing. Transient feature guides extend the clipping range in the 3D view.

Hover or focus a selectable profile in the right dock to highlight its
visible outline in the drawing. In the upper-left machining overview the same action
shows the stock or cutter limits in 3D. Leaving the row clears the highlight.
Up and Down move focus between rows. Home and End reach the first and last.
Click a row or press Enter to select it. Inspection preserves the active
fields, view and selection.

Assembly has individual placement tools for boxes, cylinders, spheres and cones.
Use diameter for a sphere and base diameter and height for a cone. The first
toolbar icon opens **Create sketch** for profile extrusions. Sketch first previews an XY, XZ or YZ workplane with an editable
Offset in millimetres along the plane normal from the model origin, defaulting to
0 mm for every plane in a new sketch. Each valid
input updates its surface and status
bar plane/coordinate readout without blur or confirmation; invalid input hides the
preview and disables Start. Choose the plane and set Offset and Profile in the Assembly tool sheet.
Draw on plane starts a blank sketch. Hexagon and Hexagon with bore create
regular polygon and optional concentric circle contours from across-flats
and bore dimensions. Use makes the region available to Extrude.
Start aligns the retained camera orthographically
to that exact plane; contextual drawing tools operate on the shared Assembly PCB
canvas. The plane remains fixed while drawing. The current visible PCB,
component models and installed CAD stay behind the drawing, with a light
contrast layer and outlines projected from the same camera. Local profiles
use the complete chain of operand poses for drawing, picking, the grid and
the camera. Align fits an existing section below the tool sheet and keeps
it in view as the canvas resizes. A manual pan or zoom keeps the chosen
view until Align view to sketch or Space.
The status bar's isolated
`ModelSketchCoordinates` subscriber displays the exact snapped local preview
cursor with X/Y, X/Z or Y/Z axes for the selected workplane; no pointer updates
are routed through Workbench state. Leaving drawing clears the readout, and
finished profiles and extrusion retain distinct mode labels.

During drawing, **Visualization** starts with the visible board layers,
components and CAD solids. Enabling an entirely hidden PCB shows its full
stack while sketching. Opacity fades the references below the grid and
draft geometry. Zero hides them. Reference controls affect only the drawing.
PNG export retains the assembly's own layer visibility. The Grid eye shares
the footer grid visibility preference and keeps its spacing.

**Selection** offers Grid snap and Drill snap (Pad snap in Model). Grid snap
starts on, independently of grid visibility. Switch it off for free placement
and movement on the plane. Drill and pad attraction, polyline closure and
measurement targets remain independent. Leaving the tool restores the 3D
controls and discards the sketch's snap and reference overrides.
When placing a circle or a compatible machining bore on a horizontal
workplane, the center can snap to a PCB pad drill within eight screen pixels.
The cursor identifies the footprint and drill. Hold Alt to bypass drill attraction.
With Grid snap enabled, Assembly rounds ordinary points to 0.5 mm. Hiding the board body disables drill snapping.
The snap uses the actual drill center, including rotated and offset holes.
It creates no persistent constraint or link.

For a polyline, the next segment follows the pointer from the last vertex.
After three vertices, moving within eight screen pixels of the first vertex
shows **Close profile**. Click to close without another vertex. Hold Alt to
bypass that attraction. Backspace removes the last vertex.

**Measure sketch** or M on the drawing shows temporary dimensions on the active workplane.
**Profile** starts on the selected contour. Pick a different edge to inspect
it without changing the editable profile. Linear dimensions try both sides
of a profile to clear nearby outlines. An editable dimension on the active
profile focuses its quantity field. The bore and taper rim of a countersink
report their own diameters. Edit the taper in the extrusion settings.
In **Points**, click twice or drag to read the distance and signed
local axis deltas in millimetres. Enter fixes the current point. It snaps
within eight screen pixels to eligible PCB drill centers, profile centers,
vertices, fillet centers and tangent points. Alt bypasses snapping for free
measurement. Escape clears a point pair first, then exits. **Done**
or M removes the labels and returns to the same draft. No reading enters the
design, history, recovery or export.

**Finish** exits 2D and restores the previous 3D camera and projection.
It retains the closed outline at its workplane, including the selected
machining section. **Fit profile** frames the outline. Only **Extrude** in
the profile actions starts the depth preview. This also applies to an existing
solid, its operands and machining profiles. Cancel extrusion returns to
the outline. **Edit sketch** reopens the drawing and preserves depth fields.
**Create** commits a new Assembly sketch extrusion in one
`modelCad.sketch.extrude` transaction.
Profile validation does not depend on a hidden extrusion distance.

Extrusion shows the two section limits in the installed frame. Positive
extends along +Z for XY, −Y for XZ and +X for YZ. Symmetric, reopened and
machining profiles keep their center fixed. Drag the arrow along the projected
axis or use its arrow keys to change the full depth in 0.5 mm steps. Alt
uses 0.1 mm steps. The numeric field also works in an end-on view where
the arrow has no usable direction. **Isometric preview** turns the view
around its current target. **Fit extrusion** frames the current feature
along the chosen viewing direction. During a drag, only the guides and the
field follow the pointer. Release updates the local draft and requests its
solid preview. Escape, lost capture or focus loss cancels the drag.

While a sketch or machining draft is open, Ctrl/Cmd+Z and Ctrl/Cmd+Shift+Z
or Ctrl/Cmd+Y use the active tool's Undo and Redo actions. Text fields
keep their own editing shortcuts. Measurements and unapplied contour
adjustments block local history actions. A feature drag or one continuous
field edit takes one step. For a regular sketch, extrusion depth and direction
have their own undo and redo steps, separate from the drawing. The feature keeps its own history until switching
profiles or setting the feature. Set features enter the machining draft's
history. Each history keeps up to 32 steps, separate from project undo.

The first contour uses Union. Next contour then selects Union, Difference or Intersection for each additional closed contour. Up to six ordered contours share the workplane. Drawing-tool changes retain completed contours. Undo sketch edit cancels an unfinished stroke. Clear sketch can be undone even immediately after closing a contour. The region outline is a bounded tessellation for display. Pure `lib/model-cad-sketch.ts` distributes extrusion over planar Booleans and retains analytic circle/polygon operands in the existing solid recipe. GUI and Agent call `modelCad.sketch.extrude`; host preparation verifies the exact result before one undo edit. Empty and invalid results remain retryable. There is no dedicated Hole tool, local-hole parameter or hole-rim topology.
Edit contour groups the center, dimensions and Boolean operation in one local change. The first contour has no operation selector. Choose **Fillet** or **Chamfer** in **Edit sketch corners**. Target a rectangle or polygon through the canvas (eight-pixel tolerance) or the profile list. Switching Type between Fillet and Chamfer keeps the selected corners and value. Corner tools accept one/all original indexed convex, non-collinear vertices with a positive radius/distance. Circles, unavailable corners, adjacent overlap and treatments consuming the profile are rejected. The selected contour and corners highlight independently of the combined region. Dashed references retain the trimmed inputs. A bounded outline previews the proposed change. Update accepts the exact valid contour draft. The header close action returns to the drawing with all previously accepted contours. Finish returns when the operation ends. Remove corner treatment restores original corners. IME composition and key code 229 cannot apply/cancel fields or tools.

`cornerTreatment` on a sketch contour compiles to the existing analytical extrusion `edgeTreatment` on its selected `side:N` edges before ordered Booleans. Fillet arcs are tessellated only for planar outline display. Host preview/STEP still uses analytical OCC edge treatment and the same prepared-key admission gate; no new native sketch artifact or polygonal fillet approximation is stored. Native OpenSCAD export rejects these treated solids through its existing explicit limit.

Rectangle and Circle support drag-and-release or two-click drawing with a live
anchored preview. Coincident points and zero-area rectangles remain incomplete
without validating a zero-size solid. Escape clears an unfinished gesture;
completed profiles remain available. Plane setup,
finished profiles and extrusion allow 3D orbit; only drawing captures sketch
pointers. Workplanes and finished profiles remain local tool drafts, outside
native files, undo and recovery until Create. A polygon has 3–128 vertices, implicit closure, no crossing or
touching edges, and a centred local XY envelope matching its dimensions.
Extrusion follows local Z; the selected workplane maps that axis into world space.
[Format](FORMAT.md#document-ownership) defines native variables and aggregate
bounds. Properties edits XYZ pose/intrinsic rotations, dimensions, material,
RGB color and opacity. Properties Color previews an optional
per-body `#RRGGBB` override; Use material color returns to the material palette.
Each accepted color change is one undo edit, independent of opacity and physical material.
Native reopening, duplication and OpenSCAD retain custom color; STEP remains geometry-only.

In Assembly, pick a visible edge or face and choose **Treat edges → Fillet**
or **Chamfer** in the toolbar or canvas menu. Enter the radius or distance
in the focused field, inspect the preview and confirm once. Escape restores
a changed input before closing the tool. A rectangular face selects its four
perimeter edges. A trimmed planar face uses its outer wire, including any
open slots, and leaves interior holes alone. A cylinder wall has two rims,
a cone has one and a sphere has no edges.

Ordinary clicks select one entity. Shift and the platform command modifier
toggle additional entities. The tool can start on a solid or without a pick.
The first eligible edge fixes the working body. Click its edges to toggle
them while the tool is active. Changing treatment type retains the selection
and size. Hover is amber and selection is blue. The highlight is about 1.6
screen pixels wide, with an independent 8 px pick tolerance. Visibility is
checked at the edge, including next to openings and silhouettes. Back edges
and internal triangulation lines are excluded.

The installed geometry remains visible until a replacement preview is ready.
Base treatments use stable profile edges. On a Boolean, tapered or treated
solid the installed surface ranges and shared boundaries define the pick.
New treatments of these edges append a finish to the resulting shape.
The host checks its curve bounds and length at that step. Edit the distance
or radius in **Geometry**. A failed operation retains its parameters for
correction. Edge and face selection disable whole-body transforms and Delete.

General groups solid identity, footprint link, sketch actions and pose.
Move, Rotate 90° and Duplicate are available for the selected solid in Assembly.
Geometry shows dimensions, operand selection and supported machining
controls. For supported machined Boolean bodies, **Feature** selects the
stock or one recognized profile. Rectangular stock keeps Length, Width
and Height in local X, Y and Z order regardless of the sketch plane.
Edit a hole, slot or countersink by its dimensions and local coordinates.
A temporary outline locates the selected cut on the installed part. It clears
when the draft is invalid, hidden or stale. One field commit updates
all cutters in that feature together. Use
**Parameters** for individual cutters, including those outside
the supported sketch planes. Choose **Result** or a nested shape in **Feature** to edit the Boolean
operation or operand, and select **Stock** to return to the base dimensions.
Appearance holds material, opacity, color and [panel labels](#panel-labels) on supported stock. Changing sections
preserves the view. Solid Properties commits a valid field on Enter,
focus leaving the field or Save. Choices commit on selection. A pending
draft keeps its section active. Invalid and rejected drafts remain local.
Reload replaces a stale draft with the accepted parameters.

**General → Sketch** reopens the selected OpenPE solid's local XY profile on the
existing Sketch canvas. Rectangles, circles and polygons use their native
dimensions. Coplanar Sketch contours reopen together when recompilation
exactly matches their native geometry. A straight, centred through bore in
a box, round body or regular hexagon opens as a second Difference contour.
Regular hexagons retain an editable across-flats dimension. Compatible
machined solids with multiple cutters or a single cut outside the common
profile open the stock and cut profiles in the machining sketch editor.
Other Boolean groups open their base profile by default. Choose a different
operand in **Geometry** and use **Sketch** to edit it in
its parent's frame. Native STEP component meshes do not expose sketches.

Reopening a drawing starts in Select profile. Click a contour to edit it or drag to move it. Finish
returns to the original view. **Extrude** recalls the saved distance. Update
uses the existing validated `modelCad.update` transaction. The new depth is
centred on the local plane. Through bores keep their cutter overrun. Operand
offsets follow the original rotations. Unchanged siblings, solid ID,
appearance and footprint link are retained. Cancel discards the local changes.
**Geometry** edits rectangular and round profile dimensions, regular hexagon
across-flats size and the diameter of a recognized centered through bore.
For other polygons, edit the section in **Sketch**. Geometry also exposes
extrusion distance, taper, edge size or Boolean operation where
applicable. **Locate solid** explicitly centers the view on that body.
These controls describe the saved geometry.
Transient placement and move cancel on pending Source, revision changes or
deactivation without taking focus from another view. Edge and Boolean tools
retain their fields and selections across view switches. A revision change
blocks applying a stale feature and requires restarting it.

Union, Difference and Intersection consume two selected bodies and retain an
immutable geometry-only operand recipe. Properties lists multiple picks
without a total. A single pick shows its name and measurements read-only,
without tool buttons or a second selector. Pick other geometry in the canvas.
Planar faces show area and outward normal. Result areas are approximate.
Straight edges show length and both endpoints. Circular rims include radius,
diameter, length and center. Positions use native Assembly coordinates in mm
after rotation and translation. Directions are unit vectors in that frame.
Properties retains the selection made before starting an edge tool.

With nothing selected, Assembly Properties shows the shared empty state.
Placement, edge treatment, Boolean operations and the machining overview keep
the standard toolbar, Properties, Visualization and Selection in place.
Conflicting actions are disabled until the operation ends.
Choose **Union**, **Difference** or **Intersection** directly from
**Boolean operations**. Preselect two bodies in order, pick them on the canvas
or choose them by name in the Target and Tool selectors in the tool sheet.
The first body is Target and the second is Tool. No second operand is selected
automatically. **Swap** and each role's Remove control change selection only.
A third new body replaces Tool. For faces and edges, explicitly choose
**Use owning solids** before combining. Repeated subentities of one solid still
yield one operand. This conversion does not perform curve/surface Booleans.
While a Boolean preview replaces its operands, exact source geometry remains
visible as selectable wireframe ghosts. These own only temporary paint, remain
bound to the original bodies and are excluded from captures/exports and Fit.
The WebGPU viewport reuses each source vertex buffer. It creates an edge index
buffer on the first wireframe draw, retains the original triangle ranges and
releases both buffers when the source geometry changes or is disposed.
Difference uses the first body as its
target. The result occupies the target's list position, receives a fresh UUID and
replaces both inputs in one undo edit. Its dimensions are a read-only conservative
envelope; nested operand transforms construct the actual result. Boolean bodies
retain cutouts through Boolean operand recipes. Recipes have bounded depth
and operation counts, not arbitrary executable CAD programs.

Advanced draft meshes come from authenticated `/api/model-cad/preview`: the host
validates parameters, generates fixed Gmsh/OpenCASCADE operations, creates STEP
and tessellates that STEP through the bundled parser. The kernel is the same
hash-pinned Gmsh 4.15.2 used by Layout Thermal: the official Windows x64 build
or, on darwin-arm64, the official MacOSARM SDK whose `gmsh -info` reports
OpenCASCADE 7.8.1. STEP export uses the same
shape construction. An empty, invalid or failed rim/Boolean result remains
retryable and cannot commit an earlier mesh. The pure Core accepts changed
advanced geometry only after the host prepares its exact canonical shape key;
human/Agent commands, whole-project replacement and Source apply share this gate.
Pose/material/name changes can reuse unchanged geometry. Save and navigation
apply pending Source through the same preflight and revision checks. No thermal
or electrical solve runs for CAD preparation.

M moves a selected solid; R/Shift+R rotates local Z by ±90°; Enter commits a valid
placement/move once, retaining dimensions. Move shows the current preview
position and supports **Apply** or Enter directly from a valid pose field.
Numeric X/Y replaces pointer
placement in Move/Properties with exact entered coordinates, retained during camera navigation;
pointer placement uses 0.5 mm snapping. Wheel/middle/right navigation remains
available during placement without committing, with current camera/
bounds refreshing pointer previews. IME, text drafts, dialogs and active gestures
block conflicting shortcuts. Field Escape restores only edits since focus;
composing Enter/Escape/code 229 does nothing. Explicit Cancel/Close restores
Properties/canvas focus. Box and Cylinder placement expose only dimensions and
Close, omitting a title/name prefix. Fields fit without horizontal scrolling and
wrap only on narrow canvases. Name, position, rotation, material and opacity
remain in Properties after placement. Position and Rotation are always expanded in solid Properties.

Pan retains inspection and unapplied Properties drafts/previews while cancelling
an active tool. Placement/duplication reveals the new solid's Properties without
stealing action/canvas focus and replaces component inspection. Tool start/cancel
retains component inspection. Unapplied solid drafts block conflicting toolbar and canvas edits. CAD/component visibility and scene resources remain
independent; hidden Assembly defers rebuilds.

Enable **Taper top** in an untreated cylinder's Properties and set the smaller
top diameter to make an analytical frustum. Use it as a Boolean tool for a
countersink. Tapered bodies expose their installed surfaces and rims. Clear Taper top
to restore a straight cylinder.

Use **Create sketch → Profile → Extrude and cut** to build a single part
with rectangular, circular or hexagonal stock. Set the plane, origin
coordinates and offset. All centers use this drawing frame. Cutter rotations
are local. Rotating the stock moves the finished part about the stock center.

1. Choose **Start** to draw the base. Place the center with a click, drag to size
   the profile or enter dimensions. Fillets and chamfers on an XY rectangle
   treat all four corners. On XZ and YZ rectangles choose the lower pair
   or all four. The drawing shows compatible cuts on the chosen plane.
   Dashed outlines are references.
2. **Finish** restores the 3D view. Choose **Extrude**. Enter depth and center on the
   normal axis. Section guides show the extrusion limits while the prepared
   preview loads. An invalid depth or taper suppresses the 3D preview.
   **Sketch** keeps a valid planar section available for drawing and
   measurement and retains the invalid extrusion fields for correction.
   **Set** keeps the stock or cut in the local draft.
   **+ Cut** keeps the feature and starts another cut, reusing
   the last cutter dimensions when the remaining capacity allows.
3. Use **Cut** for a new subtraction or select an existing profile
   in Properties or by its outline. Drag a selected outline to translate it.
   A round-ended slot groups one centered box and its two circular ends in
   XY. An open slot combines a YZ round root with an upward rectangular
   opening. A countersink pairs a through bore with a concentric overlapping
   XY taper. These controls edit matching consecutive cutters together.
   They do not create a separate history or native feature type.
4. Review the name and footprint in **General**, the feature list in
   **Geometry** and the material in **Appearance**. **Create** prepares
   the complete part as one undo edit. Use **Geometry → Parameters**
   on the saved solid for individual primitives and oblique cutters.

For an existing supported body, **General → Cut** goes straight
to a new profile. **Apply** updates that body in one transaction.
**Sketch** on a machined body opens the stock and recognized cuts.
Choose an outline or a profile row. **Finish** leads to the depth
preview and **Update** commits the part through `modelCad.machine`.
Use **+ Cut** to keep several edits in a local batch before
**Apply**. A rectangular or circular Sketch extrusion can serve
as stock. Resizing and
cutting it preserve its native extrusion profile. Changing the stock type
or adding a cylinder taper explicitly changes its representation.

In the local XY plane, **Angle** turns a rectangular or round-ended cut
about its center. Positive angles turn from +X toward +Y. Use −360° to
360°. For a rectangle, the sketch supports sharp corners and treatments
on its four upright edges. The slot length includes both round ends.
The dimension labels and snap points follow the angle. Set the angle to
zero before switching the rectangle to a side plane.

Use **Pattern** in a cut sketch on XY, XZ or YZ. **Instances** includes
the original. Step and pivot labels follow the two axes of the sketch.

- **Linear** adds both signed steps for each copy.
  At least one step must be nonzero.
- **Circular** spaces the cuts over a full turn around the pivot. Place
  the pivot away from the original center. Rotatable XY rectangles and
  round-ended slots turn with the pattern. Other profiles keep their
  orientation. Drag any instance to change the radius and starting angle
  while the pivot stays fixed.
- **Single** removes the draft copies. **Finish** and **Extrude** preview
  all instances together. After **Apply** or **Update**, each copy is an
  independent cut. Undo restores the whole previous solid in one step.

The 31-cutter limit includes existing cuts. A round-ended slot uses three
cutters per instance and a countersink uses two. Cutters are grouped into
balanced unions, then subtracted in
blocks of 1, 2, 4, 8 and 16. The same geometry limits apply. Overlapping
cutters can form slots and countersinks. A cutter outside the stock may
remove no material. Inspect the result. See the [EMC Flyback dimensions](EMC-FLYBACK.md#rebuild-in-assembly).

For a selected compatible solid, **Geometry → Parameters** edits the
individual primitives directly in the Geometry tab. The drawing frame is
centered on the stock. The initial row matches the selected feature or the
first cutter of a grouped feature. **Cancel** discards this local draft.
The name, footprint, finished rotation and appearance stay in their own tabs.
Sketching a profile temporarily returns to the canvas tool sheet.
The stored body can contain a chain of differences with centered, unrotated
targets and unrotated union groups of individual cutters. Cutter rotations
and the overall pose are preserved. Other Boolean operations and arbitrary
sketch profiles retain their regular Properties controls.

Assembly's toolbar has no STEP export button. Host `enclosure.exportStep` exports current independent CAD
solids from the active Assembly view through a native picker. Applied Source is required;
a saved destination is not. It uses fixed validated OpenCASCADE operations,
retains rotated analytical profiles/holes/selected-edge treatments/Boolean results and
keeps independent overlapping bodies separate unless explicitly combined.
It accepts no renderer path. STEP carries geometry only. See
[design exchange](FORMAT.md#design-exchange) for OpenSCAD export.
Arbitrary mesh imports, executable geometry programs, SCAD import/execution and
whole-assembly simulation are unsupported. The Layout Thermal solver models the
PCB geometry independently of CAD bodies.

#### Panel labels

Select a cover in Assembly and open **Properties → Appearance → Panel labels**.
Choose **+** and enter a terminal name such as `J1 VIN+`. Choose **Pick label
position** and click the selected solid's top face to place the centre to
0.01 mm. Other surfaces and drags leave the pick active. **Esc** cancels
the pick and retains the draft. You can also adjust **X**, **Y**, **Height**
and **Rotation**. Use **Label** to select an existing entry or
the adjacent remove button to delete it. Each name is independent of the
PCB netlist. Renaming a connector requires updating its print separately.

The centre of the local +Z face is (0, 0). X increases to the right and Y
downward before placing or rotating the solid. Printing follows the body.
Boxes, rectangular extrusions and cuts with the same centred rectangular
stock support labels. The editor uses [bounded fields](API.md#model-cad-capabilities)
and the bundled KiCad stroke glyphs. Unsupported characters and blank names
are rejected. A label's padded bounds must fit the face, clear other labels
and avoid the bounds of top cuts and treated edges. These bounds can exclude
space near curved edges. They do not check adjacent parts or cable access.
Remove labels before consuming a marked tool or combining its support with
another solid in a union or intersection.

Assembly draws the contrasting print on the selected face without changing
pick targets or CAD geometry. [Native storage](FORMAT.md#model-cad-parameters)
retains the text and pose. STEP carries the solids only.

### Model resolution and alignment

Select a solid in Assembly, choose **Properties → Footprint** and select a reference. Several solids can represent one package. Assembly uses those solids
instead of importing the package STEP geometry or drawing a translucent
estimate. Choose **None** to unlink. The last unlink restores the package
preview in the retained viewport, including an estimate where applicable.
The [Assembly Rule Check](DESIGN-RULES.md#assembly-checks) uses the same links.
CAD visibility, selection and editing remain independent of PCB visibility.

A resolved catalog footprint with exactly one `OPENPE_ASSEMBLY` property
set to `bare` and no package or instance model declares a bare PCB site.
The settled preview shows the board artwork without an estimated body and
ARC expects no model there. A board model or linked solid takes priority.
A name, a DNP flag or a BOM exclusion alone cannot suppress a missing model.
Unresolved packages retain the normal diagnostics.

The link identifies the package. Each solid retains its own board-space
pose. Moving a footprint does not move the solids. Editing a solid does
not regenerate or modify STEP files. Layout and standalone KiCad continue
to use the native PCB model records.

Model paths are metadata, not grants. Component Properties share the same field editor across Schematic, Layout and Assembly. The Model field appears directly after Footprint and opens the same library browser in model assignment mode. Each accepted assignment, removal or placement edit is one validated PCB transaction. Component reference/value/Footprint edits use the same shared part transaction. Schematic symbol placement remains distinct from PCB placement.

Local STEP selection requires a live project grant and an explicit native picker. The host validates regular unlinked STEP files up to 32 MiB and tessellates them before accepting the choice. An Assembly scene shares a completed mesh template between identical hash-only portable STEP references in that scene. Instance transforms, opacity and instance limits still apply separately. Failed loads are not cached. Approved bytes enter an immutable content-addressed private cache and native PCB references use `${KIPRJMOD}/models/<SHA-256>.step`. Save/Save as prepares verified model sidecars without replacing changed files. A project with a granted location can read verified relative STEP files there. Unsaved projects can preview approved staged bytes and exact bundled portable references for the corresponding footprint. Official KiCad paths use the bounded library resource resolver. Component STEP import supplies preview geometry.

Requests use fixed bundled identities, official footprint/model indices or the current validated project with component/model indices. Explicit assignments, including empty ones,
remain authoritative. Without links, all numbered embedded pads must support
one common origin translation, including back-side mirroring; otherwise retain
estimates/notices without editing data. Home models stay offline. Official files
may be downloaded under [Libraries](LIBRARIES.md#step-access-and-previews).
Transport gets one retry within 60 seconds; 404 means unavailable, not substitution.

### Projection and coating

Orthographic/perspective switches retain camera direction/target/target-plane
scale without rebuilding. Picking, zoom and capture use the active camera;
100% is CSS 96 px/in. Solder-mask preview uses existing mask layers/margins and
transformed artwork, clipped to edges/cutouts/drills. SMD defaults to its side,
through holes to both; vias stay open because tenting is unsupported. Mask
text/dimensions remain source data with a notice, not invented apertures.

## Annotations and PNG export

Comments/screenshots belong to their originating conversation, outside design
and undo. Layout marks use board/world fingerprints; Assembly marks also bind
camera/display and hide when stale. They never appear in another view. The Assembly
[annotation overlay](../DESIGN.md#annotations) uses right-drag to rotate around the
orbit target with the current camera up vector and no damping. Outside a drag,
the overlay routes vertical wheel input over the drawing and pins to the same
camera controls as Interaction for both orthographic and perspective views.
Reprojection invalidates pending screen-space picks without interrupting the
drag. Only the annotation comparison rounds camera position to 10⁻⁶ mm and
zoom to 12 significant digits to tolerate floating-point drift when restoring
a preset or reversing a zoom. Agent observations are bounded. Component
proposals remain schematic-only.

New Layout annotation element picks and object membership follow Selection
eligibility. Element picks use Interaction's point ranking and three-screen-pixel
surface tolerance. Element marquees share its directional geometry and layer eligibility.
The element tool creates no annotation when a click or marquee
finds no eligible objects. Filter changes clear ineligible live highlights and
reject captures started with older eligibility. Saved screenshots/comments
remain immutable and previewable. Explicit rectangle/freehand tools may capture
regions without eligible objects.

Element annotations share Interaction's geometry colour, contrast, widths and
opacity, without an extra blue bounds box. Their drag rectangles share the
directional selection paint. Numbered pins and comments remain available;
explicit rectangle/freehand annotations retain their blue region marks.

The canvas context menu exposes Export image in Schematic, Layout and Assembly.
See [visibility, grid and export](../DESIGN.md#visibility-grid-and-export) for menu and gesture rules.

Schematic and Layout PNGs and annotation images use a styled SVG clone.
Capture drops GPU surfaces and restores the authored opacity of vector artwork.
It unwraps the Layout gesture viewport in place so its paths stay in board
coordinates and retain their layer order.
It does not read the screen framebuffer or depend on the active backend.

Native PNG export preserves live selection/camera/destination and omits controls,
selection paint, annotations and gestures. Longest side is capped at 4096 px:

- Schematic: complete visible content/text plus 4 mm, with theme/layers/grid.
- Layout: closed board bounds, up to 20 px/mm, with layers/grid/airwires.
- Assembly: current camera at canvas resolution with transparency in the standard
  view; Render waits asynchronously for the selected sample count before
  capturing the same studio appearance and background. Hiding the view, disabling
  Render or changing its settings, scene or camera cancels a pending render export.
  Export omits editing previews and retains the live camera and design destination.

Electron validates PNG/decoded dimensions before the picker and writes atomically;
renderer paths are rejected. Cancellation is silent; errors remain actionable.

## Shared Layout capabilities

`core/layout-commands.ts` registers board reads/route previews and typed move,
drag, rotate, flip, delete, duplicate, route, via, zone, fill, net and property
commands. `layout.get` returns canonical board content/counts; `workbench.state`
adds bounded presentation. Human/Agent operations share Core geometry, validation
and one undo transaction. Runtime discovery defines exact IDs/schemas;
[API.md](API.md#layout-capabilities) is the reference. Camera/filters/gestures are
not generic automation commands. Native writes still require grants/pickers.

## Layout Parasitics

The bundled Layout Parasitics plugin extracts a copper R/L network for an
assigned net on the current accepted PCB. It reads the board's existing
filled contours, tracks, vias and pads as a read-only query. The model uses
uniform copper thickness and copper resistivity `ρ = 1.724 × 10⁻⁸ Ω·m` at
20 °C. The defaults are 0.035 mm copper and 0.025 mm via barrel plating.
Copper layers are evenly spaced across the board thickness. Via plating must
fit inside each modeled annulus. Frequency defaults to DC (0 Hz).

### Copper R/L networks

Net, Terminal, tagged measurements and schematic import use one planar
network for every selected net. Each copper layer combines saved enabled
fill, straight trace footprints and conductive pad and via lands before
subtracting physical drills and slots. Unfilled or disabled zones and
keepouts supply no fill. Duplicate strokes and metal under a pour count
once. A short bend, a crossing or a change in native segment count cannot
switch a layer to a different impedance model.

A bounded rectilinear mesh clips that surface into connected fragments.
Pad and via electrodes follow the native copper polygons at PCB clipping
resolution. Cut drilled trace and fill copper at those boundaries before
subdividing. This leaves even a sub-cell bridge outside the electrodes.
Trace coverage and electrode contact clips omit only holes outside the
probe's vertical span plus eight clipping units on each side. Distant holes
on the same scanlines can affect rounding. Work limits still charge the
original geometry.
Measured contacts require a common edge of positive length. Point contacts
alone do not conduct. Plated through-hole pads share one port across layers.
Distinct overlapping lands, including a via inside a pad, retain both
terminal IDs. Model their contact as one copper thickness through the actual
shared area after drilling, or across the common edge width for flush lands.
This finite contact is an approximation and has no preferred direction.

Each base cell can split into four near an electrode. The target side length
is 40% of the smaller pad bounding dimension or one via diameter. A cell
touching multiple electrodes also triggers subdivision. On one exposed
copper region a gap of at most 0.35 mm and below three base pitches targets
one third of the gap if the shorter exposed contact totals at most six gap
lengths. This concentrates refinement on short bridges. The search extends
0.6 local pitches from those contacts. Automatic sizing permits one split
level. Explicit sizing permits two levels and up to three at short bridges.
Children need at least two clipping units per side. These are geometry
criteria and do not estimate the solution error.

Each face branch uses `R = ρL/(wt)` at DC with thickness `t`. Between cells,
`L` is the distance between area centroids projected onto the face normal.
The width `w` is the positive common span on that face. A coarse face can
serve several finer neighbours with disjoint spans. At an electrode, use
the contact midpoint weighted by arc length and project its integrated
normal and centroid separation onto the dominant axis for the rectilinear
filament. Treat cancelling contacts as individual spans. Slanted and curved
interfaces still have discretization error.

**Mesh pitch** accepts 0.01–10 mm. Leave the field blank for automatic
sizing. An explicit Layout Parasitics pitch allows up to 24,576 base
cells per net, counted across the bounding grids of all copper regions.
This cap applies before clipping and local refinement. The graph and work limits below still apply.
Exceeding the limit rejects the request. The chosen pitch applies to Net,
Tag, Terminal and schematic import. Changing it invalidates stale results.
The automatic target pitch is at most 1 mm and starts at
half the narrowest trace width exposed outside saved fill. The grid coarsens
to fit 1,536 candidate cells per net, doubling up to 1 mm and then in powers
of two. Each region uses a centered grid and can use half its longest
dimension as its pitch. Polygon clipping uses a 0.0001 mm grid. API results
report nominal pitch, zone IDs and track IDs by layer. Narrow conductors and
closely spaced terminals can be under-resolved at the budget limit.
Through-via barrels connect their layer nodes with
`R = ρL/[πp(d+p)]` for span length `L`, drill diameter `d` and plating
thickness `p`. These formulas use dimensions in meters.

Each modeled branch contains series resistance and inductance. Its isolated
DC-limit self term uses an equivalent conductor segment in a regularized
Neumann integral. The effective radii are `exp(-1.5) × (width + thickness)` for
tracks and sheet branches and half the sum of drill diameter and plating
thickness for via barrels. The network retains modeled junctions, parallel
paths, stubs and disconnected copper islands. Mesh pitch, the contact
approximation and branch segmentation affect the estimates.
[Ruehli, 1972](https://doi.org/10.1147/rd.165.0470)

At positive frequency `f`, a one-dimensional skin-effect approximation
adjusts branch R and self L. The skin depth is `δ = √(ρ/(π μ₀ f))`. The slab
depth `g` is half the smaller of branch width and copper thickness for tracks
and sheet branches. A via barrel uses its plating thickness as the depth of
a one-sided, unwrapped slab. With `q = (1 + j)g/δ` and `F = q coth(q)`, the
series resistance is `Rdc Re(F)`. The internal inductance fraction is
`Im(F)/[(2/3)(g/δ)²]`. Its DC estimate `L₀ = μ₀ g²ℓ/(3A)` uses branch length
`ℓ` and conducting cross-sectional area `A`. The model reduces `Ldc` by
`L₀ Ldc/(L₀ + Ldc)` times the lost internal fraction. This preserves the
DC-limit self term and bounds the adjustment for short or wide branches.
[Thin-foil skin-effect model, equation 3](https://www.mdpi.com/1996-1073/15/2/503)
[One-sided conductor diffusion](https://www.mit.edu/course/6/6.013_book/www/chapter14/14.9.html)

For a series path, mesh face intervals and via barrels have oriented
3D centerlines. Contiguous, forward collinear segments with matching
cross-sections are evaluated together, so a drawing split alone does not
change the path inductance. Other oriented pairs contribute signed mutual
partial inductance through the regularized Neumann kernel. Its pair radius
is the root mean square of the two self radii. At positive frequency each
mutual term is scaled by the geometric mean of the two AC-to-DC self ratios.
The path result adds twice the signed sum of the mutual terms to its self
terms. Unoriented contact branches retain their local self estimates. Parallel
pairs use a closed-form integral when well-conditioned. Other pairs use
bounded line quadrature. Each route calculation allows 2,000,000 work units.
[Partial inductances and macromodels](https://research.ibm.com/publications/inductance-calculations-using-partial-inductances-and-macromodels)

The magnetoquasistatic filament partial element equivalent circuit (PEEC)
uses a symmetric partial-inductance matrix per connected copper island.
Its diagonal contains the isolated self terms. Every pair of oriented
branches contributes its signed mutual term, including branches on different
layers and branches separated by pads or forks. Orthogonal axes have zero
coupling. A finite land contact without a preferred direction has only a
self term. Mutual terms change impedance without creating copper links.
Parallel filaments of equal length and radius on a regular lattice share
translated kernel values. A zero-padded FFT convolution applies the same
mutual terms, including between offset layers. Each lattice may have holes.
The self diagonal is applied once. Other pairs use direct integration.
For parallel axis-aligned pairs whose combined half lengths are at most
6% of the regularized midpoint distance, use even moments of the Neumann
kernel through degree eight. Symmetry cancels odd terms. The remaining
geometric tail is below 6.1 × 10⁻¹³ of the midpoint term.
The calculation allows up to six lattices and 2,000,000 complex storage
slots per planar axis for convolution, 40,000,000 directly stored pairs,
256 retained nodes and 6,000,000,000 work units per island. Islands with
more than 8,192 branches and active lattice convolution allow 144,000,000
direct pairs and 18,000,000,000 work units to accommodate cut boundaries.
Each stored direct pair uses ten bytes. Sparse
factorization allows 64,000,000 squared-degree units. Exceeding a
numerical or work limit reports an error without changing the pitch.

The model is lumped and single-frequency. It excludes other islands and nets,
external return conductors, fine-scale current redistribution within a filament,
pad inductance, copper roughness, capacitance and propagation. A measured
partial inductance alone cannot establish the inductance of a complete loop.
Mesh sensitivity can be large on wide pours and at close electrode boundaries.
Check the same endpoints at progressively smaller pitch before using a value.
The grid recenters when the row or column count changes. Compare several
successive refinements and grid offsets at a fixed pitch. The offline
phase check shifts each region's grid origin toward negative X and Y by
fractions of its pitch and includes any extra border cells needed for
coverage. It leaves board coordinates and electrodes fixed.

Extraction rejects unsupported copper geometry, including copper artwork,
imported arc tracks and native non-through vias. A mesh fragment that cannot
form a modeled branch also rejects extraction.
Automatic sizing allows 4,096 nodes and 8,192 branches per net. An
explicit pitch allows 24,576 nodes and 49,152 branches. Both allow 512 native
tracks, 256 pad and via anchors, 60,000 selected saved-fill contour vertices,
120,000 geometry input vertices per meshed layer and 120,000 board drill
polygon vertices. The mesh work limits are 8,000,000 units for automatic
sizing and 64,000,000 for explicit sizing. Via branch verification allows
2,000,000 and 24,000,000 operations respectively.

Each connected pad exposes a port, identified by the linked schematic reference
or board footprint identity and pad number. Isolated pads appear as nodes
without branches. An assigned net with no modeled branch returns empty branches,
islands and SPICE text. Copy emits one SPICE subcircuit per modeled island.
Its declaration lists pad ports in
argument order, and comments identify the pads. A padless island exposes one
copper node as a port. Results live in the analysis session or the scoped Agent
response. [Capability contract](API.md#layout-parasitics-capabilities)

Net Connections shares its branches with schematic import. Series
resistances sum, and open tails without pads are removed. A retained physical
trace junction has an actual PCB position and copper layer. The connection view
numbers retained junctions within the net as `n1`, `n2` and so on. A junction can
be shared by several branches, with the connected pads remaining the external ports.
At a same-layer T or crossing, at least three distinct centerline directions
identify a possible junction outside lands and fill. Its contact includes
the central disk of the widest incident trace and the copper shared by
different trace directions at that point. Collinear pieces are combined
first. A drill intersecting the contact excludes the candidate. A fragment
overlapping exactly one such contact and no land shares its node. At least
three distinct neighbors are required.
A via can also identify a fork where barrel and routed exits meet and
removing that contact separates at least three groups containing pads.
After internal reduction, junctions with fewer than three neighbors
collapse with the other series segments and open tails. Each remaining
connection has a path through copper without traversing another retained
terminal. Shared sheets may yield several equivalent branches between
ports even where there is no individual routed trace for each pair.

The reduction combines parallel conductances and eliminates internal
resistive nodes by adding `gᵢgⱼ/Σg` between each neighbor pair. The limits
are 12,000,000 pair updates per net and 200,000 staged edges per island.
For each independent retained node, a unit current returns through the
first pad. The resistive mesh current patterns form the columns of T.
The first-order port matrix `Tᵀ L T` includes signed mutual inductance.
A displayed L is the partial inductance for a unit injection between
the row endpoints. It includes other paths between those endpoints.
A displayed R is the resistance of that reduced branch.

Net Copy SPICE retains the full resistor graph with one series inductor
per independent pad port and signed K couplings from the projected port
matrix. The first pad is the reference. The frequency sets the branch
skin corrections. The resulting fixed RL circuit is a low-frequency
projection that neglects induced circulating currents. Its AC response
can differ from the full Terminal solve. Native editable R/L pairs do
not encode K couplings.

### Two-terminal measurement

Terminal uses the same extracted copper graph with the chosen same-net pads or
through vias as endpoints. The measurement attaches a through via at its first
enabled copper layer and uses the ideal node for a pad. Disconnected endpoints
return an error. The shortest modeled path is selected by branch length.
Equal-length routes prefer lower series resistance. Route resistance sums
the branch resistance along that path. Its partial
inductance includes the signed mutual terms among oriented segments on the
whole selected path, including across junctions where a run ends in Net mode.
Mesh distances use the same branch lengths as the extracted R/L network.
Equivalent resistance and partial inductance use a 1 A drive with
all other pads floating. The full coupled mesh solves `R + jωL`, including
circulating currents. A grounded conductance factorization enforces current
conservation in resistance-scaled coordinates. A real Lanczos basis
(up to 256 vectors) solves the shifted loop-current system. The solver
checks the current mismatch norm below 10⁻⁶ A and the projected voltage
residual below 10⁻⁶ relative to the resistance-weighted current norm.
Equivalent R and L are the real and magnetic quadratic forms of the
complex branch currents. The same expressions apply at DC.
Copy SPICE subcircuits emits one two-port subcircuit for the shortest route.
Its two series elements use the calculated route resistance and partial
inductance at the selected frequency. Comments identify the endpoint pads or
vias and record the evaluation frequency when it is positive.
[Capability contract](API.md#layout-parasitics-capabilities)

### Measuring tagged routes

In Layout Parasitics → Tag, select a project tag. The dock uses the same [connection pairs](#tag-connections) as Visualization. Each
resolved copper pair becomes a [two-terminal measurement](#two-terminal-measurement)
at the current frequency, mesh pitch, copper thickness and via plating. The dock runs
one pair at a time and shows the route resistance and partial inductance for each.
Selecting a row isolates the corresponding routed intervals and sheets and
shows the nominal mesh pitch, route length, equivalent resistance and equivalent partial inductance. Airwires have no
conductive path to measure. A failed measurement reports its error separately.

The highlight follows the routed copper between the selected pads. The
electrical model uses the complete accepted net, including parallel copper,
drills and sheet meshes. The two paths can differ. These independent pair measurements
do not establish a combined loop inductance. Copy and schematic import apply
to the selected, successfully measured pair using the Terminal commands.

### Importing a copper network into Schematic

The dock and scoped Agent command import from the same accepted PCB and
analysis settings. Net import adds one editable series resistor and inductor
per reduced connection. Terminal
import adds one series R/L pair for the shortest modeled path. Both imports
store the native R/L Values rounded to two significant digits with engineering
prefixes. The analysis and SPICE copy retain their calculated precision.

Import creates a native child sheet and places an **Inherited R/L** block beside
the drawing on its parent. The title identifies the PCB-derived values by net,
with **Terminal** for a measured route or **Equiv.** for reduced copper
networks, and includes any positive evaluation frequency. Whole multiples use
compact frequency units. The child contains the editable R/L network. Local labels
identify pads, junctions or selected terminals. Suffixes distinguish duplicate
names and repeated labels join shared nodes within the child. Sheet scope keeps
the network independent of the parent circuit. Imported parts are Virtual,
start excluded from simulation and receive the
[Default tag](CORE.md#component-tags) in the same edit.

Each branch uses two symbols and three wires. The available capacity is the
minimum of 1,000 branches, the remaining project-wide symbol capacity under 2,000,
and the remaining wire capacity under 10,000, converted to whole branches.
Import also requires space for another native sheet. The parent block and
child file share one undo entry. Completed results remain available for SPICE copy.
[Capability contract](API.md#layout-parasitics-capabilities)

## Power Integrity

In Layout, open **Power Integrity** from the Plugins toolbar. Select the supply
and return pads of one ideal source on two distinct assigned nets. Enter its
voltage and add up to 16 constant-current loads. Each load connects one pad on
the supply net to one pad on the return net. An optional minimum voltage applies
to the difference between those two pads at that load. Run reports the load
voltages, drops, modeled currents and copper loss. Settings and completed GUI
results remain in the project editor session. Board or revision changes
invalidate results.

With SPICE enabled, **Import from SPICE** reads the latest matching
completed transient from the saved project. Choose the positive voltage trace
and its reference trace or SPICE ground. Choose a current trace and direction
for each load to update. The editable time interval starts at the final 20%
of the saved run. Loading values fills the editable source voltage and selected
load currents. Confirm the source and load pads separately in the dock.

For a compact SPICE result, enable **Keep full waveforms** in SPICE and click
**Run** before importing. The import uses a time-weighted average of the full-resolution saved samples
with linear interpolation at interval boundaries. It checks four equal
subintervals. Each selected signal's subinterval means must span at most 1% of
the magnitude of its overall mean, with a floor of 1 mV for voltage or 1 µA
for current. Samples must cover the interval without a gap larger than one
subinterval. The source voltage is the difference of the chosen traces. Load
currents keep their recorded sign unless reversed. The averages must fit the
DC input bounds. This check compares average drift across the interval and allows
switching ripple.

The DC solver shares the [copper graph](#copper-rl-networks) material
constants, via barrels, layer elevations and polygon clipping. Its separate
field preparation retains native track IDs and centerline distances for
loss attribution. It splits traces at proven positive-area land contacts.
Saved fill, ambiguous contacts and overlapping copper outside a common
land use shared sheets. A sheet fragment keeps finite contacts to each
land for field sampling. This DC field policy is independent of Layout
Parasitics mesh settings and its estimates can differ. It solves
the source-connected part of each net with a sparse conductance matrix,
Jacobi-preconditioned conjugate gradients and a recomputed Kirchhoff current
residual. Enabled zones on the selected nets require accepted saved fills.
Unsupported copper, disconnected load pads and exceeded numerical or geometry
bounds stop the solve with an error. The model covers copper resistance at
20 °C and includes both rail drops. It does not model regulator dynamics, package
resistance, decoupling, AC impedance, or thermal feedback.

Set **Mesh pitch** in the Copper model group to choose the nominal size of the
copper sheet mesh used by the solve. **Auto** starts at 1.00 mm and coarsens when
needed within the shared mesh budget. An explicit pitch accepts 0.10–10.00 mm,
rounded to the 0.0001 mm clipping grid. Small regions can use a finer local
pitch. An explicit pitch is subject to the DC graph and work limits and a
preflight limit of 3,072 candidate tiles per net. An exceeded mesh budget
prompts for a larger pitch. The panel reports the largest
nominal mesh pitch used. Changing the setting requires a new Run. Analytic
track-only results have no sheet pitch.

After Run, the Layout field control shows a copper map for one visible layer.
**Voltage drop / rise** measures the supply drop from its source pad and the
return rise from its return pad. The values share the displayed voltage scale.
**Current density** shows the in-plane current in A/mm². The sheet map colors
the clipped copper fragments of the solver mesh, preserving gaps and drill
holes. A fragment's voltage deviation comes from its solved node. Its current
density is the largest current magnitude through a connected physical sheet
face divided by that face's copper cross section. This planar quantity covers
sheet faces between cells. Analytic trace segments use their
solved end voltages and their current divided by trace width and copper
thickness. The color map represents this 2D DC sheet and trace model at its
solved resolution. **Conductor current** shows track and via current markers.
If the field geometry exceeds its display limit, the panel still shows the
DC results and conductor markers.

Each mapped track or via reports its greatest modeled branch current magnitude
and the sum of its branch losses. Tracks absorbed into a sheet mesh contribute
to that layer's loss and have no individual current marker. Loss shares rank up
to 12 layer or via groups against the total modeled copper loss. That ranking
adapts the Apache-2.0 calculation in [Firedance kicad-irdrop](https://github.com/firedanceio/kicad-irdrop/blob/f1dc4b63ee128876d9d0b257dada8aa996031322/src/kicad_irdrop/solver.py),
using only OpenPE's own PCB graph and TypeScript runtime. See the [third-party notice](../public/licenses/power-integrity.txt).

`tests/power-integrity.test.ts` checks analytical voltage drops, parallel paths,
via and sheet losses, disconnected loads, loss ranking and scoped request
cancellation. `tests/power-integrity-field.test.ts` checks the analytical trace
field, sheet face cross sections and drilled or disconnected geometry.
`tests/power-integrity-spice-steady.test.ts` checks the native waveform averages,
input bounds and stability gates.
[API](API.md#power-integrity-capability) defines the shared queries.

## Examples and verification

[Examples](EXAMPLES.md) lists the native projects and pinned resources.
[EMC Flyback verification](EMC-FLYBACK.md) describes the reference comparisons.

To compare OpenPE's all-zone refill with KiCad 10 on LM25017, copy the bundled
`.kicad_pcb` and matching `.kicad_pro` into a scratch directory. Run
`kicad-cli pcb drc --refill-zones --save-board -o <report> <scratch-board>`
with KiCad 10.0.1, then run
`node --import tsx scripts/check-lm25017-fill-parity.ts <scratch-board>`.
The read-only check compares each enabled copper zone by UUID and layer. It
requires exact contour segments and island flags, ignoring polygon order,
starting vertices and winding. It exits unsuccessfully on any difference.
Passing the bundled PCB directly compares against its saved contours.

| Check                                                                                                                                                                                                                            | Scope                                                                                                                                                                                                                                             |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `tests/pcb-project-sync.test.ts`, `tests/pcb-layout.test.ts`, `tests/pcb-routing.test.ts`, `tests/pcb-fill.test.ts`, `tests/pcb-fill-incremental.test.ts`, `tests/pcb-footprint-press.test.ts`, `tests/pcb-dynamic-fill.test.ts` | Synchronization, geometry, routing, dynamic fill transactions, incremental refill parity and footprint press-drag targeting                                                                                                                       |
| `tests/pcb-properties.test.ts`, `node scripts/check-layout-properties-ui.mjs`                                                                                                                                                    | Unified object fields, pad/via classification, native geometry/rules, undo and rejected drafts                                                                                                                                                    |
| `node scripts/check-layout-editing-ui.mjs 'properties actions'`                                                                                                                                                                  | Upper-right actions for selected objects and groups, icon-only fill, rejection and IME guards                                                                                                                                                     |
| `tests/pcb-track-chain-drag.test.ts`, `tests/fixtures/emc-track-drag-kicad10.json`                                                                                                                                               | Ten installed KiCad 10.0.1 EMC references, tested in Shove/Walk Around through GUI and Agent paths; sampled centerlines, same-chain selection, native roundtrip and undo                                                                          |
| `tests/layout-drag-capabilities.test.ts`                                                                                                                                                                                         | Agent discovery, picked corners, explicit constrained placement, GUI result parity, revision/Source barriers and native undo                                                                                                                      |
| `tests/pcb-placement-suggestion.test.ts`, `node scripts/check-layout-placement-suggestion-ui.mjs`                                                                                                                                | Shadow settings persistence, marquee preview, exact Tab placement, keyboard and lifecycle guards, native geometry and one-step undo                                                                                                               |
| `tests/layout-parasitics.test.ts` | Copper R/L topology, filled-zone mesh, skin-effect estimates for tracks, sheets and via spans, two-terminal measurements and SPICE subcircuits |
| `tests/layout-parasitics-peec.test.ts` | Analytical parallel and opposing conductors, signed coupling, orientation invariance, AC current division and bounds |
| `node --import tsx scripts/check-parasitics-peec.mts --refine` | Refine the LM25017 GND2, LM2598 GND and EMC Flyback SGND reference terminal pairs at 100 kHz. Require all scheduled pitches and compare all pad partitions with PCB connectivity. |
| `node --import tsx scripts/check-parasitics-peec.mts --phase` | On the same three pairs, compare six grid origins at the second pitch and four at the finest pitch. Recheck pad partitions and native bytes. |
| `node --import tsx scripts/check-parasitics-peec.mts` | Offline refinement on EMC Flyback and the nine controller references at 100 kHz. Emits one JSON record per net. Checks connectivity for all pad pairs and measures the farthest connected pair at 1.5, 1, 0.75, 0.6, 0.5, 0.375 and 0.25 times automatic pitch. Records over-budget levels separately and requires at least three solutions per measurable net. |
| `node scripts/check-layout-parasitics-panel-ui.mjs` | Isolated panel with mocked responses, automatic and manual mesh pitch, invalid drafts, stale results and request cancellation |
| `tests/layout-parasitics-connectivity.test.ts` | EMC Flyback and the nine controller references, physical pad partitions, reduced edges, re-segmentation, SW star and AC sheet endpoints |
| `tests/layout-parasitics-pad-reduction.test.ts`, `tests/emc-flyback-parasitics.test.ts` | Pad-only branch equivalents and raw graph preservation, plus DC and 100 kHz measurements, SPICE, native imports and undo on the saved EMC Flyback project |
| `tests/layout-parasitics-schematic-import.test.ts` | Native sheet topology, frequency-specific values, retained project bytes, import limits and whole-project undo |
| `node scripts/check-layout-tag-paths-ui.mjs` | Flyback tag switching, static copper and fills, disconnected pads, DC and AC route measurements, layer emphasis, cancellation and selected-pair copy and import |
| `node scripts/check-assembly-tags-ui.mjs` | [Flyback tag inspection](EMC-FLYBACK.md#loop-tags) with camera, exploded pin guides, plated walls and visibility |
| `node scripts/check-thermal-workbench-ui.mjs --parasitics-dock` | Layout Net, Output tag and Terminal selection, pad connectivity, measurements and dock switching with mocked host services |
| `node scripts/check-thermal-workbench-ui.mjs --parasitics-import` / `--parasitics-import-mixed` | Direct Layout picking, named pad connections, schematic creation, native Source and undo with mocked host services |
| `node scripts/check-component-delete-ui.mjs`, `node scripts/check-model-cad-ui.mjs --delete-actions`                                                                                                                             | Shared upper-right actions; Assembly component/CAD removal, Agent parity, IME/Source/draft gates and native undo                                                                                                                                     |
| `node scripts/check-copper-fill-ui.mjs`                                                                                                                                                                                          | Properties fill, selected-zone Core/native clearance, Source and undo                                                                                                                                                                             |
| `tests/pcb-fill-preview.test.ts`, `tests/pcb-fill-worker.test.ts`, `tests/pcb-fill-worker-client.test.ts`, `tests/layout-copper-retention.test.ts`                                                                               | Bounded real copper preview, continuous Worker progress, stale/cancelled results, temporary gap masks and retained drawing frames                                                                                                                 |
| `node --import tsx scripts/check-pcb-fill-worker-bundle.mjs` after `npm run build`                                                                                                                                               | Node loads production workers and checks Wasm usage, airwires, display data, preview paths, committed contours, DRC, Assembly surfaces and component meshes                                                                                           |
| `tests/pcb-track-drag.test.ts`, `tests/pcb-track-drag-copper-key.test.ts`, `tests/pcb-track-shove.test.ts`, `tests/pcb-track-joint-drag.test.ts`                                                                                 | Connected/free-angle geometry, contacts, owned-key reuse and bounds                                                                                                                                                                               |
| `tests/layout-camera-frame-reserve.test.ts`, `node scripts/check-layout-compositor-ui.mjs`, `node scripts/check-layout-frame-reserve-ui.mjs`                                                                                     | Camera scheduling, finite frame coverage, exact rebase, picking, captures and pixels                                                                                                                                                              |
| `tests/model-gpu-viewport.test.ts`, `tests/model-camera-clipping.test.ts`, `node scripts/check-model-compositing-ui.mjs`                                                                                                         | Assembly depth, shared buffer lifetime, indexed and non-indexed instance counts, transparent order and pixel parity                                                                                                                                  |
| `tests/model-cad.test.ts`, `tests/model-cad-emc.test.ts`, `tests/model-cad-step.test.ts`, `tests/model-cad-kernel.test.ts`, `tests/model-cad-host.test.ts`, `tests/model-cad-scene.test.ts`, `tests/model-picking.test.ts`       | CAD schemas/proof gates/EMC construction/native round trips/STEP/kernel transport/retained meshes/picking                                                                                                                                         |
| `$env:OPENPE_TEST_MODEL_CAD = '1'; npm test -- tests/model-cad-kernel-native.test.ts`                                                                                                                                            | Opt-in real bundled CAD kernel preview/STEP agreement and empty-result rejection                                                                                                                                                                  |
| `tests/model-cad-selection.test.ts`, `tests/model-cad-faces.test.ts`, `tests/model-cad-operand-ghosts.test.ts`                                                                                                                   | Typed selection, analytic face hits/paint and selectable operand resource ownership                                                                                                                                                               |
| `tests/pcb-geometry-kernel.test.ts` | Numeric parity, work limits, cutouts, contacts, pours and native bytes with and without Rust |
| `node scripts/check-layout-sync-ui.mjs`, `node scripts/check-layout-ui.mjs` | Linked sync and interactive editing with an isolated workspace and mocked desktop bridge |
| `node scripts/check-layout-routing-ui.mjs`, `node scripts/check-layout-track-drag-ui.mjs` | Isolated Layout routing and drag previews |
| `node scripts/check-model-cad-ui.mjs`, `node scripts/check-object-retention-ui.mjs`                                                                                                                                              | Isolated CAD focus/drafts and retained scenes                                                                                                                                                                                                     |
| `node scripts/check-object-retention-ui.mjs --status-layout`                                                                                                                                                                     | Three drawing/inspector regions, drawing-only footers, aligned actions, mode header, sidebar resize/visibility, retained cameras and Grid keyboard/IME focus                                                                                      |
| `node scripts/check-model-cad-ui.mjs --ground`, `tests/model-ground-scene.test.ts`                                                                                                                                               | Fixed XY reference frame, independent visibility/Grid Off, retained resources/camera, keyboard/IME, zoom-stable centered extents and bounded compact ruler scaling without native edits                                                           |
| `node scripts/check-model-cad-ui.mjs --sketch-plane`, `tests/model-cad-sketch-scene.test.ts`                                                                                                                                     | Live workplane coordinates/surfaces, distant-plane clipping/start alignment, draft/IME guards, camera restoration and preview resource disposal                                                                                                   |
| `node scripts/check-model-cad-ui.mjs --color`, `tests/model-cad-mesh.test.ts`, `tests/model-cad-scad.test.ts`                                                                                                                    | Solid color drafts/preview, material reset, undo, native persistence, appearance rendering and OpenSCAD color                                                                                                                                     |
| `node scripts/check-model-cad-ui.mjs --sketch-boolean`, `tests/model-cad-sketch.test.ts`                                                                                                                                         | Contour picking, placement and dimensions, local cancellation and undo, planar Difference before extrusion, shared human/Agent command, native round trips, IME and lifecycle barriers. Native cut/volume evidence is in the opt-in kernel suite. |
| `node scripts/check-model-cad-ui.mjs --sketch-input`                                                                                                                                                                             | Zero-offset drawing, stroke completion, direction and depth drag, isometric and focused views, local history, Escape/IME guards, extrusion Apply and native-file undo                                                                             |
| `node scripts/check-emc-editing-workflow-ui.mjs`                                                                                                                                                                                 | Offline real native Save/reopen, CAD/STEP and cross-view undo                                                                                                                                                                                     |
| `node scripts/e2e-new-project.mjs`                                                                                                                                                                                               | Opt-in desktop: blank-project wiring, package placement, copper routing, board outline and Assembly edits; native Save/Save as and reopening in a fresh process                                                                                      |
| `npm run examples:check-models -- --render`                                                                                                                                                                                      | Verified offline STEP assets and Assembly views of all six examples and ten reference circuits                                                                                                                                                                                         |

`tests/pcb-contact-intervals.test.ts` compares ordered broad-phase candidates with
exhaustive interval filtering, including inclusive epsilon boundaries. The Shove
suite compares both small and indexed stationary nets with exhaustive drilled,
rotated and multilayer copper contacts.

Assembly display groups, hidden-surface picking/Fit and material preservation are also
covered by `tests/model-board-display.test.ts`. Plane-aware live readouts, independent
project snapshots and unchanged-pointer notification suppression are covered by
`tests/model-sketch-coordinates.test.ts`.
`node scripts/check-model-cad-ui.mjs` and `npm run examples:check-models -- --render`
verify the observed editing and presentation context. Add `--studio` to the
example sweep to check all sixteen Home projects at the configured sample count, including
the live preview, actual device submissions, image change and preserved data.
CAD checks retain the canvas through Boolean operand previews, edits and undo.
The performance fixture counts visible source triangles independently of GPU
draw counters. `node scripts/check-model-preview.mjs`, `node scripts/check-library-details-ui.mjs`
and `node scripts/check-component-drawing-ui.mjs` exercise the library,
footprint and standalone STEP surfaces on actual WebGPU canvases.
Render scene/material isolation is covered by `tests/model-render-scene.test.ts`;
bounded outer-copper normal maps and unchanged native geometry/UVs are covered by
`tests/model-copper-relief.test.ts`. Renderer lifecycle handling is covered by
`tests/model-studio-renderer.test.ts`. The geometry, BVH traversal, camera bounds,
material and compute packets are covered by `tests/model-render-geometry.test.ts`.
The browser-only `node scripts/check-model-render-ui.mjs` checks tracing and
PNG output, camera/material preservation, IME, retained display state and
release across toggles. Its fixture checks floor grain, 1/4/8-pixel residuals
on metal/translucent/PCB surfaces, authored colour-edge contrast and the
contrast between the counter and fine strokes of a 1 mm silkscreen glyph;
`--high-dpi` checks the same fixture at 2× device scale. Both variants check
the bounded supersampled tracing target and unchanged export dimensions. Holding
publication of the real linked shader verifies unchanged visible pixels and
no repeated raster scene draws during preparation continuations.
Delayed component/CAD fixtures verify import progress, no premature Render
allocation, failed-import retry, hidden completion, export cancellation on view
or document changes and successful export after import and convergence.
Its fixed STEP fixture does not validate native model parsing,
desktop integration or equivalence to a Blender render.
`node scripts/check-desktop-assembly-render.mjs` exercises the current
production build in a private Electron profile with the original EMC Flyback
example. It records separate board and enclosure hashes and checks that
every CAD body reached the viewport. Compare timings at fixed geometry.
It measures board worker startup, checkpoints, first submission and
the following animation callback, import, button feedback, first live frame, samples,
completion, orbit and wheel latency, preserves screenshots and compares
the full native file set. The test observes the actual canvas context and
device submissions for ordinary editing, live preview, tracing and display.
Healthy runs require one device, no readback allocations or off-device copies
and no WebGL requests. The private profile starts with the default Render
settings. Use `--samples=64 --scale=1.5` for a fixed 64-sample comparison
at 1.5× resolution. Both options are independent. The script selects the
requested values in Settings before opening the example and checks the
actual target, completed samples and WebGPU resolve buffer size.
`--unavailable` checks the message and manual retry.
`--edit-loss` destroys the editing device and `--loss` destroys it during
sampling. Each verifies WebGPU recovery on the original canvas and completion.
`--storage-limit` constrains the tracing buffers and checks a visible error,
continued editing and a successful retry after removing the constraint.
`--detail` also captures the settled close-up. Add `--window-input` for direct
window zoom in Render and ordinary orbit, pan, zoom and picking. The test
records delivery through two animation callbacks and the return trip.
`node scripts/check-model-render-performance-ui.mjs` also forces an unsupported
material and verifies the error, retained pose and subsequent retry. Add
`--local-surfaces` to exercise cooperative board preparation and component
decoding without workers.
Run graphical checks individually and obtain authorization for desktop checks.
`node scripts/check-model-render-guides-ui.mjs` separately checks real GPU guide
depth/albedo through alpha-test apertures, preserved narrow HDR marks under
first-surface optical guidance, coverage behind acrylic, synthetic-noise
reduction and GPU release. A deterministic noisy signal tests reconstruction.
An oblique view of a flat acrylic plate with a position-encoded surface behind
it checks every centre ray against Snell's law. Float depth checks the refracted
position independently of half-float colour quantization. The same check
uses a flush backing in both mesh orders and a separate 0.01 mm air gap.
Another test views an emissive patch through a 2 mm plate edge after at
least six total internal reflections. The fixture also measures the linear
input to the denoiser for three coincident red, green
and blue softboxes.
It checks each channel against the expected floor illumination at eight
and 64 samples to catch incorrect light selection weights.
`node scripts/check-model-render-hmr-ui.mjs` exercises real Next/Turbopack hot
updates in a private source copy, including retired callbacks, Render toggles,
preparation, hidden views and retained drafts/camera/native data. It never edits
or reloads the running development app. Its two-sample fixture checks lifecycle,
not image quality.
Two-point measurement state, finite/invalid picks, visible signed deltas/angles,
unnumbered scale-bar-aligned graduations, visible component centers and
surface/estimated-body picking, snap candidates and visible drawing anchors are
covered by `tests/canvas-measurement.test.ts`, `tests/model-measurement.test.ts`
and `tests/pcb-measurement.test.ts`. `node scripts/check-measurement-ui.mjs`
checks endpoint rows, narrow viewports and camera changes.
`node scripts/check-model-cad-ui.mjs --edges` exercises single-edge fillets
on a box, cylinder and drawn extrusion, precise movement, ordered Difference
and native undo. The `--sketch-boolean` check also drags a circular pattern
on rotated stock and applies an array of four-corner XZ windows. Set
`OPENPE_TEST_MODEL_CAD=1` to use the bundled CAD kernel in either check.
The default isolated browser checks substitute geometry.

### Offline contact and airwire benchmark

With [approval](../AGENTS.md#verification-and-delivery) and the
[source toolchain](DEVELOPMENT.md#run-from-source), run
`node --import tsx scripts/benchmark-footprint-contacts.mjs` to test and
compile the dependency-free crate in `rust/pcb-geometry/`. Node compares
track and endpoint contact decisions and work counts with
`trackTouchesPolygon` on native example pad contours. The benchmark checks
malformed input, work exhaustion and a separate sweep of 512 rotations near
tangency on outer edges and holes. It measures the scalar TypeScript test,
the drag path with precomputed anchor bounds, and WebAssembly batches with
and without input packing. WebAssembly computes bounds once per group in
both timings and includes the memory copies. A distant miss still charges
the two outer-ring scans and all edges. These batch timings exclude event
delivery, routing and painting.

The same command reports **airwires** for synthetic networks with 256 or
1,500 single-pad islands, 16 islands of 80 pads and 128 islands of eight
pads. It runs the TypeScript path first and then installs the compiled
module. Each reported median covers 12 runs after three warm-ups, including
input packing and edge creation. Every run must preserve the ordered edges
and exact comparison count. A separate check verifies that the compiled
path charges the full work in one call.

### Interaction latency measurements

Desktop measurements require [explicit authorization](../AGENTS.md#verification-and-delivery)
and isolated profiles. [benchmark-editor-experience.mjs](../scripts/benchmark-editor-experience.mjs)
owns the executable input plans, clock pairing, budgets and report fields. Measured
inputs wait for acknowledgement one at a time, with a 200 ms overload threshold,
750 ms acknowledgement timeout and owned-process shutdown on failure. Latency
samples wait 250 ms after each acknowledgement, outside the measured interval.
The report records the drawing backend and submitted instance counts after
the timing window. Frame intervals measure animation callbacks. Actual
display scanout is outside the measurement.
The optional `node scripts/check-desktop-drawing.mjs --window-input` check
delivers eight paced wheel events and a closed middle-button pan to each
editor through the focused isolated Electron window. It verifies camera
changes by the second frame, the requested scale and the return to origin.
It also sends the R1 selection, motion, track and Properties acceptance keys
through that window, recording trusted event latency and the full round trip
to Node. Both D and held-button track drags verify each snapped coordinate by
the second frame, then compare the complete committed track positions and undo.
The check also exercises cancellation during Properties acceptance, including
IME protection and draft retention.
The commit measurements keep pending pose and native publication separate.
Calibrated CDP acceptance measurements remain separate.
For comparisons using one build, set `OPENPE_EXPERIENCE_DRAWING=svg` to
withhold WebGPU in the isolated window. The default `auto` leaves WebGPU
available. Confirm the reported active backend for each sample.
Full Layout acceptance uses the built renderer and EMC Flyback:

```powershell
$env:OPENPE_EXPERIENCE_OPERATIONS = 'layout-navigation,track-paced'
$env:OPENPE_EXPERIENCE_TARGET_MS = '50'
node scripts/benchmark-editor-experience.mjs layout-50ms
```

The target defaults to 100 ms and accepts positive finite values. Acceptance
requires the complete navigation and paced-track plans, cold pickups, both pinned
track cases, exact preview/commit geometry, native-file equality and undo. Each
paired event and calibrated API-invocation upper bound through the second animation
frame must be strictly below the target. Missing or unpaired evidence cannot pass
`layoutInteractionTarget.goalWithinTarget`; D/Enter keydown and keyup use separate
API clocks.

`OPENPE_EXPERIENCE_OPERATIONS=layout-navigation-latency` compares eight captured-pan
moves with eight wheel zooms at the same pacing. Fit, positioning and capture
pickup/release stay outside the samples. Ordered original inputs and expected
camera poses must match. The report retains raw events and calibrated API timings,
separating input queue, observed-event-to-camera-DOM and second-animation-frame
intervals. Each expected pose must appear by the first RAF checkpoint registered
at window bubble after the application handles that same event. Ordinary wheel
idle rebasing and captured-pan lifetimes remain active.

`OPENPE_EXPERIENCE_OPERATIONS=layout-zoom-frames` instead sends 24 wheel inputs
(12 in, 12 out) with 16 ms idle after each acknowledgement. `zoomFrameCadence`
retains bounded RAF timestamps and complete intervals between the first and last
delivered wheel events, excluding setup and the idle tail. It reports average
callback frequency, P95/maximum frame interval and counts above 33.3/50 ms.
Camera restoration, unchanged dirty state and native-file equality are checked.

With authorization and a prepared desktop build, run
`node scripts/check-desktop-layout-zoom.mjs` to check continuous zoom on EMC
Flyback. An isolated, focused Electron window receives 12 steps in and 12 out
at the board centre and again after approaching the densest visible pad area.
Each location uses four bursts with minimum waits of 16, 1, 1 and 16 ms after
acknowledgement. Use `--reversals` for five direction changes per burst with
minimum waits of 1, 54, 108, 155, 80, 140, 210 and 240 ms. This exercises
input arriving around a native rebase independently of the continuous test.
Use `--long-zoom` for 22 steps in and 22 out from Fit at each anchor, crossing
the four-viewport limit in a single burst.
For a matched comparison, run `--compare-emc` and `--compare-lm2596` separately.
Both start from Fit at each anchor, with four ramps (1, 16, 16, 1 ms) and
four reversal bursts (1, 80, 155, 210 ms). Add `--pan` to a comparison
to measure closed middle-button drags instead. At the board centre, the
densest pad and that same pad after 12 inward steps, each of four drags
traces 24 points with horizontal and vertical amplitudes of 92 and 52 CSS
pixels. Each move must retain pointer capture and an active pan. Blur, cancellation
or capture loss before the final point invalidates the drag, even if the window
regains focus between inputs. The test verifies each observed pose and allows
a pan entirely inside the reserve to finish without new submissions.
Use `--presentation` after a comparison board to measure Chromium presentation
feedback separately. At each anchor the test drives 12 steps in and out,
then 16 steps in and out across the native camera change. Each distance
uses minimum waits of 1 and 16 ms. It pairs each original wheel timestamp
with its trusted receipt and the animation frame containing the observed
camera change. The frame's string ID must identify one presentation with a
nonzero sequence. A missing match, lost trace events or a timestamp mismatch
of 0.25 ms or more fails the diagnostic. The report keeps the paired
timestamps and separate elapsed times. Tracing adds work. These results
stay separate from the callback budget and do not measure display scanout.
To check a live development
renderer, set `OPENPE_DEV_URL=http://127.0.0.1:3000` with the development
server running. It still uses a separate desktop profile. This mode checks
the page origin and reload markers and excludes fixed renderer snapshots.
Append `--maximized` to any mode to measure the full work area. Each run
checks the desktop window bounds and maximization state before and after
the gestures. Run comparisons with the same window and display scale.
The report records actual intervals, trusted wheel or pointer events,
both viewport size readings, camera updates, native viewBox writes,
animation callbacks, WebGPU submissions, front pad draws and
backing-store sizes and resizes. On interruption the report includes the
available send and receipt timestamps for the interrupted burst. It checks
all wheel increments or pointer positions, camera restoration, clean state
and native files. The 50 ms count requires both the original event
and calibrated invocation upper bound to reach the second callback below the
target. Callback timing does not measure display scanout.

For offline connected drag geometry, run
`node --import tsx scripts/benchmark-footprint-drag.mjs` with
`--geometry-ts` (default) or `--geometry-rust`. The latter loads the local
WebAssembly build. Both exercise EMC Flyback R2 and LMR12010 J3. After two
warmups, nine fresh gestures measure the first preview, 20 subsequent
previews per gesture and a constrained boundary. The report gives medians
and the maximum subsequent preview time. These measurements exclude painted
frames and desktop input.

With desktop authorization and a prepared build, run
`node scripts/benchmark-footprint-drag-frames.mjs` to exercise D and M through
focused window inputs on the same two boards. Use `--move-first` to check the
first Move after selection before any connected drags. The script records keyboard and
pointer events, second animation callbacks, calibrated round trips, React
commits, pending feedback and dirty publication independently. It checks the
displayed and committed positions in board millimetres. Each SVG matrix
must also project its own translations correctly under the same camera.
It verifies fixed tracks on Move and compares the original native files
after Undo. Callback and commit times
do not establish physical display latency.

For a paired desktop comparison, run the footprint script with
`--geometry-ts` and `--geometry-rust` separately against the same production
snapshot. The control withholds only the compiler worker. Both runs use a
maximized isolated EMC Flyback window. The benchmark joins trusted key and
pointer timestamps and changed footprint poses to Chromium presentation
feedback. It separates keyboard pickup and subsequent motion, reports GPU
plane submissions for each and identifies unmatched inputs. These times
exclude physical screen scanout. It also checks the renderer kernel,
worker module handoff, packed contour hashes, the parsed native PCB, and all
original files after Undo. Worker reply time and click-to-dirty time are
separate. Observer setup is included in the latter. The
[production worker check](DEVELOPMENT.md#performance-and-size-checks)
counts calls into the installed module and compares airwire results for
saved display, DRC and tag inspection with TypeScript on the same board.

DOM markers, second RAF and callback cadence are separate renderer measurements,
not physical-device latency or GPU/display presentation. The bundled Chromium's
[CDP input route](https://github.com/chromium/chromium/blob/156.0.8078.48/content/browser/devtools/protocol/input_handler.cc)
waits for compositor synchronization before forwarding each wheel event; pointer
moves skip that barrier. Synthetic queue differences cannot establish physical
mouse latency. Neither optional sample replaces the complete acceptance plan,
and acknowledgement pacing does not measure a fixed-rate continuous input stream.

| Mode                    | Setting                                            | Evidence and limits                                                                                                                                                                                                                                                                                                      |
| ----------------------- | -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Current built renderer  | Default                                            | Copies and hashes `out` into a private profile; unchanged source/copy manifests and original Electron main identity are required. Host resources remain current.                                                                                                                                                         |
| Retained renderer A/B   | `OPENPE_EXPERIENCE_RENDERER_SNAPSHOT`              | Accepts only unlinked workspace `test-results/editor-experience-*/renderer/1` or `/2` snapshots with a matching prior artifact record and manifest. Reports retain source/record hashes.                                                                                                                                 |
| Development renderer    | `OPENPE_DEV_URL`                                   | Uses an already-running `npm run dev:web` server; cannot accompany a retained snapshot and makes no fixed-build claim.                                                                                                                                                                                                   |
| Node diagnostics        | `OPENPE_PROFILE_NODE=1`                            | Bounded CPU/thread/event-loop observations of the benchmark process; excludes Electron CPU and changes no acceptance clock or threshold. Compare diagnostic runs separately.                                                                                                                                             |
| Input trace             | `OPENPE_PROFILE_TRACE=input` with Node diagnostics | Probes a fixed category allowlist once and records explicit renderer/trace clock anchors. Missing critical categories, anchors or threads yield `inconclusive`; trace coverage cannot establish a latency pass.                                                                                                          |
| Native wheel diagnostic | `OPENPE_EXPERIENCE_OPERATIONS=layout-native-wheel` | Injects one guarded Windows pointer move and four alternating wheel ticks through an owned worker. Requires verified process/window/profile identity, foreground focus, unchanged viewport/DPI and released buttons/modifiers before every input. Interference aborts; no activation or cursor restoration is attempted. |

Formal accessibility runs additionally set `OPENPE_EXPERIENCE_NATIVE_AX=1`;
otherwise the natural accessibility environment remains unchanged. Native wheel
QPC timestamps and exact ordered DOM wheel events use the same second-RAF endpoint,
but remain separate from CDP acceptance and goal status. Profiles retain bounded
partial evidence on failure. Diagnostics preserve the existing failure/overload
guards and input budgets. Unset diagnostic/snapshot variables before an ordinary run.

These helper checks verify the measurement mechanisms without launching Electron:

| Browser-free check                                           | Responsibility                                                                   |
| ------------------------------------------------------------ | -------------------------------------------------------------------------------- |
| `node scripts/editor-experience-clock.mjs --test`            | Clock calibration, paired event/API intervals and acceptance completeness.       |
| `node scripts/editor-experience-artifact.mjs --test`         | Bounded renderer copying, manifests, retry and native-module identity.           |
| `node scripts/editor-experience-node-diagnostics.mjs --test` | Bounded process diagnostics, lifecycle and unavailable counters.                 |
| `node scripts/editor-experience-trace.mjs --test`            | Trace modes, category selection, clock anchors and metadata.                     |
| `node scripts/editor-experience-native-input.mjs --test`     | Native-input parser and compiled C# guards; no Win32 observation or input calls. |
