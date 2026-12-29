# Simulation and analysis controls

[Documentation](../README.md) · [Plugins](README.md) · [Design](../../DESIGN.md)

Select the relevant [plugin guide](README.md) for inputs, solver assumptions and results. The [plugin API](API.md) covers registration and commands.

[Shared controls](#shared-controls) · [Saved results](#saved-result-feedback) · [SPICE and Pulsim](#schematic-analysis) · [Layout dock](#analysis-dock) · [Power Integrity](#power-integrity) · [Layout Thermal](#layout-thermal) · [Layout Parasitics](#layout-parasitics) · [EMC Analysis](#emc-analysis)

## Shared controls

Use control-sized labels, units and readings in plugin sidebars. Keep instructions
out of the panel body. Offer optional details on the relevant controls and keep
progress, actionable errors and warnings that qualify a result visible.

SPICE, Pulsim and Layout Thermal settings rows use 4 px gaps and 64% value columns with a
112 px minimum. Power Integrity and Layout Thermal place **Import from SPICE**
before the first setting. It uses the outlined secondary button with the
bundled SPICE mark.

The Layout, Pulsim and SPICE footers use a surface background, a soft top divider,
2 px vertical and 12 px horizontal insets and an 8 px gap. Their minimum
height follows the editor status row and dock title (35 px at the default
text size). They can grow with text and
feedback. Status sits to the left of the right-aligned actions.
Use quiet 30 × 30 px icon buttons with accessible names and hover labels for
Run and Check (a shared rounded, filled play triangle), Stop (Square),
and Recheck and Retry (circular arrow). When Check needs an assignment,
put the requirement in its accessible description and keep the action name
as its hover label.
During a pending EMC check the status row shows the Signal E scan. Parasitics runs
automatically and exposes its Retry analysis icon after a failed calculation.

### Saved result feedback

The [saved-result indicator](../../components/analysis/SavedResultLoading.tsx) shows the Signal E scan and an accessible status to the left of Run in the fixed footer. Show loading feedback before preparing large results. SPICE and Layout Thermal also paint it before request serialization. Clear it on success, a miss, failure or cancellation. A lookup never bypasses the plugin’s Source, revision, visibility or Run checks.

| Panel | Reading | Preparing |
| --- | --- | --- |
| SPICE | Loading saved SPICE results… | Preparing saved waveforms… |
| Pulsim | Loading saved Pulsim results… | Preparing saved waveforms… |
| Layout Thermal | Loading saved thermal results… | Preparing temperature view… |

## Schematic analysis

Use [Properties → Setup → Tags](../components/properties.md#component-setup-and-rules) for independent #SPICE and #Pulsim participation. Show a component’s plugin tab only when it carries the tag and the plugin is enabled. The Pulsim tab edits shared gate PWM settings and available initial currents and node voltages. Keep global sources, controls, probes and timing in the panel. Keep wrapping actionable errors above Run/Stop in the footer.

### Pulsim settings

The Schematic Plugins group offers Pulsim and SPICE independently. Selecting
one replaces the other in the sidebar and bottom waveform area. Preserve
source, control, PWM and probe drafts through panel changes, including
invalid values. Show the derived network and group the analysis controls
into collapsible sections. Keep unavailable bindings visible until the user
reassigns or removes them. Show measurements only for a matching completed run.
Use the shared waveform controls with units per trace and suppress crowded
minor tick labels in small plots. [Pulsim](power-simulation.md) owns timing,
measurement windows and retention.

### SPICE settings and probes

**Download SPICE models** sits directly after **Add component** on the Schematic toolbar and opens the [manufacturer browser](spice-simulation.md#download-spice-models). It preserves the current analysis panel, drawing, selection and settings. The browser uses a manufacturer list on wide layouts and a shared Select when the dialog is at most 640 px wide.

SPICE Settings opens above the [editor disclosures](../design/panels.md#properties-visualization-and-selection) in the shared Schematic sidebar. Opening and closing preserve Interaction or Annotation mode and the drawing’s zoom and position. Keep the header and Run/Stop footer fixed as settings scroll. Wrap actionable errors above Run/Stop. Waveforms appear below the drawing beside the settings column. Duration defaults to ms and Max. time step to µs. Select compatible display units for positive finite timing values. The active simulation profile defines the fields shown.

In a saved project, place the shared **Keep full waveforms** checkbox below the transient fields. Describe the storage mode in the checkbox’s accessible description. Show a warning only when Run would replace saved full waveforms with sampled curves. Disable it during lookup, Run or pending Source edits.

Below the settings, show **Project models** only when the current deck uses a declared project library. Wrap long filenames and expose the SHA-256 digest on hover. Use a checkmark and **Saved result loaded** for a verified restore. Clear that status on a new run, a project change or a pending Source draft.

Interaction editing and Annotation remain usable. See [selecting a probe](spice-simulation.md#probes-and-waveforms) and [restoring a saved trace](spice-simulation.md#restoring-and-reusing-a-result) for when the dock appears. After an explicit Stop, label retained partial results **Stopped · Partial**.

### Waveforms and result lifetime

Waveform initially caps at 48% drawing height/340 px, leaving 120 px schematic. The top divider uses the same vertical resize cursor as Rule and supports resize/keyboard/Escape/reset. Header is 40 px with cursor A visible by default, a single Add/Remove second cursor toggle for initially hidden B, one linked-cursors toggle default on, Add/Layout. The second-cursor icon uses two measurement lines and a plus sign. There is no cursor A toggle. Hidden cursor times persist and background cannot create them.

Plots have zoom in/out/region, previous/next, auto/time range. Automatic axes add one faint grid line with a matching numeric tick label halfway between major ticks on both axes for a denser default grid; explicit tick spacing uses only the requested grid lines. Auto layout fits area; explicit 4×3 picker retains empty cells/adds rows; minimum 220 × 128 px. Right-drag pans one history entry; region selection supports one axis under six pixels; Control+wheel or Command+wheel scales time. Trackpad pinch still arrives as Control+wheel.

Axis editors open 8 px from the clicked tick or the keyboard-focused axis centre, flipping above and clamping to the viewport when needed. The 232 px panel uses three compact Min/Max/Step rows with separate numeric inputs and unit dropdowns, five significant digits (more only for a narrow range), Autoscale and Apply. Untouched fields retain exact underlying values. Editors validate engineering units/finite bounds/ticks and two samples minimum; IME Enter/Escape cannot apply or dismiss drafts.

Each trace has independent view/history (64 changes); cursor linking only syncs times. Cursor A initially follows the latest available sample in the visible range; manually moving it retains the chosen time across live updates. Cursor B initially targets 0 s and stays there as new samples arrive; hiding and showing it retains its chosen time. Cursors snap native samples, retain identity on crossing and display clamped value/unit labels without visible A/B markers. Reprobes deduplicate. Presentation never enters circuit undo; result replacement resets view history.

For the effects of setup edits, navigation, sidebar visibility and Source drafts, see [SPICE result lifetime](spice-simulation.md#probes-and-waveforms) and [Pulsim settings](#pulsim-settings).

## Analysis dock

Layout Thermal, Layout Parasitics, EMC Analysis and Power Integrity open above the
[editor disclosures](../design/panels.md#properties-visualization-and-selection) in the shared
Layout sidebar. They share the fixed title and Close row, a scrolling body
with 8 px vertical and 12 px horizontal insets, and a fixed action footer.
Parasitics and EMC use the editor dock tabs. Opening one panel switches away
from the other at the same width. Close or the active plugin action closes
the panel and returns the dock to its ordinary layout.

### Power Integrity

Power Integrity keeps source pads, load pads and model parameters in the
scrolling body.
The Copper model group includes **Mesh pitch** in millimetres. An empty field
shows **Auto**. DC results display the largest nominal pitch of the solved
copper sheet mesh when one was used.
**Import from SPICE** opens a shared compact dialog for the source voltage
traces, time interval, and current trace and direction for each selected load.
Loading values returns to the editable source and load fields. Pad selection
stays in the dock. Each completed load shows its voltage and drop, with the
outcome of an explicitly entered minimum. Below-zero load voltage calls out
the limit of the constant-current assumption. The canvas field control offers
voltage drop and return rise, current density, and track and via current. The
two field maps color one copper layer at a time and show the numeric range of
the visible values. The field scale, analysis results and quantity inputs show
two decimal places and their units. Engineering units keep small values readable,
and editing and solving retain the underlying precision. Hovering over modeled
copper shows the selected layer, pointer coordinates and current field value
below the scale. The readout clears off modeled copper and during editing or
camera movement. Layout layer and net visibility still apply. The overlay clears
during editing previews and stays outside captures.
Closing the dock restores focus to its toolbar action. [Power Integrity](power-integrity.md)

### Layout Thermal

Component power controls automatically choose compatible SI units such as W, mW or µW from the current value, including after SPICE import and saved-result restoration. Zero stays in W. Idle values use three significant digits; editing retains the complete input and holds its unit through focus and composition. Explicit unit choices stay retained, and invalid drafts remain visible. Display conversion never changes canonical watts, imported precision or solver inputs.

All editable quantities use the shared value and unit control. Show only the parameter name in visible labels and include the unit in accessible input names. Component power cells outline the value and unit control alone. Use a two-column grid with 12 px column gaps, 8 px row gaps and a 24 px reference column separated from its control by 6 px. Space categories 12 px apart with 4 px below their headings.

The Layout Thermal header omits the Completed label. Layout Thermal uses the [Layout analysis dock](#analysis-dock) and retains its
feature session. Opening the panel checks solver availability. The footer
contains Run/Stop and shows Export temperature map PNG for a completed current
field on desktop. **Heat resource** puts the source selector beside its
heading. In Manual, the component power fields sit below the same heading and
use the [shared grouping and disclosure behavior](#spice-settings-and-probes).
Each footprint has an independent power input in W. Click an eligible
reference to select and center its footprint in Layout. SPICE shows the source
selector alone. Switching sources retains the manual list's unit choices and
disclosure state. Run imports the current verified SPICE losses before solving
when SPICE is selected. [SPICE heat inputs](layout-thermal.md#spice-heat-inputs)

The **Mesh size** field follows layer thicknesses and defaults to mm.
Enter or leaving the combined control applies a valid value.
[Mesh resolution](layout-thermal.md#mesh-resolution)

Fields overlay existing Layout coordinates/camera. A compact upper-left card contains Show temperature, Component outlines, Probe, Front/Back, the field scale, four flat statistic rows and five hottest references without a heading. Selecting a reference or clicking a component in the field highlights its visible body above the raster and displays its reference/PCB temperature at the bottom of that card.

Hottest-reference, selected-component and probe rows share a 31 px minimum height including their separator and 4 px vertical padding, with no extra first-row or selected-row gap. Interaction inspects components without dragging their geometry while the field is visible. Probe uses a small crosshair/dot at constant screen size and shows its temperature in the same card; node identity/XYZ remain accessible diagnostics. The canvas contains highlights/markers without floating text labels.

Holes/outside triangles stay transparent; clicks probe actual solved nodes. Retain camera navigation, no duplicate mini-map/junction-temperature claim. Desktop Run requires Save; fields/settings never dirty design. [Layout Thermal](layout-thermal.md) owns physics/resources/records.

### Layout Parasitics

The dock opens in Net. Tabs follow the order Net, Tag, Terminal.
All three tabs show Selection and Parameters. The PCB net field in Net lists assigned
nets and can be seeded from the current copper selection. The canvas picks one
assigned net from visible eligible tracks, vias, fills or pads using the usual
selection filters. The overlap chooser lists eligible net names. The selected
net receives the canvas highlight. Ordinary object selection and editing
pause while the dock is open. Middle or
right drag, wheel zoom, Fit and layer navigation remain available in all three tabs.
An unseeded Net field shows Select a net. The current choice automatically
extracts its copper R/L network.

Terminal picks two distinct assigned pads or through vias on the same net
using the canvas selection filters. The canvas marks them as 1 and 2. A
different eligible terminal starts a new pair after measurement. Terminal 1
and Terminal 2 identify the selected pads or via coordinates in Selection
alongside their PCB net.

Tag offers a color-coded component tag selector. It follows the selected
Visualization tag until the user picks or clears a tag in the dock. Results
lists the net, endpoints and R/L values for each [tagged route](layout-parasitics.md#measuring-tagged-routes).
Disconnected pairs display Airwire. Select a row to isolate its connection,
then select it again to restore the full tag. Leaving the tab releases the
path focus. The dock leaves the project's Visualization choices unchanged.

All three tabs share Parameters. Frequency occupies a full row above the paired
Copper thickness and Via plating fields. It starts at 0 Hz in each panel
session and uses the standard frequency unit selector.
Numbered pads use `reference.number` labels such as `C1.1` in the diagrams,
branch tables, pad lists, Terminal picks and overlap chooser.

The dock shows the Signal E scan labeled Calculating… while analysis is pending.
All three tabs use icon buttons for Clear selection, Copy SPICE subcircuits and
Import as Child Sheet. The import action uses an arrow entering a document
and retains its icon during import. Copy feedback uses the shared footer status
area. Clear selection and canvas Escape clear the active tab's selection.
Net and Terminal share the same Connections diagram and table styles. Use Layout
pad centers, via centers and retained junctions to choose each branch’s
direction. Give the visible lines equal lengths where possible. Allow for
loops, label clearance and the available space. Bend obstructed connections
around labels where space permits.
Lines represent electrical connections. Only the Layout canvas shows the actual
copper geometry. The table uses R (mΩ) and L (nH). Hovering or focusing a row highlights its line.

Net shows Connections directly below Parameters. It groups pads and physical
trace junctions by electrical connectivity.
A shared junction has a name, PCB coordinates and copper layer. Parallel rows
identify reduced parallel paths. Islands too large for the reduced diagram
list their connected endpoints. Isolated pads
have their own group. A completed result with no branches says no connections
between pads.

Terminal shows a Branches count of one for the measured route. Equivalent
resistance is the two-terminal value across all copper paths at the selected
frequency. Route length is the distance along the shortest path.
The single Connections row shows the resistance and partial inductance of that
path.

Copy SPICE subcircuits and **Import as Child Sheet** require a completed result
tied to the current board, revision, selection, geometry and frequency. Copy
uses the complete modeled islands in Net and the selected route in Tag or Terminal.
Import checks project capacity, adds a block to the current sheet, opens the
new child in All and fits the imported network. On-grid rows and columns size
to their symbols, values and endpoint labels. Net adds one series R/L pair per
reduced connection. Tag and Terminal add the pair for the selected measured route.
Copy remains available above the import limit.

A changed selection, thickness, frequency or accepted revision clears the
obsolete result and recalculates when the active tab's inputs are valid.
Switching tabs cancels the inactive request and keeps each tab's picks for
the same accepted board.
A board edit clears terminal picks. IME composition pauses analysis and blocks
clipboard and import actions. Errors remain visible until the inputs change or
a new request starts. Closing the panel, leaving Layout, deactivating the
project, pending Source, project close or plugin disable ends the panel session
and cancels its pending analysis. [Copper R/L networks](layout-parasitics.md#copper-rl-networks)

### EMC Analysis

EMC Analysis opens in the [Layout analysis dock](#analysis-dock). Setup,
Findings and Checklist organize the review. Setup declares current net roles
and optional reference copper, explicit decoupling/connector assignments and
editable engineering budgets. Advanced
bindings and limits use compact disclosures. Opening from selected tracks/vias
can seed their single common net. Invalid drafts stay editable while open.
Findings group by check, filter by severity and expose measured evidence,
confidence and remediation.
Available occurrences select and center exact current tracks, vias, footprints
or pads without closing the panel; hidden/filtered targets remain unavailable.
Checklist decisions and reason-required exceptions remain explicit and do not
remove findings or upgrade missing evidence. Report downloads retain the current
board/revision, intent, limits, coverage, decisions and exception reasons.
Coverage stays partial, with scope details and no EMC pass/certification. Editing inputs,
changing revision, hiding or disabling the panel invalidates obsolete work.
Composition, including 229, blocks actions and Escape. Close returns focus to
the toolbar trigger. [EMC Analysis](emc-analysis.md) owns measurements and coverage.
