# Assembly and Model CAD

[Documentation](../README.md)

Open **Assembly** to inspect the PCB, component models and editable solids. [Tag inspection](#assembly-tag-inspection), [exploded views](#exploded-presentation) and [Render](rendering.md#render-settings-and-output) change the view. [Model CAD](cad.md) edits the matching [FreeCAD document](../projects/assembly.md) through the project’s undo history.

For a worked example, [rebuild an enclosure](../examples/emc-flyback.md#rebuild-in-assembly). See [Layout](../layout/README.md) for the shared board, [measurement](../layout/measurement.md#distance-measurement) and [PNG export](../layout/measurement.md#annotations-and-png-export).

| Task | Guide |
| --- | --- |
| Inspect the assembled board | [Toolbar and selection](controls.md) · [Board limits](#board-meshes-and-preview-limits) · [Tags](#assembly-tag-inspection) · [Exploded view](#exploded-presentation) |
| Resolve component models | [Alignment](#model-resolution-and-alignment) · [STEP access](../components/models.md) · [Assembly checks](../rules/README.md#assembly-checks) |
| Render a scene | [Render settings and output](rendering.md#render-settings-and-output) · [Scene preparation and lifetime](scene.md) |
| Create or edit geometry | [Model CAD and sketches](cad.md) · [Faces, edges and Boolean operations](solids.md) · [Machining and labels](machining.md) |
| Save and exchange | [FreeCAD files](../projects/assembly.md) · [Preparation and export](implementation.md) · [Design exchange](../projects/export.md) |
| Integrate and verify | [Assembly API](API.md) · [Assembly checks and tests](verification.md) |

## Board meshes and preview limits

The Assembly board worker uses the available [Layout sweep and ring index](../layout/zones.md)
to clip the substrate, drills, copper, mask and silkscreen. It includes every
path in the stage so Clipper retains its integer rounding and hole order.
The job owns its scratch storage and returns display data. Opening Assembly
leaves PCB zones, saved fill bytes and the edit history unchanged.

The [board mesh builder](../../components/assembly/model-board-tessellation.ts)
uses the same [planar triangulation](../architecture/rendering.md) as
Layout. It packs clipped straight contours directly into typed buffers.
Flat layers retain their material groups and switch to 32-bit indices when
a triangle references vertex 65,535 or higher. The unindexed laminate keeps
separate cap and wall groups, their winding, texture coordinates and normals.

The Assembly canvas budgets the vertices of each surface preparation stage and the
coordinates and instances of detailed component meshes. The board and available
components remain visible when a surface or detailed model exceeds the preview
budget. The Assembly Rule report identifies omitted detail. Settings → Workspace → Assembly → Preview limits
adjusts surface vertices, detailed model instances and mesh coordinates
independently. Each field accepts a whole number within its supported range
and applies and saves valid edits immediately. Invalid drafts show a range
message beside the field and the preview keeps the last accepted value.

Browser development connects CAD preview through the same-origin authenticated preview transport described in [API](../api/preview.md). The existing kernel prepares exact Boolean/extrusion geometry for EMC Flyback's base and cover as well as other supported CAD solids. Preview meshes remain presentation data; native project parameters and undo retain their existing ownership. Missing/changed bundled resources produce retryable errors rather than substitute geometry.

## Assembly tag inspection

The interactive Assembly view uses the [same static tag paths](../layout/display.md#tag-connections)
and single tag selection as Layout.

**Nets** shares Layout's search, board order, airwire counts and eye controls.
Both editors offer the same [project-wide deletion](../schematic/nets.md#net-deletion)
as Schematic through the net row's context menu.
An eye toggles that net's dashed links in both Nets and Tags within Assembly.
It leaves the count, copper and highlight selection intact. Each editor keeps its
own visibility settings. Select a net name to trace all its pads, including
separate pins on the same package and pads on board-only footprints.
Single pads still receive a highlight. As in Layout, net inspection preserves
the native colors. Components retain their material colors. Traces, lands,
plated walls, participating pours and exploded pin guides use the Assembly copper
material color. Dashed gaps use Layout's focused airwire color.
The [tag connection search](../layout/display.md#tag-connections) also supplies the net's
routed intervals inside pours, shared sheet contours and airwires.
Net focus is local to Assembly. The [shared highlight rules](../design/panels.md#properties-visualization-and-selection)
apply when switching between nets and tags.

**Settings → Workspace → Assembly → Highlight transparency** adjusts Tags and Nets in the interactive
view. The three sliders run from 0% to 100% in 1% steps. Reset restores
**Highlighted parts** to 28%, **Other parts** to 60% and **Copper layers**
to 10%. Each setting updates during a drag and is saved locally for all
Assembly views, including projects opened later. The settings stay outside
the design, undo and recovery.

At 0% transparency a part keeps its authored opacity. At 100% the body is
fully transparent. Intermediate values reduce the authored opacity
proportionally. In Tags, matching components receive the highlight tint.
Other components darken as their transparency increases. Faded components disable depth writes. Detailed
models inherit the settings when they replace estimates. The copper slider
affects the projected highlight, including plated walls. For a selected net, tag or component jump,
the board body, underlying copper, silkscreen and exploded mask backing
use 40% of their original opacity. Board surfaces retain depth writes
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

## Exploded presentation

In **Visualization → Views**, Explosion starts off with the board assembled
and the settings collapsed. Switching it on first separates the layers by
2 mm and reveals the Distance ruler and editable quantity (0–1,000 mm).
The ruler gives more travel to small distances. At zero, the assembled
pose returns and the ruler stays open. Switching Explosion off restores
the assembled pose and hides the controls. Switching back on resumes
the last accepted distance, including zero.

Component separation automatically evaluates transformed STEP triangles in the assembled PCB frame, including nested rotation, offset, positive scale and back-side flipping. There is no component-side setting. Triangle surface area is clipped against the two laminate surfaces, avoiding vertex-density bias. More than 10% of total surface area must lie outside the laminate and one side must exceed the other by more than 3:1 before geometry determines the side. Otherwise, missing, balanced, embedded or estimated bodies automatically retain the native footprint side. This is a bounded side estimate, not semantic body/pin recognition, collision checking or validated disassembly.

For a packed, unnormalized Float32 mesh of at least 128 triangles within
the Render input size limit, the [Rust calculation](../../rust/assembly/surface.rs)
accepts positions, optional unsigned 16- or 32-bit indices and the assembled
transform. It accumulates areas in triangle order at double precision.
Three.js handles other layouts and meshes when the kernel is unavailable.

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

`components/assembly/model-exploded-view.ts` owns only scene-local offsets. Reapplying settings
cannot accumulate movement; late STEP instances follow their footprint and
zero distance restores exact current assembly poses. Category visibility,
selection highlighting, edge picking, measurement, Fit, clipping, image export
and annotation capture use the displayed positions. Changing the explosion clears
measurements and updates annotation fingerprints without moving the camera.
Settings survive hidden views in the mounted project, outside native data, undo
and recovery. Board thickness remains editable during exploded inspection through the same validated PCB transaction as assembled editing; project Undo/Redo stays available without collapsing the explosion. Source, stale-board, close, active-tool and Properties-draft barriers still apply. The refreshed scene recalculates laminate, copper/coating depths and component bases from the new thickness, reapplies the current explosion distance and restores the retained camera. Other geometry editing is disabled during exploded inspection; camera, visibility, selection and measurement remain available. Pending CAD drafts or
active tools block changing the settings. No Core edit or STEP output is changed.
`tests/assembly/exploded-view.test.ts` covers restoration, physical layer order,
transformed geometry, opposite-side bodies, fine-tessellated leads, ambiguous/estimated bodies, combined late models, scene bounds, picking and stationary CAD edge identities.

## Model resolution and alignment

Select a solid in Assembly, choose **Properties → Footprint** and select a reference. Several solids can represent one package. Assembly uses those solids
instead of importing the package STEP geometry or drawing a translucent
estimate. Choose **None** to unlink. The last unlink restores the package
preview in the retained viewport, including an estimate where applicable.
The [Assembly Rule Check](../rules/README.md#assembly-checks) uses the same links.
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

Use [Footprint and Model assignment](../components/properties.md#footprint-and-model-assignment) to choose STEP geometry. Reference, Value and Footprint edits share the part transaction. Placing a symbol in Schematic and positioning its footprint on the board are separate operations.

An explicit model assignment takes precedence, including an empty list. Without instance links, all numbered embedded pads must agree on one origin translation, including back-side mirroring. Otherwise Assembly retains estimates and notices without rewriting the board. Home models stay offline. [STEP access and previews](../components/models.md) covers library downloads, local files and mesh reuse.

## Projection and coating

Orthographic/perspective switches retain camera direction/target/target-plane
scale without rebuilding. Picking, zoom and capture use the active camera;
100% is CSS 96 px/in. Solder-mask preview uses existing mask layers/margins and
transformed artwork, clipped to edges/cutouts/drills. SMD defaults to its side,
through holes to both; vias stay open because tenting is unsupported. Mask
text/dimensions remain source data with a notice, not invented apertures.
