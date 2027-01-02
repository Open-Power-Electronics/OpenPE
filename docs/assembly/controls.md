# Assembly controls

[Documentation](../README.md) · [Assembly](README.md) · [Design](../../DESIGN.md)

Use [Assembly](README.md) for model and rendering limits and [Model CAD](cad.md) for how edits are prepared and committed.

[Toolbar and retained view](#toolbar-and-retained-view) · [Assembly visualization and selection](#assembly-visualization-and-selection) · [Sketches and grid](#sketches-and-grid) · [Solid and edge editing](#solid-and-edge-editing)

## Toolbar and retained view

The [canvas menu](../design/controls.md#canvas-menus) offers Isometric and Top on an empty canvas. Solid and edge selections use the same Fillet, Chamfer, Boolean and solid-edit tools as the toolbar. Inspect and edit Properties in the dock.

In Assembly and Model, place the 17 px Create sketch icon first, followed by
a divider. Modeling commands use icons with tooltips and accessible names. The idle CAD group contains 2D drawing, 3D primitives and Solid modifications, followed by separate Measurement and History groups.

- Use the existing File menu for handoff between editors. Disable Save, Save as and Close project while a project save is in progress. A busy file notice names the file and asks the user to close it in the other editor.
- Assembly primitives are Box, Cylinder, Sphere and Cone. **Create sketch → Extrude and cut** starts the stock and cutter workflow. Keep profiles and local history in the drawing workflow. Review the final dimensions and appearance in Properties. For existing solids, General offers the supported sketch actions. Geometry edits individual machining parameters in place, starting on the selected feature. Keep the name and footprint in General and the material, color and opacity in Appearance.
- Assembly keeps the main toolbar in place throughout sketch editing. Group phase commands and settings in one or two rows in the upper-left tool sheet. Keep additional fields and errors reachable on narrow canvases. Component Model switches its toolbar by phase.
- Show the Sketch mark in the accent color where space permits. Pair a pencil with a partial profile for Sketch. Draw the profile tools with construction points, center marks or tangent edges so the silhouettes read at 17 px. Highlight the selected face of the XY, XZ and YZ cubes.
- Give each phase one primary action. Use a single word for actions. Give each command a descriptive accessible name and tooltip. Where the toolbar is narrow, replace the text with a single icon and retain the accessible name and tooltip.
- During a contour operation, Update takes the place of Finish and the tool sheet close button cancels just that operation. Show Extrude with the profile actions after the profile is finished. Show only Views and Objects during plane setup, profile review and extrusion. Prevent project history changes during feature editing.
- Solid modifications offers Treat edges and Boolean operations. List Union, Difference and Intersection directly. Keep each command, its fields and confirm/cancel icons in a single upper-left row aligned with Layout tools. Omit a separate title and logo. Treat edges shows **Type** alongside **Radius** or **Distance**. On narrow canvases the two labels hide together. Keep the main toolbar and sidebar in place. Omit persistent tool instructions while keeping validation errors visible. The canvas menu offers Fillet, Chamfer, Move, Rotate, Duplicate, Delete and Pan when available.
- Menus expose currently available actions. Pan remains available with pending Source or Properties drafts; Interaction is selected only when no tool or Pan is active. There is no STEP export toolbar button.

Retain camera, projection, visibility and scene across view/project/Home; hidden views pause rendering and consume current data on reveal. Orthographic projection and silkscreen default on. Loading real STEP replaces approximate packages without resetting the camera; model resource diagnostics use the shared Error/Warning categories, and preview failures remain errors. Component loading shows the actual processed component count and current reference.

In editable Assembly, a gray notice at the lower right of the viewport shows the component loading state on the first line and the processed count, total and current reference on the second. It stays there while Render waits for components and lets pointer input reach the drawing. Operation errors take priority. Read-only and standalone previews without an editor footer retain inline progress. Visualization tab changes retain the scene and in-flight loading progress. A failed CAD preview shows a dismissible notice at the bottom right. Re-entering Assembly or showing CAD again retries the failed geometry. Unrelated bodies keep their own results.

EMC uses its [pinned offline models](../components/models.md). Clicking an exposed board surface in Assembly selects Board and reveals Board thickness (mm), edited through the same validated PCB transaction and project undo. Layout does not show board thickness when nothing is selected. Board picks respect occlusion and the body selection filter. The thickness draft remains mounted while docks/views are hidden; pending Source/close/stale board state blocks writes.

Board/copper/mask/silk reflect thickness, cutouts and drills; copper fills use 80% opacity. [Assembly](README.md) owns supported models and CAD geometry.

Fit uses visible world bounds, including transparent covers and excluding hidden/suppressed objects, with a finite empty fallback. Fit and Isometric view use the equal-axis isometric direction, native Z up, and clear inertia. Space on the active canvas [frames highlights](../design/panels.md#fitting-highlights) or invokes Fit once per press. Inputs, overlays, composition and held pointer gestures retain keyboard ownership. Projection changes preserve pose, orbit target and target-plane scale. Zoom/PNG preserve the camera.

A lower-left three-dimensional ruler shows native X/Y/Z axes with thin rounded axis strokes and one small circular labelled endpoint per axis in muted red/green/blue. Its origin stays fixed in the lower-left overlay while its axes scale around that intersection. The overlay sits 4 px above the drawing bottom and occupies 112 × 116 px with a fixed centered millimetre value below the axes, 18 px above the drawing bottom and sharing Layout scale typography. It rotates with the camera and selects preferred engineering lengths that keep its arms between 28 and 42 px before projection at the camera target plane, including extreme zoom levels; zoom, projection and resize update its scale without moving the number.

The ruler stays outside picking, Fit and image export. Editable Assembly reports model and preview results through the ARC popup and the shared footer counts. Preview errors retain their Retry actions. [Design rules](../rules/README.md#assembly-checks) owns ARC settings and diagnostic coverage.

## Assembly visualization and selection

Visualization has Views/Objects/Nets/Tags tabs, initially Views, retained through hiding and navigation. Arrow keys and Home/End navigate tabs. Only the active panel is exposed. Nets uses the Layout controls. Keep the full list height when highlighting a network. Show trace warnings and errors inline. Net inspection is local to Assembly.

In Views, six equal buttons surround a matching Isometric button. Place Top and Bottom directly above and below it, Left and Back at the upper left and right, Front and Right at the lower left and right. This arrangement follows the projected directions of the Assembly ruler. Each 20 px cube highlights the face seen from the named direction using the active profile’s Accent color. Isometric uses three shades of that color to distinguish the top, front and right faces. Hover and keyboard focus lift the highlighted faces slightly without moving the camera. Reduced motion makes the change immediate. Keep all seven labels visible and stack them below the cubes when space is tight.

### Projection and Render controls

Place Ortho, Render and Explosion in one row of three equal-width buttons below the view presets. Center the icons above the labels and tint each pressed button with the accent color. Ortho toggles orthographic projection and remains available alone during 3D feature editing and in Model.

While Render is on, show Samples, Scale and Rotation in three compact rows below the buttons. Align these rows and Distance on the same label, ticked ruler and right-aligned value columns. Use the pointer cursor over clickable ticks and the thumb. Keep the rulers stationary when toggling either group.

When both groups are open, scroll Views just enough to expose the distance control without moving the canvas. Drag to preview a Render value and release to apply it. Escape cancels the drag. Keyboard adjustments apply immediately.

Full lighting and colour controls remain in Settings → Workspace → Render.

### Viewport preparation and progress

The viewport uses WebGPU for interaction, selection, live preview and final presentation. Assembly, library model previews and standalone STEP drawings keep their canvas and view on automatic device recovery. A persistent failure displays the cause in the bottom-right notice. Re-enter Assembly to retry.

Render defaults off. Enabling it starts progressive path tracing as described in [Assembly](rendering.md#path-tracing-and-sampling). The editable view remains navigable during shader preparation. Camera gestures use a live studio preview and retain the same framing as the accumulating image. Preserve visible features behind clear acrylic in both the editor and Render.

Preparation, sampling and export progress appear in the center of the bottom status row. Errors use the bottom-right notice. Completion clears the render status text while retaining the image and pressed toggle. The button retains its busy state during model import and preparation.

### Changes during rendering and export

A Render request waits for component and advanced CAD imports before creating its tracing scene. Import progress remains visible. Re-enter Assembly to retry failed imports.

Camera and display changes restart accumulation, while hidden views pause it. Starting a CAD tool or creating an unapplied CAD geometry draft switches Render off to reveal the editable preview; enabling Render requires an idle CAD view. PNG export waits for the completed current image and cancels retryably when its view or basis changes. The setting survives navigation within the mounted project and remains independent of native design data and undo. Presets retain orbit target, zoom and projection.

### Object visibility and board colors

The Objects tab has independent eye controls for CAD solids, Components, Board body, Copper, Solder mask and Silkscreen, followed by Reference plane. Keep a single CAD solids row without a count or expandable list. The final Reference plane row uses a 14 px grid icon, the same spacing and no separate divider. The original XY reference plane below the PCB defaults visible. Its visibility is retained per project through view/sidebar switches, without changing camera, native content or undo.

Copper jointly controls tracks, pads, vias and filled copper zones across all copper layers. Each control covers both board sides and defaults on. Shared 14 px swatches use the rendered board material palette: laminate beige, copper gold, the current mask tint and silk off-white.

Selecting the PCB shows a Solder mask row below Board thickness in Properties. The color field aligns with Board thickness and matches its width and height. **Green** selects the standard green. **Reset** restores the [project tint](../projects/records.md#project-metadata). Enter or leaving the input previews a valid tint. Escape restores the current tint in the input.

The Components swatch uses the neutral estimate colour without changing loaded package materials. The CAD solids swatch uses current solid colours, or the material palette when empty. Toggling visibility retains camera and geometry, updates Fit/picking/annotation visibility, and stays outside native data, undo and recovery. These actions keep Visualization expanded.

### Explosion distance and placement

The [Explosion button](README.md#exploded-presentation) defaults off. Show the Distance ruler only while Explosion is on. Its right-aligned value and unit share a compact readout with no idle outline or divider. Focus reveals the shared quantity editor. Keep an invalid distance draft when hiding the controls.

Component separation automatically uses transformed model surface area on either side of the PCB; no component-side selector is shown. Multiple models of one footprint share a direction. Ambiguous or unavailable geometry retains the footprint side. This is a bounded geometric estimate, without collision or disassembly validation.

Zero restores the assembled pose while keeping the controls open. Positive distance separates the stack vertically. It separates each native copper layer, mask and silkscreen in physical Z order around the fixed board core, then components. CAD solids, including enclosure panels, retain their original assembly positions and geometry.

### Exploded layers and editing limits

Internal copper on four-layer boards uses evenly spaced display depths, without claiming stackup accuracy. Exploded solder mask retains the assembled lacquer tint and lighting over a dedicated opaque board-colored backing with the same apertures. It does not switch to the brighter raw lacquer color. The backing is hidden at zero distance; pad/drill apertures remain open.

Explosion changes only retained presentation; camera, visibility, picking, Fit and measurements follow the displayed positions. It is excluded from native files, undo, recovery and STEP. Board thickness and project Undo/Redo remain available while exploded; accepted edits rebuild the physical layers and component bases using the current thickness while retaining explosion distance, selection and camera. Other geometry editing resumes at zero distance; drafts/active tools block changing explosion settings.

### Assembly selection filters

Use a two-column grid with 14 px checkboxes, 30 px rows and 8 px label gaps. **All items** reflects the combined or mixed state of **Solids**, **Faces** and **Edges**. Click a filter to toggle it or right-click to isolate it.

| Filter | Eligible targets |
| --- | --- |
| Solids | CAD bodies and component instances |
| Faces | Visible CAD surfaces |
| Edges | Straight segments, arcs and complete rims of visible CAD geometry |

Eligible edges take priority, followed by solids. Hold Alt to prefer faces over solids. Whole-object and subentity actions require an eligible selection.

Filter changes exit Pan, clear only ineligible selections and cancel conflicting gestures and tools. Edge treatments pick eligible edges; Boolean tools pick eligible bodies; finishing/cancelling restores ordinary picking. Creation never enables filters or selects ineligible results. Busy commits and unapplied Properties drafts block filter changes. Depth and transparent-cover occlusion still apply.

## Sketches and grid

Sketch starts with XY/XZ/YZ and an Offset in millimetres along the plane normal from the model origin. Each plane defaults to 0 mm in a new sketch. Valid typing updates a translucent plane surface, boundary/axes and the status bar plane/coordinate readout immediately. Invalid input hides the preview and disables Start. Choose a plane in the Assembly tool sheet or the Model toolbar. Assembly plane setup keeps Close and omits the collapse button.

Keep Offset, Profile and Close in the upper-left tool sheet. Its heading shows the active tool and workplane during drawing. Preserve the visibility of the right sidebar and the inspected object. Show its Properties above the profile list. When there is no inspected object, the empty panel icon’s accessible name describes the next sketch step. Pause conflicting edits while a CAD tool is active.

Mark the Properties heading with a small lock and keep saved field values readable in the muted text color. Remove the lock when the tool ends. Keep the Visualization and Selection headings in 2D and replace their contents with sketch controls. Keep the underlying view and its drafts mounted. Draw on plane uses Start. Hexagon and Hexagon with bore accept millimetre dimensions and Use.

Starting aligns the retained camera orthographically to that plane and enables rectangle, circle or closed polygon drawing on the shared canvas. The workplane stays fixed during drawing. During drawing, closing the settings hides the fields and preserves the commands and draft. Reopen it from the Sketch icon or by choosing a drawing tool.

Exit beside Finish discards the current sketch and returns to the previous view. The status bar shows the snapped local preview cursor with X/Y, X/Z or Y/Z labels matching the plane. Leaving drawing clears the coordinate readout. Finished profiles and extrusion show their own mode names.

Keep the current assembly visible behind the orthographic drawing. Use the shared canvas colors, accent selection, thin grid and crosshair. Align view and Space refit the workplane. In Visualization, use eye controls for Grid, PCB layers, Components and CAD solids, followed by the Opacity ruler. Draw component → Model shows Grid and the available Pads, Imported models and CAD solids. Omit Opacity when there are no references. Selection uses the shared checkbox grid for Grid snap and Drill snap, or Pad snap when a footprint has pads. A snap ring identifies the current target. Respect an explicit disclosure choice across feature changes. Keep the primary action pinned. As the toolbar narrows, shorten the Sketch mark to its icon and collapse the primary action to its accessible icon. At the smallest widths hide the mark and scroll the other tools horizontally.

Keep the drawing free of persistent dimension labels. Measure sketch temporarily replaces the editing controls with Profile and Points in the upper-left tool sheet. Show one measurement at a time. Done restores the previous settings and local draft. [Assembly](cad.md) defines target selection, snapping and editing.

### Machining profiles

Machining profiles use the same canvas and tool sheet. Choose shapes in the toolbar and change the plane in the heading when supported. Pair the coordinate and size fields. Omit a one-item profile list. Give longer lists the unused space when Properties is empty or collapsed. List only in-plane dimensions during sketching. Include depth in the 3D machining list and Geometry selector. During feature work in Model, show the selected solid name in the Properties heading.

Use Profiles for the list when Properties already identifies the solid. Show each slot or countersink on one row. Number only repeated shapes. Omit profile, selection and vertex totals. Show the plane when the list spans multiple planes and highlight the matching outline on hover or focus. Up and Down move between rows, Home and End reach the first and last, and Enter selects. Show the selected profile, the other cuts on that plane and dashed reference edges. Finish returns to the 3D profile.

Edit sketch reopens the drawing and retains typed values. The user can set a feature locally, continue with another cut or commit the part.

Show **Angle** in degrees on rotatable XY cuts and list nonzero angles with the profile dimensions. Rotate the measurement lines with the cut and keep the text upright. For a single cut, place **Pattern** beside the angle or the other dimensions. A linear or circular pattern reveals the instance count and step or pivot fields in tab order. Highlight the original and its copies together, measure the original first and keep one active row until the pattern is applied. Use the same sketch history and input composition guards for these fields. On wide canvases, let the tool sheet grow to fit Measure and Align beside the machining commands, Exit and Finish.

### Contours and extrusion

- After the first closed contour, Next contour chooses Union, Difference or Intersection for each next contour. Draw the outer region first, then choose Difference and draw circles or other closed contours for cutouts. Up to six ordered contours share one workplane and extrusion depth. Changing drawing tools retains completed contours; Undo sketch edit cancels the current stroke or restores the previous contour/edit state, while Clear sketch clears the draft and can itself be undone. Local sketch history retains up to 32 states. The resulting region outline is a bounded display tessellation; circular contours remain analytical in the accepted recipe. There is no dedicated Hole tool or Holes property.
- New blank sketches start with Rectangle. Reopening a profile starts in Select profile. Pick a contour on the canvas or from the profile list. Highlight its original outline in the accent color and retain trimmed portions of other inputs as dashed references. Edit contour groups its dimensions with its Boolean operation. Only contours after the first expose an operation. Dragging translates it in 0.5 mm increments. The center fields use the active workplane axes. Width and Height resize rectangles and scale polygons about their center, while Diameter resizes circles. The preview retains contour order and corner treatment. Across flats keeps a regular hexagon symmetric. Update records size, center and operation together as one local undo step. Field Escape restores the value at focus, and canvas Escape cancels the adjustment. Pointer cancellation restores the values from before that drag. Apply or cancel staged changes before switching contours or finishing the sketch.
- Edit sketch corners offers Fillet and Chamfer for a closed rectangle or polygon. Treat edges uses the same icon menu in 3D. Both match the Schematic electrical marker menu, with a corner triangle on the trigger and an icon beside each choice. Selecting a command starts it in the upper-left tool sheet.
- Type changes the treatment during editing. Switching type keeps selected corners or edges and the entered value. Select the contour and a corner on the canvas within eight pixels, or use the profile list and Corners selector for one/all corners. The selected contour and original indexed corners are highlighted. Radius or distance updates a local outline preview.
- Update accepts that exact valid draft. The header close action discards the adjustment. Show Remove corner treatment only for a treated contour.
- Only convex, non-collinear corners are supported; circles have no corners. Overlapping or excessive treatments remain retryable errors. Unapplied or invalid operations block Finish. Field Escape restores its focus value; canvas Escape cancels the operation first, and IME Enter/Escape cannot apply or discard it.
- Finish ends drawing for new and existing sections. Restore the previous 3D view and projection, keep the outline in its workplane, and offer Fit profile. Space invokes the current Fit command. Fit profile and Fit extrusion center the feature below the open tool sheet and leave room for the depth handle. Hide the drawing's profile list and show the 3D visualization drawer again. Keep distance, direction and depth handles out of the 2D editor.
- Extrude starts a separate 3D operation from that profile. Reuse an existing solid's saved depth. Show section limits and a draggable depth arrow on the canvas. Enter exact values in the upper-left tool sheet. Cancel returns to the finished profile. Edit sketch resumes drawing. Profile validity does not depend on extrusion distance. Create adds one solid in one undo edit. Update replaces the edited geometry in place. Unfinished planes/profiles remain local drafts.
- Drawing owns the left pointer. Escape cancels an active stroke and retains completed profiles and the inspected object. Plane setup, finished profiles and extrusion allow 3D orbit.
- Rectangle and Circle accept either drag-and-release or two clicks. The first click retains an anchor and live pointer preview; coincident points or a flat rectangle remain unfinished without a solid-validation error. The second valid point completes the profile. Escape clears an unfinished gesture; Finish requires a valid completed profile.

### Ground and workplane grids

Use **Grid** in the [drawing footer](../design/controls.md#toolbars-and-tool-settings) during any Assembly tool. Spacing starts at 0.5 mm. Choose 0.5, 1, 2, 5 or 10 mm, or Off. Assembly saves its own spacing and shares grid visibility with Schematic and Layout. Changing the grid preserves the camera, geometry and CAD’s 0.5 mm snap.

| Phase | Display |
| --- | --- |
| Normal 3D, finished profile or extrusion | A finite XY reference plane 0.05 mm below the PCB bottom face. Its height follows board thickness. The board outline sets the centre, axis intersection and symmetric edges independently of model bounds and board visibility. |
| Plane setup | The translucent workplane, boundary and axes replace the ground. |
| Sketch drawing | Grid lines intersect on the selected workplane. Finish restores the ground. |

**Off** hides the lines and leaves the reference surface and axes visible. The [Reference plane eye](#object-visibility-and-board-colors) hides the entire ground. Use theme-aware major and minor lines and thicker axis strips without letter labels. X is red and Y is green. PNG export retains visible ground and omits transient workplanes. See [workplane geometry and camera clipping](cad.md#workplanes-and-drawing-tools).

## Solid and edge editing

When nothing is selected, use the shared empty state in Properties. Open Solid properties on General. Group Name, Footprint, sketch and cut commands, Move, Rotate 90°, Duplicate, Position and Rotation in that order. Show only supported commands. Geometry collects dimensions, editable operands, treatments, machining parameters and the separate Locate solid action. On machined Boolean bodies make stock and recognized cuts selectable in Feature. Show editable dimensions and local cut coordinates for the selected profile.

Highlight that cut on the solid while its fields are valid. List Result and the individual Boolean operands in the same Feature selector. Show the selected operation or dimensions directly. Changing tabs preserves the camera. Appearance contains the material and display fields. For [panels](machining.md#panel-labels), show a compact Panel labels section with Add, a selector for multiple names, the active terminal name with Pick label position and Remove, two coordinate fields, height and quarter-turn rotation.

Use contrasting strokes on a dark backing, preserving solid selection and the view. Retain the active fields on invalid or stale input. Components use the shared component Properties editor, including Footprint and Model assignment. Drafts and stale errors survive hiding. Field Escape restores only edits since focus while retaining other drafts, tool and selection. Pan cancels tools and Annotation but retains inspection, drafts and previews.

Placement or duplication reveals the new solid's Properties without stealing focus and replaces component inspection. Tool start and cancellation retain inspection.

Use amber for hover and blue for selection. Keep the line thin under zoom
and leave a wider target for picking. Display the selected edge or face and
its measurements as read-only Properties. Avoid repeating tooling there.
Treat edges accepts a preselected edge, a face perimeter or a canvas pick.
Focus and select the radius or distance. Preview changes before confirmation.
Additional picks toggle edges on the working solid in the canvas. Omit
edge selectors and chips from the command row.

Boolean Target and Tool follow ordered canvas picks or the two labeled selectors in the tool sheet. Show each body name on one line. Offer Swap and Remove. Never infer the second operand. Use owning solids explicitly for face and edge selections. Union/Difference/Intersection show the exact prepared result and replace both bodies in one undo edit. Boolean dimensions are a read-only conservative envelope. Invalid, empty, stale or cancelled results cannot commit.

M picks up; R/Shift+R rotates local Z while retaining dimensions. Immediate Enter commits the current validated preview once. Pointer XY snaps 0.5 mm; numeric XY remains exact through navigation until ordinary pointer movement. Wheel/middle/right navigation remains available during placement; left orbit pauses. Explicit Cancel restores Properties/canvas focus; automatic Source/revision/deactivation cancellation does not steal it. Placement settings use the shared single-row strips with pinned Cancel and translucent previews.

Box and Cylinder placement show only dimensions (Length/Width/Height or Diameter/Height) and Close, with no title prefix or name field. All dimensions fit without horizontal scrolling; narrow canvases wrap fields. Name, position, rotation, material and opacity are edited in Properties after placement. Move identifies the solid and shows live position, rotation and Apply. Enter from a valid pose field also confirms the move. Position and Rotation stay visible in solid Properties.

Custom CAD solids expose the shared Color field in Properties alongside material and opacity. **Reset** clears the per-body RGB override and restores the material color. Preview follows the retained local draft. Completing a color edit commits one validated undo edit. IME cannot apply or reset the draft. Primitive placement retains dimensions only.

Enter, leaving a field, or Save commits a valid solid draft once. Choices commit on selection. Sketch opens the local profile on the main Assembly canvas. In Geometry, Sketch addresses the chosen operand. Duplicate offsets 5 mm in XY with fresh IDs. Move/rotate/delete share whole-project undo. Sketch Difference creates cutouts before extrusion. Unapplied Properties drafts block conflicting actions and export. Unsupported edges/overlaps fail unchanged. Exports omit previews/selection.

Solid Properties offers **Footprint** below Name. **None** leaves a
solid independent. The dropdown lists references with package details and
board coordinates. Selecting an option commits the link.
[EMC Flyback](../examples/emc-flyback.md#enclosure-cad) uses editable solids for the
channel, cover and hardware. Independent bodies stay separate in STEP unless
explicitly combined. Arbitrary CAD programs, imported/Boolean topology editing
and whole-assembly simulation are unsupported.
