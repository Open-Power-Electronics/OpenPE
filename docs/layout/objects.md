# Board objects and imported geometry

[Documentation](../README.md) · [Layout](README.md)

See [electrical file compatibility](../projects/electrical.md) for native preservation and [board synchronization](sync.md) for schematic-driven updates.

[Pads and net ties](#pads-and-net-ties) · [Artwork and text](#artwork-and-text) · [Imported routing](#imported-routing)

Agent object Properties expose the same pad preparation, exact track endpoints,
via edits, footprint flips/model transforms, board drawing records and boundary
resize functions as the GUI. Official footprint placement shares the chooser's
bounded parser and one assignment/board undo transaction. [API](API.md#layout-object-properties)
documents the direct commands and generated property schemas; these do not add
collision checks to numerical Properties beyond their documented Core validation.
The pad Properties **Rule** tab accepts other PCB pads and components as
placement targets. [Pad placement rules](../rules/drc.md#pad-placement-rules)
owns their Agent and DRC semantics.

## Pads and net ties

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
[DRC rules](../rules/drc.md) and
[manufacturing export](../projects/export.md#manufacturing-export) define supported checks
and plotting limits.

Native net-tie groups preserve the listed electrical pad numbers and copper.
Edit these groups in native Source. [DRC](../rules/drc.md) uses the
declared pad groups and their physical copper on each layer.

## Artwork and text

Layout paints matching cached outlines on board text using the saved geometry.
Footprint labels use ordinary text presentation and keep their native font cache
for Save. Named-font fabrication output stays in KiCad. PCB checks that rely
on stroke geometry report unsupported text instead of drawing replacement ink.
Layout displays board-level [PNG references](../projects/README.md) on their associated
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

## Imported routing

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
and retained plated barrel. The [manufacturing export](../projects/export.md#manufacturing-export)
uses the same native drill records for separate Excellon programs.
