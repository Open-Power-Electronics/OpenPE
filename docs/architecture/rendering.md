# Shared 2D rendering

[Documentation](../README.md) · [Architecture](../ARCHITECTURE.md)

This page covers the drawing path shared by editors. See [Schematic](../schematic/README.md), [Layout preview and workers](../layout/rendering.md) and [the Assembly scene](../assembly/scene.md) for view-specific behaviour.

[Copper batches and reuse](#copper-batches-and-reuse) · [Zoom and viewport updates](#zoom-and-viewport-updates) · [Labels and compositing](#labels-and-compositing)

`components/drawing/` is a browser-only GUI adapter for the main Schematic
and PCB Layout canvases. Each visible surface requests one WebGPU device with
three pipelines sharing a shader module. Missing adapters, initialization failures and GPU errors leave SVG
visible. On device loss the controller restores SVG and tries one fresh
device. Hiding a surface releases targets, buffers and the device. Revealing it
starts a new session. Pending initialization cannot publish to a retired
surface.

On a fresh Schematic canvas, the first nonzero pane measurement sets the
viewport before the drawing mounts. This avoids laying out the full sheet
twice. Restored viewports already have a pose.

Resizing the window or [editor panes](../design/shell.md#split-editor) preserves the drawing center and scale. Resizing a Properties dock keeps the drawing under the same screen pixels.

`drawing/batch.ts` packs GPU instances and triangulates display polygons.
The WebGPU backend and Layout load it on demand. Copper workers use the same
triangulator through `drawing/copper.ts`. Workbench can retain a prepared
display without importing the tessellator or GPU pipeline at startup.
Layout groups straight and curved tracks once for SVG targets and GPU ink,
preserving their order on each layer.

Layout and [Assembly](../assembly/README.md#board-meshes-and-preview-limits) share
[display triangulation](../../components/drawing/triangulation.ts). For 128 through
400,000 vertices within ±10⁹, the Layout kernel can triangulate a planar
polygon with explicit holes. It preserves the [Earcut](../../public/licenses/earcut.txt)
vertex indices and triangle order. Bounding boxes skip runs of edges during
hole bridging. A grid narrows the search for vertices inside each candidate
triangle. The product of the hole count and the vertex count including
bridge copies must fit within 128 million. The ear search has a separate
budget of 128 million steps, grid cells and candidate points. If the module
is unavailable, a limit is exceeded or the polygon needs further repair,
Three.js processes the complete polygon. Partial triangles never reach a
display buffer. Layout checks the filled area before accepting the result.

Geometry uses millimetres relative to a local origin. Each WebGPU instance
draws a triangle strip. Triangle-only batches submit three vertices per
instance. Other batches submit four, repeating the third vertex of any
triangle to preserve paint order without adding a visible face.
The general buffer holds 12 floats per instance.

## Copper batches and reuse

Layout packs visible copper directly into seven floats per triangle, six
coordinates and the original zone slot. A 128-row color table uses row zero
for a plain solid fill. Slots 1 through 127 address both a color and a
preview mask, preserving gaps for hidden zones. Mixed colors and masked
previews use the same vertex buffer. If a visible slot exceeds 127, a
single color still uses the compact buffer and mixed colors use general
instances. The [preview mask](../layout/zones.md) has its own bounds.

Only the exact ordered keys of privately frozen display polygons in the same
slots allow reuse of the packed vertices, origin and clipping bounds.
Recoloring then uploads only the changed range of the color table. A changed
or unowned source requires repacking. Other artwork made entirely of
single-color triangles can also use the compact buffer.
Each target keeps private copies of its last camera and active mask values.
Only the span between the first and last changed floats is uploaded. Removing
a mask clears its header once. A later preview starts with a fresh upload.
The [Layout zoom pass](../layout/README.md#layout-tools-and-navigation) also uses
strips for dashed zone outlines, with coverage computed in the fragment shader.
Each frame submits all changed layers together.
Short pans can translate the existing image within a bounded
margin at the same scale. During a transient pan beyond that margin, a
geometry pass reuses its image if the previous raster covers the intersection
of the new viewport and its packed bounds including the sampling fringe.
Newly exposed ink and the grid redraw on a coverage miss. If the pixel
budget leaves no pan margin, geometry that needs redrawing can cover an
extra 6% on each side at unchanged pixel count until the pan ends. Reuse
requires matching physical and logical dimensions and both scales of the
original or expanded raster. The grid retains exact spacing. During temporary
Layout zoom a pass can reuse a fully covering image within two 1.12× wheel
steps in either direction.
Zoom-in spreads refreshes over three groups of layers. Padded views start
the groups on the second and fourth camera updates. With no margin the
first two updates start the rotation. When zoom adds passes and reduces
the available density, the first two inward steps can retain denser
crops on the same CSS viewport. The first step reserves a full attachment
for each new draw and keeps the smallest eligible resting crops first.
The second keeps at most half the remaining candidates. Every retained
surface must fit the combined pixel budget and pass the same coverage
and label checks. A reversal
through the exact native width keeps the current zoom attachments while
the observed scale is changing. A layer that loses coverage or exceeds
the scale limit always redraws immediately.
When zooming out, the compositor can draw the next two steps of coverage
around the inferred wheel anchor using the same physical pixel budget.
In either direction the raster adds 1/8192 of the projected extent at each
edge to cover rounding in pointer transforms. A reversal can return to
the pass drawn on the preceding step. Every update checks the entire
visible area and scale, including after a reversal or anchor change.
Grid spacing updates immediately.
Native rebasing redraws the exact final scale. Neither operation
uploads geometry. Edits upload changed ranges. When a vertex buffer outgrows
its initial allocation, the replacement reserves up to 25% extra space,
capped at 64 KiB of headroom and the device buffer limit. Only the current
instance count is drawn. Track previews retain unaffected
pad, artwork and fill preparations. `drawing/fill-mask.ts` packs eligible
[track masks](../layout/README.md) separately from the retained triangles. The fragment
shader clips each zone in its original drawing order. A layer that needs a vector mask
releases its GPU target and retains its pixel allowance until the pass returns.
The other layers keep their resolution and backing stores.
The combined framebuffer budget is 24 million pixels per editor, subject to
device limits. Each geometry pass crops its backing surface to packed primitive
bounds on the shared physical pixel lattice, allowing a sampling fringe.
During navigation, a crop can retain its current allocation or reserve room for
two steps of growth, rounded up to 32 pixels within that pass's budget.
When the margin can spare a device pixel, both its leading edge and the
bitmap span align to whole device pixels. Crops preserve that sampling
lattice with integer pixel offsets and fractional CSS dimensions.
When zoom has no margin and a geometry pass grows to the full viewport,
it can keep a smaller texture if each axis still supplies at least two
thirds of the requested density after the maximum reprojection. This
excludes the grid and passes with labels. Rebasing restores the exact
density and tight crop even when the last transient camera matches the
committed pose.
An unlabelled pass of 2 to 512 primitives keeps individual bounds measured
from the packed vertices, up to 16 KiB per pass. Larger passes group at
least 32 consecutive primitives per box, up to 192 boxes (6 KiB). They
submit at most four ordered ranges per layer. Original offsets and mask
slots survive clipping. The test includes the pan margin, two pixels of
sampling fringe and a float32 rounding allowance. A range intersecting
the view stays intact, even when only one primitive could be visible.
A pass outside the camera margin retains its instance buffer and skips drawing. The
grid covers the whole frame. A pass exceeding one million instances or failing tessellation
keeps its SVG paint. The display grid uses the same spacing rules as export.

## Zoom and viewport updates

Layout prepares [zoom-only passes](../layout/README.md) alongside the ordinary
geometry. Their instance buffers stay ready, with inactive canvases parked
at one pixel and zero display width. The SVG mount keeps its position when
a zoom pass starts, moves out of view or lends its geometry to another
pass. Only the HTML bitmap is hidden. The editor clips the result, so the
mount can keep a constant overflow style. At rest ordinary offscreen
crops release their placement. The canvases share the same total framebuffer
budget during wheel zoom. Where every pass fits at device density, the
editor reserves the same pan margin at rest and during zoom. Otherwise
returning to the native camera gives that budget back to the ordinary
passes and restores their resting density.

When a zoom leaves no margin, a complete group of three adjacent copper
passes can share the track canvas. WebGPU binds the fill, outline and track
buffers in paint order, each with its own local camera. The two lower
canvases stay parked and the track canvas uses one full frame within the
existing budget. Changes to group inputs or a return to separate passes
invalidate all three rasters, including the borrowed ink on the track canvas.

## Labels and compositing

Pad labels and PCB captions share a 2048 × 1024 single-channel texture.
The pipeline binds a single texel until the first label upload. New cells
on one row update just their aligned span at every mip level. A batch that
wraps updates the touched rows together. The two roles use separate font
and string caches. The browser rasterizes each distinct run at 32 px per em.
One caption layer can use up to three
times that scale during motion, then returns as a whole to native text.
The shader samples five coverage levels. Navigation reuses the
texture. Five size bands keep both lines on a pad together. As magnification
exceeds the available texel density in a band, its text returns to SVG.
When the framebuffer budget leaves no margin, a wheel gesture can
temporarily magnify pad lettering up to twice its source scale. The
settled view immediately uses the ordinary density threshold again.
Crossing that threshold in either direction refreshes the pad pass even
when its surface still covers the viewport. Each band has a separate paint
flag on the plane and a matching class on both the group and its text.
Switching one band leaves the other bands' selectors unchanged. The largest
band (over 2 mm) switches opacity to keep SVG text metrics across the first
handoff and its reversal. Covered smaller bands stay out of SVG layout and
can still share one GPU draw. Unsupported strings or a full texture
retain the whole pass's native lettering. A font load invalidates the atlas.
During zoom, the compositor skips native pad text entirely outside the
retained raster area. The envelope for each pad includes both full padded
text cells at their display positions and covers any rotation. This keeps
text at a clipped edge and across reused frames. A settled camera, layer
replacement or device loss releases the temporary exclusions. Off-screen
labels retain their SVG nodes for export.

Transparent canvases sit at their drawing positions inside the SVG layer stack.
An HTML container isolates each canvas's intrinsic size from SVG layout.
During Layout navigation, an active pass retains its SVG placement and
positions the canvas relative to that placement. Each update uses the
current crop's CSS dimensions and absolute board coordinates. A newly
visible pass establishes its own placement. Parking, returning to native
coordinates and releasing a pass clear its temporary transform.
Only successfully submitted passes suppress their corresponding vector paint.
Layout hides covered SVG shapes from painting while retaining painted-area
hit testing, explicit pointer exclusions and native labels. The WebGPU
view keeps transparent body and graphic hit targets out of paint at rest
and during navigation. For eligible captions it switches opacity on the
whole SVG group on enlargement. When the SVG shrinks below its native size,
it also hides the covered glyphs from newly exposed tiles. Export and
annotation capture restore the corresponding vector styles on their copies.
SVG retains all export text, hit geometry, guides, unsupported artwork and transient masks.
It also keeps the drawing visible during initialization or if WebGPU is
unavailable. Picking, snapping, undo, Source, connectivity and native writes
never consult pixel data or GPU buffers. [Drawing export](../layout/measurement.md#annotations-and-png-export)
owns capture.
