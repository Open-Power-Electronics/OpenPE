# Measurement, annotations and PNG export

[Documentation](../README.md) · [Layout](README.md)

These view tools are shared with [Assembly](../assembly/README.md). [Design exchange](../projects/export.md) covers native-derived outputs.

[Distance measurement](#distance-measurement) · [Annotations and PNG export](#annotations-and-png-export)

## Distance measurement

Choose **Measure distance** from the **Measurement** group before History. It follows Place/connect in Layout and Solid modifications in Assembly. Finish or discard pending Assembly solid drafts first.

1. Click the start point with the left button. In Assembly the upper-left tool sheet opens before the first pick. Only its close button intercepts pointer input.
2. Move the pointer to preview the end point. Click again or press Enter to fix a valid preview. A missed surface clears the pending point. Enter cannot confirm an earlier preview.
3. Click again to start a new measurement. Escape clears the current result, then exits when empty. Toggling the tool or closing the Assembly sheet also exits. During IME composition, Enter and Escape leave the measurement unchanged.

The readout shows Euclidean distance above **Start**, **End** and **Offset**. It wraps in narrow editors. Coordinates and signed offsets use native axes and millimetres to three decimal places.

| View | Readout | Navigation while measuring |
| --- | --- | --- |
| Layout | X, Y, ΔX, ΔY and the angle from +X toward +Y. An em dash marks an undefined angle. | Middle or right drag and wheel navigation |
| Assembly | X, Y, Z, ΔX, ΔY and ΔZ. The **Estimated** suffix identifies approximate bodies. Angles are omitted. | Orbit, pan, zoom and view presets |

### Snapping and visibility

A dashed ring previews the snap candidate before either pick. Hold Alt to bypass attraction and grid snapping. Both views use an eight-screen-pixel radius.

- **Layout** converts the pointer through the current camera transform. The closest visible copper anchor, component placement centre or drawing anchor wins. Copper includes pad and via centres and tracks. Hidden component bodies supply no centre. Without a candidate, the selected grid applies. See [PCB measurement anchors](../../lib/pcb/measurement.ts).
- **Assembly** first tries the centre of the rendered component’s body bounds. Its projection must hit the same component first. Otherwise, visible vertices of the hit triangle can attract the pick. The [surface picker](../../components/assembly/model-surface-measurement.ts) and [hit checks](../../components/assembly/model-measurement.ts) exclude hidden geometry, helpers, transparent text backgrounds and transient CAD previews. Measurements describe the displayed mesh. Use the original model for analytical dimensions.

### Scale and lifetime

Endpoint circles and unnumbered perpendicular ticks follow the view. Each interval matches the editor’s lower-left scale, without minor subdivisions. Layout uses `canvasScaleLength` and the largest supported length within 100 px. Assembly uses [`modelScaleLength`](../../components/assembly/model-scale.ts) at the camera target and projects interpolated XYZ positions to preserve spatial spacing. Very long offscreen rulers thin intervals by powers of ten to at most 201 ticks.

The [two-point store](../../lib/canvas-measurement.ts) copies endpoints and rejects nonfinite or coincident completion. The [SVG overlay](../../components/CanvasMeasurement.tsx) keeps the points fixed in world space with screen-sized markers as the camera moves. It stays outside picking, Fit bounds, saved annotations and image exports. Changing the tool, document or display, or deactivating the editor, clears the measurement. It never calls Core or enters native files, undo or recovery.

## Annotations and PNG export

Comments/screenshots belong to their originating conversation, outside design
and undo. Layout marks use board/world fingerprints; Assembly marks also bind
camera/display and hide when stale. They never appear in another view. The Assembly
[annotation overlay](../design/panels.md#annotations) uses right-drag to rotate around the
orbit target with the current camera up vector and no damping. Outside a drag,
the overlay routes vertical wheel input over the drawing and pins to the same
camera controls as Interaction for both orthographic and perspective views.
Reprojection invalidates pending screen-space picks without interrupting the
drag. Only the annotation comparison rounds camera position to 10⁻⁶ mm and
zoom to 12 significant digits to tolerate floating-point drift when restoring
a preset or reversing a zoom. Agent observations are bounded. Component
proposals remain schematic-only.

[Shared annotation rules](../design/panels.md#annotations) govern element picks, marquees, eligibility changes and region captures. Saved screenshots and comments remain immutable.

Element annotations share Interaction's geometry colour, contrast, widths and
opacity, without an extra blue bounds box. Their drag rectangles share the
directional selection paint. Numbered pins and comments remain available;
explicit rectangle/freehand annotations retain their blue region marks.

The canvas context menu exposes Export image in Schematic, Layout and Assembly.
See [visibility, grid and export](../schematic/README.md#visibility-grid-and-export) for menu and gesture rules.

Schematic and Layout PNGs and annotation images use a styled SVG clone.
Capture drops GPU surfaces and restores the authored opacity of vector artwork.
It unwraps the Layout gesture viewport in place so its paths stay in board
coordinates and retain their layer order.
It does not read the screen framebuffer or depend on the active backend.

Native PNG export preserves live selection/camera/destination and omits controls,
selection paint, annotations and gestures. Longest side is capped at 4096 px:

- Schematic: complete visible content/text plus 4 mm, with theme/layers/grid.
- Layout: closed board bounds, up to 20 px/mm, with layers/grid/airwires.
- Assembly: current camera at canvas resolution with transparency in the standard
  view; Render waits asynchronously for the selected sample count before
  capturing the same studio appearance and background. Hiding the view, disabling
  Render or changing its settings, scene or camera cancels a pending render export.
  Export omits editing previews and retains the live camera and design destination.

Electron validates PNG/decoded dimensions before the picker and writes atomically;
renderer paths are rejected. Cancellation is silent; errors remain actionable.
