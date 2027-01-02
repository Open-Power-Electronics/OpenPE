# Layout rendering and preview workers

[Documentation](../README.md) · [Layout](README.md)

See the [shared drawing path](../architecture/rendering.md) for common 2D behaviour and [zone fills](zones.md) for accepted copper.

[Drawing and camera updates](#drawing-and-camera-updates) · [Geometry reuse during gestures](#geometry-reuse-during-gestures) · [Airwire and fill updates](#airwire-and-fill-updates) · [Fill preview](#fill-preview-worker) · [Layout preview and geometry workers](#layout-preview-and-geometry-workers)

## Drawing and camera updates

The [shared 2D renderer](../architecture/rendering.md) paints the grid,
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

The [native barcode preview](../projects/electrical.md) loads the Data Matrix
encoder on demand. It reads vertical boundaries from the encoder's outlines
to recover the module grid. The smaller of the square and rectangular symbols
wins, with a rectangle on equal area. QR and Data Matrix share the same SVG
cell paths, captions and knockout masks.

### Wheel zoom and drawing coverage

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
copper layer can [share a zoom canvas](../architecture/rendering.md).
Pads and native overlays keep their independent paint order. Settling or
flushing the camera restores the original vector details.

Other text, custom pad primitives, chamfered pads, dashed artwork and
complex curves keep their SVG geometry. Saved contours
above the fill analysis bound, complex preview masks and replacement worker
paths retain exact even-odd vector paint. Display tessellation never refills a zone. On first
entry, [display preparation](../architecture/rendering.md) reads the saved
geometry and the editor measures its viewport before mounting the board layers.

### Viewports and retained drawings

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

### Transient navigation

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

### Native viewport updates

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
On a settled board, disposal restores exact bounds directly. It skips
measuring the frame reserve that the hidden surface is about to discard.
Layout reads its palette with the first nonzero viewport measurement and
tracks subsequent theme changes.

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

## Geometry reuse during gestures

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

## Airwire and fill updates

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

### Fill preview worker

Layout pointer geometry stays on the renderer thread while
`components/layout/pcb-fill.worker.ts` computes fills and display paths.
[Fill rules](../../lib/pcb/fill/rules.ts) prepare native constraints and operands.
[Fill planning](../../lib/pcb/fill/solve.ts) orders obstacles, checks the work budget,
applies island policy through connectivity and prepares the complete board result.
[Polygon geometry](../../lib/pcb/polygons.ts) clips individual zones and decodes saved
copper without invoking connectivity or planning another fill.

`pcb-fill-worker-protocol.ts`,
`pcb-fill-worker-client.ts` and `usePCBFillWorker.ts` define the renderer-only
messages, bounded client and retained view lifecycle. The preview client retains one gesture basis, one in-flight request
and the latest pending candidate. Its basis also carries only the relevant native
board/net-class settings and custom clearance text, extracted by
`lib/pcb/clearance-sources.ts`. Rule changes revoke the worker generation.
The shared fill engine uses these same accepted rules for Core commits and
immediate preview masks, without passing unrelated project files or host access to the Worker.

The first submission uses a single idle callback with a 32 ms timeout so new
pointer poses can replace it before the board is cloned. Later submissions may
send tracks alone when every other field is identical to the owned fill-free
basis. The Worker returns display paths and IDs of zones with contours. The
client pairs each reply with its submitted candidate and rejects mismatched generations or request IDs.

The latest completed result can advance the displayed copper while a newer pose is pending. Returning to the exact same immutable track pose before completion reuses that response only within the gesture generation.

### Temporary masks and final placement

While a result is pending, the conservative masks in `components/layout/pcb-fill-preview.ts` adapt the latest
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
in one undo edit. Failure preserves the accepted board.

See [zone fills](zones.md) for geometry limits and preserved rules.

## Layout preview and geometry workers

Layout's GUI preview and `layout.drag` both prepare geometry through
`lib/pcb/routing/interactive-drag.ts`, including connected footprint leads, track chains
and picked corners. GUI footprint drag selects free placement in that engine.
GUI Move and drag selections containing a footprint use the Core board transaction
that retains saved contours. The `layout.drag` command uses checked placement.
Constrained placement requires explicit consent and reports the accepted
displacement. See [footprint drag](drag.md#connected-footprint-drag) and [track drag](drag.md#connected-track-drag) for geometry and placement rules.

### Saved copper and display workers

Opening a project loads Layout and reserves `components/layout/pcb-display.worker.ts`.
The validated board can prepare saved fills while Schematic mounts. A switch
joins the job for that exact board. Layout builds its retained drawing after
the reply and waits for real pane dimensions for Fit and GPU presentation.
Workbench prepares the initial clean copper edit in idle slices. Each
slice checks the idle deadline and elapsed time between steps, yielding
after 6 ms or when at most 1 ms remains. A 500 ms timeout allows one
step on busy frames. Actual edits still use the interactive task queue.
It skips display analysis when board zones alone exceed the 60,000-vertex display
analysis limit and the board cannot support airwire preview. Layout still
draws the saved native paths and reports connectivity limitations.
With unavailable airwires and no footprint zones it sends only board zones
to a single-use Worker. When the [compiled module](../architecture/host.md#renderer-and-webassembly)
is ready, both request types can use it for contour reconstruction and
triangulation. A zones-only request computes no connectivity. Only a full
board can become a reusable basis for later footprint placement.
Each saved set of board or footprint contours crosses the boundary in a fresh
transferable Float64 buffer. The shared fill codec records each ring's vertex
count (negative for an island) followed by local x,y pairs. Missing and empty
fills stay distinct. The Worker owns the decoded point lists and counts them
against the aggregate vertex limit and, for full boards, the board node limit.
It prepares connectivity, display polygons and triangles from the accepted
board. These read-only results survive a suspended mount under the exact
immutable board key. The first drawing upload consumes the transferred buffers.
Each editor can retain up to 8 MiB and 256 recent zone meshes for Undo. Their
keys reference neither the board nor the original polygons. A masked or changed
fill pass leaves unchanged layers on the GPU.
An active Workbench can keep that display Worker and its initial owned board.
During scheduled footprint placement, `components/layout/pcb-display-input.ts` compares
all other board fields with this basis. Only exact matches permit sending
the new ordered footprint and track arrays with markers for unchanged slots.
The Worker reconstructs an owned pose to prepare airwires concurrently with
native serialization. At most one request runs on the channel. A settled
preview can start this work before placement. Only that exact immutable board
can use the result. A click can reuse completed work without posting again.
The transaction never waits for the result. A missing, busy or incompatible
display uses local analysis. Failure, cancellation of a display request,
project deactivation and disposal release the Worker.
