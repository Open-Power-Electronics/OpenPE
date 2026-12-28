# Model CAD and sketches

[Documentation](../README.md) · [Assembly](README.md)

Create a sketch and turn a closed contour into a solid. Continue with [solid editing](solids.md) or [machining a part](machining.md).

[Workplanes and drawing tools](#workplanes-and-drawing-tools) · [Sketch selection and snapping](#sketch-selection-and-snapping) · [Extrusion and contours](#extrusion-and-contours) · [Assembly transactions](#assembly-transactions)

Save and close the project before editing its [companion](../projects/assembly.md)
in FreeCAD. Save and close the external document, then open the project again.
Supported features use the same Properties controls, geometry preparation
and whole-project undo as local edits.
See the [EMC Flyback walkthrough](../examples/emc-flyback.md#edit-in-freecad-and-return-to-assembly).

Assembly and Draw component → Model use the same sketch and feature tools.
Toolbar commands open at the top left of the canvas. Expanded tool sheets
can collapse to reach geometry underneath. Boolean and edge operations fit
on a compact row. Reopening a collapsed sheet retains its draft. The right sidebar
keeps the selected object's Properties above the list of profiles, when present.
Property tabs remain available for inspection during tool use. Finish or cancel
the operation to edit the selected object in Properties. When directly editing
an existing cut, Geometry follows each new profile selection and shows its saved
dimensions. Choosing a different feature in Properties leaves the draft alone.
Hiding the sidebar leaves the active tool available. Only planar drawing shows
Sketch commands and reference controls. Assembly keeps the main toolbar in place
and shows phase commands in the tool sheet. Plane setup, completed profiles and
extrusion have a drawer with Views and Objects.
Switching views or projects, or opening a dialog, suspends the tool.
Returning to the same revision restores the workplane, fields including
invalid values, local history and current measurement. Pointer drags end
on suspension. The solid preview is withdrawn until editing resumes.
If the project revision changes, the fields stay readable, the preview and
measurement clear and the draft cannot be applied. Cancel the stale draft
and reopen the current geometry. These drafts stay out of project recovery.
Extrude becomes available after finishing a valid profile.
[Design](controls.md#toolbar-and-retained-view) owns the phase-specific controls.

## Workplanes and drawing tools

See [ground and workplane grids](controls.md#ground-and-workplane-grids) for display, spacing and visibility. The reference plane follows native axes, including reflected Y. Its axis strips use flat meshes for consistent width across graphics devices. Lines coarsen by powers of two with zoom while the reference edges stay fixed in world space. Visibility changes reuse the retained grid geometry. The reference stays outside picking, measurement, Fit and project recovery.

Ground corners extend the camera depth range independently of the physical scene. If the nearest corner falls behind the orthographic orbit eye, the display camera backs away along its view axis while preserving framing and the retained orbit pose. The workplane boundary extends clipping during setup and drawing. Transient feature guides extend the 3D clipping range.

### Profile selection

Hover or focus a selectable profile in the right dock to highlight its
visible outline in the drawing. In the upper-left machining overview the same action
shows the stock or cutter limits in 3D. Leaving the row clears the highlight.
Up and Down move focus between rows. Home and End reach the first and last.
Click a row or press Enter to select it. Inspection preserves the active
fields, view and selection.

### Create a sketch

Assembly has individual placement tools for boxes, cylinders, spheres and cones. Set diameter for a sphere and base diameter and height for a cone. To create a profile extrusion, use the first toolbar icon, **Create sketch**. Choose the [workplane and offset](controls.md#sketches-and-grid).

- **Draw on plane** starts a blank sketch.
- **Hexagon** and **Hexagon with bore** create a regular polygon with an optional concentric circle from the across-flats and bore dimensions. **Use** makes the region available to Extrude.

On Start the camera aligns orthographically to the fixed plane. The visible PCB, component models and installed CAD stay behind the drawing, with a light contrast layer and outlines projected from the same camera. Local profiles use the full chain of operand poses for drawing, picking, the grid and the camera. Align fits an existing section below the tool sheet and keeps it visible on resize. A manual pan or zoom retains the chosen view until Align view to sketch or Space.

The isolated `ModelSketchCoordinates` subscriber reads the snapped local preview position directly. Pointer updates bypass Workbench state. [Sketch controls](controls.md#sketches-and-grid) define the axis labels and status transitions.

## Sketch selection and snapping

During drawing, **Visualization** starts with the visible board layers,
components and CAD solids. Enabling an entirely hidden PCB shows its full
stack while sketching. Opacity fades the references below the grid and
draft geometry. Zero hides them. Reference controls affect only the drawing.
PNG export retains the assembly's own layer visibility. The Grid eye shares
the footer grid visibility preference and keeps its spacing.

**Selection** offers Grid snap and Drill snap (Pad snap in Model). Grid snap
starts on, independently of grid visibility. Switch it off for free placement
and movement on the plane. Drill and pad attraction, polyline closure and
measurement targets remain independent. Leaving the tool restores the 3D
controls and discards the sketch's snap and reference overrides.
When placing a circle or a compatible machining bore on a horizontal
workplane, the center can snap to a PCB pad drill within eight screen pixels.
The cursor identifies the footprint and drill. Hold Alt to bypass drill attraction.
With Grid snap enabled, Assembly rounds ordinary points to 0.5 mm. Hiding the board body disables drill snapping.
The snap uses the actual drill center, including rotated and offset holes.
It creates no persistent constraint or link.

For a polyline, the next segment follows the pointer from the last vertex.
After three vertices, moving within eight screen pixels of the first vertex
shows **Close profile**. Click to close without another vertex. Hold Alt to
bypass that attraction. Backspace removes the last vertex.

**Measure sketch** or M on the drawing shows temporary dimensions on the active workplane.
**Profile** starts on the selected contour. Pick a different edge to inspect
it without changing the editable profile. Linear dimensions try both sides
of a profile to clear nearby outlines. An editable dimension on the active
profile focuses its quantity field. The bore and taper rim of a countersink
report their own diameters. Edit the taper in the extrusion settings.
In **Points**, click twice or drag to read the distance and signed
local axis deltas in millimetres. Enter fixes the current point. It snaps
within eight screen pixels to eligible PCB drill centers, profile centers,
vertices, fillet centers and tangent points. Alt bypasses snapping for free
measurement. Escape clears a point pair first, then exits. **Done**
or M removes the labels and returns to the same draft. No reading enters the
design, history, recovery or export.

## Extrusion and contours

**Finish** exits 2D and restores the previous 3D camera and projection.
It retains the closed outline at its workplane, including the selected
machining section. **Fit profile** frames the outline. Only **Extrude** in
the profile actions starts the depth preview. This also applies to an existing
solid, its operands and machining profiles. Cancel extrusion returns to
the outline. **Edit sketch** reopens the drawing and preserves depth fields.
**Create** commits a new Assembly sketch extrusion in one
`modelCad.sketch.extrude` transaction.
Profile validation does not depend on a hidden extrusion distance.

Extrusion shows the two section limits in the installed frame. Positive
extends along +Z for XY, −Y for XZ and +X for YZ. Symmetric, reopened and
machining profiles keep their center fixed. Drag the arrow along the projected
axis or use its arrow keys to change the full depth in 0.5 mm steps. Alt
uses 0.1 mm steps. The numeric field also works in an end-on view where
the arrow has no usable direction. **Isometric preview** turns the view
around its current target. **Fit extrusion** frames the current feature
along the chosen viewing direction. During a drag, only the guides and the
field follow the pointer. Release updates the local draft and requests its
solid preview. Escape, lost capture or focus loss cancels the drag.

While a sketch or machining draft is open, Ctrl/Cmd+Z and Ctrl/Cmd+Shift+Z
or Ctrl/Cmd+Y use the active tool's Undo and Redo actions. Text fields
keep their own editing shortcuts. Measurements and unapplied contour
adjustments block local history actions. A feature drag or one continuous
field edit takes one step. For a regular sketch, extrusion depth and direction
have their own undo and redo steps, separate from the drawing. The feature keeps its own history until switching
profiles or setting the feature. Set features enter the machining draft's
history. Each history keeps up to 32 steps, separate from project undo.

The first contour uses Union. Next contour then selects Union, Difference or Intersection for each additional closed contour. Up to six ordered contours share the workplane. Drawing-tool changes retain completed contours. Undo sketch edit cancels an unfinished stroke. Clear sketch can be undone even immediately after closing a contour. The region outline is a bounded tessellation for display. Pure `lib/assembly/cad/sketch.ts` distributes extrusion over planar Booleans and retains analytic circle/polygon operands in the existing solid recipe. GUI and Agent call `modelCad.sketch.extrude`; host preparation verifies the exact result before one undo edit. Empty and invalid results remain retryable. There is no dedicated Hole tool, local-hole parameter or hole-rim topology.
Edit contour groups the center, dimensions and Boolean operation in one local change. The first contour has no operation selector. Choose **Fillet** or **Chamfer** in **Edit sketch corners**. Target a rectangle or polygon through the canvas (eight-pixel tolerance) or the profile list. Switching Type between Fillet and Chamfer keeps the selected corners and value. Corner tools accept one/all original indexed convex, non-collinear vertices with a positive radius/distance. Circles, unavailable corners, adjacent overlap and treatments consuming the profile are rejected. The selected contour and corners highlight independently of the combined region. Dashed references retain the trimmed inputs. A bounded outline previews the proposed change. Update accepts the exact valid contour draft. The header close action returns to the drawing with all previously accepted contours. Finish returns when the operation ends. Remove corner treatment restores original corners. IME composition and key code 229 cannot apply/cancel fields or tools.

`cornerTreatment` on a sketch contour compiles to the existing analytical extrusion `edgeTreatment` on its selected `side:N` edges before ordered Booleans. Fillet arcs are tessellated only for planar outline display. Host preview/STEP still uses analytical OCC edge treatment and the same prepared-key admission gate; no new native sketch artifact or polygonal fillet approximation is stored. Native OpenSCAD export rejects these treated solids through its existing explicit limit.

Rectangle and Circle support drag-and-release or two-click drawing with a live
anchored preview. Coincident points and zero-area rectangles remain incomplete
without validating a zero-size solid. Escape clears an unfinished gesture;
completed profiles remain available. Plane setup,
finished profiles and extrusion allow 3D orbit; only drawing captures sketch
pointers. Workplanes and finished profiles remain local tool drafts, outside
native files, undo and recovery until Create. A polygon has 3–128 vertices, implicit closure, no crossing or
touching edges, and a centred local XY envelope matching its dimensions.
Extrusion follows local Z; the selected workplane maps that axis into world space.
[Project files and Source](../projects/records.md) defines native variables and aggregate
bounds. Properties edits XYZ pose/intrinsic rotations, dimensions, material,
RGB color and opacity. Properties Color previews an optional
per-body `#RRGGBB` override; Use material color returns to the material palette.
Each accepted color change is one undo edit, independent of opacity and physical material.
Native reopening, duplication and OpenSCAD retain custom color; STEP remains geometry-only.

## Assembly transactions

`modelCad.add/update/remove/duplicate`, `modelCad.sketch.extrude` and `modelCad.boolean` are ordinary whole-project Core transactions. Boxes, cylinders, spheres, cones, extrusions and Boolean results live in `org.openpe.model-cad`. Validation checks finite bounded geometry and global UUIDs; duplication allocates fresh body IDs. Model CAD permits up to 64 bodies; sketch extrusion accepts up to six ordered analytic contours and shares the prepared Boolean-solid path. Dedicated local-hole fields are rejected. Identical replacements are clean; read-only CAD queries remain available with pending Source. Rendering and analytical STEP share geometry; CAD adds no electrical/thermal simulation. [Project files and Source](../projects/assembly.md) defines the separate `.FCStd` backing. Removing the last body removes that member in the same transaction.

Opening a [saved companion](../projects/assembly.md) initializes the
new project's native baseline. Its supported features participate in ordinary
Assembly edits and undo. Closing a project ends that undo history.

Solid Properties and `modelCad.update` share footprint link validation.
Ordinary board deletion and schematic synchronization detach removed
footprints from their CAD bodies in the originating edit. Undo restores
the links and packages together. Duplicated solids start unlinked.
Boolean results carry the target's link. Whole-example copies remap links
to the copied footprint UUIDs.

`modelCad.machine` builds one stock body with subtractive cutters per
transaction. The [machining parameters](API.md#model-cad-capabilities) use
the same pure construction and exact geometry gate for GUI and Agent.
`modelCad.machining` reads supported operands for editing. A pose or
appearance edit preserves the existing native recipe when the reconstructed
shape key matches. When a reopened stock stays centered and the cutter
count is unchanged, updates preserve the exact local operands of each
unchanged cutter group. A changed group is rebuilt from its ordered cuts.
Updates to rectangular or circular extrusion stock
retain its analytic sketch profile when adding cuts. The key includes the
optional cylinder top diameter at any operand depth.
