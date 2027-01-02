# Design exchange and manufacturing export

[Documentation](../README.md) · [Project files](README.md)

Choose the output for the consuming tool. For the original editable documents, use [Save or Save as](save.md#saving-a-native-project).

[Design exchange](#design-exchange) · [Manufacturing export](#manufacturing-export)

## Design exchange

- Schematic netlist exports the project hierarchy as KiCad intermediate XML
  (`-netlist.xml`, up to 32 MiB).
  It includes component and library pin metadata and uses the same geometric
  connectivity as PCB synchronization. Unconnected pins remain in component
  definitions. A schematic-only project can export a netlist. Ambiguous references or nets,
  alternate pin functions, jumper groups and pin maps fail before publication.
  [KiCad netlist documentation](https://docs.kicad.org/10.0/en/eeschema/eeschema.html#_intermediate_netlist_file)
- Board outline exports native `Edge.Cuts` centerlines, including footprint
  cutouts, as ASCII AutoCAD 2000 DXF in millimetres. It retains native X and
  negates native Y to align with Gerber and drill. Lines, circular arcs, circles,
  closed polylines and cubic `SPLINE` entities retain their geometry. Cubic
  splines retain the four native Bézier control points. Curved polygons and
  rounded rectangles use closed polylines with circular segments. The outline
  must enclose a positive area, with exact joins between endpoints. Copper,
  drill hits and other layer artwork are outside the outline file.
  [AutoCAD DXF header reference](https://help.autodesk.com/cloudhelp/2024/ENU/AutoCAD-DXF/files/GUID-A85E8E67-27CD-4C59-BE61-4DC9FADBE74A.htm)
  [AutoCAD DXF polyline reference](https://help.autodesk.com/cloudhelp/2024/ENU/AutoCAD-DXF/files/GUID-748FC305-F3F2-4F74-825A-61F04D757A50.htm)
  [AutoCAD DXF spline reference](https://help.autodesk.com/cloudhelp/2023/ENU/AutoCAD-DXF/files/GUID-E1F884F8-AA90-4864-A215-3182D47A9C74.htm)
- OpenSCAD exports Model CAD solids from a project with a PCB. Its millimetre
  text uses native PCB X/Y with Z = 0 at the PCB mid-plane. It retains poses,
  Boolean cutouts and recipes, per-body color overrides or material colors, and
  opacity. Spheres use their diameter and cones end at a zero-diameter tip.
  Circles are faceted with `$fn = 96`. Tapered cylinders retain both
  diameters. Supported fillets are the top circular rim of a cylinder and the
  pair of bottom Y-parallel box edges. Result finishes, other fillets and all chamfers reject
  export before writing. Source edits `.scad` files as ordinary text.

## Manufacturing export

`lib/export/manufacturing.ts` compiles the current complete native PCB backing,
including retained assembly flags and setup. It does not run a solver, refill
zones, perform DRC, change geometry or acquire a project destination.

- Gerber X2 uses metric 6.6 coordinates for the ordered copper stack, front/back
  mask, paste and silk, and Edge.Cuts. Lines, arcs, circular/oval/rectangular/
  rounded/chamfered pads, custom polygon pads and saved zone contours are plotted independently of
  view visibility. Circular segments in native polygons and rounded rectangles
  use circular interpolation. Arc direction follows the upward-Y output plane.
  Native cubic Bézier strokes use line segments with a 0.0005 mm chord error
  bound before Gerber coordinate rounding. Separate
  metric Excellon files contain plated and non-plated round through drills and
  straight slots. Slots use a G85 command between the two tool centreline
  endpoints with the slot width as the tool diameter. The coordinates retain
  native drill anchors and pad rotation, including offset drills. KiCad native
  pad anchors locate the hole, and the native drill offset locates the copper
  land relative to that anchor. Native slots use `(drill oval x y)`.
  OpenPE retains mechanical numbers on non-plated slots through Save and
  reopen. KiCad 10 clears those numbers when it reads a pad.
  [KiCad pad numbering](https://github.com/KiCad/kicad-source-mirror/blob/10.0/pcbnew/pad.cpp#L288-L299)
  [KiCad pad parser](https://github.com/KiCad/kicad-source-mirror/blob/10.0/pcbnew/pcb_io/kicad_sexpr/pcb_io_kicad_sexpr_parser.cpp#L6110-L6115)
- Blind and buried holes and microvias have separate plated Excellon programs
  per layer span, numbered from front copper as L1. Via copper uses its
  declared span, saved per-layer diameters and end-only setting.
  Backdrill and tertiary cuts use separate after-plating Excellon programs with
  native cutter diameters. The file name and header identify each entry and
  inclusive must-cut layer. Copper flashes retain the original lands.
  The fabricator determines machine depths and tolerances from the actual
  stackup. [KiCad Excellon layer attributes](https://github.com/KiCad/kicad-source-mirror/blob/10.0/pcbnew/exporters/gendrill_writer_base.cpp#L576-L641)
- Full Gerber requires a closed unambiguous board outline with exact endpoint joins and saved fills for
  enabled non-keepout zones on plotted layers. Keepouts and disabled fills
  contribute no plotted area. Saved fills on each layer are combined at the
  Gerber coordinate resolution. The [parent-ring index](../layout/zones.md#clipping-and-ring-reconstruction)
  works on this grid without changing the order of dark and clear regions.
  Clear regions preserve holes before pads and routed copper are plotted.
  Saved fills on `Edge.Cuts` appear in the separate
  `-edge-cuts-fill.gbr` technical drawing (`OtherDrawing,EdgeCutsFill`). The
  `.gko` profile contains the routed board and footprint outlines.
  Per-via tenting overrides the native board default for the selected side.
  Supported native plated padstacks use their individual layer lands and offsets.
  Mask and paste apertures derive from their matching outer lands. Drill
  programs keep the shared native drill anchors.
  Native compound pads plot their independent anchor and simple primitives as
  dark artwork, including strokes and ring openings. Their plotted mask and
  paste apertures require zero effective margin and supported aperture rules.
  [KiCad 10 custom-pad geometry](https://github.com/KiCad/kicad-source-mirror/blob/10.0/pcbnew/pad.cpp#L3062-L3100)
  Untented via openings use the board mask margin. Paired copper/mask
  tracks, arcs and board or footprint shapes plot on their matching side using
  the local `solder_mask_margin` or the board `pad_to_mask_clearance`.
  Track openings with zero resulting width are omitted. Contracted filled
  circles and rectangles retain their native plot geometry. Straight polygon
  contraction uses rounded offsets with a 0.0005 mm arc tolerance and a
  0.0001 mm clipping grid. Paired artwork with custom mask-expansion rules is
  outside this export subset. Pad, footprint and board mask/paste margins apply.
  [KiCad native shape plotting](https://github.com/KiCad/kicad-source-mirror/blob/10.0/pcbnew/plot_brditems_plotter.cpp#L844-L1055)
  [KiCad native track and via mask margins](https://github.com/KiCad/kicad-source-mirror/blob/10.0/pcbnew/pcb_track.cpp#L1398-L1433)
  Mask- and paste-only apertures plot their native pad geometry without expansion.
  Pad artwork joins its declared silkscreen layers. Solder-mask subtraction
  from native pad artwork uses KiCad plotting.
  Footprint-owned routed cutouts appear in the Edge.Cuts profile. The
  Excellon files carry pad and via drill operations.
  Straight-chamfered pads support uniform mask and paste margins. Positive
  margins use round polygon offsets with a 0.0005 mm arc tolerance and
  0.0001 mm clipping grid. Negative margins resize the pad dimensions and
  retain the chamfer ratio.
  Simple custom pads use outline clearance and the single outline defined in [Layout](../layout/README.md).
  Gerber uses the whole outline for
  copper and applies uniform mask or paste expansion or contraction using the
  same tolerance and grid. A relative paste margin uses the native anchor size.
- Reject unused-layer removal, nonzero minimum mask web, enabled via covering/
  plugging/capping/filling, asymmetric margins on chamfered or custom pads, margins on
  pads with both rounded and chamfered corners, elliptical pad apertures,
  dashed artwork, dimensions, font faces/knockout, formatted/unresolved text
  and characters outside the pinned U+0020–U+03FF stroke glyph subset on
  manufacturing layers. Unsupported output never silently omits geometry.
  Empty mask/paste apertures from negative margins are omitted.
- Excellon drill ZIP contains the same separate drill programs as full
  Gerber. It can be exported before completing the outline or
  filling copper zones. [KiCad drill documentation](https://docs.kicad.org/10.0/en/pcbnew/pcbnew.html#_drill_files)
- Stencil Gerber ZIP contains front paste (`.gtp`), back paste (`.gbp`) and
  the board profile (`.gko`), byte-identical to those files in the full Gerber
  archive. It requires a closed outline and supported paste and profile geometry.
  Copper fills and mask settings are independent of this output.
- BOM groups identical value/package/explicit LCSC-number records; CSV fields
  retain quotes, commas and line breaks. DNP and board-only footprints are
  excluded; BOM and position exclusions remain independent. No supplier part
  is guessed. BOM validates nonblank LCSC numbers on its included rows.
- Placement CSV uses native footprint origins, native X and negated native Y
  in millimetres, Top/Bottom and counterclockwise degrees. Gerber/drill share
  that origin and orientation; back-side parts receive no extra reflection.
  Standalone BOM and placement each validate the references of their own
  included rows.
  Package-specific centroid offsets and supplier rotation corrections are not
  inferred. Review placement against the supplier preview before ordering.
- JLCPCB ZIP includes Gerber/drill plus matching-format BOM/placement CSV and
  coordinate/coverage notes. The included footprints share one unique
  reference set across both CSVs. Output serves as a manufacturing handoff.

The [Gerber specification](https://www.ucamco.com/en/guest/downloads/gerber-format),
[JLCPCB BOM](https://jlcpcb.com/help/article/bill-of-materials-for-pcb-assembly)
and [placement requirements](https://jlcpcb.com/help/article/pick-place-file-for-pcb-assembly)
define the external syntax/column meanings. For manufacturing, `lib/export/zip.ts` emits deterministic
UTF-8, uncompressed ZIP entries with CRC-32, bounded to 128 leaf names and 96 MiB.
The shared ZIP writer counts encoded bytes before allocating the archive.
It writes each member directly into that buffer and checksums the final bytes
for both headers. The same writer preserves Latin-1 support files and binary
Assembly members.
Each Gerber layer caps saved fill processing at 250,000 input vertices and
output at 32 MiB. Manufacturing exports accept only leaf names and never
read imported ZIP contents. Browser downloads compile the same output as the desktop adapter.

Newstroke glyph data is derived from the pinned KiCad 10.0.0 source under
`resources/third-party-source/newstroke-10.0.0/`; `scripts/build-manufacturing-font.mjs`
verifies the source SHA-256 before generating `lib/pcb/stroke-font.json`.
The CC0 font notice is available through Third-party licenses.
