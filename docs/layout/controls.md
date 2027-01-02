# Layout controls

[Documentation](../README.md) · [Layout](README.md) · [Design](../../DESIGN.md)

See [Layout](README.md) for the corresponding geometry and editing rules and [analysis controls](../plugins/CONTROLS.md) for the dock.

[Layout visualization and selection](#layout-visualization-and-selection) · [Object Properties](#object-properties) · [Placement, routing and copper](#placement-routing-and-copper) · [Picking, movement and camera](#picking-movement-and-camera)

Entry validates pending Source and retains the board, clean state, camera, selection and tools. On first entry, Layout fits the drawing to the measured viewport and reads existing copper for display. Viewing does not synchronize packages or refill zones. [Layout](README.md) owns board authority, schematic synchronization, connectivity and collision rules.

Layout and Assembly show pending or failed footprint synchronization after a
schematic edit. Entering either view retries a failed preparation. Assembly
shows the error and Retry above the preview, keeping the scene mounted and
the camera in place. Source and close gates disable Retry. IME composition
cannot activate it.

## Layout visualization and selection

Appearance pins Layers/Objects/Nets/Tags tabs with Selection below. Layer rows activate a board layer and each eye independently controls visibility. Objects has Footprints, Pad numbers/net names, Airwires, Zone outlines, Filled zones. Filled zones shows saved copper fills; its swatch uses the board's copper-layer fill colours and opacity, split into bands for multiple layers. Layout and Assembly share one Nets list in board order.

Both use the small UI text, 26 px minimum row height, 34 px name inset and right-aligned 30 px eye controls with 15 px icons. Clicking a net name highlights that net and replaces the previous highlight; clicking the highlighted name again clears it. The active row uses the same selected fill as Layers. Its eye independently controls that net's airwires. Search/conditional clear icons stay pinned above aligned name/count/visibility columns. Omit the All nets row, separate highlight buttons and zero counts.

Keyboard clearing returns focus to search when the clear button has focus.

The Selection grid pairs All items with Locked items, Footprints with Text, Tracks with Vias, Pads with Graphics, and Zones with Rules. Graphics includes dimensions. All supported object categories, including Pads, default checked, so All items starts checked without a mixed state. All items shows a mixed state when the categories differ. Locked items defaults unchecked and remains independent of All items. Filters permit pick-through without hiding/unlocking.

Every supported object category has a Locked checkbox at the right of its identity/title row in Properties, including individual pads and mixed selections. Locked properties remain readable with edits and deletion disabled. Enable Locked items to select and unlock an object. Pad-local locks protect pad edits within the footprint; a locked footprint also prevents pad inspection/editing unless locked picking is enabled. Lock changes retain fills and commit once through Core/native undo.

Pads inspect individual footprint terminals or mechanical holes; Vias select independent plated connections through all copper layers.

The [Layout selection rules](display.md#layers-labels-and-selection) govern layer stacking and picking. Selecting a different layer cancels M/D/G and marquee gestures while retaining selection and Properties drafts. Outside routing, layer keys activate the corresponding layer. Within routing they request a via transition. Display changes never edit native board data.

## Object Properties

Layout object details use the shared Properties tab strip with 30 px icon targets at rest and single-word names. The selected tab uses the Properties surface, rounded top corners and outward curves at its base. It joins the content area across the divider, with a neutral strip behind the tabs and actions. Tab names use the editor view's slide and fade. Reduced motion shows the name immediately. The row stays within the dock and native titles retain the full names. General opens first. Only the selected panel is visible and opened panels retain drafts when switching. Left/Right, Home and End select tabs. Locked objects still allow tab navigation for inspection.

Linked footprints use [component Properties](../components/properties.md#shared-properties-panels) for Reference, Value, fields and assignment. Edit participation in Setup and SPICE parameters in Schematic. Board-only footprints show their own artwork without acquiring a schematic link. See [replacement and preservation](placement.md#editing-board-properties) for the effects of changing a footprint.

| Object | Editable fields and visible distinctions |
| --- | --- |
| Pads | General shows the owner, type and applicable schematic net. **Footprint properties** opens the owner. Edit local position, rotation, supported shape and size, drill or slot dimensions and slot axis. Custom pads retain their outline and shape. **Corners** applies to rounded rectangles. **Rule** opens pad rules. |
| Vias | Show through type/copper span; edit net, position, diameter and drill. |
| Tracks | Show net, layer, width and paired start/end coordinates in General. Omit the derived length readout. |
| Graphics | Native geometry, layer, stroke/fill and text. Selected footprint text shows its local position and text style. Reference and Value content follows the owning component or mechanical footprint. |
| Zones / rule areas | General pairs X/Y with Width/Height when available. It includes zone net and layer, or rule-area exclusions and pour clearance. Fill groups clearance and minimum width above thermals, priority, pad connections and island settings. Native corners and cutouts stay intact without coordinate lists. |

Pad inspection never exposes owner deletion. Pin identity, type, layer membership and schematic net remain read-only. The [Layout Properties implementation](../../components/layout/LayoutProperties.tsx) omits drill offset and fabrication settings. The [pad API](API.md#layout-object-properties) accepts additional supported offsets and mask, paste and thermal overrides. For pad geometry, see [Pads and net ties](objects.md#pads-and-net-ties).

Use shared typography and surfaces with soft section dividers and 12 px content insets. [Read-only rows](../../app/layout-editor.css) use two columns, muted labels, right-aligned tabular values and a 24 px minimum height. Preserve invalid or rejected inputs, composition and hidden-dock drafts. Explicit inspection reveals a collapsed dock.

## Placement, routing and copper

| Task | Where to start |
| --- | --- |
| Place a footprint | [Choose, preview and place](placement.md#placing-a-footprint). To preview an arrangement for multiple off-board footprints, enable [Show placement suggestions](../design/shell.md#layout) and [select the group](placement.md#placement-suggestions). |
| Draw tracks or add a via | Use [Route tracks](routing.md#bounded-walk-around-routing) or the standalone via tool. The [tool sheets](#track-and-via-settings) retain sizes across operations. |
| Draw a copper zone or graphic | Use [Draw rectangle or Draw polygon](placement.md#drawing-a-closed-region), then adjust width, layer, net or fill in Properties. |
| Resize a board or region | Use [rectangle handles or numeric bounds](placement.md#rectangular-outline-editing). |
| Round selected corners | Use [Fillet corners](zones.md#fillet-corners) for a polygon graphic, copper zone or rule area. |
| Reinforce track ends | Open [Teardrops](zones.md#teardrops) in the toolbar or the track, via or teardrop menu. Start with **All nets**, choose a net from **Net** or click copper. Click empty canvas to reset the scope. |
| Pour copper | Use [Fill zone or Refill zone](zones.md#manual-and-automatic-refill) in Properties. Blank-canvas actions include Fill all zones. Non-copper graphics use the native graphic fill flag. |

### Track and via settings

Use a [nonmodal tool sheet](../design/controls.md#tool-sheets) in the upper left. Routing shows **Track width**, **Diameter** and **Drill** in millimetres. All three are available before a via transition. Standalone via placement shows **Net**, **Diameter** and **Drill**. Pin Close at the right and allow horizontal scrolling when constrained.

Close, deactivation and tool changes cancel the drawing and retain settings. Modal suspension retains blocked drafts. Escape in a number field restores the accepted value and canvas focus. In a selector it closes the options first. IME composition, including key code 229, cannot apply or cancel input. Settings alone leave the project clean.

### Copper preview

During a [fill preview](rendering.md#fill-preview-worker), the proposed geometry follows the pointer while copper updates in the background. At placement the submitted pose stays visible with **Calculating copper · Esc to cancel**. A rejected calculation preserves the accepted board and leaves the input available for correction. See [Properties and Save](placement.md#editing-board-properties).

## Picking, movement and camera

The [canvas menu](../design/controls.md#canvas-menus) groups footprint actions in Move, Drag, Rotate and Flip order when available. The selected object types determine lock, unlock, transforms and removal. See [Fill all zones](zones.md#manual-and-automatic-refill) for the blank-canvas action.

Point picks follow [Layout's geometry and layer ranking](display.md#layers-labels-and-selection). When similar silk, pad and track candidates survive ranking together, a stationary click opens Choose layout object at the pointer. A press that moves more than four screen pixels on a footprint body, pad, silkscreen or courtyard moves that footprint and does not open the menu. Escape dismisses the menu and restores canvas focus. Choosing applies the original selection modifier. Right click reuses an already selected candidate when it is among the choices, opening its action menu. Hover-based tools use the same ranking with a deterministic winner. Alt retains direct picking of eligible saved fills. Embedded zones select their footprint. Dragging selected targets retains selection. An already selected track or via under the pointer keeps that drag.

Marquee modifiers match Schematic. M/rotate/flip commit the exact preview, with selection before hover. Duplicate in the canvas menu and Ctrl/Cmd+D apply the shared Layout copy operation to the current selection. Pointer Move and M keep unselected tracks fixed. On a footprint-only selection, D or the canvas-menu Drag action carries the connected track ends. [Footprint Move and drag](drag.md#connected-footprint-drag) preview the requested pose and display saved pours throughout the gesture.

Use **D** or a pointer drag for [connected track drag and Shove](drag.md#connected-track-drag). **G** edits [free-angle joints and bends](routing.md#free-angle-track-corners). **U** expands visible, filter-eligible connected copper without editing it. Selection contains only object eligibility controls. Drag uses a fixed clearance and opens no settings card.

### Canvas colours and navigation

Palette uses front/back copper, yellow/pink silk, gray fabrication outlines and magenta/teal front/back courtyards. Courtyard strokes and layer swatches share these colours. Locked objects use brightness-aware purple paint, including footprint artwork, captions and pads; selected locks change contrast within that purple. Keep the canvas free of lock icons. Exports omit lock paint. Board edges use charcoal on light canvases and white on dark canvases.

Board and footprint edge artwork use a 0.05 mm display minimum and retain wider native strokes. Display widths never change native geometry or hit targets. Zone outlines use 0.08 mm dashes without native-width changes. Coincident board copper-zone edges on the same layer share one dashed stroke, including partial overlaps. Each zone retains its full selection geometry. Captions above pads; number/net switches default on; source-hidden fields remain. Selection retains hue/width/drills/fill opacity and never exports.

See [Grid and placement](placement.md#grid-and-placement) for snapping and dot spacing and [Layout navigation](README.md#layout-tools-and-navigation) for fit, pan, scale and thermal probing.
