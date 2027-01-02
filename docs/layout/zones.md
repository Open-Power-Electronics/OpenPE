# Saved zone fills

[Documentation](../README.md) · [Layout](README.md)

See [zone records](../projects/records.md#zones-and-rule-areas) for preservation, [routing](routing.md) for interactive edits and [Layout DRC](../rules/drc.md) for report coverage.

- [Zone outline and first fill](#zone-outline-and-first-fill)
- [Teardrops](#teardrops)
- [Fillet corners](#fillet-corners)
- [Native geometry and clearance](#native-geometry-and-clearance)
- [Clipping and ring reconstruction](#clipping-and-ring-reconstruction)
- [Parallel calculation and island removal](#parallel-calculation-and-island-removal)
- [Manual and automatic refill](#manual-and-automatic-refill)
- [Commit and validation limits](#commit-and-validation-limits)

## Zone outline and first fill

[Draw a closed region](placement.md#drawing-a-closed-region) on a copper layer, assign a net and use [Fill zone](#manual-and-automatic-refill). The [Properties tabs](controls.md#object-properties) group bounds, clearance, minimum width, thermals, priority and islands.

Enabling unfilled copper zones is explicit and undoable. Already-filled enabled
zones refresh automatically on copper geometry, board boundary and effective
zone-rule edits, including footprint-owned zones. [GUI footprint Move and drag](drag.md#connected-footprint-drag)
retain saved contours except when [teardrops](#editing-generated-copper) need a checked edit.
Edits that refresh fills validate and commit the
geometry and contours in one Core revision and undo transaction. Eligible
interactive motion uses worker-prepared fills and temporary conservative masks.
Core calculates accepted contours independently at placement. For internally owned snapshots,
track and teardrop changes recalculate affected copper layers and retain other-layer
contours and rules, including when an intermediate candidate cleared its fills.
Unrelated captions, models, locks, viewing, opening and saving retain native fills;
Source applies the entered native contours without automatic refill.
Incremental refresh reuses contours only for exactly matching pour inputs.
After a successful refresh the cache records the participating zones and
the saved contours for each target. A newly targeted zone without cached
contours requires a refill.

An owned full-layer refresh can also reuse individual zone clips from the
last calculation for the same net list and Layout kernel. Before clipping,
it evaluates the rules and work limits and compares every ordered region,
hole, priority shape, gap, obstacle coordinate and minimum thickness. A
matching clip supplies only the polygons before island removal. Connectivity
and island selection still use the current board. Only clips with at least
512 output vertices qualify, up to 120,000 input and output vertices combined
per net list. Mutable inputs, partial layer refreshes, explicit fills,
saved teardrops and conditionally flashed vias bypass this cache.

An immutable native file set can reuse its extracted project and custom
rule texts. Replacing the set recomputes both, and each reader gets its own copy.
Each owned net list can retain one successful rule compilation for the
same zone list, footprint list and native rule texts. Reusing an accepted
refresh also requires the same previous board and rules. Both caches check
object identity without keeping earlier board inputs alive through a batch.
Each recalculated pour retains every scanline across its vertical span.
Even an obstacle to the far left or right can introduce heights that affect
integer-edge rounding. A solve can reuse offsets of the same private pad,
drill or higher-priority copper at the exact same clearance.
An offset entirely above or below the pour, including clearance, arc and
rounding margins, can be skipped. A thermal probe shares its offsets with
its final clip. Reuse across lower pours stays within one solve, up to
100,000 vertices counting at least 16 per entry. Worker selection and clip
comparison still use the original inputs and gaps.

## Teardrops

Choose **Teardrops** in the Layout toolbar or the canvas menu for a track,
via or teardrop. The [tool sheet](../design/controls.md#tool-sheets) opens at
the upper left of the drawing. Press Escape, click Close or select the tool
again to cancel.

1. **Net** starts at **All nets** each time the tool opens. Choose a net in
   the dropdown or click a track, pad, via or copper zone to target its entire
   net. The cursor changes from an arrow to a hand over net copper. Choose
   from the candidates if multiple nets tie. Clicking a name in **Nets**
   also updates the dropdown and drawing highlight. Hover over a shortened
   name to see it in full. Click empty canvas to return to **All nets**.
   Closing the tool restores the previous highlight. Both scopes include
   hidden objects and layers.
   If the scope has active settings or saved teardrops, use **Action** to
   **Replace** the set or **Remove** it and disable its active settings.
   Unlock any locked teardrops in scope first.
2. Under **Type**, choose **Pads + vias**, **Pads**, **Vias**, **Width changes** or **All types**.
   Pads include through-hole and SMD pads. **Width changes** targets joints
   between tracks of different widths. **All types** includes all three
   connection types within the current scope.
   Set **Max length** and choose **Curved** or **Straight** under **Shape**.
   Both menus use text labels and fit their longest option. These settings
   share one horizontally scrollable row on narrow canvases. The sheet uses the
   saved parameters when all enabled pads and vias in scope share one complete
   set. Otherwise it uses the [defaults](API.md#teardrop-operation).
   If calculation fails with saved parameters, choose **Use defaults** to reset them.
3. Click **+** to add teardrops, or choose **Replace** or **Remove** for an
   existing set. The tool checks the proposed copper and updates affected
   saved pours in one undo step. If some connections
   are blocked, check the box to skip them and choose **+** or **Replace**
   again. Changing the net or another input clears this confirmation. If no connection can be
   placed, the board stays unchanged. An imported set can differ from a
   new set. An identical replacement preserves file order and undo history.
   Cancellation, a stale revision, a failed calculation or an active Source
   draft prevents application. Run [DRC](../rules/drc.md) before export.

### Which connections qualify

A straight track end must meet a unique land of its own net on its own copper
layer. Supported lands include circular, rectangular, rounded rectangular and
oval pads, and round vias with copper on that layer. Generation skips locked
contacts, custom outlines, chamfers, trapezoids and non-plated holes. A track
transition needs exactly two unequal widths at one same-net, same-layer point
outside a land. The angle between the two outgoing segments must be at least
90 degrees, so the thinner segment leaves the wider end cap. The command
does not reroute tracks or create pads, vias or nets.

Length defaults to 50% of the land size with a 1 mm cap. Width defaults to
90% with a 2 mm cap. Size means the circular diameter, the smaller pad
dimension or the wider track width. Tracks below 0.05 mm or at least 90%
of the size are skipped by default. The [API](API.md#teardrop-operation)
accepts a custom upper threshold.
The available straight run limits length. An unbranched collinear continuation
of equal width can extend it. Facing contacts share the exposed interval.
If enabled, a continuous saved same-net pour across the track width can cover
the connection. A gap in a thermal relief interrupts coverage.

The outline starts inside the rotated land. Two shoulders narrow to the exact
track width. Curved sides use eight straight chords per side. The [fill
solver](#native-geometry-and-clearance) clips the proposed regions against the
boundary, keepouts, foreign copper and clearance rules. A usable contour
must remain one connected region without holes and reach both the land and
the track. Some copper must widen the track outside the land. A keepout
that leaves only the original track width counts as a blocked connection.
Independently ordered spatial queries include the clearance and
thermal envelopes. The existing clipping and board limits still apply.
If a large job exceeds its limit, try a single net.

### Editing generated copper

The [native file](../projects/electrical.md) holds pad and via settings and
ordinary KiCad teardrop zone attributes with saved copper. A normal refill
preserves the teardrop contours. They connect same-net copper and constrain
foreign pours. **Fill zone**, polygon editing and fillets do not regenerate
teardrops. Use **Teardrops** to change their parameters or remove them.

For editable boards, OpenPE can update a verified set of pad and via flares
when a track or terminal changes. It matches complete settings, connection
identities, outlines and saved contours. If the matching contact disappears,
its flare disappears with it. Losing the last flare disables that owner's
settings. Run **Teardrops** again to include new contacts. A blocked surviving connection
rejects the edit. For a track-only edit the solver includes the old and new
positions and the connected neighbourhood of foreign proposals that can
clip each other. Other changes use the complete affected set.

Native teardrops without a verified match and track transitions without
per-owner settings remain fixed. Replace them with a verified pad and via set
or remove them before changing the underlying routing. Other [imported
routing restrictions](objects.md#imported-routing) still apply. The
calculation covers these shapes and constraints only. It does not duplicate
KiCad's generator or establish manufacturing readiness.

## Fillet corners

Select one unlocked board zone, rule area or polygon graphic and choose **Fillet corners**. Enter a positive radius up to 1,000 mm in the quantity field. The dialog previews all corners in isolation. Apply commits the exact valid preview in one whole-project undo edit. Cancel leaves the region unchanged. A stale revision blocks Apply, invalid input stays editable and IME composition cannot apply or discard it.

The outer ring must be simple and convex with no collinear corners. Cutouts stay unchanged and strictly inside the rounded ring. Overlapping fillets, precision collapse, more than 10,000 resulting vertices or more than two million geometry operations reject the edit.

Preview and `layout.region.fillet` share `lib/pcb/region-fillet.ts`. Native straight polygon edges approximate circular fillets within 0.01 mm, including six-decimal coordinate rounding. Object IDs, layers, rules and unrelated records survive. Core refreshes previously filled enabled zones in the same transaction. Fill failure rejects the complete edit.

## Native geometry and clearance

For connection-dependent through vias, refill shares the [DRC layer
calculation](../rules/drc.md) for retained annuli. It preserves declared
zone connections and clears the bare drill on unflashed layers, including
for the same net. Unresolved contacts reject the refill. These checks do
not enable general editing of pruned layers.

Refill accepts compound native pads with outline clearance. The physical
union of the transformed anchor, filled areas and strokes determines foreign
clearance, thermal gaps and courtyard tests. Island detection uses the separate
land pieces after drill removal. Mask-only shapes do not contribute copper.
The installed Rust kernel accelerates the physical union and dense zone
clipping. Convex-hull clearance still requires KiCad.

Board-level copper knockout labels cut the glyph strokes on their own layer
without a foreign-net gap. The native text stays editable in Source.
The lettering uses bounded stroke-font metrics for single-line regular
square text, bottom-left or mirrored bottom-right, with stroke width up to
one fifth of the height. Named fonts, footprint knockouts, text boxes and
unsupported metrics reject refill. Glyph placement approximates KiCad 10.

Unassigned plain through vias are foreign obstacles. A solid polygon net-tie
bridge may join the nets of its contacting pads only when it intersects at
least two pad lands on that layer and every contact belongs to one declared
group. Other nets still clear the bridge.

A non-plated hole has no copper land. Refill and moving masks apply the
board hole clearance and the local pad or inherited footprint limit to the
actual transformed drill. Milled slots also respect the board edge minimum.
The largest applicable limit wins. The zone's foreign copper clearance and
net class do not inflate these holes. The solver builds one envelope per
mechanical hole and uses it on every copper layer.

Native fillets use tangent arcs limited to half the adjoining edge lengths.
Before rounding, joined same-net outlines share the outside boundary. Each
zone remains limited to its own extent, including external fillets unless
the project explicitly disables `zones_allow_external_fillets`. The higher
priority owner's original outline reserves the intersection.
Chamfer smoothing remains unsupported.

For different nets at equal priority the larger native UUID wins. Split
layers use the original zone UUID for this comparison when their exact
derived identities match. A higher explicit priority on the same net reserves
the entire outline, including the relief gaps.

Thermal spokes use the pad frame, the explicit angle or a default of 45 degrees
for circular pads and 90 degrees otherwise. The shorter pad dimension caps the
width. A spoke narrower than the zone minimum is omitted. After clearing all
relief gaps, a preliminary width check finds the copper that can receive a
spoke. A spoke must reach this copper or another spoke that reaches back.
A spatial index narrows endpoint tests. The installed Rust kernel queries
integer rings with at least 128 vertices within its input limit. Final clipping
still applies obstacles, bores and width pruning. A validated spoke clipped
by a foreign obstacle can remain inside the relief. The island check then
uses its actual contact with the pad.

The refill rule reader additionally accepts literal `A.NetName` equality
and explicit copper layers, including repeated layer clauses. An Edge.Cuts
layer selector does not match copper. Annular-width minima and edge minima
restricted to front and back legend do not constrain zone copper. These
refill rules do not extend the DRC checker or unlock native geometry edits.

## Clipping and ring reconstruction

The [Layout kernel](../architecture/repository.md#rust-and-webassembly)
filters offset obstacles by vertical extent, prunes narrow
cores and joins holes with doubled bridges at native six-decimal precision.
The adapter reads projected X coordinates from the active edges when it
reconstructs saved copper, combines physical pads, subtracts obstacles,
computes dense clearance offsets, applies both minimum-width offsets or
intersects the result with the permitted region. Only an inverted row
needs a copy in the WebAssembly buffer. Rust
enumerates crossings in stable adjacent-exchange order. The first pass
carries the greatest X seen so far. An ordered result needs no permutation
buffer. If the output decreases, Rust rebuilds the order from the recorded
pairs and starts the second pass at the first decrease. Only edges that
moved left in the previous pass can cross another predecessor. This takes
at most one comparison per edge plus one per crossing, with limits of
1,000,000 edges and 500,000 pairs per row.

The private adapter in [lib/pcb/clipper.ts](../../lib/pcb/clipper.ts) uses the pinned
`clipper-lib` 6.4.2 engine for intersection coordinates, winding, ties and
polygon construction. It never changes a shared prototype. Ordered rows skip
the crossing search with or without WebAssembly. Without the module, the first
inversion hands the entire row to Clipper. Exceeding Rust's scratch budget
also gives Clipper the entire row with no partial pairs. Closed 2D rows reuse
the rounded top coordinates when all ending edges continue on non-horizontal
segments and their top X
coordinates strictly increase in active-edge order. Such edges cannot
cross one another or share a top vertex. Maxima, coincident or reordered
ends, horizontal changes and strict simplicity keep the full top pass.

Both sweeps emit adjacent exchanges. If they already follow Clipper's
bottom-first order, replay on a second edge list is unnecessary. For up to
32 crossings the adapter can reorder consecutive events on four distinct
edges without changing ties. A shared edge that needs reordering or a larger
unsorted list uses Clipper's full sort and replay. Each 2D clip can reuse
the first 256 event objects across rows.

For a closed 2D pour difference with at least 48 mask paths and strict
simplicity off, the adapter groups X ranges separated by at most eight
integer grid units. It keeps the subject's entire span and all masks linked
to it through overlapping or adjoining ranges. Clipper still normalizes
every path. If at least one eighth of the minima lie in distant groups and
some minima remain, the sweep can omit the distant edges. Those groups
cannot change winding inside the retained span. The sweep still visits
their normalized heights, including repeated rows after horizontal minima.
If Clipper finds a nonadjacent intersection pair during replay, omitted
events could change its choice of exchange. The adapter then repeats that
clip once with all edges. A clipping failure still rejects the fill.

An offset uses the private sweep if any input polygon has a hole or at
least 512 outer vertices. Clipper still constructs the rounded offsets.
For these offsets and grouped pour differences the adapter inserts local
minima from low to high. With WebAssembly it uses the same ordering for
the other operations above and
[Assembly surfaces](../assembly/README.md#board-meshes-and-preview-limits).
Both input sets share a single linked list, keeping original insertion
order on ties. Clipper prepends each new minimum, including ties. At 128
minima or more, or when merging heights from distant groups, the initial
scanlines also enter from low to high.
Inward offsets preserve Clipper's ten-unit exterior frame and negative
winding rule. Only the frame's children become copper. A failed pour clip
rejects the calculation with or without the module. A successful clip may
remove all remaining copper. Recheck this adapter when changing the clipping
library.

When reading saved copper, Clipper splits doubled bridges to recover the
holes. Assembly clipping and [Gerber export](../projects/export.md#manufacturing-export)
use the same parent-ring index on their respective integer grids.
A saved contour set that collapses entirely on the integer grid is empty.
If clipping fails after accepting any path, the read fails and publishes
no geometry. During one split the outer ring stays fixed. At the first
point test the adapter copies just that ring into a reusable array. For
128 through 400,000 vertices, the adapter indexes consecutive groups of 32
edges. The installed Rust module validates the coordinates and clears the
entire index on failure. Without the module, TypeScript uses the same ray
test and preserves the order of the floating-point products. Each group
includes its incoming edge. A horizontal ray skips groups beyond
its reach. Clipper retains the distinction between an interior, exterior and
boundary point, selects further vertices on ties and owns the final contour
order. The probe expires at the end of the split. Shorter or larger rings
use Clipper directly. The board-wide limit on
saved input vertices still applies before decoding each zone.

## Parallel calculation and island removal

On hosts with nested Workers and at least four logical processors, a checked
whole-board fill or multilayer refresh with saved teardrops can clip the
last pour on different layers concurrently.
Two large priority offsets qualify when each has at least 1,024 vertices
and they have at least 4,096 together. Two dense layers also qualify when
each has at least 16,384 input vertices including a priority offset of at
least 512 vertices. Four or more final pours with at least 16,384 input
vertices each and 100,000 together can also share the work when their priority
offsets are small. The planner assigns the largest inputs first to the group
with fewer vertices. It keeps the larger group on the transaction worker.

The planner defers at most 200,000 vertices in total, with at most 100,000 per
pour and per transfer to the single child. All rule evaluation, obstacle
ordering, thermal probes and work limits remain common to the serial path.
The parent restores each result in priority order before applying the shared
island policy. Single-zone fills, other partial layer refreshes and previews
stay serial. A failed or incomplete batch rejects the fill and keeps the
previous copper.

Bounded Clipper geometry clips closed
edges/cutouts, subtracts foreign copper and drill exclusions, resolves priority
and creates solid/thermal contacts. Thermal spokes stop at the drill.
Same-net solid pads and vias retain the zone over the bore. For a rule area,
[General](controls.md#object-properties) → **Pour clearance (mm)** extends its
copper-pour exclusion on the same layer by 0–1,000 mm.
At 0 mm the exclusion follows the rule area outline. The setting applies when
**Keep out copper pours** is enabled and is independent of zone-to-copper
spacing and the other rule-area flags. Changing it refreshes existing enabled
fills as part of the same undo edit, and temporary masks use the same margin.
Tracks, circular pads, vias and mechanical holes use tangent facets in
equal octants. A nominal 0.005 mm arc tolerance selects 8 to 128 sides per
circle. A two-grid-unit margin covers coordinate rounding. Larger radii
remain enclosed at the subdivision cap. This approximation does not follow
arbitrary project arc tolerances. The installed Rust obstacle filter validates
the whole input before stopping each vertical bounds scan as soon as the
ring reaches or crosses the band. It keeps lateral scanlines. The minimum
width pass uses full bounds, chamfered erosion and rounded expansion
clipped to the available region. It removes short remnants before expansion. For
zones with an island rule, a bounded same-net copper
partition finds pieces connected to pads through tracks, plated pads, vias and
other pours. When a zone has a connected piece, Always drops its disconnected
pieces, Never keeps them with native island markers, and Below area limit keeps
and marks islands at or above the threshold. Island area excludes holes. An
omitted island rule defaults to Always, and the default area threshold is 10 mm².
A wholly disconnected zone retains its pieces. Refill uses bounded contours.
Invalid, open or excessive geometry fails.

## Manual and automatic refill

Right-click blank space in idle Layout to access **Fill all zones** when at least one copper pour is enabled. The keyboard context menu offers it with an empty selection. It fills every enabled pour across layers in one undo edit, including enabled pours without saved contours. There is no standalone fill toolbar button or settings strip.

The [Properties action](../components/properties.md#delete-and-resource-controls) enables and fills the selected zone as one transaction. It is disabled during calculation and normal edit barriers. The zone header omits a Filled checkbox. Assign a net to each enabled zone and supply a valid closed board before filling.

Fill defaults to 0.25 mm or the smaller declared board minimum when it is
at least 0.0001 mm. An explicit command minimum overrides that default.
Each enabled zone retains the larger existing value. Automatic refresh
preserves positive zone values and uses the same default for native zero.
Board and pair rules still apply. With project settings the board edge uses
its own clearance. For a declared zero edge clearance a 0.002 mm inset covers
the 0.001 mm curve tolerance and grid rounding. Without project settings
the zone minimum also applies to the board edge.

Selected-zone fill respects the complete board's priorities, obstacles and enabled zones. It solves previously filled same-layer neighbours with the selected zone so new copper cannot intrude into their accepted clearances. Enabling a target or changing effective zone rules refreshes previously filled affected pours in the same transaction. Unfilled peers remain unfilled.

Adding, removing, assigning or reshaping fill-disabled zone outlines preserves existing pours, including overlaps and embedded zones. Rule areas remain obstacles regardless of their fill flag. Failed calculation leaves all design data unchanged and the edit remains retryable.

## Commit and validation limits

The `layout.fill` command accepts an optional ordinary board zone ID. Omitting it explicitly fills all enabled pours and retains saved teardrops. Valid command minima remain 0.0001–1,000 mm. Viewing and Properties disclosure never calculate fills.

Manual fill, automatic Core refresh and renderer Worker previews share native board copper/edge/hole minima and the supported clearance sources in [Design rules](../rules/drc.md). A pad inherits copper clearance and connection mode from its footprint unless it has an explicit override. A positive local clearance takes precedence over the supported conditional and net-class values, with board and requested zone minima as floors. A pad's explicit zero skips the footprint override and falls through to the rules.

Pad thermal gap and spoke width can override the zone's values. Rule-text, net-name and relevant courtyard-reference changes invalidate prepared fills.

The bounded fill rejects unsupported rule sources and courtyard predicates evaluated on Zone operands before publication. Courtyard predicates on pad, track and via operands use their current geometry. Check-only source overrides and disabled checks leave native fill constraints intact.

`filledPolygons` allows up to 400,000 saved vertices across a native board.
An absent field means unfilled; an empty list records a completed empty fill.
Native contours retain holes through doubled bridges. Viewing and saving retain
the current contours. Refill estimates work across affected layers up to
1,500,000 units. Copper/rule edits replace stale contours with refreshed fills
in the same transaction.
Dense refreshed contours can exceed the separate airwire-analysis operation limit;
Layout retains their copper and reports unavailable connectivity without clearing fills.
