# Layout

[Documentation](../README.md)

Layout and Assembly share the native PCB linked to the schematic tree. Opening a
view does not create board data or dirty the project. New projects include an empty PCB. The first
solid adds the [Assembly file](../projects/assembly.md). Layout displays
two to 32 ordered copper layers in [supported boards](../projects/electrical.md#electrical-file-compatibility). Manual stack
creation offers two or four layers. Bounded manual editing covers embedded
footprints, straight tracks, through vias, [teardrops](zones.md#teardrops), polygon zones and saved fills.
Loaded supported artwork, holes,
pads, keepouts, dimensions and model transforms survive round trips. There is no
general importer, autorouter or full KiCad manufacturing-rule implementation.
Use the explicit [DRC report](../rules/README.md); structural acceptance, airwires,
routing checks and export do not establish manufacturing readiness.

## Edit a board

| Task | Guide |
| --- | --- |
| Start from a schematic | [Synchronization and locks](sync.md) · [Board objects and imported geometry](objects.md) |
| Set up the editor | [Navigation](#layout-tools-and-navigation) · [Controls and camera](controls.md) · [Layers, airwires and tag connections](display.md) |
| Place parts or change the outline | [Manual tools and Properties](placement.md) · [Draw a region](placement.md#drawing-a-closed-region) · [Grid and suggestions](placement.md#grid-and-placement) · [Custom component drawings](../components/publishing.md) |
| Route copper | [Walk Around and track corners](routing.md) · [Connected footprint and track drag](drag.md) · [Teardrops](zones.md#teardrops) · [Saved zone fills](zones.md) |
| Inspect results | [Measurement, annotations and PNG export](measurement.md) · [Assembly](../assembly/README.md) · [Layout DRC](../rules/drc.md) |
| Integrate and verify | [Layout API](API.md) · [Rendering and workers](rendering.md) · [Examples and verification](verification.md) |

For board analysis, see [DRC](../rules/drc.md), [Layout Parasitics](../plugins/layout-parasitics.md), [Power Integrity](../plugins/power-integrity.md), [Layout Thermal](../plugins/layout-thermal.md) and [EMC Analysis](../plugins/emc-analysis.md).

## Layout tools and navigation

Layout prepares its [initial drawing](rendering.md#saved-copper-and-display-workers)
during project opening and retains selection, camera and tool preferences. Hidden
presentation defers rebuilding until reveal, while Core/query/synchronization
state stays current. Leaving cancels gestures; modal input suspension retains
them. Display/navigation state stays outside native content, undo and dirty state.

Opening a board with [native routing geometry](objects.md) leaves the drawing
clear. Choosing **Route tracks** or **Place through via** on a board with
imported arcs or tuning patterns explains how to edit the copper in Source.
Layout operation, synchronization and saved-copper errors appear in
the lower-right corner of the canvas. **Dismiss message** closes the notice
without changing the board, clearing drafts or lifting an editing restriction.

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
of monitor calibration. Resize retains scale. Home and the canvas-menu Fit board
action use closed Edge.Cuts. Space [frames highlights](../design/panels.md#fitting-highlights)
when present and otherwise fits the board. Ctrl/Cmd+Home fits visible objects.
These camera bindings remain available during
thermal probing. Middle/right drag pans; a stationary right click opens canvas actions without changing design geometry.
The drawing reports absolute mm in its status bar and distance through a scale bar.
**Settings → Workspace → Layout → Show scale bar** defaults on. Turning it
off hides the lower-left scale and leaves coordinates, zoom and measurement intact.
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

## Shared Layout capabilities

`core/layout-commands.ts` registers board reads/route previews and typed move,
drag, rotate, flip, delete, duplicate, route, via, zone, teardrop, fill, net and property
commands. `layout.get` returns canonical board content/counts; `workbench.state`
adds bounded presentation. Human/Agent operations share Core geometry, validation
and one undo transaction. Runtime discovery defines exact IDs/schemas;
[API](API.md#layout-capabilities) is the reference. Camera/filters/gestures are
not generic automation commands. Native writes still require grants/pickers.
