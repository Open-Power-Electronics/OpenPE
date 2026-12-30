# Layers, airwires and tag connections

[Documentation](../README.md) · [Layout](README.md)

The [shared highlight controls](../design/panels.md#cross-mode-component-highlighting) coordinate views. See [tags and nets](../schematic/nets.md) for the underlying assignments.

[Layers, labels and selection](#layers-labels-and-selection) · [Airwires and copper display](#airwires-and-copper-display) · [Tag connections](#tag-connections) · [Thermal result presentation](#thermal-result-presentation)

## Layers, labels and selection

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

## Airwires and copper display

Airwires show gaps between physical groups of pads on a net. Connectivity
uses pad, track, via and saved-fill contacts, including hidden layers. Unfilled outlines supply no contacts. The **Filled zones** control
shows saved fills at 80% opacity independently of the outlines. Selected fills retain their
layer hues, holes and clearances. Changing visibility or highlights never refills a zone, rewrites
a net or marks the design dirty. Use [DRC](../rules/README.md) for rule checks.

The normal view, [tags](#tag-connections) and whole-net inspection share a
minimum spanning tree. Each step joins the closest remaining island by
squared pad-center distance. Equal distances keep the first pad pair found
and the original island order. For 512 through 2,000,000 cross-island pairs
and up to 15,000 pads, the available [Rust module](../architecture/host.md)
receives island sizes and ordered centers. It returns pairs of indices.
TypeScript owns pad identities and computes the tree outside that range or
before module installation. Both paths charge each cross-island pair once
against the caller's existing work limit. A limit failure produces no partial tree.

## Tag connections

**Visualization → Tags** lists project tag names with their color swatches.
A tag highlights all three drawing editors and matching references in [Source](../projects/source.md#component-highlights). Selecting a different
tag replaces the highlight. Selecting the active tag again clears it.
Tags and component jumps tint the visible package body beneath the contacts
and keep the reference legible. Layout fills closed shapes in the footprint's
fabrication drawing or, when that drawing is absent or hidden, its visible
silkscreen. Open strokes stay open. A footprint without visible body artwork
keeps its pads and reference. No bounding box is added. Net inspection uses
the original artwork colors for bodies with a visible pad on that net.

On a tagged connection, only the participating pads take the tag color.
A component jump or a tagged part without a connection emphasizes all
visible electrical pads on that part. Connections
require pads from at least two distinct tagged footprints on the same net.
The [airwire analysis](#airwires-and-copper-display) partitions those pads by
physical copper. Dashed lines connect separate islands using the tagged pad
centers. The normal airwire and net visibility controls apply.

Within each physical island, the search connects tagged footprints in a tree.
[Assembly Nets](../assembly/README.md#assembly-tag-inspection) uses the same search with each pad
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
[layer-colored edge](../design/panels.md#properties-visualization-and-selection)
continues around the pad shape on that layer. For a pad on several layers,
Layout prefers a visible layer where the path enters the pad, giving priority
to the emphasized layer. Assembly draws each land on its own layer. Via rings
and holes use their board dimensions. Layout and Assembly shade each
participating sheet once, even when several connections share it. Holes,
clearances and unvisited islands remain unshaded. Hiding fills in Layout
removes the sheet overlay and keeps the routed strokes. Viewing never edits copper.
The geometry does not measure current distribution, impedance or DRC routed length.

The [layer key](../design/panels.md#properties-visualization-and-selection) in Layout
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

## Thermal result presentation

[Layout Thermal](../plugins/layout-thermal.md) owns analysis and results in the
[shared Layout sidebar](../plugins/CONTROLS.md#analysis-dock). Layout consumes a generic
field/readout at actual PCB coordinates using its existing camera. Front/Back
share one complete-result scale; probes
pick real solved surface nodes and ignore holes/outside clicks. Escape/another
tool exits probing; camera navigation remains available. Pending Source and stale
origin/destination/visibility suppress the field. Temperature display never edits
the PCB.
