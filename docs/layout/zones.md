# Saved zone fills

[Documentation](../README.md) · [Layout](README.md)

See [zone records](../projects/records.md#zones-and-rule-areas) for preservation, [routing](routing.md) for interactive edits and [Layout DRC](../rules/drc.md) for report coverage.

- [Zone outline and first fill](#zone-outline-and-first-fill)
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
retain the saved contours. Edits that refresh fills validate and commit the
geometry and contours in one Core revision and undo transaction. Eligible
interactive motion uses worker-prepared fills and temporary conservative masks.
Core calculates accepted contours independently at placement. For internally owned snapshots,
track-only changes recalculate affected copper layers and retain other-layer
contours and rules, including when an intermediate candidate cleared its fills.
Unrelated captions, models, locks, viewing, opening and saving retain native fills;
Source applies the entered native contours without automatic refill.
Incremental refresh reuses contours only for exactly matching pour inputs.
Each owned net list can retain one successful rule compilation for the
same zone list, footprint list and native rule texts. Reusing an accepted
refresh also requires the same previous board and rules. Both caches check
object identity without keeping earlier board inputs alive through a batch.
Each recalculated pour retains the complete horizontal clipping sweep across
its vertical span. Even an obstacle to the far left or right can introduce
scanlines that affect integer-edge rounding. A solve can reuse offsets of the
same private pad or drill shape at the exact same clearance.

## Fillet corners

Select one unlocked board zone, rule area or polygon graphic and choose **Fillet corners**. Enter a positive radius up to 1,000 mm in the quantity field. The dialog previews all corners in isolation. Apply commits the exact valid preview in one whole-project undo edit. Cancel leaves the region unchanged. A stale revision blocks Apply, invalid input stays editable and IME composition cannot apply or discard it.

The outer ring must be simple and convex with no collinear corners. Cutouts stay unchanged and strictly inside the rounded ring. Overlapping fillets, precision collapse, more than 10,000 resulting vertices or more than two million geometry operations reject the edit.

Preview and `layout.region.fillet` share `lib/pcb/region-fillet.ts`. Native straight polygon edges approximate circular fillets within 0.01 mm, including six-decimal coordinate rounding. Object IDs, layers, rules and unrelated records survive. Core refreshes previously filled enabled zones in the same transaction. Fill failure rejects the complete edit.

## Native geometry and clearance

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
polygon construction. It never changes a shared prototype. A row exceeding
the scratch budget produces no pairs and runs through the original clipping
engine as a whole. Closed 2D rows reuse the rounded top coordinates when
all ending edges continue on non-horizontal segments and their top X
coordinates strictly increase in active-edge order. Such edges cannot
cross one another or share a top vertex. Maxima, coincident or reordered
ends, horizontal changes and strict simplicity keep the full top pass.

An offset uses the private sweep when the module is installed and any
input polygon has a hole or at least 512 outer vertices. Clipper still
constructs the rounded offsets. For those offsets, the other operations
above and [Assembly surfaces](../assembly/README.md#board-meshes-and-preview-limits),
the local minima of both input sets enter a single linked list from low to
high, in original insertion order on ties. Clipper prepends
each new minimum, including ties. At 128 minima or more, the initial
scanlines also enter from low to high. Later row insertions are unchanged.
Inward offsets preserve Clipper's ten-unit exterior frame and negative
winding rule. Only the frame's children become copper. A failed pour clip
rejects the calculation with or without the module. A successful clip may
remove all remaining copper. Recheck this adapter when changing the clipping
library.

When reading saved copper, Clipper splits doubled bridges to recover the
holes. The same index can resolve parent rings during Assembly clipping.
A saved contour set that collapses entirely on the integer grid is empty.
If clipping fails after accepting any path, the read fails and publishes
no geometry. During one split the outer ring stays fixed. At the first
point test the adapter copies just that ring into a reusable array. For
128 through 400,000 vertices, the installed Rust module validates the
coordinates as it indexes consecutive groups of 32 edges
on the integer clipping grid. A failure clears the entire index. Each group
includes its incoming edge. A horizontal ray skips groups beyond
its reach. Clipper retains the distinction between an interior, exterior and
boundary point, selects further vertices on ties and owns the final contour
order. The probe expires at the end of the split. Shorter or larger rings
and reads without the module use Clipper directly. The board-wide limit on
saved input vertices still applies before decoding each zone.

## Parallel calculation and island removal

On hosts with nested Workers and at least four logical processors, a checked
whole-board fill can clip the last pour on two different layers concurrently.
Two large priority offsets qualify when each has at least 1,024 vertices
and they have at least 4,096 together. Two dense layers also qualify when
each has at least 16,384 input vertices including a priority offset of at
least 512 vertices. Each job must fit within 100,000 input vertices. All rule evaluation,
obstacle ordering and work limits remain common to the serial path. The
transaction retains the larger job and restores both results in priority order
before applying the shared island policy. Targeted fills, partial layer refresh
and preview calculations stay serial. Failure of either job rejects the fill
and keeps the previous copper.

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

The `layout.fill` command accepts an optional board zone ID; omitting it explicitly fills all enabled zones. Valid command minima remain 0.0001–1,000 mm. Viewing and Properties disclosure never calculate fills.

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
