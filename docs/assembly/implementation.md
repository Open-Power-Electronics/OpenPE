# Assembly preparation and export

[Documentation](../README.md) · [Assembly](README.md)

Trace [Model CAD edits](cad.md) from the drawing tools to the [native companion](../projects/assembly.md) and [export adapters](../projects/export.md).

[Assembly documents and export](#assembly-documents-and-export) · [Assembly and Model editing](#assembly-and-model-editing) · [Machining and export](#machining-and-export)

## Assembly documents and export

Core owns the Assembly recipes and their read-only `Document.xml` projection.
`lib/assembly/freecad/document.ts` and `lib/assembly/freecad/features.ts` define the
[native companion](../projects/assembly.md) and its Part dependencies.
`server/assembly/freecad/archive.mjs` and `server/assembly/freecad/reader.mjs` bound and decode
a FreeCAD resave. `server/assembly/freecad/edges.mjs` resolves local edge numbers in
the saved input topology. `lib/assembly/cad/boundary.ts` computes the same
geometry constraints as interactive selection. `lib/assembly/freecad/model.ts` and
`lib/assembly/freecad/placement.ts` map explicit features and placements to the CAD
domain. Only validated numeric recipes reach `server/model-cad-kernel.mjs`.
`server/assembly/freecad/shapes-worker.mjs` compares saved and reconstructed BReps
using the packaged WASM reader, with a 45-second worker timeout.

`electron/native-project.cjs` validates the granted companion on Open.
The original archive stays private to the grant or mounted browser
document. The browser development bridge uses the same reader and writer.
The host publishes the placed parts as `.FCStd` with the native set.
`lib/download.ts` groups [supporting files](../projects/README.md) into one ZIP using
the same path validation as the native reader. The browser keeps the main
KiCad files and `.FCStd` accessible as separate downloads.

## Assembly and Model editing

Assembly and Model share the presentation layer for drawing sketches and previewing local feature and property edits. `components/assembly/cad/model-cad-parameters.ts` maps a selected operand to editable local contours, reuses the Sketch extrusion compiler and returns edited geometry through `modelCad.update`. `ModelCadPanel` controls the shared `PropertyTabs` selection to retain the active feature or operand and unaccepted values. The inspector and sketch share local field parsing in `components/assembly/cad/model-cad-machining-fields.ts`.

Profile edits in Properties rebuild the matching cutters with `updateMachinedSolid` and submit the validated solid through `modelCad.update`.

`ModelFeatureWorkspace` keeps the active tool and ruler on the canvas. `SketchDisplayPanel` supplies the 2D Visualization and Selection drawers in Assembly and Model. Reference visibility and snapping belong to the sketch workspace. Grid visibility uses the shared footer preference.

`ModelSketchHeader` shows the current tool and workplane. `ModelCadProfileList` binds a drawing contour or a recognized cutter group to one selectable row. `useModelCadTools` presents phase-specific actions and routes direct sketch cuts and batched machining changes through `modelCad.machine`. `ModelCadDraftHistory` scopes the toolbar and keyboard history to the active draft. `useSketchRuler` reads workplane targets and keeps temporary dimensions separate from geometry.

The shared workplane in `components/assembly/cad/model-cad-sketch-scene.ts` aligns the camera, pointer, grid and `ModelSketchOverlay` with the installed assembly. `ModelExtrusionHandle` adjusts the local depth along the projected axis, using `components/assembly/cad/model-cad-extrusion.ts` for section guides and drag math. `components/assembly/cad/model-cad-machining-sketch.ts` maps supported sections to and from explicit stock and cutter rows.

`lib/assembly/cad/geometry.ts` owns bounded profiles, semantic base-edge catalogues, extrusion/edge-treatment/Boolean recipes, conservative envelopes and canonical geometry keys. `components/assembly/cad/model-cad-selection.ts` owns pure typed selection, geometry eligibility filters and stale-entity pruning; `components/assembly/cad/model-cad-boundaries.ts` relates installed surface triangles to their shared curves. `components/assembly/cad/model-cad-edges.ts` and `components/assembly/cad/model-cad-faces.ts` pick primitive and result topology and dispose temporary highlights. These adapters store no document mutations.

Boolean operand roles remain presentation until the existing two-body Core command commits. `core/register-project.ts` wraps human/Agent commands with asynchronous host preflight; `ProjectCore` remains pure and rejects changed advanced geometry without an exact privately retained prepared key. Unchanged geometry permits pose/material edits; Source apply and whole-project replacement use the same gate. Native admission remains structural so imported data is preserved before lazy preview.

Sketch corner fillet/chamfer and Boolean extrusion use pure `lib/assembly/cad/sketch.ts` through `modelCad.sketch.extrude`, compiling original corner indices to analytical vertical-edge treatment before the shared prepared-shape gate; analytic operands persist as bounded solid recipes. Dedicated local-hole fields are unsupported.

## Machining and export

`lib/assembly/cad/cut-layout.ts` supplies pattern placements, wall corner
edges and round-ended slot cutters for the sketch editor and offline example
generators. Project-specific dimensions stay under `scripts/`.
`lib/assembly/cad/machining.ts` compiles the explicit stock and ordered
cutters into bounded Booleans for preview and Core. The renderer
queues distinct uncached shape requests in `components/assembly/cad/model-cad-preview.ts` to
respect the two concurrent host jobs. Consumers share only the exact shape
key. The last cancellation drops queued work or aborts the active request.

On desktop, [project opening](../architecture/lifecycle.md#project-opening)
can use [group preparation](../api/http.md#libraries-datasheets-and-cad) for
more than two uncached advanced shapes. One request covers up to 16 distinct
shapes. The host verifies the bundled runtime once for that request and
starts up to two parallel groups of at most eight shapes. Each group runs
one kernel process, resets the OCC model between solids and limits its STEP
artifacts to 30 MB in total. Each parser handles one file at a time. Both
kernel slots stay reserved until the parallel groups finish. Only completed
meshes enter the host cache of 16 shapes and 64 MiB. After preparation the
renderer still requests and validates individual previews. Missing shapes
retry through that path. Browser previews use single shapes.

File Export selects an exchange or manufacturing format independently of native Save. `lib/export/manufacturing.ts` dispatches pure exporters for the schematic tree (`lib/schematic/netlist-export.ts`), native PCB outline (`lib/pcb/dxf.ts`), PCB fabrication and assembly, and OpenSCAD (`lib/assembly/cad/scad.ts`). Full fabrication and standalone stencil/drill archives share layer and drill generation. `server/generated/manufacturing-format.mjs` is the generated host facade and shares the project validator. `electron/native-export.cjs` validates requests, protects open sources and linked destinations, and writes one compiled file after a format-specific picker. Browser downloads use the same compiler. Source application remains a Core transaction. [Design exchange](../projects/export.md#design-exchange) · [Manufacturing export](../projects/export.md#manufacturing-export)

Drawing PNG export uses the mounted renderer's capture callback for both the
canvas menu and the scoped Agent command. `components/useDrawingImageExport.ts`
binds it to the originating project and live drawing, then invokes the existing
Electron picker through the native image port. [Drawing export](../layout/measurement.md#annotations-and-png-export)
owns capture and native output bounds.

Authenticated `/api/model-cad/preview` passes one validated object to `server/model-cad-kernel.mjs`. Fixed bundled Gmsh/OpenCASCADE construction produces analytical STEP, then the bundled STEP parser returns bounded local meshes. `server/assembly/enclosure-step.mjs` reuses the same construction for native STEP export, preserving independent bodies. Retired enclosure extensions are rejected. Preview cancellation/failure stays retryable. Meshes and preparation receipts stay outside native design and recovery. This host geometry service runs independently of simulation plugins. Treatments resolve base edges or local result-curve bounds and lengths to exactly one current OCC curve. Ambiguous or missing edges fail. [Model CAD limits](cad.md)
