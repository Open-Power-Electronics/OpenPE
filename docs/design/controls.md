# Toolbars, dialogs and native actions

[Documentation](../README.md) · [Design](../../DESIGN.md)

Use these interaction rules across editors. See [keyboard and focus](foundation.md#copy-keyboard-and-focus) and [panel behaviour](panels.md) for shared input handling.

[Toolbars and tool settings](#toolbars-and-tool-settings) · [Canvas menus](#canvas-menus) · [Dialogs and native actions](#dialogs-and-native-actions)

## Toolbars and tool settings

Revert project to last save uses the circular arrow immediately before Undo and Redo in all four editor toolbars. [Source](../projects/source.md#file-editing-and-previews) uses file history for drafts. File also offers Revert project to last save. A compact confirmation names the current project. Revert restores all views to the last accepted save for that project, or its opening state before the first save. It clears pending Source, ordinary-file, component drawing and editor drafts. Cancel retains the edits and the current view. An intervening save, edit or project change invalidates the confirmation. The action is disabled when the project is clean or its save baseline is unavailable.

In Schematic, Layout and editable Assembly, keep Interaction, Annotation and Review
visible together at the bottom left of the drawing status bar. The Error/Warning
summary follows the mode switch with a 4 px gap. Use compact icon buttons with accessible names and
tooltips. The selected mode has an accent icon, soft fill and a fine tinted
border. The buttons stay in place without a reveal or switching animation.

Other active drawing tools have a soft accent fill and a short accent line below the icon. Schematic, Layout and Assembly use a continuous toolbar matching the status bar height (35 px minimum, growing with text size). The tool groups share one surface without separate frames or shadows. Component drawing retains a 36 px minimum. Toolbars use 2 px vertical padding, an 8 px left inset and a 15 px right inset by default. Toolbar and History menus share a 4 px triangle inset 3 px from the lower-right corner.

Schematic, Layout and Assembly keep their controls on one row and show a horizontal scrollbar when the row exceeds the drawing region's width. In project and component drawing toolbars, shade the edges with more tools beyond them. A plain vertical wheel scrolls an overflowing toolbar horizontally. Keep horizontal and modified gestures native. When the row fits, the Plugins group aligns to the right with the drawing footer's 4 px right inset.

Grid sits at the bottom right of the drawing footer in Schematic, Layout, Assembly, Symbol, Footprint and Model. Each pane shows the current spacing in millimetres or **Off** beside the grid icon. Click or use the shared Select keys to open the menu 8 px above the footer within the drawing region. The menu marks the current selection. The selector remains available during Assembly tools.

The lower rules align when the right dock starts with Properties and the toolbar has no scrollbar.

Schematic and Layout start their toolbars with Place/connect on the left with 2 px gaps. All six editor and drawing modes place History after the other left-side controls. In the project editors, an 18 px vertical rule sits at the center height of the first control in each following group, with 8 px clearance on each side. Below 471 px of drawing width, Layout uses a 4 px left inset, no gaps between adjacent buttons and 2 px of clearance on either side of each rule, increasing to 4 px for Plugins.

The full 13-button row fits at 417 px with the same 30 px targets. The [editor modes](shell.md#editor-modes) guide positions List, Rules, Draw component and dock visibility in single and split views. Project closure belongs to the application header above. Order plugin actions and plugin-specific Properties tabs alphabetically by display name. Schematic places [Download SPICE models](../plugins/spice-simulation.md#download-spice-models) immediately after Add component in Place and connect. A sine wave inside a circle identifies SPICE models on both the toolbar and the model dialog. The Plugins group contains Pulsim and SPICE. Layout shows EMC Analysis, Layout Parasitics, Layout Thermal and Power Integrity. The Plugins group follows History in the scrollable row with the shared separator and clearance. Omit empty plugin groups.

No standalone Properties button. Review uses a magnifying glass with clock hands inside the lens on the same 15 px canvas as Interaction and Annotation. Its floating toolbar shares Annotation’s sizing and position. Both toolbars center a six-dot grip vertically along the left edge. Keep it centered as Review expands and leave space before the first action. The compact Annotation and Review toolbars share 30 px action buttons, about 10 px of visible space at both ends and the same distance from grip to first action. Center playback among the five Review actions. Keep Play centered on the expanded timeline and place **Restore this point** beside the speed control. The back chevron sits directly above the Human and Agent icons. The three mode buttons remain available in the drawing footer during playback. Drag it or focus it and use the arrow keys to move the toolbar within its drawing. Escape cancels a drag. Double-click the grip or press Home to reset the position. The [Review toolbar](../projects/version-history.md#review-mode) uses connected nodes beside rows for commits, a split frame with minus and plus for comparison, a single filled triangle for playback and a checkmark for **New commit**. The Worktree row uses the VS Code source-control structure. Use three round nodes, a balanced curved branch and the shared 2-unit stroke in a centered 20 × 20-unit optical area within the 24-unit viewBox. Adjust the geometry directly; keep node circles round. Wire follows KiCad 10’s Draw Wires diagonal and round caps. Both inherit the surrounding text color and icon size.

Keep the × exit icons on the floating Annotation and Review toolbars red in both themes, including on hover and keyboard focus.

Switching to Interaction, Annotation or Review closes the current drawing's tool sheet. Entering Review cancels provisional Layout tools without applying their previews. Suspended [Assembly feature drafts](../assembly/cad.md#workplanes-and-drawing-tools) stay mounted and hidden during Review.

### Tool sheets

Component and footprint selection use the [library chooser](../components/chooser.md). Anchor toolbar settings in the upper left of the drawing with 8 px top and 12 px side clearance. Keep the right dock available for the selected object's Properties. Assembly and Model use the same collapsible tool sheets for drawing, measurement and solid features. Collapsing a sheet preserves its fields and leaves the tool active. Prefer a shallow row, wrapping related fields together as space narrows.

Fit the content up to 720 px. Keep each label with its control, including the first field. Use the same muted color, regular weight and label-to-control gap throughout a row. In compact inline tool settings, use a 4 px gap and 30 px controls. Show each label and unit once. Keep the first field in the scrolling parameter row without a separate heading or divider.

Pin any Finish/Apply action and a single × close icon at the far right, outside the independently scrolling parameter region; controls never overlap the title, actions or sidebar. Keep all parameters, errors and selections reachable. Use one control row while it fits; primitive dimension strips wrap on narrow canvases instead of scrolling. Use a single thin border, one floating shadow and a short fade. Reduced motion opens immediately.

See [Measure distance](../layout/measurement.md#distance-measurement) for ruler placement, keyboard controls, snapping, readout and scale in Layout and Assembly.

## Canvas menus

Schematic, Layout and Assembly provide wheel zoom, canvas-menu zoom and Fit, and keyboard Fit without floating controls or a percentage readout. A stationary right click opens a menu inside the viewport. A right drag navigates the camera. The keyboard context-menu action targets the focused canvas. IME composition cannot open the menu or activate commands.

Dismiss the menu on outside interaction, resize, scrolling an ancestor of the trigger, deactivation or document replacement. Scrolling a neighbouring panel leaves it open. Return focus on dismissal.

Check the active view, selection, filters, Source and revision before running a command. Right-clicking an eligible Schematic or Layout object selects it unless it already belongs to the selection. Blank-space and keyboard invocation retain the selection.

| State | Commands |
| --- | --- |
| Idle with no selection | Fit, zoom, view orientation, [Export image](../layout/measurement.md#annotations-and-png-export) and Select all |
| Object selection | Applicable actions for that selection, including Rotate, Flip and Duplicate in Layout. Omit Clear selection. Use the shared red style for destructive actions and put Delete last when available. |
| Editing | Commands for the current tool and Cancel tool |

For editor-specific actions see [Schematic](../schematic/README.md#canvas-actions), [Layout](../layout/controls.md#picking-movement-and-camera), [Fill all zones](../layout/zones.md#manual-and-automatic-refill) and [Assembly](../assembly/controls.md#toolbar-and-retained-view).

## Dialogs and native actions

Use shared Dialog/Select, not browser alerts/ordinary native messages. Modal HTML makes background inert. On desktop, dim below the titlebar and blur only the clipped application content, excluding the caption from filter sampling even at fractional display scales. Retain the titlebar's seam-covering paint during modal display to match the native controls' rounded physical-pixel edge. The caption and native window controls retain a consistent sharp boundary without a blurred dark band.

Without a desktop titlebar, use a dimmed, blurred full-viewport backdrop. Anchored panels have transparent backdrops. On-demand dialog modules show a cancellable shared modal while loading, preserving background input blocking and focus return. Full settings and editor windows use the shared `Dialog` dimensions from `--dialog-width` and `--dialog-height` in `app/globals.css`, initially 1000 × 720 px. Library choosers, List, Rules, Settings and component-model browsers use this full mode. Compact dialogs fit their content height.

Save/close confirmations, rename forms, plugin confirmations and other short actions use `compact` at 360 px. About uses `compact` with `wide` at 560 px, including while loading. Centered dialogs leave 24 px on each side of the available viewport below the desktop titlebar. Anchored contextual panels retain their intrinsic or content-specific dimensions and an 8 px viewport margin. All modes share 10 px corners, 12 px insets, fixed headers and footers, and scrolling content. Use the shared sizing modes and common header/footer chrome.

### Moving and resizing dialogs

List and Rules place **Full screen** immediately to the left of Close. It fills the available window below the desktop titlebar with square corners and disables dragging and resizing. **Exit full screen** or Escape restores the previous size and position within the current viewport. Switching sizes preserves drafts and selections. Close dismisses the dialog in either mode, and reopening starts in windowed mode.

Every popup window, including Settings, About, library choosers, confirmations, annotations and waveform-axis editors, resizes from all four edges and all four corners. The header places Close in the upper-right corner. Resize targets stay invisible, with the corresponding edge/corner cursors and no special bottom-right mark. Dragging the titlebar moves the window with its current size and focus. Keep it inside the viewport and below the desktop titlebar.

Escape or pointer cancellation restores the position before a drag, while IME composition cannot cancel it. Dragging an edge changes that dimension; dragging a corner changes both. The opposite edge or corner stays fixed, including windows initially placed above or near an anchor. Keep the existing minimum widths and a 160 px minimum height, capped to the available viewport; anchored windows retain an 8 px margin. Content scrolls inside the resized window.

Arrow keys resize by 16 px, Home/double-click resets the original size and placement, and Escape cancels the current resize without closing the window. IME composition, including key code 229, cannot resize or reset through keyboard input. Retained dialogs keep their chosen size and position when reopened; viewport changes clamp them back into view. Window sizing is presentation state and never changes design data. `scripts/ui/workspace/dialog-resize.mjs` covers the shared resize, movement and cancellation gestures.

### Headers, footers and actions

Shared headers and footers use secondary surfaces and soft rules. Each single-row band matches the editor mode bar height (`--workspace-header-height`, normally 44 px including the outer frame pixel). Center controls with 12 px horizontal and at least 4 px vertical padding. Allow extra height for wrapped actions and titles. Headers use the heading typography token and 20 px command icons in a 28 px framed slot. Empty states use bounded, padded secondary surfaces.

Right-aligned dialog footer actions use visible labels, including secondary
actions such as Cancel and Reset. The local plugin command dialog
pairs its Run label with the [shared Run icon](../plugins/CONTROLS.md#analysis-dock).
Size all text actions in the right-hand group equally, including Refresh and
Place, disabled actions and busy actions. Use the same seven-em minimum width
and 30 px control height. Let the longest label size the group. In narrow
windows wrap the group below feedback and share the available width equally.
Compact headers use an unframed 20 px icon. Editing footers use text for the
rightmost action and 30 × 30 px icon buttons for the other actions. Analysis
footers follow the [analysis dock](../plugins/CONTROLS.md#analysis-dock) rules. Give each action a short
native `title` and an accessible name.
Keep status, progress and errors visible beside the actions. Confirmations identify
the affected document or item in a plain content row. The title, item name and
one-line summary share a text column. Header and item icons sit in a shared
column. Narrow windows provide the complete summary through its native tooltip.
Longer consequences, such as plugin removal details, expand below it.

### Native pickers and feedback

OS pickers grant access with English titles and format-specific filters. **Open project** opens a project or PCB through the [project reader](../projects/README.md#project-files) or starts [Altium Designer import](../projects/README.md#altium-designer-import) for an editable copy. File Export offers Schematic netlist (XML) for an open project. With a PCB it also lists Board outline (DXF), Gerbers, Excellon drill files, Stencil Gerbers, JLCPCB, BOM and CPL. OpenSCAD model appears when Model CAD solids exist. Save writes the current project files. Save as creates a separate copy. Selecting an export validates Source, compiles the requested format and then opens its native picker. Invalid geometry or unsupported output fails visibly before the picker. Cancellation is silent and retains applied Source. Export preserves the destination and baseline.

Routine Workbench actions complete silently, including copy, cut, save, export and draft recovery. Project action errors and warnings appear inline in the app header with a dismiss control. Contextual validation and confirmations appear with their own controls.

The Windows setup wizard uses a compact, DPI-aware native frame, Segoe UI,
neutral surfaces and the Home circuit texture. Header and sidebar icons use
square Signal E rasters at the window's display scale. Short instructions
guide users through folder selection, progress and completion. The finish page
offers an unchecked Launch OpenPE option.
