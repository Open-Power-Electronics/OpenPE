# Assembly verification

[Documentation](../README.md) · [Assembly](README.md)

See [verification requirements](../../AGENTS.md#verification-and-delivery) before running desktop, CAD or rendering checks.

[Preview and rendering checks](#preview-and-rendering-checks) · [Edge and sketch checks](#edge-and-sketch-checks)

Follow the [verification and opt-in requirements](../../AGENTS.md#verification-and-delivery) for native, graphical and performance checks.

| Check | Scope |
| --- | --- |
| `node scripts/ui/assembly/tags.mjs` | [Flyback tag inspection](../examples/emc-flyback.md#loop-tags) with camera, exploded pin guides, plated walls and visibility |
| `tests/assembly/gpu-viewport.test.ts`, `tests/assembly/camera-clipping.test.ts`, `node scripts/ui/assembly/compositing.mjs` | Assembly depth, shared buffer lifetime, indexed and non-indexed instance counts, transparent order and pixel parity |
| `tests/cad/geometry.test.ts`, `tests/cad/emc.test.ts`, `tests/cad/step.test.ts`, `tests/cad/kernel.test.ts`, `tests/cad/host.test.ts`, `tests/cad/scene.test.ts`, `tests/assembly/picking.test.ts` | CAD schemas/proof gates/EMC construction/native round trips/STEP/kernel transport/retained meshes/picking |
| `$env:OPENPE_TEST_MODEL_CAD = '1'; npm test -- tests/cad/kernel-native.test.ts` | Opt-in real bundled CAD kernel preview/STEP agreement, empty-result rejection and grouped versus individual opening meshes for EMC Flyback and Boost PFC |
| `tests/cad/selection.test.ts`, `tests/cad/faces.test.ts`, `tests/cad/operand-ghosts.test.ts` | Typed selection, analytic face hits/paint and selectable operand resource ownership |
| `node scripts/ui/assembly/cad.mjs`, `node scripts/ui/workspace/object-retention.mjs` | Isolated CAD focus/drafts and retained scenes |
| `node scripts/ui/assembly/cad.mjs --ground`, `tests/assembly/ground-scene.test.ts` | Fixed XY reference frame, independent visibility/Grid Off, retained resources/camera, keyboard/IME, zoom-stable centered extents and bounded compact ruler scaling without native edits |
| `node scripts/ui/assembly/cad.mjs --sketch-plane`, `tests/cad/sketch-scene.test.ts` | Live workplane coordinates/surfaces, distant-plane clipping/start alignment, draft/IME guards, camera restoration and preview resource disposal |
| `node scripts/ui/assembly/cad.mjs --color`, `tests/cad/mesh.test.ts`, `tests/cad/scad.test.ts` | Solid color drafts/preview, material reset, undo, native persistence, appearance rendering and OpenSCAD color |
| `node scripts/ui/assembly/cad.mjs --sketch-boolean`, `tests/cad/sketch.test.ts` | Contour picking, placement and dimensions, local cancellation and undo, planar Difference before extrusion, shared human/Agent command, native round trips, IME and lifecycle barriers. Native cut/volume evidence is in the opt-in kernel suite. |
| `node scripts/ui/assembly/cad.mjs --sketch-input` | Zero-offset drawing, stroke completion, direction and depth drag, isometric and focused views, local history, Escape/IME guards, extrusion Apply and native-file undo |
| `node scripts/ui/examples/emc-editing-workflow.mjs` | Offline real native Save/reopen, CAD/STEP and cross-view undo |
| `npm run examples:check-models -- --render` | Verified offline STEP assets and Assembly views of all nine examples and nine reference circuits |

## Preview and rendering checks

Assembly display groups, hidden-surface picking/Fit and material preservation are also
covered by `tests/assembly/board-display.test.ts`. Plane-aware live readouts, independent
project snapshots and unchanged-pointer notification suppression are covered by
`tests/assembly/sketch-coordinates.test.ts`.
`node scripts/ui/assembly/cad.mjs` and `npm run examples:check-models -- --render`
verify the observed editing and presentation context. Add `--studio` to the
example sweep to check all eighteen Home projects at the configured sample count, including
the live preview, actual device submissions, image change and preserved data.
CAD checks retain the canvas through Boolean operand previews, edits and undo.
The performance fixture counts visible source triangles independently of GPU
draw counters. `node scripts/ui/assembly/preview.mjs`, `node scripts/ui/library/details.mjs`
and `node scripts/ui/schematic/component-drawing.mjs` exercise the library,
footprint and standalone STEP surfaces on actual WebGPU canvases.

Render scene/material isolation is covered by `tests/assembly/render-scene.test.ts`;
bounded outer-copper normal maps and unchanged native geometry/UVs are covered by
`tests/assembly/copper-relief.test.ts`. Renderer lifecycle handling is covered by
`tests/assembly/studio-renderer.test.ts`. The geometry, BVH traversal, camera bounds,
material and compute packets are covered by `tests/assembly/render-geometry.test.ts`.
`tests/assembly/geometry-kernel.test.ts` compares packed triangle and tree
bytes, exploded poses and mesh limits across both implementations.
The browser-only `node scripts/ui/assembly/render.mjs` checks tracing and
PNG output, camera/material preservation, IME, retained display state and
release across toggles. Its fixture checks floor grain, 1/4/8-pixel residuals
on metal/translucent/PCB surfaces, authored colour-edge contrast and the
contrast between the counter and fine strokes of a 1 mm silkscreen glyph;
`--high-dpi` checks the same fixture at 2× device scale. Both variants check
the bounded supersampled tracing target and unchanged export dimensions.
The small fixture checks the total size of full-resolution storage buffers.
It reads the unfiltered float32 means at the first and final sample to
measure accumulation independently of the filter. Holding publication of
the real linked shader verifies that scene uploads can finish before the
first guide submission. The visible pixels stay unchanged and preparation
continuations do not redraw the raster scene.
Increasing the target from 8 to 128 must trace exactly 120 more samples per
pixel and retain the guides. Pausing after the final trace submission
must defer the four filter passes until reactivation, without tracing
any pixels again or announcing completion early. Moving from 2.5× to 3×
at the same capped size must preserve samples. Changing the working size
retraces the entire grid.
Resolution and lighting changes must retain the scene upload and cancel a
pending export. Rotation redraws the shadow map
without retracing surface guides. With all lights, ambient light and the
background set to black, the non-emissive fixture must return zero linear
radiance while retaining both shadows and guides.
Delayed component/CAD fixtures verify import progress, no premature Render
allocation, failed-import retry, hidden completion, export cancellation on view
or document changes and successful export after import and convergence.
Its fixed STEP fixture does not validate native model parsing,
desktop integration or equivalence to a Blender render.

`node scripts/e2e/assembly-render.mjs` exercises the current
production build in a private Electron profile with the original EMC Flyback
example. It records separate board and enclosure hashes and checks that
every CAD body reached the viewport. Compare timings at fixed geometry.
It measures board worker startup, checkpoints, first submission and
the following animation callback, import, button feedback, first live frame, samples,
completion, orbit and wheel latency, preserves screenshots and compares
the full native file set. The test observes the actual canvas context and
device submissions for ordinary editing, live preview, tracing and display.
Healthy runs require one device, no readback allocations or off-device copies
and no WebGL requests. The private profile starts with the default Render
settings. Use `--samples=64 --scale=1.5` for a fixed 64-sample comparison
at 1.5× resolution. Both options are independent. The script selects the
requested values in Settings before opening the example and checks the
actual target, completed samples and size of the filtered WebGPU image.
`--unavailable` checks the message and manual retry.
`--edit-loss` destroys the editing device and `--loss` destroys it during
sampling. Each verifies WebGPU recovery on the original canvas and completion.
`--storage-limit` constrains the tracing buffers and checks a visible error,
continued editing and a successful retry after removing the constraint.
`--detail` also captures the settled close-up. Add `--window-input` for direct
window zoom in Render and ordinary orbit, pan, zoom and picking. The test
records delivery through two animation callbacks and the return trip.
`node scripts/ui/assembly/render-performance.mjs` also forces an unsupported
material and verifies the error, retained pose and subsequent retry. Add
`--local-surfaces` to exercise cooperative board preparation and component
decoding without workers.
Run graphical checks individually and obtain authorization for desktop checks.
`node scripts/ui/assembly/render-guides.mjs` separately checks real GPU guide
depth/albedo through alpha-test apertures, preserved narrow HDR marks under
first-surface optical guidance, coverage behind acrylic, synthetic-noise
reduction and GPU release. An eight-pixel shadow must retain more than 0.065
of its original 0.09 linear contrast without a material or depth boundary.
The same noisy signal on a uniform plane must
reconstruct consistently before and after tilting it in an off-axis perspective
view.
An oblique view of a flat acrylic plate with a position-encoded surface behind
it checks every centre ray against Snell's law. Float depth checks the refracted
position independently of half-float colour quantization. The same check
uses a flush backing in both mesh orders and a separate 0.01 mm air gap.
Another test views an emissive patch through a 2 mm plate edge after at
least six total internal reflections. The fixture also measures the linear
input to the denoiser for three coincident red, green
and blue softboxes.
It checks each channel against the expected floor illumination at eight
and 64 samples to catch incorrect light selection weights. A blocker above
the camera tests opaque, culled, translucent and alpha-test shadows. Emissive
strips and rectangles with one-eighth pixel coverage test the unfiltered
camera samples at 8, 16, 32 and 64 samples, plus a distant perspective view.
Shifting that view checks the linear guide depths of the strokes and floor
at 2,000 mm and 2,001 mm with a 0.001 mm near plane. Two overlapping
emissive planes in separate leaves exercise both BVH traversal orders.
The guides and unfiltered samples must agree on the first face at equal
depth and on the nearer face across a 0.01 mm gap from either side.

`node scripts/ui/assembly/render-hmr.mjs` exercises real Next/Turbopack hot
updates in a private source copy, including retired callbacks, Render toggles,
preparation, hidden views and retained drafts/camera/native data. It never edits
or reloads the running development app. Its two-sample fixture checks lifecycle,
not image quality.

## Edge and sketch checks

`node scripts/ui/assembly/cad.mjs --edges` exercises single-edge fillets
on a box, cylinder and drawn extrusion, precise movement, ordered Difference
and native undo. The `--sketch-boolean` check also drags a circular pattern
on rotated stock and applies an array of four-corner XZ windows. Set
`OPENPE_TEST_MODEL_CAD=1` to use the bundled CAD kernel in either check.
The default isolated browser checks substitute geometry.
