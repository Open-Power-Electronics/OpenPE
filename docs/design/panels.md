# Panels, selection and annotations

[Documentation](../README.md) · [Design](../../DESIGN.md)

For project-specific editing fields, see [component Properties](../components/properties.md), [Layout controls](../layout/controls.md) and [Assembly controls](../assembly/controls.md).

[Properties, Visualization and Selection](#properties-visualization-and-selection) · [Panel find](#panel-find) · [Cross-mode component highlighting](#cross-mode-component-highlighting) · [List](#list) · [Annotations](#annotations)

## Properties, Visualization and Selection

These sections always appear in that order, with headers above independently scrolling content. They start open in the ordinary dock. Opening a plugin panel reveals the sidebar and moves the sections to the bottom, where they start collapsed and can expand independently. The panel fills the space above them. Closing the panel restores the ordinary section layout and expansion.

Empty Properties panels use a centred icon. Its accessible name describes the available selection targets, wire inspection or how to leave annotation mode. Properties, Visualization and Selection headers match the status bar height with control-size semibold text, subtle panel surfaces, 12 px horizontal insets and soft top/bottom rules.

Hover uses the shared neutral surface-hover fill without darkening the separator.

- Editor plugin title bars share the dock header minimum height and use 12 px horizontal insets. Longer titles wrap as needed.
- Visualization and Selection fit their content at the bottom with internal scrolling. In the ordinary dock, Layout Visualization is capped at the smaller of 320 px or 40% of the sidebar height. The Layers list shows up to nine rows before scrolling. Other Visualization panels and Selection are capped at 60%, and expanded Properties fills the remaining height. With a plugin open, each expanded section is capped at the smaller of 240 px or 22% of the sidebar height, with its header always visible. Properties bodies hide scrollbars while retaining wheel, trackpad and keyboard scrolling; overflow never narrows or shifts their fields. Collapsed sections reserve only their headers; when Properties is collapsed, the ordered stack stays at the bottom.
- Collapsing, hiding and view changes retain settings, expansion and mounted Properties drafts. Expanded sections permit canvas interaction. Unhandled Escape collapses the focused section and returns focus to its disclosure; input draft handling and composition take priority.
- Explicit inspection reopens Properties and its dock; ordinary Schematic selection retains dock visibility. Wire selection alone does not inspect it; double-click/E does.
- Source has no display sections; Assembly without a PCB has no display drawers. Layout Visualization contains Layers/Objects/Nets/Tags without a separate Appearance heading. All three Visualization panels use compact, labelled card tabs in the editor view style, with rounded tops and an accent-coloured active tab joined to its panel. Visibility toggles and Assembly view actions keep Visualization open.

### Visibility and selection controls

Schematic and Assembly Visualization follow Layout's visibility rows: the shared UI font at secondary size, 26 px minimum rows, shared control corners, 14 px bordered colour swatches and right-aligned 30 × 26 px eye controls. The first column uses a 12 px leading inset and a 34 px text alignment across headers, visibility rows and Selection. Center a muted 5 px dot in the leading space of each net row in Schematic, Layout and Assembly. Use the profile accent when the net is highlighted.

All three Selection panels use a compact two-column grid with the same typography, 14 px leading checkboxes, 26 px minimum rows, 8 px label gaps and 4 px vertical / 12 px horizontal insets. Checkboxes use transparent interiors and thin outlines. The outline is neutral for unchecked filters and takes the profile accent when checked or mixed, with a matching check mark or dash. Keyboard focus highlights the row.

Each view retains its own supported display/filter categories; Schematic and Assembly visibility rows toggle across the full row.

### Tag highlighting

Visualization → Tags opens directly on the tag list with color, name and pressed state. The name toggles highlighting. Right-click a custom tag or press Shift+F10 to access **Delete tag**. This removes the tag from every component in one undoable edit. Select the swatch to open the shared color palette and an inline HEX field. Selecting a preset updates the tag immediately.

Custom adjustments commit together when the palette closes. A valid HEX entry commits on Enter or blur. Each color change updates all members in one undo step. Choosing the current color leaves history unchanged. Escape in the HEX field or a second click on the tag swatch dismisses the draft. Keep invalid text across tabs and views and block stale edits. Tags without a current member have a read-only swatch.

Select a tag to highlight it across the three drawing editors and clear their net highlights. [Source](../projects/source.md#component-highlights) marks matching native records in the open file. Highlighting a net in any editor clears the shared tag. Switching tabs leaves the current highlight unchanged. Clearing a highlight leaves the previous choice off. Selecting another replaces it. Activating the pressed row clears the highlight and keeps keyboard focus there.

Hover over the name for up to 24 component references. Keep geometry warnings and edit errors inline. Schematic uses the tag color for members, connecting wires at their original widths, junctions and participating labels and power symbols. Schematic and Layout keep unrelated geometry at 40% opacity. Layout highlights [component bodies](../layout/display.md#tag-connections), participating pads, drills and references without adding a frame. [Routed connections](../layout/display.md#tag-connections) follow the board’s actual bends, widths and via sizes.

Only airwires use dashed pad-to-pad lines. Interactive Assembly tints matching component models and projects the [tag connections](../assembly/README.md#assembly-tag-inspection) onto the 3D board. By default, matching components remain more visible than other parts. Render and image exports omit the highlights. The highlight belongs to the mounted project across editors and leaves selection, camera, design data and undo unchanged.

Keep Visualization → Tags free of layer legends in Layout and Assembly.
Layout Parasitics shows layer swatches in the measurement results. With
several layers present, press a layer name to bring it forward and dim the
others. Press it again to restore the stack.

For [tag connections](../layout/display.md#tag-connections), the layer color follows
the outer edges of traces and pads within their native outlines. Draw the tag
color across the middle 74% of each trace and the inset pad faces together so
their joins stay continuous. Vias and dashed airwires retain the tag color.
Each sheet has a tag tint
with a layer-colored outline and hatching. Front and back hatching slopes in
opposite directions. Inner layers use distinct angles. Layout uses 92% overlay
opacity for traces and contacts and 80% for the sheet group, with a 48% pattern
background for an effective 38.4% tint. Assembly starts at 90% and follows the
Workspace transparency preference. The overlay has uniform opacity through bends. The highlights are static. In Assembly, shade the open rim and both sides of each [plated barrel](../assembly/README.md#assembly-tag-inspection) in the highlight color. Exploded views show static guides to displaced pins.

### Fitting highlights

Clicking a net or tag name to highlight it returns focus to that pane's canvas.
Keyboard activation and clearing the pressed row keep focus on the list.
Press Space on the active canvas to center and scale the visible highlighted
geometry, including offscreen members and connections on the current sheet or
board. Leave room around small targets such as a single pad. Assembly keeps
the current viewing direction and projection. The other pane, selection and
undo history stay unchanged.

With no visible net or tag highlight, Space uses the editor's usual Fit action.
Ordinary selection alone does not change the target. Input fields, dialogs,
composition and Assembly sketch tools retain their keyboard behavior.

### Selection and drag preferences

Filters change selection eligibility without hiding geometry or changing electrical targets. They cancel conflicting gestures and remove ineligible selection.

Schematic and Layout retain the shared persisted left-button drag behavior. The default drags an already selected object and starts a selection rectangle over empty space or a non-footprint hit. A press that moves on a footprint body, pad, silkscreen or courtyard moves that Layout footprint, including when it is not yet selected and copper lies under it. A stationary ambiguous click still opens Choose layout object. Drag-any and selection-only preferences still apply; selection-only never press-drags. Modifier selection remains available in every mode. Selection contains only selection eligibility controls.

See [component Properties](../components/properties.md#field-groups-and-focus-order) for field layout and [component models](../components/properties.md#footprint-and-model-assignment) for the STEP chooser and placement controls.

## Panel find

Ctrl+F or Command+F opens a compact Find bar in the Agent transcript or Preview drawing/code area, selected by the current pointer position. In Preview, anchor the bar inside the upper-right corner of the active canvas or Source code area, excluding the Properties dock and application header. With no pointer in either pane, use the focused pane, preferring Preview when neither has focus. Edit → Find uses the same routing, treating its caption and popup as outside both panes. Find is non-modal and has no separate window or result dialog. Repeating the shortcut or Edit → Find in the same pane selects its current query. Choosing the other pane moves the bar and clears the previous pane's highlights and query.

Search only the active conversation's rendered transcript, the active Schematic/Layout SVG or rendered Source code. Assembly searches current eligible scene objects through its local metadata adapter: component Reference, resolved Value and Footprint ID, plus CAD solid name and shape kind. Count each matching Assembly object once, even when several fields match. Exact solid names and component references come before substring matches, keeping scene order within each group.

Preview excludes toolbars, Properties/Visualization/Selection docks, simulation controls/results, Source file navigation and code gutters. Skip hidden editors, collapsed/clipped prose, inputs, the Find bar itself and non-content markup. Rendered Schematic and Layout text remains searchable outside the camera viewport so zooming does not remove other occurrences. Do not inspect underlying messages, native file sets, other conversations or other projects. Lazy or virtualized prose that is not rendered contributes no matches.

Assembly includes visible component meshes/estimates, native mounting holes and rendered CAD solids; hidden components, hidden/transparent/pending solids and disabled body selection contribute no matches. Assembly search never scans model bytes, logs, sidebars or another scene. Search creates no Core observation/mutation, host read, grant, index, undo entry, recovery field or dirty state.

The bar is 240 px wide, capped to its containing area with 8 px side margins, and uses 26 px navigation buttons. Agent Find sits at the upper-right of the conversation transcript, with a 4 px placement offset below the header and an 8 px right inset. The bar moves and fades over 180 ms on opening and closing, with immediate changes in reduced motion. Preview Find sits 4 px inside the top of the canvas/code area and follows its bounds as docks and toolbars resize.

It contains a literal case-insensitive query (up to 512 characters), current/total occurrence count, Previous match, Next match and Close. The placeholder identifies chat or view. Hide the count until text is entered. Distinguish zero matches with error text colour and an accessible description. Highlight occurrences in place with a stronger, underlined current match; bound highlights to 1,000 and show a plus sign when truncated. Enter/F3 advances and Shift+Enter/Shift+F3 reverses, wrapping within the selected pane.

Pointer navigation keeps query focus. On Schematic and Layout, locating a match selects its eligible object and fits that object and its matched caption into a centered, readable camera view with surrounding context. Assembly uses the same compact bar and navigation keys, selects and highlights the matched component or CAD body, and centers/zooms the current scene while retaining camera orientation and query focus. Empty or loading scenes show zero matches; scene changes refresh results without automatically moving the camera.

Component fields locate their owning symbol or footprint.

Resolve only the current rendered target, respecting visibility and selection filters; pending Source, inactive views, modal overlays, PCB synchronization and active tools block camera navigation. Camera and selection changes preserve native content, undo and dirty state. Reveal prose and Source matches only in that pane's scroll containers, centering offscreen matches vertically and keeping them below Find, while respecting code gutters. Agent navigation pauses automatic following without changing disclosures or another reader's position.

Escape closes the bar, clears its highlights and restores the invoking control without changing its draft, caret or editor state.

Composition, key code 229 and repeated navigation keys cannot open, navigate or close Find. The bar and its query/highlights disappear when its editor/session changes, its project deactivates or another modal opens. Live DOM changes refresh only the open pane's rendered matches without automatically scrolling to a different occurrence.

## Cross-mode component highlighting

With one component selected, open **Highlight** in the context menu and choose another editor. Hover, click or press Right to open the submenu. Left or Escape returns to Highlight. Each destination uses its view icon. Schematic fields resolve to their component. [Source](../projects/source.md#component-highlights) locates the native record. Drawing views center the linked symbol or footprint and dim unrelated components without adding a frame. The explicit component jump takes precedence over a delayed initial whole-schematic Fit. Red locator markers belong to rule-check locating. Assembly retains its camera orientation while centering the component. Highlighting uses native `symbolId` associations. Board-only footprints can highlight between Layout, Assembly and their PCB record in Source. Missing, ambiguous or removed associations disable the relevant action with a full hover/accessibility explanation.

Pending Source, project close, PCB synchronization and unapplied Assembly drafts block cross-mode highlighting. Re-resolve the current target before navigating and guard the resulting focus request by project revision, active editor and board identity. Navigation, deactivation and another dialog revoke pending requests. Respect destination layer visibility and selection filters; Assembly reports when its component display or selection is disabled rather than changing those settings. The operation changes presentation only: preserve native bytes, undo, dirty state, placement, copper, models, fills and resource caches. Reuse the existing 2D focus and Assembly footprint-centering adapters without adding document mutations or resource fetches.

## List

List includes components from the entire open project, starting at **Home** and following every nested [sheet instance](../projects/electrical.md#schematic-hierarchy). Each instance of a shared drawing has its own rows. Matching references stay separate. Multi-sheet projects automatically show a searchable, sortable and filterable **Sheet** column with the same paths as **View → Sheet hierarchy**.

Double-click a component row to locate it in the active editor. In split view this follows the active pane. Single-click the row or activate its reference to open three **Locate** icons for Schematic, Layout and Assembly. If the active destination is unavailable, double-clicking opens the same popup with unavailable modes disabled.

Hover over an icon to see its action and editor name, for example **Locate at Layout**. Left and Right move between available destinations. Escape returns focus to the reference. The pencil next to the reference opens Properties on the owning sheet even for hidden layers.

**Schematic** opens the owning sheet, enters Interaction, centers the symbol and focuses the canvas. **Layout** and **Assembly** use [component highlighting](#cross-mode-component-highlighting) and need one linked footprint. When **Source** is active, double-clicking opens the symbol record in its owning schematic file. Navigation checks the sheet and symbol identities, project revision, active project, input composition and key repeat.

**Columns** offers ten checkboxes. Ref. stays visible. Value, Footprint and Model start visible. Price, Source, Manufacturer, MPN, Library, Side and Datasheet are optional. Model lists the filenames assigned to the linked footprint, and Side uses its board placement. Library shows the symbol library namespace. Price and Source show the project's own fields without requesting catalog quotes. Missing data displays a dash.

Drag a heading to move the column, or focus it and press Alt + Left or Right. Drag its right edge to resize it. Left and Right on a focused divider adjust the width by 16 px. Escape or pointer cancellation discards a drag. Double-click the divider or press Home to restore automatic sizing. Reopening a saved project restores its [column choices, order and widths](../api/http.md#appearance-settings). **Columns → Reset** restores all three defaults.

Search matches visible data by trimmed, case-insensitive substring. Enter in Search locates a single match in Schematic. **Filters** toggles the column inputs. Active filters combine with each other and Search. Use `=R1` for an exact match, `=` for empty cells, or comparisons such as `>=1uF` for Value and `<0.50` for Price. Hiding a column removes its filter and sort. **Clear column filters** keeps the search query.

Click a data heading to cycle through ascending, descending and original project order. Sort references naturally, group recognized numeric values by unit or currency and leave missing values last. The toolbar and headings stay visible while scrolling. Horizontal scrolling stays inside the table and pins Ref. when it is first and there is room. Reopening clears search, filters and sorting. These controls never edit the design.

## Annotations

Schematic, Layout and Assembly share Interaction and Annotation modes within each open project. [Review mode](../projects/version-history.md#review-mode) is the third switch on the drawing footer. Source hides the switch and preserves the Interaction or Annotation choice. Switching views keeps marks on their originating drawing. Exiting Annotation or choosing an interaction tool returns the project to Interaction. Analysis picking and pending Assembly edits retain their own tool restrictions.

Annotation uses six icons for element, rectangle, freehand, visibility,
clear and exit. Omit the status caption, count and list button. Keep
numbered pins keyboard-reachable and clamp the nonmodal input to 340 px.

- Schematic and Assembly element annotations use blue outlines following visible geometry, including curves/irregular shapes; captures retain the outline without a rectangular element frame.
- Layout element annotations share Interaction's geometry colour, contrast, widths and opacity. They do not add a blue bounds box.
- Element drag rectangles share the view's selection paint and directional dashes. Explicit rectangle/freehand annotations retain blue region marks.

Comment text stays local until Add, Update or Enter accepts it into the Agent composer. Shift+Enter inserts a newline; Escape discards the unaccepted local draft. Composition cannot commit.

Accepted comments queue without auto-submission, up to four immutable screenshot attachments in the originating session. Preserve IDs/properties/view/fingerprint and stale previews; Source blocks capture/hidden geometry cannot contribute. Send submits pending attachments. Retry reuses only the attachments from the chosen message. Marks never edit/dirty/undo/export geometry.

Schematic and Layout annotation element picks and object membership follow Selection eligibility. Layout element picks share Interaction's point ranking and three-screen-pixel surface tolerance. Element marquees share its directional geometry and layer eligibility. The element tool creates no annotation when a click or marquee finds no eligible objects. Changing filters clears ineligible live highlighting and rejects captures started under older eligibility. Saved screenshots and comments remain previewable. Explicit rectangle/freehand tools may capture regions without eligible elements.

Schematic/Layout marks follow world geometry. In Assembly Annotation mode, left-click or drag to annotate. Right-drag to orbit the same target without changing the zoom or leaving Annotation mode. Show a grabbing cursor during rotation and stop on release or Escape. Scroll over the drawing or a pin to zoom as in Interaction mode. Ignore wheel input during a drag and keep scrolling in the comment editor and list local to those controls.

Assembly captures the current camera and hides screen-space marks when the camera, projection or display changes. Images and comments remain available. Returning to the matching view restores the marks. Never cross-render views. Use centered 32 px crosshair and ordinary grabbing on pan.

With Solids enabled in Assembly Selection, click a visible CAD solid with the element tool to attach that solid and its rendered outline. The click resolves the front visible object using Assembly's depth-ordered picks. Rectangle and freehand tools continue to capture screen regions. A saved solid attachment retains the original solid ID, name and captured properties when its appearance or geometry changes.
