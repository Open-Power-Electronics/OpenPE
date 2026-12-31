# Drawing symbols, footprints and models

[Documentation](../README.md) · [Components](README.md) · [Design](../../DESIGN.md)

Draw component keeps a local draft until publication. See [drawing commands](drawing-api.md) for embedded geometry and [component STEP models](../assembly/API.md#component-step-models) for 3D resources.

[Draw component](#draw-component) · [Symbol, Footprint and Model tools](#symbol-footprint-and-model-tools) · [Drawing selection and editing](#drawing-selection-and-editing) · [Publishing a drawing](#publishing-a-drawing)

## Draw component

The Draw component toggle exchanges Schematic with Symbol, Layout
with Footprint and Assembly with Model. Source opens Symbol. The drawing region
is named Draw component. Keep the conversation
and application header accessible and retain the underlying view. Fade the drawing editor in over 180 ms once it has mounted. Fade it out over 150 ms on return. The canvas, labels
and Properties dock keep their normal sizes throughout.
Reduced motion switches immediately. Focus the selected drawing tab on entry
and return focus to the toggle on exit. Use the toggle to open
the editor view paired with the current drawing tab. Escape after dismissing
active tools and menus returns to the underlying view.
The drawing header always shows the Symbol, Footprint and Model names, including
in split panes. Match the project tabs’ icon size, vertical alignment and semibold
labels. Tighten the gaps and padding as space decreases. Hide the icons in very
narrow panes to keep the names readable. If the controls no longer fit on one
line, keep the tabs above the drawing and move the actions above them.
Symbol uses a broad IEC resistor outline
with two leads and no internal detail. Add component and the
empty schematic Properties panel share this icon. Its toolbar glyph is 19 px.
Footprint uses the chip package icon shared with Place footprint.
The main Layout mode retains the circuit-board icon. Model uses a single extruded L-shaped bracket shared with the component model chooser.
Drawing tools use icon buttons with accessible names and action-only hover
labels. Import drawing shows library spines with a magnifying glass. Pin shows an open
connection point and a lead meeting the symbol edge. All three drawings use a
separate drawing region and right Properties dock with the same Properties gutter
as the project editor. The dock shares the project editor's header colours,
disclosure arrows, field colours and empty state. Selecting geometry fills its fields without changing
the canvas bounds. Changing drawings uses a brief fade over the drawing area while the
header stays in place. The drawing workspace and its originating editor share
the right sidebar visibility and preferred width. When opened from Source,
drawing uses the Schematic width. Drag the shared gutter or use its resize
keys to change the width. Toggle right sidebar moves the dock and drawing
boundary together over 180 ms and keeps the property fields mounted when closed.
Window resizing follows the available width directly. Reduced motion makes
both switches immediate.
The dock narrows with the workspace so the canvas stays usable at smaller
widths. The mode bar aligns its right-hand controls to the width of the dock.
The component name comes first, followed by New drawing, Save project, Place, Draw component, Split editor and Toggle right sidebar. Align the last three buttons with the [project editor](../design/shell.md#editor-modes). Actions have 30 px targets and 4 px gaps. Standard icons are 17 px.
New drawing uses a borderless plus icon with a New component tooltip and an 8 px
gap to the name field. It starts a clean component draft and confirms before
discarding pending changes. Save project uses the same action
as File → Save. Place uses a 19 px operational amplifier with a sharp-cornered
hollow down arrow over its lower-right edge. A transparent gap separates the
overlapping strokes. Place commits the current drawing and its companion assets
when needed and returns to Schematic. It retains other drafts for project Save. Placing an
already committed drawing returns without another edit. The status
row shows Placement when available at the left, using a datum mark framed by
four corner brackets. Live drawing coordinates sit at
the centre and the grid at the right. Match the main editor's coordinate typography. Symbol, Footprint and Model share the Grid selector and
spacing of Schematic, Layout and Assembly respectively. All start at 0.5 mm
with default preferences. Off hides the dots or lines and keeps the current
snap step. Model reports the two coordinates of the active local workplane.
Schematic, Symbol, Layout and Footprint share the lower-left millimetre scale.
Model shares Assembly's three-axis ruler.
Each pair uses the same canvas insets. The rulers follow the current camera
scale and stay visible with the grid switched off.

### Split drawings

When a PCB is available, **Split editor** or `Ctrl+\` opens a second drawing beside the current one. Symbol opens with Footprint. Footprint and Model open with Symbol. Both panes edit the same component draft. The component name, New drawing, Save project, Place and Draw component stay together above the two tab strips. Place and the return to project view follow the active drawing.

Each pane has its own tools, status bar and Properties toggle. Click or focus a pane to activate it. Selecting a tab open in the other pane swaps the drawings. The divider, dock visibility and pane close controls follow the [split editor](../design/shell.md#split-editor). Closing one pane keeps all drafts and restores the single drawing's sidebar preference.

## Symbol, Footprint and Model tools

Symbol, Footprint and Model share one outlined component name field without a
file suffix. Empty drafts show the next numbered name such as Comp1 or Comp2 and
save with that name when left blank. An imported drawing can supply the name.
An existing footprint retains its native library ID. Properties and
Visualization use the shared collapsible sections. Symbol uses Schematic role and pin label colours and
can show or hide graphics, pins, pin labels and the origin. Footprint shares the
Layout palette. Layers lists individual copper layers from the project stack
and native technical and user layers. Artwork can change layer in Properties.
Objects controls pads, pad numbers, drill holes and the origin. Pad visibility
also follows the visible layers on which the pad is rendered. Model places its
orientation presets in Views and uses Assembly colours for solids, edges and
footprint pad guides in Objects, alongside the shared reference plane. Visible
objects are eligible for picking and moving. Hiding an active selection clears
its highlight and Properties fields. The sidebar retains each drawing's
settings and expansion within the project, including after returning from Edit
project. These controls affect presentation only.

Model shows a finite XY reference plane 0.05 mm below its local mounting origin,
using Assembly's theme-aware surface, grid and colored X/Y lines. The plane is visible
by default, including in an empty draft. Grid Off hides its grid lines and keeps
the surface and X/Y lines visible. The Reference plane switch hides the full plane.
Side-on editing retains its orthogonal grid guide when Grid is on. The plane
stays anchored during pan and zoom and takes no part in picking or Fit bounds.

Each drawing starts blank. Import drawing is the first
toolbar action in Symbol and Footprint and stays available with the Properties
dock hidden. A vertical divider separates it from the drawing tools. It opens
the shared library chooser, starting with KiCad. Select
KiCad, NextPCB or JLCPCB to browse and preview a catalog drawing. Project
lists the existing symbols or footprints and searches by reference, value or
library name. Load drawing starts a new editable draft named from the catalog
entry or opens the selected project object for editing. The import action's
accessible description shows the current planar source. Importing a symbol opens its linked footprint and model
references in their drawing editors. Importing a footprint opens its model
references. Loading over an affected unapplied draft requires Replace draft.
Cancel or Escape retains the drawing and returns focus to the toolbar action.

The drawing toolbar uses the project toolbar height and stays available with
the right dock hidden. Switch between tabs while retaining each draft and its
local undo history. Switching cancels unfinished strokes. New symbol and footprint
drawings in the same session form one component. Project Save prepares pending
drawings and writes them with the project. Returning to the project editor
keeps pending drawing drafts for later Save. Cancelled or failed native Save
keeps accepted edits and unapplied drafts available for retry.

Opening Draw component from Assembly selects Model. Start drawing on the local
grid. Use Import drawing to load an unlocked footprint from Project for pad
guides and a model destination, or browse catalog packages with a verified model
preview. Imported STEP references keep their placement and appear beside the
editable solids. A new model uses the footprint drawn in the same session when
no project footprint was loaded. Project Save can create that footprint and
attach the generated STEP. Editing the saved model in the same session replaces
its slot. Use the same [sketch and extrusion workflow](../assembly/controls.md#sketches-and-grid)
as Assembly for body profiles, cutouts, machining, edge treatments and Boolean
operations. Keep local draft history and omit project-only appearance and
footprint-link fields. Add boxes, cylinders or estimated pad contacts and
adjust the selected solid’s center,
dimensions and tilt. Boxes also rotate about Z. Bore sets the cylinder's
through-hole diameter and zero restores a solid cylinder. The Solid selector
reaches obscured bodies. Show its ordinal only when several solids exist.
Mirror a solid across X or Y, seat it on local Z = 0
or enter signed X/Y/Z spacing and a copy count under Linear array. A new link
can align the solid to a pad or its offset drill without changing Z.

The preview shows pad and drill outlines at the mounting plane. Top and
isometric views use XY for dragging and arrow keys, Front uses XZ and Right
uses YZ. Page Up and Page Down move along Z. Drag empty space to orbit,
use middle drag to pan and the wheel to zoom. Visualization shares Assembly’s
seven view presets and projection control. Objects separates imported models
from editable solids and footprint pads. On the Model canvas M measures in
the current 2D or 3D space. Escape cancels a drag. Project Save and Place
generate STEP on desktop. Browser development supports model drawing and preview.

Revert, Undo and Redo follow the other drawing tools on the left. Properties
offers rotation and a linear array for a selected pin or pad, or mirror, seat
and duplicate for a selected model solid. With the canvas
focused, Delete removes selected geometry as one local
undo edit. Plus and minus zoom, and Home or Space fits the drawing or model.
The drawing area extends to the footer divider without an extra bottom inset.
Recoverable drawing errors appear inside the frame without resizing the view.

Use the workbench Select menus, 30 px controls and control-size text for
labels, values and units. Keep gesture guidance and counts in accessible
descriptions. The inspector scrolls when space is limited. Model quick actions
appear above its geometry fields. Standalone fields use the
project Properties label and value columns with 4 px row gaps. Related X and Y
fields share a two-column row with labels above the controls. Model centers,
box dimensions, box rotations and array spacing use the shared three-column
layout. Narrow drawing docks stack paired fields in one column and put the
units below values in three-column groups. Linear array follows the selected
object's parameters. Quantities show up to six decimal places for precise input.

## Drawing selection and editing

Symbol and Footprint use selection as the idle tool. Activate the current
drawing tool again or press Escape with no active stroke to return to selection.
Footprint and Model snap at the current grid spacing. They include 0.01,
0.05, 0.1 and 0.25 mm for precision work. A fine spacing outside the paired
view’s options applies for the current drawing session. Symbol snaps at 1.27 mm. Rectangle, Circle and Line accept a
drag or two clicks. Pin and Pad use one click. For a footprint Arc click
the start, a point on the sweep and the end. Select a graphic, pin or pad to drag
it or edit exact dimensions, pin electrical type, pad shape/drill or artwork
layer in the independently scrolling inspector. Pin shape and visibility,
circular pad diameter, round or slotted drills and their offsets are editable.
Footprint artwork exposes circle centers and radii, arc midpoints, Bézier
control points and fill for supported closed shapes. Linear array
copies a pin or pad at signed X/Y spacing with unused numbers. Mechanical holes
stay unnumbered. Duplicate or Ctrl/Cmd+D makes one copy at that spacing.
On the canvas, R turns the selected pin or pad counterclockwise by 90° and
arrow keys nudge a selection by one grid step. Each action has one local undo.
Placement coordinates are omitted from the initial form.
Once a new drawing has geometry, an optional Placement disclosure in the status row
allows changing the default destination coordinates; existing targets retain
their placement. Invalid placement drafts remain visible and block Apply.
The canvas and fixed action
footer remain accessible at narrow widths. Wheel zoom follows the pointer;
middle or right drag pans.
The viewport follows the canvas aspect ratio with uniform geometry scaling;
grid and origin axes cover its complete visible bounds. Resizing retains the
camera center and pixel scale and cancels any active pointer gesture. Grid dots
are centered at snap multiples and thin out only for display when zoomed out;
their screen size is capped, and origin axes retain a one-pixel stroke. Fit uses
both available dimensions. Fit/zoom cannot interrupt a held pointer gesture.
Navigation does not change the draft. Undo/Redo drawing and Ctrl/Cmd+Z/Y operate
on local geometry. Each drag creates one history entry. Committing a drawing
requires a nonempty, changed draft. Invalid fields and active gestures block
import or saving the affected draft. Canvas Enter finishes the current stroke
or places the draft. Escape cancels the current stroke, gesture,
tool or selection before dismissing the editor; in a field it restores the value
captured on focus. Text fields retain their own undo and editing keys.
Source, close and stale revisions block Apply while retaining the draft.
Refresh revision retries against unrelated project changes only while the
drawing target is unchanged. Composition, including key code 229, cannot apply
or dismiss it. Unsupported symbol geometry reports an error before replacing
the target. Unfinished Assembly tools and unapplied Assembly properties also block
opening this editor.

## Publishing a drawing

See [supported geometry, preparation and publication](publishing.md) for the limits of each tab and what happens on Save or Place.
