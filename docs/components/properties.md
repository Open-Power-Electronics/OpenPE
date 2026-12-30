# Component Properties and setup

[Documentation](../README.md) · [Components](README.md) · [Design](../../DESIGN.md)

The [shared panels](../design/panels.md) define selection and focus. See [component libraries](README.md) for assignment and [design rules](../rules/README.md) for report coverage.

[Shared Properties panels](#shared-properties-panels) · [Footprint and Model](#footprint-and-model-assignment) · [Component setup and rules](#component-setup-and-rules) · [Pad rules and simulation fields](#pad-rules-and-simulation-fields)

## Shared Properties panels

Schematic, Layout and Assembly share [dock headers, scrolling, expansion and empty states](../design/panels.md#properties-visualization-and-selection). Keep selected-object identity, axis groups and disclosure labels visible. Omit generic Geometry, Appearance, Dimensions and Bounds headings when field labels already identify the controls. Put units in the quantity controls.

For components, show the library identifier once beside a 32 px symbol or footprint preview. Text-field and pad inspection omit this strip. Schematic net name and shape use inline fields. Wire length uses the shared readout row without extra top padding.

### Field groups and focus order

Schematic, Layout and Assembly Properties share 8 px vertical / 12 px horizontal insets, 4 px row gaps, 8 px column gaps and one 8 px gap between logical groups through the common Properties tokens. Group containers own spacing through gap; their children add no section margins or padding. Use semibold control-size text in the identity strip, no extra vertical padding and an 8 px gap before the fields.

Properties fields use a neutral tint and soft borders in both themes. Ordinary value fields occupy 64% of each row and shrink with the available pane width. Embedded resource browse buttons use a 52 px end area that grows with typography. Quantity fields use the shared unit trigger and content-sized unit menu.

Keep the identity, primary values, assignments and common dimensions visible. DOM and focus order follow the fields.

1. Place **Reference** and **Value** directly under the identity strip in two equal columns, with labels above the inputs at every dock width. A SPICE-tagged Schematic component with source parameters shows a read-only **Value (SPICE)** on General when the plugin is available. Edit those parameters on SPICE. Disabling the plugin hides the tab and retains native attributes and engineering units.
2. Follow with **Footprint**, **Model** and **Side**, then Datasheet, Description, custom fields and **Add field**. Omit a separate Fields heading, disclosure and Field/Value table header. LCSC and MPN remain in the native files and Source during other property edits but stay out of Schematic and Layout Properties.
3. Put common dimensions and coordinate groups after ordinary fields. Component X/Y/Rotation follows Add field. Solid Name and Footprint precede the sketch actions and grouped pose. Place disclosures last.

Custom rows use three shrinkable columns with 4 px row and 8 px column gaps. Give the name at least 76 px and the value 2.5 times the name’s flexible share. Reserve 30 px for actions. Use quiet names, bordered values and an ellipsis for long single-line values until focused. Datasheet and Description use the small UI font. Engineering values and footprint identifiers use the technical font. Align Add field with field names. Adding a row focuses the new name without submitting it.

### Object tabs and actions

Component Properties opens General by default. Only Schematic offers the SPICE tab when the plugin is available. Properties tab rows stay visible when General is the only tab.

Show the fields in each tab directly, without nested disclosures. The selected Properties tab shows its icon and name. Inactive tabs show their icons at rest and reveal their names on hover or keyboard focus. Solid Position and Rotation follow the ordinary fields inline. Keep this order when groups are expanded and in keyboard navigation.

Upper actions follow the tabs in keyboard order and precede the fields.

[Layout object tabs](../layout/controls.md#object-properties) group pad corners, text style and dimension formatting. Native pad fields outside the panel stay preserved. Assembly solids open General with Geometry and Appearance beside it. Delete stays at the right edge of the tab row.

Name takes the full value column. A small dot marks an uncommitted draft.

### Responsive field layout

Schematic, Layout and Assembly component X, Y and Rotation use three equal columns with labels above the quantity controls; their compact unit selectors retain a consistent width. Component, mechanical-footprint and Assembly solid groups share the same 8 px rhythm, including the transition to additional component fields or Placement. Grouped PCB coordinates, dimensions and selectors keep labels above controls.

Choose columns by the meaning of the fields: tightly related triples such as X/Y/Rotation, model offset/rotation/scale XYZ and solid Length/Width/Height use three equal columns at every dock width, with 4 px gaps.

Ordinary groups use two columns; an unpaired final field spans the full next row, including copper fill rules and three-toggle text styles. Four ordinary fields retain a balanced 2×2 layout, including via X/Y and Diameter/Drill. Three-column geometry quantities use the small UI text size for numeric values; other editable Properties values use the control text size.

Labels use the small UI text size. At the default 300 px dock width and standard interface size, three-column quantities show the numeric input and unit side by side. At 285 px or less of available panel width, the unit stacks below the numeric input within the same outline. Larger interface text raises that threshold to 19 em when needed.

Track endpoints, drawing coordinates and board bounds retain paired rows. Assembly solid dimensions follow the same two-/three-column sizing. Standalone selectors, material and opacity keep labels beside controls in compact single-column rows before the grouped fields. Retain readable numeric controls at narrower widths and allow long field captions to wrap.

Within a selected pad, use X, Y, Rotation, Shape, Width, Height and Drill captions; text and dimension fields omit repeated object-type prefixes while retaining their complete accessible names. Multiline text and expandable field tables retain their useful structure.

### Disclosures and retained fields

Assembly solid sections have no added insets. Open disclosures separate their 30 px summary from their body with a 4 px gap; adjacent fields inside use the same 4 px row spacing. Position and rotation use aligned three-column XYZ groups. Disclosures retain mounted drafts and use quiet 30 px summary rows without filled cards.

Grouped coordinates and dimensions use shrinkable columns without a 112 px per-control minimum. Standalone properties align labels beside controls.

Material, opacity and color share Appearance. Separate ordinary property groups and disclosures with spacing; retain quiet dividers for major groups, dock section headers, tab rows and Schematic object footers.

### Delete and resource controls

Schematic, Layout and Assembly share the [Delete button](../../components/PropertyDeleteButton.tsx). Selection, active view, pending Source and active edits govern availability. Collapsed sections disable their actions. Delete stays at the right edge.

- Place component and object actions above the scrolling fields, beside the tabs when present. Upper actions use a transparent rounded 30 px target, a red 16 px trash icon, an error-tinted hover and an accessible name. Preview geometry styles leave action icons unchanged.
- For Schematic labels, wires and text, keep the labelled Delete button in a fixed bottom-right footer outside the scrolling fields. Give the footer a soft top divider, surface background and 12 px horizontal and 6 px vertical padding.
- Layout offers Delete for footprints, tracks, vias, graphics, copper zones, rule areas, outline frames and multiple selections. Locked selections block deletion. For copper zones, the copper-coloured paint bucket immediately before Delete shows **Fill zone** or **Refill zone** in its tooltip and accessible name.
- Solid Properties has no Apply button. Explicit modelling commands use named actions in the active tool.

Assembly solid deletion uses the shared undoable `modelCad.remove` command and remains blocked by unapplied drafts; Assembly component deletion uses `layout.delete`, retaining copper and clearing its linked footprint assignment in the same undo edit. Read-only PCB surfaces and CAD subentities do not delete their parent implicitly. Reload appears only beside a stale-draft error for recovery. Read-only metadata uses plain 24 px minimum key/value rows, muted labels and tabular values, without separate filled or bordered cards.

SPICE model metadata uses 4 px gaps, top-aligned labels occupying 24% of the row (64 px minimum), and left-aligned wrapping values in the remaining width. Numerical simulation parameters use editable fields with a wider label and right-aligned value. Enclose each value and its muted unit in one shared field surface with the standard control height, retaining complete accessible labels with units. Model names use the small UI font; model-library paths are hidden in Properties. Other read-only values align right.

Editable controls retain the shared field surfaces and typography.

## Footprint and Model assignment

Schematic, Layout and Assembly share the same component editor. The **Model** row immediately follows **Footprint**. The first model slot and the full assignment list have separate controls in [FootprintModels](../../components/parts/FootprintModels.tsx).

| Control or state | Behaviour |
| --- | --- |
| Empty Footprint | Show **Unassigned**. Without a PCB footprint, the Model row also shows **Unassigned** and disables browsing. |
| Model value | Show filenames with complete paths on hover. **From footprint library** indicates inherited models. An explicit empty list shows **Unassigned**. Activate the value to manage assignments, select local STEP files and edit placement. |
| **Browse models** | Open the shared [library chooser](chooser.md) for the first model slot. |
| **Component models** | Manage all slots on the left and preview the selected model on the right. **Done** closes the dialog. Each accepted assignment, removal or placement edit already passed Core validation and is undoable as one native PCB edit. |

Model cards show each filename once, wrap long names and use indices only for multiple assignments. **File path** and **Placement** start collapsed. The first exposes the complete editable path. Accepted offset, rotation, scale, visibility or opacity edits update the preview without resetting its camera. Fit restores framing. The preview fills the pane without repeating card metadata. Both the chooser and model manager stack the preview below their controls in narrow windows. See [local STEP access](models.md#local-step-files) and [Assembly alignment](../assembly/README.md#model-resolution-and-alignment).

### Resource field layout

Use a compact label, expanding value and 30 px browse target on one line with 4 px gaps, including board-only mechanical footprints. Scale label width with the small UI font. Align the left edge of the value with ordinary fields. The field extends through the action column to enclose a 17 px browse icon. Centre browse, dropdown and remove icons on the same axis. Align the browse divider with the right edge of ordinary inputs and reserve text space for the button. Side spans the same width as Model. Long identifiers use an ellipsis and retain their complete accessible descriptions.

## Component setup and rules

The component **Setup** tab sits beside **General** in Schematic and in linked
Layout and Assembly Properties. **Tags** appears above **Rules**. In Setup,
Visualization and Layout Parasitics, show system tags first (#Pulsim, #SPICE),
then custom tags. Keep both system rows visible with fixed names and colours. Only custom rows have edit and delete actions. Sort each group alphabetically by name, ignoring case and
comparing embedded numbers numerically. The Tags plus opens an inline name and
color editor. Apply creates a tag and assigns
it to the selected component. Check or uncheck a tag to change membership.
A pencil edits an assigned custom tag’s shared name and color. For a shared tag,
use the accessible description of Apply tag to indicate that edits affect all members. Right-click a custom row to delete
the entire tag, as in Visualization. Cancel or Escape dismisses the
edit. Invalid drafts stay available across tab switches. A stale revision
blocks applying the draft. [Component tags](../schematic/nets.md#component-tags)

The Rules plus starts a new placement row and activates picking in the current Schematic, Layout
or Assembly view when its interaction tool is available. Opening a row's target
dropdown activates picking in the view and lists component references. The
target field fills the available space between the direction button and distance
field. The root menu aligns to the field and matches its width within the
viewport limits. A pad submenu opens to the right where room permits and to
the left near the right edge. It sizes to its labels between 88 and 128 px
where space permits. Both menus scroll within a 280 px height cap and the
available viewport space. **Whole** comes first when the whole component is
a target, followed by its pad numbers.
Duplicate pad numbers include position and identity details. A target
component without pads is selectable in the first menu. The target field
shows a numbered pad as its component reference and pad number, such as R1.1.
Layout picking uses the clicked pad when eligible and otherwise can pick the
visible component. Schematic and Assembly picking select components. During
target picking, the canvas shows a hand over an eligible component, a
crosshair over an eligible pad and the default cursor elsewhere.

Each rule uses one row with an outlined direction button, a compact target
dropdown, a distance field and a remove button. The controls share one height
and equal gaps. Direction and remove share an icon-button width. Target and
distance split the remaining space equally. At default text size the row fills
the inspector up to 280 px and grows with larger text. The icon-only direction
button uses outward arrows for **Keep away** and inward arrows for **Keep
close**, with a hover label and an accessible name. The direction, distance
and remove icons use the same 16 px size, stroke width and rounded ends.
The distance field groups the type icon, numeric input and unit selector
inside a shared outline. Click the icon to switch between **Routed** and
**Euclidean**. The **Euclidean** icon connects two outlined endpoints with a
straight line. Hover and accessible text identify the current type and the
switch action. The amount and unit sit side by side at default width.
On narrow rows the amount sits above its unit inside the same field.
Starting a view pick retains any distance draft.
New rows start with Routed, an empty distance and Keep away when
that direction is available.
Selecting a target in the menu or view applies the row's current values in one
edit and keeps the owner selected. A target with both directions uses one row
for each direction.
Target, direction and removal changes commit immediately. Enter in the numeric
input or moving focus outside the distance field commits a valid edit.
Escape restores the accepted distance and also cancels view picking.
Invalid input remains available for correction across property tabs. Source,
close, stale revisions and IME composition guard edits.
[Placement rules](../rules/drc.md#component-placement-rules)

## Pad rules and simulation fields

Layout pad Properties has a **Rule** tab beside **General**. The plus
button and target dropdown start picking visible pads or components in Layout while
retaining the owning pad selection. An empty routed distance or an empty
Euclidean distance with a pad endpoint keeps the direction as a placement preference.
[Pad placement rules](../rules/drc.md#pad-placement-rules)

### Choose a SPICE model file

The component SPICE tab uses the same inline label/value rows, 64% value column (112 px minimum) and 4 px row gaps as ordinary Properties. File contains one compact shared-outline control with a read-only library filename and a folder action divided by a soft vertical rule, without Basic/External switches. Show only the last filename for both slash and backslash paths; retain the complete saved path in its hover title. The folder action opens **Choose local SPICE model**. Properties only reads local files. The [Schematic download button](../plugins/spice-simulation.md#download-spice-models) manages online requests separately.

- **Browse** selects a standalone local library. Save copies the selected library under the project’s `models/` directory and retains a relative reference. Choose a declaration in **Model** to use it.
- **Local model library** lists files previously added to OpenPE. Choose a file to inspect it again. Filter by model name across the entire library. **More** displays another 100 matches. A selected model hidden by filtering or paging stays selected, with **Apply** disabled until the row is shown again. Incompatible entries remain disabled with the reason on hover. Only a single compatible declaration is preselected. Filtering a longer list never selects a model. **Apply** validates the declaration and file together. If pin mapping needs confirmation, both fields wait for that confirmation. A changed project requires a new selection.
- The sparkle button beside **File** is labeled **Create SPICE model file with Agent**. It opens the current conversation and appends an editable request with the exact sheet and component reference. It keeps existing text, references and attachments. A repeated click on the same pending request focuses it. If the draft cannot fit, it stays intact. Only **Send** submits the request. The Agent is asked for a filename and the complete contents of a standalone `.lib` file in one code block. It should include a named `.MODEL` or `.SUBCKT` and SPICE comments documenting the pin mapping, assumptions and limits. The action grants no file, download or execution access.

Closing the dialog returns focus to the file control. Local inspection and preparing a chat draft leave the design and undo history unchanged.

### Model dropdown and keyboard selection

One Model dropdown sits below the File control. With no file, supported two-terminal symbols can choose R/C/L, and an unassigned two-pin connector shows Unassigned. It retains the current saved model and supported intrinsic choices alongside inspected declarations. The dropdown uses the shared Select popup with a neutral selected row, checkmark, rounded border and bounded 240 px scrolling height; it never uses a platform-native select menu.

Its popup matches the lower dropdown width, follows sidebar resizing and remains viewport-bounded. Model names use small UI typography; model and numerical fields share the standard control height. Parameter rows use the ordinary 4 px row spacing and 64% value column with a 112 px minimum for numeric/unit controls. Long dropdown labels retain their full hover text.

File, Model and pin mapping follow the [shared field alignment](../design/foundation.md#dropdowns-and-menu-sizing). The folder and arrows line up, and the filename and model share the same text area. File has one outer outline and no nested input border. The dropdown shows a concrete intrinsic model or the selected library declaration; unsupported intrinsic choices are omitted. Picking a file lists its available models without selecting the first declaration or changing the active model. Selecting a supported intrinsic or remembered external model preserves the inactive binding and commits once through Properties.

Intrinsic voltage sources and the EMC current-source symbol offer DC, PULSE and SIN within the same electrical family; current-source amplitude fields use A and voltage-source amplitude fields use V; switching updates their typed parameter rows as one undoable edit while preserving symbol identity, pin mappings, position, wires and PCB. Common electrical levels and timing are translated; newly needed fields use explicit defaults. Keyboard navigation, Enter/Space selection and Escape dismissal use the shared Select behavior.

### Available models and file inspection

File and Model rows remain adjacent without a model-count caption. The dropdown lists complete device entry models, hiding internal helper definitions. Incompatible device entries remain grey, including while highlighted, and cannot be selected by pointer or keyboard. Options show only model names, without compatibility reasons, descriptions or tooltips.

Before inspection, retain only the saved model and supported intrinsic choices; with neither, disable the dropdown with Browse file to list models. An inspected empty file shows No models found while supported intrinsic choices remain available. Multi-model libraries require an explicit choice from compatible declarations in that file. A saved name missing from the inspected library shows an error and is unavailable in the selector, retaining the accepted document until an explicit replacement.

Browsing initially locates the selected model library; without one, it starts in the saved project directory. Opening active component Properties automatically inspects its project-relative library through the live project grant and lists device entries without a picker, model change or undo entry. A saved external name remains selected after reopening.

Absolute external references still require a fresh native picker observation; inactive projects and disabled SPICE do not inspect files. Failed inspection retains the binding and reports a retryable error.

### Pin mappings and initial conditions

Device, Type, Pins, Series resistance and Coupling are omitted from the ordinary fields.

External declarations are matched by device type and actual symbol terminals; ambiguous mappings open only a compact Pins editor with Apply/Cancel, never a guessed positional mapping. Native model names retain their identities, while displayed names omit OPENPE_ and its optional DERIVED_ prefix.

Capacitor Initial voltage and inductor Initial current are shown for intrinsic devices, including matching library .MODEL definitions; subcircuits omit these intrinsic controls; source voltage/waveform controls are available only for intrinsic sources. Fixed implicit values display numerically without becoming design fields, while unknown operating-point values display Computed.

Enter/blur, Escape, undo, Source, revision, close, project/plugin availability and IME barriers apply to all model and parameter edits. Invalid drafts remain retryable. Clearing an explicit initial condition restores the implicit behavior. Source and Save retain the inactive external binding; declaration catalogs remain transient presentation.

### Applying and discarding field edits

Enter or blur commits valid fields and grid-snapped coordinates once. Escape restores drafts. Retain invalid or rejected input for correction. Mark the full quantity field, including its unit, when invalid. Layout property fields distinguish a range error with explicit limits in the base unit from a rejected change inside those limits. Footprint/removal commits immediately; unchanged blur/blank rows stay clean. Ctrl/Cmd+S (Save) and F12 (Save as) commit valid current input before saving. Invalid input and composition block both commands.

Same-object drafts/errors survive Layout/Assembly; actual property changes refresh. Hidden controls cannot edit.

Reference/Value text inspectors show only text/X/Y and an owning Component properties action. Display coordinates to four decimals without materializing/snapping untouched text. Net name Enter uses blur commit/Escape accepted text. Linked Sim.Params has one editable Value with hidden mappings retained. Waveform voltage sources whose Value remains the generic symbol name display their stored Sim.Params in its place unless a separate visible native parameter caption already exists. Custom Values and external model captions remain literal; display alone never rewrites native fields or invents source settings.
