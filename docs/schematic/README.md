# Schematic

[Documentation](../README.md) · [Design](../../DESIGN.md)

Edit the active sheet, navigate its instances and inspect physical connections. Changes use the project’s shared [undo history](../CORE.md#document-ownership).

| Task | Guide |
| --- | --- |
| Navigate, extract or edit a sheet | [Navigation](#sheet-navigation) · [Create a subsheet](#create-a-subsheet) · [Pins and ports](#pins-and-child-ports) · [Hierarchy and connectivity](connectivity.md) · [Native hierarchy](../projects/electrical.md#schematic-hierarchy) |
| Work on the canvas | [Drawing organization](#drawing-organization) · [Selection and edits](#selection-and-edits) · [Visibility and export](#visibility-grid-and-export) · [Canvas actions](#canvas-actions) |
| Configure a part | [Real and Virtual sections](#real-and-virtual-sections) · [Properties](../components/properties.md) · [Library chooser](../components/chooser.md) |
| Get SPICE models | [Download SPICE models](../plugins/spice-simulation.md#download-spice-models) · [Choose a local model or draft an Agent request](../components/properties.md#choose-a-spice-model-file) |
| Check the circuit | [Tags and nets](nets.md) · [Schematic ERC](../rules/README.md#schematic-erc) · [SPICE](../plugins/spice-simulation.md) |
| Use commands or queries | [Schematic API](API.md) · [Drawing API](../components/drawing-api.md) · [Drafting checks](connectivity.md#drafting-verification) |

## Schematic canvas

Wheel zoom in idle Select keeps the world point under the pointer fixed.
Within an unchanged viewport the sheet can follow a temporary compositor
transform, with its grid, hit areas and scale readout on the current pose.
Restore native SVG scale after 120 ms of rest or before picking, keyboard
edits, measuring for Fit or Find, and capturing a drawing. Active drags,
placement and wire tools use native camera updates throughout.

Fit frames visible schematic content, including rotated text and sheet
frames. A placement preview at the pointer, a highlight copy or a clipped
child thumbnail cannot enlarge the parent view. Space first
[frames highlighted nets or tags](../design/panels.md#fitting-highlights) on
the current sheet when present. Space during label
placement recenters the drawing and keeps the placement tool active.

After a drag or arrow-key move, keep the exact submitted pose visible while
Core checks the candidate. A following ordinary click or key finishes that
move before its own action. Escape can discard a pending pose. A rejected
move restores the accepted sheet. Dirty indicators follow accepted edits.

## Sheet navigation

Double-click a block in Interaction to open it. A focused block accepts Enter
or Space.
Only child sheets show a path below the Schematic toolbar. A single row
matches the toolbar height. Click an ancestor to return to its sheet.
**View → Sheet hierarchy** lists the project's sheets with ancestor names for
nested sheets. The menu and breadcrumb display the root sheet as **Home**.
Long breadcrumb paths use the available width and retain their full hover text.

Navigation focuses the destination canvas so Space fits that sheet immediately,
including its visible sheet frames and headings. Navigation retains each visited
sheet's camera, cancels provisional tools and
changes no native files or undo state. Pending Source, Properties drafts,
overlays, project close and IME composition gate sheet changes.

### Create a subsheet

**Place subsheet** shares the toolbar group with Wire and the electrical
markers. The empty frame follows the pointer on the schematic grid. Click to
place it and create the child file in one undo edit. Escape cancels placement.
Both placement and extraction use the project's
[`sheets/` directory](../projects/electrical.md#schematic-hierarchy).

The canvas selection menu offers **Create subsheet** when the selection contains
one or more components. It creates a numbered subsheet immediately at the
extracted drawing's original location or a nearby clear position. The frame
fits the extracted geometry and its pins can meet original branches on any
edge. New pins and their child ports use **Pin 1**, **Pin 2**, and so on. The
child ports leave space for visible wire leads.

Select a sheet block and press **E** to reveal Properties and focus the fields. The identity strip shows the sheet filename. **General** labels the sheet name **Reference**. [Hierarchy and extraction](connectivity.md#sheet-hierarchy-and-extraction) covers what moves to the child file.

### Sheet titles and thumbnails

Home schematic thumbnails show the root sheet's blocks, pins and connecting
wires. Discovered Example cards read the same native root drawing as Recent
cards when visible. Both retain their current thumbnail and refresh when Home
or the project list refreshes.

Sheet blocks use a solid gray outline with a light tint. Sheet pin markers,
child port outlines and their captions use a blue-gray blend of the note and
pin name colours. Both colours follow canvas brightness. Selection highlights
the frame.

Sheet titles use plain text at every hierarchy level. New names start centred
above the frame. The parent canvas and version comparison show an
inset, proportional thumbnail of the linked child drawing at low opacity.
Its crop follows the child symbols, nested sheet frames and annotations,
with wire bounds for drawings that contain only connections. Interface
markers and names stay on the main drawing. The thumbnail stays centred
in the frame, uses the accepted files for that view and clips to the block.
On the editing canvas, the thumbnail uses neutral grays at 30% opacity.
**Settings → Workspace → Schematic → Show subsheet previews** defaults on.
Turning it off hides only the inset on the editing canvas. Frames, titles,
pins, navigation, Home thumbnails and version comparison remain available.
It appears when the inset has at least 24 × 16 CSS
pixels of space. The sheet frame, title and pins remain visible at smaller
scales. On the editing canvas, the thumbnail stays outside selection,
Find, Fit bounds and drawing PNG export. Left-aligned titles and side-pin captions
use the same inset. Titles and pin captions paint above the wires. Pin captions
align with their native attachment points.

### Select, move and resize a sheet

The **Sheets** selection filter starts checked. Select and drag the sheet by
its frame through the ordinary component drag gesture.
During a connected drag or pickup, a sheet position that would alter existing
connections shows the blocked cursor and holds the validated position nearest
the pointer along the movement. Release or confirm to commit the displayed
position in one undo edit. Escape cancels the gesture.
Arrow nudges also leave the drawing unchanged when the move is blocked.

The name is a separate text target when **Sheets** and **Text** are checked.
Select and drag it using the same gesture as a component field. Its guide connects
the rendered name to the centre of the frame. A marquee can pick the name independently.
Containment accepts a complete frame or caption. Crossing accepts a touch.
Selected and keyboard-focused frames use the component
selection colour and symbol stroke width. The highlight stays outside drawing
PNG export. Sheet blocks share component selection commands.

Each selectable sheet has invisible resize targets along its four edges and
corners, with direction-specific cursors. Drag an edge to change one dimension,
or drag a corner to change both. The drag selects the sheet and keeps the
opposite edges fixed. Dragging snaps size changes to the schematic grid. The
frame stops at the limits imposed by its pins and surrounding connections,
and a corner can continue along the available axis. The preview shows parent
pins and their connected wires as they move. Release accepts the displayed
size as one undo edit. Escape or lost pointer capture cancels it.

The block menu shares **Move**, **Drag with connections**,
**Rotate selection**, both mirror actions and **Delete selection** with component
menus. **Highlight → Layout** and **Highlight → Assembly** select the linked
footprints from the whole subsheet branch when links exist. **Highlight → Source** opens the sheet block in its parent drawing file.
[Core](../CORE.md#registered-capabilities) owns the edit and connection rules.

### Pins and child ports

**General** lists pin names and electrical types in two columns, with a delete action on each row. Pin deletion runs immediately when no property edits are pending. Apply commits pending pin edits and the matching ports together. Hiding the dock retains unapplied values. Pin captions can expand a free frame edge where nearby drawing geometry leaves room. New pins are ready to wire on both sheets.

Sheet **Properties** shows the delete action at the right of the tabs.
**Add pin** uses the shared add-field action and creates and selects a new input.
Press a parent pin's square or name to select the pin. Its solid square sits
above the attached wire. The square and caption
use the component selection colour. **Properties** shows the selected pin's
name and type in the **General** tab.

The pin target stays available in Interaction and connected drag, including
while Simulation is open. Drag it, press M or G, or use its **Move** action
to reposition it on the nearest frame edge with grid snapping. When dragged by its
square or name, the pin follows the pointer displacement from its original attachment.
The caption turns to
face into the frame. The preview carries attached wires throughout the drag.
Attached parent wires leave the new edge toward the
outside, follow the exterior of the frame and rejoin the existing route. Release
accepts one undo edit. Escape or lost pointer capture cancels the move.

Inside the child sheet, click or box-select a port to highlight its marker
and name. Drag the selected marker or caption like a component to reposition
the port. Dragging, M, G and arrow nudges carry the attached wires and preserve
fixed contacts. The **Labels** filter controls both child ports and parent pins.
**Sheets** controls the sheet block.

## Drawing organization

New Agent drawings and requested redraws use compact functional blocks with
left-to-right power/signal flow. Series pins align along the main path, shunt
parts align in nearby columns, and bypass/bootstrap/feedback parts sit beside
the pins or taps they serve. Keep local wires short and orthogonal, place upright
Reference/Value fields in clear aligned positions, and use whitespace to separate
functional blocks. Labels name wired nets, power notation,
interfaces and intentional distant links; repeated pin-label islands are not the
default drawing style. Imported drawings retain their appearance for value-only
changes. The fixed [Agent drafting guidance](../../server/agent/schematic-drafting.mjs) owns
the workflow; [drafting observations and wire batches](API.md#schematic-and-component-capabilities)
provide exact anchors and review evidence through the shared Core. Readability
advice is separate from electrical rule and simulation results.

## Geometry and paint

Use an infinite millimetre canvas with 1.27 mm snap. Native Save retains loaded paper records; editor/generated content and standalone export omit paper controls. New symbols use validated catalog geometry; loaded embedded units/fields remain authoritative. Hit transformed body/pins/fields independently. Keep reference/value upright outside bodies and honor imported positions.

Examples use measured text layout without electrical/pinned-source changes. Preserve aligned virtual-source/load anchors. Voltage-source circles gain a renderer-only upright V. Physical/virtual follows assigned nonblank Footprint independently of simulation metadata. Ground, power and no-connect symbols stay neutral. Use the shared [drawing and data colours](../design/foundation.md#drawing-and-data-colours) for the rest of the drawing.

Schematic selection is blue for neutral symbols/markers/notes and stronger brightness-aware contrast for coloured geometry, retaining widths/fills/note opacity without halos. Fields select independently. Pin hit targets stay invisible in every tool; native symbol circles and solid junction dots retain their original geometry. Layout/Assembly retain hue and change contrast. Selection never exports.

## Real and Virtual sections

Schematic always displays the complete sheet subject to object and net visibility.
Real and Virtual describe [native board inclusion](../projects/records.md).
Both groups use the same selection, wire, probe and Fit rules. New GUI placements
request board inclusion. A component without an assigned Footprint remains Virtual.
Model binding and simulation tags are independent of board inclusion.

## Selection and edits

A left-to-right marquee selects objects it fully contains. A right-to-left marquee selects objects it touches. Shift adds, Ctrl/Cmd toggles, and Ctrl/Cmd+Shift subtracts. Select all respects visibility without redundant owner-field selections. Cancellation retains prior selection.

Focused bindings remain V select, H pan, W wire, A add, M move, G connected drag, R/Shift+R rotate, pickup X/Y mirror, Delete, Space Fit and standard undo/save/open. Never show hints. Inputs/modals/composition/pending Source block conflicting actions; right/middle camera navigation remains available during pickup.

The electrical marker menu uses a local label, flag and crossed pin for its three choices. Its trigger shows the active marker and reopening the menu selects that item. Layout distinguishes a bent track between pads from a drilled via. Assembly uses a bevel and a round corner for the direct Chamfer and Fillet buttons.

When placing a net label or global label, the label artwork follows the pointer
at the snapped placement position in a translucent preview. The no-connect tool
previews its cross at eligible component pins. Click to place the marker.
The **Power and ground** toolbar button opens the component chooser with the
KiCad power library selected.

Wire stroke is 0.28 mm and square-ended. Selection paints a solid stroke at the same width above adjacent wires, with a small rounded square at each endpoint. At a junction the selection colour fills the existing dot. Drawing export uses the base stroke. Continuous routing supports bends/posture reversal/Enter/double-click. Enter includes live head once. Escape cancels draft while retaining Wire; next idle Escape returns Interaction, with held repeats ignored between stages. Shift suspends attraction but retains grid/exact joins, updating stationary previews. Deliberate joins split; crossings do not connect. Junction simplification is presentation only.

When placing a symbol or dragging it directly, nearby visible pin tips snap into exact contact, including off-grid pins. Touching pin tips connect at the landing position. Direct drag and G stretch that contact into schematic wire when the pins move apart.

Direct component/label/wire drag and arrows preserve attached connections, branches, labels/no-connects and UUIDs, including collapsed leads. M leaves unselected wires; G retains connections. Selection precedes hover. Rotation/mirror/arrows stay inside one preview, committed with its generated IDs by click/Enter. Blocked poses cannot commit old previews; valid retries work. Menu pickups start at original pose and immediate Enter stays clean. Deactivation/replacement/layer changes/lost capture cancel stale gestures.

Selecting a native annotation, rectangle, polyline or text box opens its fields directly in Properties. Double-click, E and the canvas Properties action reveal the same dock. Annotations offer multiline text, position and text size. Rectangles and polylines offer position, dimensions, line style and line width. Text boxes offer both sets of fields. An axis with zero polyline extent retains that dimension. Leaving a text or quantity field commits a valid change as one undo edit. Enter in a quantity field and Ctrl/Cmd+Enter in text commit the focused change. Enter in text inserts a line break. Choosing a line style commits it immediately. Escape clears the focused draft. Hiding the dock or selecting another object retains pending draft values for that object. Select outlines by their edges and text boxes by their edges or text. Selection follows Notes visibility and the Text selection filter.

Plain annotations start with the Text field. Rectangles, polylines and text boxes start with a semibold object heading. Show Text, Text size, Line style and Stroke thickness in standalone rows where applicable. For rectangles, polylines and text boxes, put Width and Height in one two-column row. All notes end with a two-column X and Y row. Use the small UI text size for headings, labels, values and units.

Delete through keyboard/Properties/Agent removes attached leads/orphans to surviving pins/shared branches, preserving trunks/crossings. Copies get fresh IDs/references. [Core](../CORE.md) owns transaction guarantees.

## Visibility, grid and export

The main Schematic and Layout views share the [2D drawing engine](../architecture/rendering.md).
Schematic draws wires, junctions, symbol bodies and pin strokes at the same
world coordinates as their selection targets. Text, pin decorations, dashed
curves, edit handles and annotation outlines retain their vector geometry.
Switching graphics backends preserves the camera, selection, layer visibility,
grid, theme and pending edits.

Visualization opens on Objects beside Nets and Tags. The Objects tab controls References, Pin names, Pin numbers, Values and Notes with swatches. Hidden text leaves hit/selection/snapping/Fit bounds. Other fields/model names/mappings default hidden; standalone Sim.Params follows Values without duplicated resolved Value.

In Schematic, **Nets** searches the project's schematic connections by name.
Select one row to highlight the entire net on each sheet as you visit it.
Keep the original wire widths and colors of wires, junctions, labels and
connected symbols. As in Layout, fade unrelated connections and components
to 40% opacity. Ordinary selection keeps its own emphasis.
Select the same row again or use Clear net highlight to remove the highlight.
Changing the sheet set clears the net choice. Nets works without a PCB.
The eye beside a schematic net controls its wires, junctions and labels.
Hidden connections leave drawing, selection, snapping and Fit bounds.
The eye leaves the component symbols and active highlight choice intact.
This filter stays in the mounted view until the project changes. Shared net
names follow board order. Other schematic names follow in alphabetical order.
In Schematic, Layout and Assembly, right-click a net or press Shift+F10 to
open **Delete net**. Keep the original display colors. Show the affected
schematic and PCB connections in a review below search. Focus Cancel and
allow Escape to dismiss it. Enable Delete only for a valid current preview.
The [whole edit](nets.md#net-deletion) takes one undo step.

**Tags** emphasizes the wire paths between pins of distinct tagged components.
Physical paths stop at the relevant contacts, including those inside longer
wires. No extra lines appear between remote labels. Both modes preserve the
existing selection and omit inspection colors and dimming from image exports.

With Pin numbers enabled, every visible component pin shows its assigned number
even when the library hides numbers or sets their font size to zero. Electrical
markers retain library visibility. Numbers sit above horizontal pins and to the
left of vertical pins after rotation and mirroring. Visible pin names follow
the pin into the symbol. Vertical names read from bottom to top. A mirrored
symbol retains readable lettering. Net labels show unframed text and a
connection dot in the editor, placement preview and version comparison.
Global labels mask the wire behind the text. A 180° label extends to the
left of its anchor with upright text. Native label shapes remain intact.

The Schematic filters use single-line labels for All, Symbols, Wires, Labels,
Text and Sheets. Symbols includes no-connect markers, Wires includes junctions
and Text includes fields. All shows a mixed state when only some categories are
enabled. Right-click a filter to isolate its category while keeping the drawing
visible. With Simulation open, Interaction can move parameter text and explicit
Sim.Params inspection opens Properties for editing. Field drag shows a dashed
owner guide only during the gesture.

Display grid is 0.5/1/2/5/10 mm or Off, default 0.5 mm. Schematic snapping stays at 1.27 mm. All display settings remain outside native/undo/dirty state.

## Canvas actions

The [shared canvas menu](../design/controls.md#canvas-menus) offers connected Drag for electrical objects. Text, fields and markers expose their supported edits. See [PNG export](../layout/measurement.md#annotations-and-png-export) for capture bounds.

The idle Schematic blank-canvas menu has a single **Agent** entry. Hover,
click or press Right to open its submenu. Choose **Organize schematic** or
**Assign tags** to reveal the optional prompt and **Run** within that submenu.
Each action retains its own draft while the submenu is open. Run or Enter
in the prompt applies the chosen action to the displayed root or child
sheet, with or without instructions. Escape returns to the parent menu
and clears the drafts. Left in the input moves the caret.
Progress and cancellation appear on the canvas. Accepted moves animate from
their previous positions and changed wires fade in. Reduced motion shows the
accepted drawing immediately. Assigned groups appear under Visualization → Tags.
