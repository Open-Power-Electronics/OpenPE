# Faces, edges and solid operations

[Documentation](../README.md) · [Assembly](README.md)

After [extrusion](cad.md#extrusion-and-contours), use the selected face, edge or body to prepare a change. See [Assembly API](API.md#model-cad-capabilities) for command inputs.

[Faces, edges and properties](#faces-edges-and-properties) · [Boolean operations and preparation](#boolean-operations-and-preparation) · [Moving and shaping solids](#moving-and-shaping-solids)

## Faces, edges and properties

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
Appearance holds material, opacity, color and [panel labels](machining.md#panel-labels) on supported stock. Changing sections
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

## Boolean operations and preparation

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

## Moving and shaping solids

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
