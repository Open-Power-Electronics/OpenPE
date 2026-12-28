# Placement and outline editing

[Documentation](../README.md) · [Layout](README.md)

See [Layout controls](controls.md) for tool settings and [object locks](sync.md#object-locking) for fixed geometry.

[Manual tools and Properties](#manual-tools-and-properties) · [Closed regions](#drawing-a-closed-region) · [Rectangular outline editing](#rectangular-outline-editing) · [Grid and placement](#grid-and-placement) · [Placement suggestions](#placement-suggestions)

## Manual tools and Properties

Use [Layout controls](controls.md#object-properties) to identify editable fields and [layers and selection](display.md#layers-labels-and-selection) to decide which objects can be picked. [Native Source](../projects/records.md) retains fabrication reference points. Fit includes visible reference points even when a footprint has no other artwork.

### Editing board Properties

An edit that needs new copper uses the same checked calculation as placement.
The submitted field stays disabled until completion. Enter, blur and Save
share one pending acceptance. Escape can cancel while the disabled field
is releasing focus and after focus reaches the document. A Save shortcut
from the field waits for success before saving. Rejection or cancellation keeps the input available for retry
without writing. Applying a corner fillet also waits for acceptance.

Layout chooser assignments preflight the complete replacement before committing
once. Unsupported choices leave both assignment and PCB unchanged. Existing
package identity, pose, side, matching pad identities/nets and unrelated copper
survive replacement; already-filled enabled zones refresh in that same undo edit.

[Pads](objects.md#pads-and-net-ties) belong to footprints. A through via is an independent board object. Circular pads retain equal dimensions and rounded corners retain compatible metadata. Omitted mask, paste and thermal overrides inherit their parent rules. See the [property command schemas](API.md#layout-object-properties) for setting or clearing overrides.

Track endpoint fields edit the selected segment and respect its lock. Footprint side changes use the same mirrored geometry as Flip. Graphic edits preserve UUIDs, pin and net associations, native corners, cutouts and unrelated records. Geometry and copper edits refresh previously filled enabled zones within the same Core transaction. Readouts, unchanged fields and viewing create no transaction.

Dimension styles expose fields applicable to their type. Editing an override updates the native override and stored caption while retaining affixes and unit settings. Native output preserves the metadata. The preview renders a subset of dimension decorations and leaves the stored caption unchanged when only formatting rules change.

### Placing a footprint

**Place footprint** opens the [library chooser](../components/chooser.md) with
2D/3D previews. Its confirmation starts placement; the edit commits only on canvas
after rechecking that the target exists and is unplaced. Cancelling a reopened
chooser retains the preview.
Library placement retains coordinates through six decimal places and supports
rectangular, circular, oval and rounded rectangular pads with an explicit
0–0.5 corner ratio. Pad positions, corner ratios and straight artwork remain
exact through native Save and reopening; unsupported geometry is rejected.
Placement creates native Reference and Value fields with stable IDs so the
captions are selectable immediately.

### Drawing a closed region

**Draw rectangle** and **Draw polygon** share a compact [tool sheet](../design/controls.md#tool-sheets) with Net and Layer selectors and a pinned × close action. Activation reveals the drawing layer. Layer starts at the selected display priority or the retained copper layer. Changing the layer reveals it and sets its priority. Net defaults to Unassigned. It is optional on copper and disabled on other layers. Both tools retain these presets.

1. For a rectangle, choose opposite corners. For a polygon, place at least three corners. Backspace removes the last one. Click the first corner, press Enter or double-click to close a polygon without duplicate vertices.
2. Same-layer endpoints attract within eight screen pixels. Shift bypasses attraction and Ctrl/Cmd bypasses grid snapping. The accepted region uses the preview layer and coordinates. Hidden-layer drafts cannot commit.
3. Completion selects the region and restores canvas focus. Edit width and other fields in [Properties](controls.md#object-properties). Closed interiors rank behind precise copper and strokes, respecting layer visibility, filters and cutouts.

| Layer | Native result | Initial width |
| --- | --- | --- |
| Copper | Zone with the chosen net and fill disabled | 0.2 mm minimum thickness |
| Other | Unfilled polygon | 0.05 mm line width |

Changing net or layer, an unrelated board revision or cancellation clears the whole preview without partial writes. Escape clears a draft before an idle Escape exits. A rejected edit retains the exact draft and focus for retry.

## Rectangular outline editing

Selected axis-aligned rectangular Edge.Cuts polygons and closed four-line frames
expose eight corner/edge resize handles and X/Y/Width/Height Properties. Resizing
retains native object UUIDs, ordering, widths and metadata, and moves only the
frame vertices. Fixed opposite edges retain exact coordinates; dragged axes use
the selected grid (Ctrl/Cmd bypasses it). Corners resize both axes and edge handles resize one. Motion within four screen pixels leaves the document unchanged. Crossing an opposite edge clamps to a positive size. Pointer preview does not
write. During motion the [fill preview](rendering.md#fill-preview-worker) updates copper. Release commits the exact checked bounds and refreshed enabled fills in one undo edit. Escape, pointer cancellation, layer/tool/board changes and deactivation
cancel without writes. Lost pointer capture also cancels the gesture. Source and Core revision gates still reject publication.
Nonrectangular/open/branched outlines retain ordinary graphic editing.

Selected board copper zones and rule areas use the same handles and numeric
bounds. Resize their polygon and hole vertices together within the new bounding
rectangle, preserving shape proportions on each axis, UUID, net, layer and rules.
Board edges, components and other copper keep their dimensions. The native vertex records remain available in [Source](../projects/source.md). Worker-prepared fills follow the resized area; temporary masks
clip the latest solved fill while newer geometry is pending. Placement validates
and fills the exact current area. Unfilled/disabled zones stay
unfilled. Embedded footprint zones retain
footprint ownership rather than acquiring independent box handles.

`tests/pcb/outline-resize.test.ts` covers geometry, metadata and Core undo;
`node scripts/ui/layout/outline-resize.mjs` checks actual LM2596 native
Source, both frame representations, zones, handles, numeric sizing and cancellation
in an isolated renderer.

## Grid and placement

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

## Placement suggestions

Enable [Layout shadow suggestions](../design/shell.md#workspace). Marquee-select eligible footprints outside the board. A complete plan shows translucent footprints on the board with dashed guides from their current positions. The footer displays **Tab to apply placement**. With canvas focus, Tab applies the plan. Escape dismisses it through normal selection handling. IME composition cannot apply it. Without an applicable plan, Tab keeps its normal focus behaviour.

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
