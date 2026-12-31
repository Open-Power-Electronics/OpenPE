# Assembly scene and viewport

[Documentation](../README.md) · [Assembly](README.md)

See [Assembly controls](controls.md) for selection and camera operation. [Rendering](rendering.md) describes the optional image renderer.

[Scene lifetime and rendering](#scene-lifetime-and-rendering) · [Interactive WebGPU viewport](#interactive-webgpu-viewport) · [Visualization and selection](#visualization-and-selection) · [Retained scenes and requests](#retained-scenes-and-requests) · [Preparing the board scene](#preparing-the-board-scene) · [Assembly viewport and rendering](#assembly-viewport-and-rendering)

## Scene lifetime and rendering

Assembly uses bounded STEP parsing/Three.js without installed KiCad. It renders
board thickness, closed edges/cutouts, through drills, ordered copper layers, pads, silk and
available packages in mm. Clicking visible laminate, copper, mask or silk selects the board in Assembly and exposes its thickness field; Layout empty Properties has no thickness setting. Component/CAD occlusion and the body filter govern board picking. The field uses the existing validated PCB replacement transaction with the exact current board and Source/close guards, retaining its draft while hidden. Native thickness, 3D geometry and whole-project undo stay in agreement. Neutral fallback bodies are estimates; late real
models replace them without camera movement. Filled silk and mask artwork retain
their native stroke as well as their interior; closed strokes keep their inner
clearance. Supported silkscreen text uses the same pinned Newstroke stroke
layout as Gerber. Assembly clips the ink geometry to the board and drill holes,
using the resolved caption, placement, justification and stroke width. The
vector pass processes up to 8,192 UTF-16 code units and 8,192 stroke segments
per side. Other captions retain the bounded local-font texture presentation.
Orthographic projection/silk default on. Fit includes visible world geometry,
including transparent covers, and excludes hidden groups; empty scenes retain
a finite fallback.
Fit shares the Isometric preset's equal-axis direction and native-Z up vector;
both discard orbit inertia before applying the exact orientation. Fit centres
and scales visible bounds while view presets retain their target and zoom.
Space on the active canvas [frames highlights](../design/panels.md#fitting-highlights)
when present and otherwise invokes this same Fit action without changing
projection, selection, drafts or undo. Modified/repeated/composing keys, inputs,
overlays and held pointer gestures cannot trigger it.

Native model links retain offsets/scales/rotations/hidden state and optional
opacity 0–1. Per-instance material copies preserve templates, other instances,
geometry and opacity through selection/export. CAD uses outward-facing surfaces
to avoid touching transparent cover/wall flicker without changing solid geometry.
For translucent PMMA, the editor approximates angle-dependent transmission
with a clearer face-on surface and a reflective rim. This preserves the saved
opacity and does not simulate refraction. Fully opaque solids stay opaque.
PCB coatings and text composite before transparent component and CAD
assemblies, which retain depth sorting among themselves. Camera clipping follows
cached visible physical bounds so perspective views resolve the thin copper,
mask and silk layers without clipping the assembly during orbit or zoom.

Assembly and version comparison start with the [project mask tint](../projects/records.md#project-metadata).
Board properties can override it for both PCB faces. The mounted project
retains this preview override across view and sidebar
switches. The preview updates the existing coating materials in place, including
in exploded views. Render uses the same tint and restarts accumulation. PNG
export uses the current finish. The override stays outside native files, recovery
and undo.

Click selects visible eligible models; Shift adds, Ctrl/Cmd toggles and both
subtract. Empty/Escape clears. Camera drags do not select. Ordinary picking uses
one depth-ordered scene ray for CAD/components with distinct visibility
and occlusion rules; drills/annotations use their own current rays. Selection
uses hue-preserving contrast without boxes or native edits; export restores
original paint.

[Assembly Visualization](controls.md) opens on Views. Presets
retain the orbit target, zoom and projection mode and explicitly redraw the
current scene, including after view or project restoration. Orthographic
projection, Render and [Explosion](README.md#exploded-presentation) have independent
pressed states.

## Interactive WebGPU viewport

Assembly uses WebGPU from the first ordinary drawing through orbit, pan,
zoom, selection, studio preview, tracing, reconstruction and display. One
device serves the view. The rasterizer follows visible scene groups and
material ranges, depth and transparent ordering. It resolves four samples
per pixel for interactive meshes and draws the controls and selection
feedback on the same surface. The shared camera supplies exact CPU ray
queries. A point pick tests conservative world boxes first, then intersects
the remaining candidates in order of possible depth. Equal depths keep
scene order. Measurements still use all hits.

After sorting, the rasterizer submits consecutive ranges as one instanced
draw when primitive, range, pipeline, geometry, indices and texture bindings
match. Each instance reads its own transform and material. Points already
use instances for billboards and keep separate draws. Draw counts measure
actual submissions to the render pass. Triangle counts include every instance.
Open strips and closed loops can share a vertex buffer. Their index buffers
are created on demand and remain live together until the geometry changes
or is disposed.

The editing view outlines translucent PMMA solids and previews with
depth-tested lines along mesh boundaries and creases of at least 30°.
Selection strengthens these lines. They stay outside Fit, picking, measurements,
annotations, Render, PNG and STEP. A 2D sketch uses its profile outlines instead.

After the editing viewport becomes available, an idle callback can compile
the common opaque and transparent WebGPU preview pipelines and the shadow
pipeline. This does not start ray tracing or allocate a shadow map. Render
checks the actual scene variants, including mirrored surfaces, and retries
failed speculative compilations.

## Visualization and selection

Use [Objects](controls.md#object-visibility-and-board-colors) to change visibility and [Selection](controls.md#assembly-selection-filters) to change picking eligibility. The tabs support arrows and Home/End, keep the selected tab across drawer, view and project switches, and expose only the active panel.

`components/assembly/model-board-display.ts` defines the board palette and groups for the current scene. Visibility updates existing groups without rebuilding geometry or fetching assets again. Mask and silk groups preserve compositing order before transparent assemblies. A hidden surface cannot occlude a pick or contribute to Fit. Annotation fingerprints include every board category and the reference plane. Changing a filter leaves the visible scene and its depth checks intact.

For shared controls, see [component and solid deletion](../components/properties.md#delete-and-resource-controls), [dock layout](../design/shell.md#conversation-and-right-docks) and [status bar](../design/shell.md#independent-windows-and-status).

## Retained scenes and requests

Assembly retains each project's scene, camera, projection and visibility across
navigation. [Project opening](../projects/home.md#opening-a-project) can prepare
the initial local scene before the first visit. Once visited, hiding pauses
rendering and new requests. Reveal checks the current board, captions, CAD,
Source and revision before resuming. Unrelated schematic
poses retain geometry. Solid pose/name changes retain meshes; changed shape,
holes or appearance replace only affected resources. Commit/preview groups own
separate resources. Replacement/close aborts obsolete work and disposes GPU
resources. Missing models leave the board usable. The [Assembly Rule Check](../rules/README.md#assembly-checks)
shows model and preview findings in Rule and the footer Error/Warning summary.
Read-only history retains a lower-right expandable
Error/Warning summary with a height-bounded scrollable list inside the drawing bounds. The lower-left 3D ruler shows native
X/Y/Z axes with rounded strokes and one circular labelled endpoint per axis,
following camera orientation and scaling around a fixed overlay origin.
The overlay sits 4 px above the drawing bottom. Its 112 × 116 px area uses
preferred engineering lengths to retain 28–42 px arms before camera projection
at all camera scales, matching Assembly measurement tick intervals. Axis strokes
are 1.25 px with 5.5 px radius endpoint markers. Its
number uses the same font size, family and weight as the Layout scale. Its millimetre label stays centered below the axes, 18 px above the drawing bottom.
Camera-target-plane units per pixel follow zoom, projection and resize through
an isolated readout, outside scene geometry, picking and image
export. A preview failure appears in a dismissible notice at the bottom right.
Correct the geometry or reopen the view to retry. The notice has no refresh button.

During opening, a detached WebGPU viewport prepares the common edit pipelines.
The board worker starts from validated artwork and resolved captions. It drills
the substrate, clips saved copper, prepares mask and silk, and triangulates
surfaces. The opening worker can finish while Schematic mounts. Cancellation
terminates it. The scene accepts its buffers only for the same board, schematic
and vertex budget. Later builds acknowledge checkpoints between stages to pause
while hidden. A workerless view runs the same stages locally and yields to input.

The initial scene can prepare buffers and read [local models](../components/models.md#assembly-lifetime-and-caches)
without drawing frames, accepting input or publishing rule checks. Fit uses
the real pane dimensions on reveal. The scene checks every required shader
before reporting the board ready. Geometry failures remain visible. Shader
failure or the ten-second timeout disposes the affected renderer and rejects
late completion.
These boundaries do not promise graphics-driver latency. Shared CPU caches and
worker limits belong in
[Libraries](../components/models.md#assembly-lifetime-and-caches).

## Preparing the board scene

Workbench reads the display palette from `components/assembly/model-board-display.ts` without
loading Three.js. Assembly creates its layer groups and solder mask materials
in `components/assembly/model-board-surfaces.ts` when the viewer loads.
Assembly owns one active drawing surface per mounted scene. The GUI's
`PCBModelPreview` keeps the Three.js scene, camera and orbit controls.
`model-board-preparation.ts` sends the board artwork and resolved captions to
`model-board-geometry.worker.ts` while `model-gpu-viewport.ts` requests a device.
The view releases the worker on completion, failure or replacement. The worker
returns [packed board attributes](README.md#board-meshes-and-preview-limits).
`model-board-meshes.ts` attaches them
to the scene with its materials and any canvas text. [Component mesh decoding](../components/models.md#assembly-lifetime-and-caches)
shares CPU data across views. Each view shares its device
and canvas across editing, live preview, tracing, reconstruction and display.
`model-gpu-scene.ts` collects supported visible draws. `model-gpu-raster.ts`
uses geometry and texture bindings from `model-gpu-resources.ts`. Selection
and measurements use CPU ray queries in `components/assembly/model-picking.ts`.

Assembly projects hollow plated walls from drill contours at the displayed layer heights. Exploded pin guides follow the footprint offsets. Identical camera, layer and instance transforms skip projection updates.

A scene shares background material variants by source material and releases them on disposal. Tinted or selected meshes keep their own copies. The view terminates superseded work and accepts results only for the same board and highlight request.

## Assembly viewport and rendering

During highlighted navigation, `PCBModelPreview` adjusts the WebGPU
backing resolution independently of the CSS viewport used for projection
and picking. The [inspection overlay](README.md#assembly-tag-inspection)
reuses the displayed camera and logical size. Within an orthographic frame
equal round drills on the same pair of copper faces share a projected wall
contour. Perspective and slotted holes are projected separately. Offscreen
walls and pin guides retain their path contacts. The Visualization controls
apply distance changes to the scene directly. Crossing zero also updates
the editor's tool availability and the pin overlay.

`model-viewport.ts` owns the WebGPU session for each 3D canvas. Assembly,
the library and footprint previews, and the standalone STEP editor reconfigure
their existing canvas once after device loss. This preserves the scene,
controls and camera. The [3D rasterizer](#scene-lifetime-and-rendering) batches adjacent
instances after sorting. `model-preview-surface.ts` coalesces changes and stops
drawing idle previews. If no device is available, a required feature exceeds
device limits or recovery fails, the preview reports an error with a retry
action. A failure confined to Render leaves the editing viewport usable.

Settings → Workspace → Assembly and mounted Assembly views share the local
`openpe.model-transparency` record through `components/assembly/useModelTransparency.ts`.
`components/assembly/model-transparency.ts` validates the complete record. An invalid or
unreadable record leaves the defaults active without a write on read.

Assembly triangulates silkscreen from the pure `lib/pcb/stroke-text.ts` layout
shared with Gerber. The ink follows the board's visibility, explosion and
Render paths. [Assembly](#scene-lifetime-and-rendering) owns convergence, cancellation and appearance
limits. [Libraries](../components/maintenance.md#licenses-and-replaceable-parser) owns dependency notices.
