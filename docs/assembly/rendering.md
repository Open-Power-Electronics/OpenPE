# Rendering and image output

[Documentation](../README.md) · [Assembly](README.md)

Start with the [Assembly view](README.md). See [scene preparation](scene.md) for the interactive viewport and [verification](verification.md) for rendering checks.

[Render settings and output](#render-settings-and-output) · [Path tracing and sampling](#path-tracing-and-sampling) · [Resolution and preview](#resolution-and-preview) · [Resource preparation and reload](#resource-preparation-and-reload) · [Workers and GPU resources](#workers-and-gpu-resources)

## Render settings and output

Render enables progressive, multi-bounce GPU path tracing. A separate presentation
scene copies the current visible physical meshes into render-only PBR materials,
with studio softboxes, a procedural HDR environment and a matte floor below the
assembly. Reflections, indirect illumination and soft shadows are sampled from
that scene; no native Blender process or downloaded environment is used. Material
interpretation is a display approximation, not measured optical data or a promise
of matching Blender/Cycles output. Component colours, maps and authored opacity
remain represented without inventing a measured glass or metal classification.
The camera-visible floor keeps its full shading and contact shadows within one
assembly span of the centre. It fades to the studio background by three spans,
well inside the geometry boundary. Direct camera rays beyond the fade skip
floor shading. The responsive raster preview shares the fade distance and keeps
the private floor visible through the assembly camera's far clip.
The board worker emits no surface when clipping removes every polygon.
For example, the two short In5.Cu tracks in Battery Balancer lie entirely
inside a via drill. The via ring, pads and filled copper remain separate
surfaces. Render and the editing viewport skip meshes with zero drawable
vertices or an empty index. Nonempty malformed triangle buffers still fail
validation. No clipping result changes the stored board.

Render owns independent geometry, material and texture-state copies. Only image
bytes are shared read-only with the ordinary preview. Authored face groups are
partitioned into single-material render meshes before tracing, preserving STEP
face colours and material indices. The geometry worker decodes normalized and
half-float attributes, transforms positions and normals into world space,
reverses triangle winding for mirrored parts and retains explicit vertex alpha.
It expands RGB to float RGBA with unit alpha. Mixed painted and unpainted meshes
remain independent of merge order. The tracer follows the entry and exit faces
of closed PMMA solids using a display-only acrylic interpretation with
transmission 0.92 and refractive index 1.49. When a support touches a cover,
the tracer gives the support precedence within one ray-origin offset of the
acrylic exit. It retains the actual intersection point and depth. The same
rule applies to lighting, shadows and reconstruction guides. A ray entering
a cut edge can undergo up to 16 total internal reflections in PMMA in
addition to the ordinary surface and transmission budget. Each reflection
samples the material roughness and stays inside the solid. Longer trapped
paths stop contributing. This display approximation does not alter CAD
clearances, the editing mesh or STEP.
Generic translucent STEP surfaces retain alpha without inferring a medium.
Enabling Render while component or advanced CAD models are importing retains
the request and shows import progress. Scene copying, BVH generation, texture
uploads and tracing pipeline compilation begin only after those imports finish.
The first stationary Render tick starts linking the compute pipelines while
the studio copies the physical scene. Complete scene buffers and textures
can upload while the programs link. The guide and tracing passes wait for
both. Moving the camera before that first stationary tick uses only the
live preview.
Only successfully linked compute pipelines are reused for later Render sessions
on the same device. The pipelines contain no geometry, bindings or accumulated
samples. A replacement device links its own programs. Assigned
models that fail to import block Render until a successful retry. Re-enter
Assembly to retry failed imports.
Estimates for intentionally unassigned components remain supported. PNG export can
wait through import publication, then through convergence. Disabling Render,
hiding the view or changing the view/design basis cancels that export. Hidden
views do not start a queued Render until reactivated.
Board copper, laminate, silkscreen and multiply-painted solder mask receive
render-only physical shading. The current visible native tracks, pads, vias and pours
remain in the render scene as opaque copper. The mask is a thin pigmented
dielectric with transmission 0.26, refractive index 1.55, zero modelled thickness
and clearcoat, so covered copper remains visible through the coating. Existing
native mask apertures expose bare pads; opaque FR4 blocks internal and underside
layers. These bounded optical approximations do not change authored material records.
Vector silkscreen enters Render as physical geometry, so small ink strokes and
letter counters are sampled directly along with the surrounding board surface.

`components/assembly/model-copper-relief.ts` derives owned mask normal and clearcoat-normal
maps from the union of actual visible outer-copper triangles. Pairing requires
explicit `F.Mask`/`F.Cu` or `B.Mask`/`B.Cu` tags. The 35 µm shading height is a
display assumption, not native copper thickness or a measured stackup. It changes
normals only; vertex positions, UVs, native content and STEP geometry stay unchanged.
Each mask's optional refinement is bounded to 1,024 px longest side, 250,000
triangles, one million scanlines and 96 million filled pixels. Unsupported UVs or
layer tags and excessive work omit that normal-map refinement while preserving
the full physical geometry for path tracing.

Settings → Workspace → Render controls studio colours and light intensity across
Assembly views. Views → Render in the Assembly editor provides ticked rulers for
samples per pixel, resolution scale and light rotation. Dragging previews the selected value. Releasing
the pointer or adjusting by keyboard saves the setting without moving the
camera. Escape or an interrupted drag discards the preview. Hiding the
controls retains confirmed values.
Apply or Done saves studio edits, including Reset, and preserves the confirmed ruler values.

Changing only the sample count continues from the current image if the new
target is ahead of the accumulated samples, even after convergence. Lowering
the target to or below the current count, changing the working grid or adjusting
lighting clears the samples. Scale settings that reach the same capped grid keep
the image and accumulated samples. Changing light colour, power or rotation
preserves surface guides. Rotation refreshes the live shadow map. Changing
floor paint refreshes the guides for the new albedo. These adjustments
retain the prepared meshes, BVH and texture uploads for the unchanged scene.
Changing settings cancels a pending export.

Still images default to 64 samples per pixel and a 2× working scale. The sample choices
are 8, 16, 32, 64, 128, 256, 512 and 1024. Higher counts reduce noise while increasing
the work before completion. Each path allows up to three surface bounces
and three additional optical traversals. Each block of 64 samples uses a
fresh scramble of the light and optical sampling patterns.

Background and floor colours follow canvas brightness until overridden.
Key, fill and rim lights each have a colour and intensity. Rotation moves
the three lights together around the vertical axis in 15° steps. The three
intensities and ambient light range from 0% to 200% of their studio defaults.
Hidden views wait until visible and ordinary editing views keep their existing lighting.

The private camera includes the studio floor without changing the fitted
view. Movement, projection, size, visibility, explosion and actual
geometry or material changes restart accumulation. Selection reuses it.
Orbit, pan and wheel changes retain geometry, light maps and the acceleration
tree. Idle views resume accumulation 150 ms after the last camera change.
This allows rapid wheel events to share a live preview.

## Path tracing and sampling

The compute path builds a flat bounding
volume hierarchy (BVH) using a binned surface-area heuristic on all three
axes. On a miss, an escape offset skips the entire subtree. Leaves index
triangles in a fixed order with edges, material slots and texture coordinates.
All triangles are retained, including coincident geometry. Each input
must fit the available storage limits. For 128 or more triangles, the
[geometry worker](../../components/assembly/render/model-render-geometry.worker.ts)
uses the available [Rust tree builder](../../rust/assembly/tree.rs). It bins
all active axes in one pass and recovers parent bounds from the bins on the
first active axis. It preserves the TypeScript split decisions, primitive
order and 32-byte node layout.
Both paths enforce the 128 MiB binding budget and 65,535 triangles per leaf.

The geometry worker packs two traversal orders into the existing pair of
integer words in each node. Downward camera and bounce rays visit the higher
split range first to find blockers above the board sooner. Upward rays and
shadow rays use the forward order. Both walks share bounds and triangles.
Equal hit distances retain the original triangle order. The box test allows
0.01% of the current ranked distance plus 0.0001 mm for rounding differences
at grazing angles. The triangle test keeps the original distance limit and
acrylic contact rule. No camera data or per-ray traversal stack is needed
to prepare the links.

The compute texture path accepts
clamped RGBA8 colour and tangent-space normal maps up to 2,048 px per side.
The [shared 3D viewport](scene.md#interactive-webgpu-viewport) retries device loss once on the same
canvas. An active Render discards old samples and starts again from the current
view. Missing WebGPU, unsupported editing materials, a viewport over the device
limit or a failed recovery produce a visible 3D preview error. Re-entering
Assembly prepares the view again. A tracing-only storage, material or preparation error stops
Render and returns to editing. The user can retry with the Render button.
Neither error changes the project.

The compute integrator combines softbox samples and visible GGX normal
sampling with multiple importance sampling, a generated linear environment
and a matte plane with direct shadow rays and approximate ambient light.
Each group of four chooses the key light twice, the fill once and the rim
once. Neighbouring rays at the same path step sample the same panel using
independently shifted Hammersley points. The order rotates between groups
and path steps. Unlit panels need no shadow ray. A visibility ray can stop
at a fully opaque blocker on an accepted side. Surfaces with colour maps,
vertex colours or transmission still require ordered surface evaluation.
The 48-byte vertex record carries the opaque side and acrylic flag alongside
the material slot, normal, tint and UV. Both direct and reflected estimates
include the light selection probability. Separate
stratified choices control transmission and reflection at optical surfaces.
Lower-energy non-metal paths use compensated Russian roulette. At most one
batch of interleaved tile rows or whole samples is outstanding. A 4 × 8
workgroup traces adjacent pixels. Each submission takes entire eight-row
strips, with bounds checks on incomplete edge tiles. Queue completion
can start the next batch before another display refresh. The duration of
the full guide pass sizes the first batch. For a sample split across the
image, the scheduler uses the total trace time to aim for about 12 ms per
submission during the first six samples and 24 ms thereafter. Fast devices
can trace up to four whole samples together. A presentation boundary limits
only the current submission. The last trace batch and reconstruction use
separate submissions so motion can cancel obsolete filtering. A paused
view retains the finished integral and resumes at reconstruction. Only
the finished reconstruction advances the displayed sample count across
the boundary. The scheduler uses trace times between presentations.
The full-precision running mean stays on the device. At presentation
intervals, the first reconstruction pass reads that mean and rounds each
tap to half precision. The passes alternate between two packed half-float
buffers in 32 × 4 workgroups. The mean, two guides and two reconstruction
buffers total 56 bytes per working pixel. A draw samples the filtered buffer
directly into the WebGPU canvas texture. Ordinary frames require no CPU
readback. The batch size limits queued work but cannot guarantee a fixed
GPU execution time.

Camera samples use a digitally shifted two-dimensional Sobol sequence with
a fresh shift per pixel and 64-sample block. The first 8, 16, 32 and 64
samples evenly cover both pixel axes to reduce variation along narrow strokes.
Perspective rays transform camera-space directions directly to preserve
angular precision when the near plane is close to a distant eye.

The integrator traces the centre ray through paired CAD acrylic interfaces
before the first sample. Separate device buffers cache full-precision unit
normals and linear view depth, half-float albedo and optical strength at working
resolution. Linear depth preserves small separations far from a perspective
camera. The filter derives neighbour displacements from the pixel spacing,
the centre ray and depth differences without unprojecting each tap.
Other transparent surfaces retain their own guides. These centre samples
approximate subpixel coverage and do not resolve multiple overlapping plates.
Camera, scene and working-size changes invalidate the guides.
Four 5×5 passes at strides 1, 2, 7 and 3 reconstruct linear radiance with
normal, tangent-plane distance, albedo and perceptual-colour weights. The
dense pass smooths isolated highlights. Its wider colour window for opaque
surfaces tapers off between 64 and 256 samples. The three sparse passes use
a narrower window to preserve shadows and fine print. Their window stops
shrinking between 64 and 400 samples so gentle gradients still contribute,
then follows the inverse square root of the sample count again. At
guide boundaries the wide kernel stops and a one-pixel filter distinguishes
similar paint and normals from other surfaces. Its colour window narrows
with sample count. Edge refinement reaches full strength at 80 samples.
As noise falls, local radiance variation can
also stop the wide kernel at detail behind a translucent cover or in a
reflection. On the first pass, the horizontal and vertical colour gradients
must agree with the surrounding rows and columns before this test can
preserve a radiance edge. Later passes also require local colour deviation
above 30% of the mean in perceptual space. This reduces isolated bright and
dark speckles on reflective surfaces without blurring the geometry guides.
Thin details, specular reflections, translucent
surfaces and indirect shadows remain approximations. Filtering never feeds
back into the accumulation.

## Resolution and preview

The working grid uses 0.75×, 1×, 1.25×, 1.5×, 1.75×, 2×, 2.5× or 3× as a
limit relative to both the CSS and drawing-buffer sizes. It preserves the
aspect ratio within a 2,560 px long edge and 3,686,400 total pixels. This
allows 2,560 × 1,440 in landscape and 1,920 × 1,920 for square views.
Larger grids resolve down using the area of every overlapping source pixel.
Smaller grids use range-limited cubic reconstruction when the drawing
buffer fits the same long-edge limit. The final linear image
uses neutral tone mapping. Selection outlines, the viewport and PNG capture
share that image and retain the drawing-buffer dimensions up to the export
limit. The live preview remains until the first eight samples. Filtering
and presentation then advance in eight-sample intervals to the selected count.
The viewport queues each finished image before the next batch of rays.
Accumulation-only ticks reuse the last presentation. Explicit view updates and captures repaint,
including after reactivation and drawing-buffer-only resizes.

The live preview uses analytical softboxes and a cached depth map
for contact and penumbra shading. The floor uses mipmapped coverage at three
caster heights. Metallic surfaces reflect an analytical estimate of floor
lighting with softened occlusion across the assembly bounds. The approximation
requires no extra scene draw. WebGPU prepares shadow and lighting pipelines
for the scene. The ordinary view remains navigable during preparation.
Motion uses approximate alpha and shading.
Hidden views pause submissions. The engineering reference plane and editing
overlays are omitted from the path-traced image, while their ordinary-view settings
and the editable scene remain retained.

Render is available only without an active
CAD tool or unapplied CAD geometry draft. Starting a tool or creating such a draft
switches Render off so the editing preview remains visible. Camera, visibility,
projection and explosion remain interactive. Render defaults off and belongs only to
the mounted project's presentation through navigation. It changes no native
geometry, material records, revision, undo or recovery data. Preparation, sampling and export progress share the center of the drawing’s bottom
status row, independent of the selected Visualization tab. Completion clears the
render status text while retaining the rendered image and active mode. The Render button
retains its busy and pressed states. Errors use the [operation notice](../../DESIGN.md)
above the lower-right corner of the status bar. Dismissing an error preserves
the settings. Turn Render on again to retry. Disabling Render or disposing the view releases its GPU resources.

## Resource preparation and reload

The renderer stages visible material groups within a 7 ms frame budget, checked
between groups and during large indexed copies. A camera move retains this work.
Changed geometry, paint or framing bounds discard the unfinished partition.
The visible assembly is replaced only after the new partition is complete.

The preparation jobs live in private, disposable module workers. One rasterizes
the mask relief and environment. A second transforms and merges mesh attributes,
builds the BVH and returns transferable geometry. Both receive snapshots of
the visible render scene. Uniforms and texture storage are private to the view.
Replies never replace ordinary meshes, own a document or publish to a different
generation. A synchronous implementation uses the same algorithms in workerless
tests. Device initialization, editing pipeline warmup and live shader preparation
each have a 10-second deadline. Compute initialization has a 120-second deadline.
Disabling Render cancels preparation. These deadlines do not limit total render
time. Packed material records preserve authored UV transforms and texture slots.

The Assembly view and Render implementation load together when Assembly is first
opened. Render creates its scene and GPU resources only when enabled and model
imports have completed; retained callbacks never start a dynamic import across
a development hot update.
The retained scene also tracks its component implementation and view-ref identity,
so a hot update disposes old native callbacks and rebuilds presentation without
resetting the mounted component's drafts or external camera state.
`components/assembly/render/model-render-environment.ts` converts linear studio radiance
to half-float pixels without modifying the source image.

## Workers and GPU resources

Assembly's optional Render mode belongs to the GUI. Workbench lazy-loads the
Assembly view with its static Render dependency. Retired callbacks cannot
dynamically import a replacement implementation after Fast Refresh.
Views and Settings share the render parameter definitions in
`components/assembly/render/ModelRenderControls.tsx`. Views writes each confirmed choice
directly. The dialog keeps a draft until Apply or Done.
`components/assembly/render/useModelRenderSettings.ts` subscribes mounted views to the local
`openpe.model-render-settings` preference. `components/assembly/render/model-render-settings.ts`
validates the complete record. An unreadable record keeps the renderer on
defaults and Settings offers an explicit reset without overwriting it on
read. Render preferences stay outside project data, undo and recovery.
`components/assembly/model-studio-renderer.ts` owns the camera, preparation, convergence
and release. `components/assembly/render/model-render-scene.ts` copies visible geometry,
material state and texture transforms into a disposable physical scene. It
excludes empty meshes before material partitioning and copper relief preparation,
stages material groups across frames and releases an unfinished partition on
invalidation. Source image bytes remain read-only. WebGPU draws the live
preview and cached shadows during preparation and motion.

Two scene-scoped module Workers prepare the HDR environment and copper relief
(`model-render-images.worker.ts`) and the merged geometry and BVH
(`model-render-geometry.worker.ts`). They receive only the required geometry
and display inputs. `model-render-geometry.ts` packs transformed positions,
normals, paint slots, colours and UVs directly from shared source attributes.
`model-render-tree.ts` builds the hierarchy and `model-render-triangles.ts`
packs traversal links and triangle edges. The workers transfer the new buffers back
to the owning view. Without module Worker support the same preparation runs
in the renderer.

`model-render-webgpu.ts` binds the WGSL integrator in `model-render-kernel.ts`
to the viewport device. `model-gpu-filter.ts` reads radiance and ray-derived
surface guides on that device. `model-gpu-present.ts` resolves the filtered
image and the viewport draws selection feedback into the canvas texture.
The GPU retains the image through ordinary display. Only explicit captures
need pixels outside this path. These presentation modules have no document or
host access.
