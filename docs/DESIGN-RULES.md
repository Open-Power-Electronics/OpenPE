# Design rule checks

OpenPE provides read-only schematic ERC, Layout DRC and Assembly Rule Check (ARC) for the supported editor data. ERC and DRC inspect physical connectivity and geometry independently of SPICE participation, footprint classification and simulation plugin availability. ARC reports model assignment and preview diagnostics. These checks cover documented editor data and have no hardware or manufacturing qualification role.

## Running and locating

The desktop renderer runs Layout DRC in a dedicated Worker. It receives
board geometry, schematic parts, applied settings, placement rules and the
native texts needed to resolve clearance. For KiCad clearance checks, a
project file without an explicit Default class supplies a 0.2 mm Default
clearance. A standalone board has no implicit project class. The Worker
has no project grant. Cancelling the query terminates that Worker. Core
rechecks the revision and editing gates before returning its result.

Open **Rule** from the Error/Warning summary at the left edge of the editor footer. It opens a compact, non-modal **Rule** popup in the lower-left of the editor. Schematic and Source show **ERC**, Layout shows **DRC**, and Assembly shows **ARC**. Opening ERC or DRC immediately displays any retained report and queues one idle refresh. SPICE and Layout Thermal appear in their respective editors’ left-aligned Plugins group after the editing tools. ERC targets the project schematic. DRC targets the linked board. Pending Source and a project-close barrier disable Rule; Layout and Assembly require a PCB to open Rule. Synchronizing or failed board data blocks DRC. Pointer and keyboard activation respect IME composition.

The footer summary uses the same Error and Warning counters in every view. Core coverage notes remain separate from issues. Only a current report supplies numbers. A complete current report with zero errors shows the check icon beside the zero count; positive errors retain the red error icon. The warning triangle is amber for positive counts and gray for zero or unknown counts. Zero errors in a partial report and unknown error counts use neutral circles. Counts awaiting a refreshed report show em dashes without a status label. First checks and manual checks show their normal Not checked or Checking… states when applicable. Failed checks show Check failed, with known Assembly preview errors retained as described below. Counts and report state stay within their originating project.

The active workspace runs automatic electrical checks during browser idle time. A check without a retained report queues immediately when input has been quiet for 50 ms or there has been no input. Opening Rule with a retained report waits for 250 ms of settling and quiet input. After an edit, stale Layout DRC waits for 150 ms and stale Schematic or Source ERC waits for 650 ms to combine nearby edits. A held pointer defers the check, and release or cancellation restarts the quiet-input wait. A current report is reused until its basis changes or Rule is reopened. Automatic refreshes of an existing report run without a progress label or spinner, including while Rule is open. Automatic work pauses for pending native Source, project close, another modal or confirmation, and pending or failed PCB synchronization for DRC. Hidden projects and Home do not start checks. A failed automatic attempt is not repeated for the same kind, revision, sheet or board, and applied rule settings. A new basis or opening Rule in the corresponding view can retry. Assembly admission and preview retries do not execute DRC.

Clicking the count control opens the current view’s Rule popup. Activating Run/Recheck in the popup header starts a check immediately and consumes any queued opening refresh. Idle and manual ERC and DRC checks share the guarded query runner. Actions retain Source, close and IME gates; late results or errors cannot replace a newer project, revision or view.

The panel shows a check in the Accent color and a no-violations message for a complete current report with zero findings. Other reports show compact issue rows with rule IDs and notices for partial reports or truncated findings. The editor footer displays the Error and Warning counters. Each category shows an icon for its highest severity. The findings below use bullets. Accessible row descriptions include severity. Each locatable row is one native button, activated by pointer or Enter/Space. [Design](../DESIGN.md#rule-and-version-history) owns issue row layout and scrolling. Assistive technology receives the complete message. Unavailable targets remain disabled, and IME composition cannot activate a row. Checked-rule lists and explanatory coverage-note paragraphs are omitted from the panel; Core query results retain `checkedRules` and `notes`, with coverage documented below. Locate keeps Rule open, reveals Schematic for ERC or Layout for DRC through the existing navigation guards, selects supported visible objects and positions a temporary marker beside the panel without editing design data. Locating from Source carries the current ERC report into Schematic. Reopening retains the report and allows locating from current results until the refresh starts. Locating is disabled during the check. The footer toggle, Close Rule and Escape from the docked Rule popup or its trigger remain available during ERC/DRC checks and cancel the active query; a missing or stale current-view footer check can then resume when eligible. A changed document, active schematic or applied rule setting makes the retained report stale and disables locating until a fresh check completes. Ordinary view, Home and project switches hide the panel and marker and cancel obsolete requests. Opening another dialog or confirmation collapses Rule and cancels its active check. The panel loads when opened. Automatic and manual checks run only while eligible.

Reports, rechecks and locating are read-only and use the applied rules. Edit project rules through **Rules** in the top-right editor toolbar. **Schematic** contains ERC severities. **Layout** contains DRC severities, all board thresholds and the minimum clearance between components. **Assembly** contains ARC severity settings. Use **Setup** on a component or **Rule** on a pad to edit local placement rules. Component tags affect highlighting only. Reports and severity overrides belong to the mounted project session. Applied DRC threshold edits update the native project file in one undo transaction and participate in dirty state, recovery, Save and Save as. All tabs share one project draft. Reset to default asks for confirmation before staging the Workbench thresholds and default rule severities. Done commits the validated settings. An unapplied Rules draft remains available while checks use the applied settings. GUI and Agent checks share these applied severities. Agent severity changes update the same session settings after any open dialog or retained Rules draft is resolved. ERC and DRC revalidate cancellation, revision and applied severities before returning. [API](API.md#rule-check-queries)

## Assembly checks

ARC reports model assignment and preview diagnostics for the current board,
linked schematic symbols and committed Model CAD. **No model assigned** applies
to a footprint, including a mounting hole, when it has neither a
[linked CAD solid](LAYOUT.md#model-resolution-and-alignment) nor an assigned
model after footprint resolution. ARC waits for linked solid previews.
A failed CAD import retains its geometry error. Removing the last link
restores the footprint's model checks. **Rules → Assembly** defaults this
rule to Warning. Error raises the severity. Off hides those findings and
leaves the report partial.

Workspace-specific model availability and renderer limitations retain fixed severities. Unavailable model resources and omitted visual details are Warnings. Model loading or parsing failures, copper rendering exceptions, fatal board-preview failures and CAD geometry failures are Errors.

Normal Assembly loading gathers the observations. ARC shows Checking during loading and Check failed if the preview fails. The footer displays unknown counts while loading and retains the known count on failure. Recheck ARC reloads the current Assembly preview through its existing retry path. Recheck is available once the preview settles or fails and while Assembly is active with no conflicting draft, tool, measurement, annotation or pending Source. Opening the report uses the current preview observations.

Assembly preview errors retain their existing Retry actions. Read-only history retains its component retry and camera-only locating. The mounted workbench applies ARC severity settings to the current observations for the footer, popup, locating and Agent query. Reports stay outside Core, native files, undo and recovery. The Agent query returns diagnostic codes, counts and footprint IDs. Renderer error messages remain local to the preview. [API](API.md#rule-check-queries)

Clicking a component row, or pressing Enter/Space, keeps Rule open, reveals Assembly through the existing navigation guards, centers and zooms to the footprint, selects it and reveals Properties. An Agent can locate a reported footprint through the same path after opening Assembly. Camera orientation is retained; holes without a component mesh use their native footprint bounds. Source, project close, changed preview basis, CAD drafts/tools, selection filters, inactive projects and IME composition block inapplicable locating. Issues without a component target remain plain read-only rows. Read-only history retains its own retryable preview Error/Warning summary and camera-only locating.

## Schematic ERC

ERC checks the accepted schematic tree. Local geometry is checked on its owning
sheet. Matching parent pins and child ports, global labels and power nets join
across sheets. Selecting a finding displays its owning sheet.

ERC uses transformed embedded-library pin geometry, physical pin identity and the same net grouping as the editor. Intentional junctions, attached labels, wire endpoints and shared physical pins connect; incidental wire crossings do not. Simulation exclusion and an absent footprint never remove physical ERC participation.

| Rule                                                    | Reported condition                                                                                                |
| ------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `erc.reference-conflict`                                | Unrelated symbols or repeated units share a reference; valid units of one physical component share identity.      |
| `erc.sheet-interface`                                   | Missing parent pin, missing child port or mismatched direction. Same-name endpoints connect even when their directions disagree. |
| `erc.pin-type-unsupported`                              | An embedded pin has an unrecognized electrical type; pin classification is incomplete.                            |
| `erc.pin-type-inconsistent`                             | Units declare conflicting electrical types for one physical pin; driver classification is incomplete.             |
| `erc.pin-unconnected`                                   | A required pin is physically unconnected and has no valid no-connect marker.                                      |
| `erc.input-undriven`                                    | An input network has no declared signal driver.                                                                   |
| `erc.power-undriven`                                    | A power-input network has no declared power output.                                                               |
| `erc.output-conflict`                                   | The default pin conflict table flags incompatible driver or power pin types sharing a network.                    |
| `erc.pin-conflict`                                      | An unspecified pin shares a network with another electrical pin.                                                  |
| `erc.net-name-conflict`                                 | One physical network has conflicting explicit net names; hidden power defaults apply only without explicit names. |
| `erc.wire-dangling` / `erc.wire-zero-length`            | A wire has an unattached endpoint or zero length.                                                                 |
| `erc.label-dangling`                                    | A net label has no attached wire, pin or other label.                                                             |
| `erc.no-connect-misplaced` / `erc.no-connect-connected` | A no-connect marker misses a pin or label, or a declared no-connect pin or marked pin is connected.               |

Ordinary input nets accept output, power output, bidirectional, tri-state or passive pins. A net with a power input, including a power symbol, requires a power output on that net. A power flag can declare an external supply. ERC reports one driver error per undriven net and reports the first matching driver conflict per net in fixed priority order. An unattached required pin or label is an error. Free pins, declared no-connect pins and pins with valid no-connect markers are exempt from the unconnected-pin check. A misplaced no-connect marker warns. A connected no-connect marker or declared no-connect pin reports an error. Project pin-map overrides, external library comparisons, net-chain drive inference and electrical operating limits are outside this check. [KiCad 10 ERC rules](https://docs.kicad.org/10.0/en/eeschema/eeschema.html)

Work is bounded to 2,000 components, 10,000 wires, 30,000 physical anchors and 30,000 no-connect markers per sheet, with two million additional contact operations and the net grouper's existing bounds. Excessive geometry fails visibly. Reports retain at most 1,000 issues and 64 object links per issue; truncation makes the report incomplete. Unsupported pin types also make it incomplete. A failed or incomplete check is never a clean result.

The Schematic severity selector shows Error, Warning or Off. Output conflicts and connected no-connect findings default to Error. Off suppresses the findings and yields a partial report. Checks still use the same physical connectivity.

## Layout DRC

DRC inspects visible and hidden board copper. Transformed pads, straight and arc tracks, supported vias and copper graphics, and stored zone fills retain their actual copper layers, holes and board cutouts. Same-net contact is permitted. Different copper layers require a physical connection to create a short. Unassigned copper contacts produce warnings and incomplete coverage.

| Rule                              | Reported condition                                                                                                     |
| --------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `pcb.outline`                     | Missing, open, intersecting or otherwise unusable Edge.Cuts prevents board-edge checks.                                |
| `pcb.courtyard-malformed`         | A footprint courtyard contains open, degenerate or intersecting contours.                                              |
| `pcb.courtyard-overlap`           | Two footprint courtyards overlap on the same side of the board.                                                        |
| `pcb.component-clearance`         | Two placed component envelopes are closer than the project clearance.                                                  |
| `pcb.component-distance`          | A configured pair's component clearance is outside its local distance limits.                                          |
| `pcb.short` / `pcb.clearance`     | Known different-net copper touches or is closer than the chosen clearance on a shared layer.                           |
| `pcb.track-width`                 | A track is narrower than the chosen minimum.                                                                           |
| `pcb.via-drill` / `pcb.pad-drill` | A supported primary drill is smaller than the board minimum or a backdrill cutter cannot remove its barrel.            |
| `pcb.via-diameter`                | A via land diameter is smaller than the chosen minimum.                                                                |
| `pcb.annular-ring`                | A via or plated through-hole pad has insufficient annular ring.                                                        |
| `pcb.copper-edge`                 | Copper extends outside the board, into a cutout or too close to an edge.                                               |
| `pcb.copper-hole`                 | Copper is too close to a non-plated or foreign-net plated hole; legitimate same-net plated contacts are permitted.     |
| `pcb.holes-co-located`            | Primary round drills share a centre on overlapping drill spans.                                                        |
| `pcb.keepout`                     | Copper enters a keepout whose track/via/pad/pour flag applies.                                                         |
| `pcb.unrouted`                    | Assigned pads of a net remain in disconnected copper groups.                                                           |

OpenPE assembles closed board and footprint `Edge.Cuts` shapes into material contours for board-edge checks. Saved zone fills on `Edge.Cuts` remain technical artwork and are excluded from the material contour and copper checks. DRC subdivides circular outline edges to a maximum chord error of 0.00005 mm. Outlines containing cubic Bézier segments use 0.0005 mm. Including the 0.0001 mm clipping allowance, unresolved gaps within 0.00015 mm or 0.0006 mm respectively can produce a partial `pcb.geometry-limit` result. OpenPE runs these checks locally with the stored board geometry. [KiCad 10 outline assembly](https://github.com/KiCad/kicad-source-mirror/blob/10.0/pcbnew/convert_shape_list_to_polygon.cpp)

The project's **Rules → Layout → Numerical limits** section lists the complete board thresholds. Router tool settings such as the width of a new track are separate from these checks.

| Setting                             | Default, mm |
| ----------------------------------- | ----------: |
| Board-wide minimum copper clearance |        0.15 |
| Minimum track width                 |         0.2 |
| Minimum through-hole diameter       |         0.1 |
| Minimum via diameter                |         0.2 |
| Minimum annular ring                |        0.05 |
| Copper to board edge                |        0.25 |
| Copper to hole                      |        0.25 |
| Hole to hole                        |        0.25 |
| Silkscreen clearance                |           0 |
| Silkscreen text height              |         0.8 |
| Silkscreen text thickness           |        0.08 |

The table lists defaults for thresholds absent from the native project. Enabled unfilled zones still warn. They are not fabrication requirements. Each threshold accepts a finite value from 0 to 1,000 mm. Zero removes that minimum; it does not permit different-net shorts or copper outside the board. Distances use the editor's bounded curve/pad approximation, with exact centered circular pad/via contact and annular-ring calculations. Pour keepouts reject filled-area overlap using the shared bounded polygon geometry. Their boundary allows one 0.0001 mm clipping-grid cell of tolerance so rounding shared sloped edges does not create false violations; copper farther inside remains an error regardless of its area. This tolerance applies only to saved pours, without changing stored geometry or other copper checks.

The Workbench starts with all implemented checks enabled. Off omits a rule's findings and checked rule ID. A disabled check or a query with a subset of groups yields a partial report. [Rules dialog](../DESIGN.md#rule-and-version-history)

An admitted board returns a DRC report even when it has design violations or
uses geometry that some checks cannot measure. A `pcb.coverage` finding explains
skipped rules. Independent track-width, outline, courtyard and silkscreen checks
continue where their own inputs are supported. Design errors remain findings in
the report. The `complete` flag describes coverage of the enabled checks.

Manual and automatic Workbench DRC and direct queries use the project thresholds and supported KiCad net-class and custom clearance rules by default. The board-wide minimum copper clearance is a floor for every applicable pair, including saved zone fills. Direct queries may also enable saved-zone clearance values. With those options enabled, disabling a conditional rule falls through to the next matching rule or the ordinary clearance. Disabling a net-class limit leaves its assignment available to conditions. Source overrides apply to current source keys and leave native files and saved fill geometry intact.

For each foreign-net pair, a positive native pad or inherited footprint clearance takes precedence over the supported conditional rules and net classes. The larger local setting applies when both objects have one. A pad's explicit zero bypasses its footprint setting and falls through to the rules. The editable board minimum and enabled zone clearances remain floors for the local override. Without a positive local override, the last matching supported conditional rule in `.kicad_dru` supplies the clearance, with the board minimum as a floor. Otherwise, DRC takes the maximum of the global limit, participating enabled zone values and enabled net-class values. The diagnostic names the controlling source. The KiCad source supports `.kicad_pro` net-class clearance and case-sensitive whole-name patterns. `*` matches zero or more characters including `/` and `?` matches one Unicode character. Overlapping matches to different classes, backslash escapes and exhausted matching budgets leave coverage incomplete. DRC and zone fill share the assignment map. The rule reader also supports `.kicad_dru` version 1 rules containing a single minimum clearance in millimetres or mils. Supported conditions combine `A` and `B` net-class and object-type comparisons and exact-reference `intersectsCourtyard()` with `&&`, `||` and parentheses. Conditions test both operand orders. Unsupported project rules produce an incomplete clearance report when the KiCad source is enabled. [KiCad 10 custom rules](https://docs.kicad.org/10.0/en/pcbnew/pcbnew.html#custom-design-rules)

DRC checks imported circular tracks for width, clearance, edge spacing,
keepouts and connectivity. It checks a via's actual copper spans and land sizes.
It checks a backdrill's bore from the entry through its must-cut layer, where
the retained copper land no longer connects to the plated barrel. Native
backdrill geometry participates in hole spacing and copper-to-hole clearance.
Layer-specific padstacks map each land to its physical copper layers around the
common drill. Native custom pads use the union of their anchor and copper
primitives. Clearance decisions within the custom contour's precision can make
the report partial.

Native net ties retain their independently assigned pad networks. Clearance
between pads in the same declared group is waived within the owning footprint.
Artwork bridges are checked against their physical contacts on each layer.
External copper uses the allowance of an artwork primitive touching its own
network's declared pad. Connectivity requires the route to reach its assigned
pad, and a contact with an undeclared pad or unrelated network remains a short.

Courtyard checks use the native `F.CrtYd` and `B.CrtYd` contours at the footprint's current placement and rotation, regardless of locks or layer visibility. Each side is checked independently. Intersections of positive area are errors, while a shared edge at zero minimum spacing is allowed. Stroke width does not expand the courtyard. Missing courtyards are ignored by default, and invalid contours make coverage incomplete. Locating an overlap selects both footprints where visible and centers the marker at their overlap. Custom courtyard clearances and holes entering another footprint's courtyard are outside this check. [KiCad 10 DRC rules](https://docs.kicad.org/10.0/en/pcbnew/pcbnew.html)

Hole-to-hole clearance measures the gap across all nets on overlapping drill spans. It uses the actual centre for round holes and the full tool centreline for slots, with the tool radius and any pad drill offset applied. Primary round holes whose centres are less than 0.0005 mm apart on overlapping spans report a co-location warning when at least one hole is mechanical. A hole pair is reported once. The co-location rule has independent severity and runs even when the minimum drill spacing is zero. [KiCad 10 hole-to-hole checks](https://github.com/KiCad/kicad-source-mirror/blob/10.0/pcbnew/drc/drc_test_provider_hole_to_hole.cpp#L233-L292)

Silkscreen clearance compares same-side solid shapes and supported stroke text, excluding shape pairs belonging to the same footprint or the board itself. Visible native text supplies the height and stroke thickness checks. Display-only reference fallbacks are excluded. Native pad artwork, unsupported dashed artwork, dimensions or unresolved stroke text make the relevant silkscreen report partial. Set a positive minimum to run these threshold checks.

`pcb.silk-edge` reports a warning when supported visible silkscreen overlaps or
is too close to a closed board edge or cutout. An item wholly outside the board
is outside this check. The silkscreen clearance setting also sets the edge gap.
At zero gap the rule still checks for clipped ink. Near-threshold curved contours
can leave this rule partial. A broken outline still allows local checks against
measurable `Edge.Cuts` strokes. It leaves material containment and copper-to-edge
coverage incomplete. [KiCad 10.0.1 edge check](https://github.com/KiCad/kicad-source-mirror/blob/10.0.1/pcbnew/drc/drc_test_provider_edge_clearance.cpp)

Minimum copper connection width, microvia dimensions, creepage groove width,
thermal spoke counts, solder-mask clearances, impedance, differential pairs,
isolated copper and footprint-library comparison remain outside the checker.

DRC checks native circular and mixed line-and-arc rule areas on their declared copper layers, including areas owned by rotated footprints. Track, via and pad contact with a simple circle uses its exact radius. Other curved keepout checks use bounded contours and report `pcb.geometry-limit` when the approximation and clipping tolerances leave the result uncertain. Saved pours include the rule area's configured clearance. [Saved zone fills](LAYOUT.md#saved-zone-fills)

Zone outlines are not copper. Enabled unfilled zones produce `pcb.unfilled-zone` when a selected check needs saved fills. [Layout](LAYOUT.md#saved-zone-fills) defines which edits refresh saved fills. Worker-calculated gesture fills and their temporary conservative masks are presentation only and provide no DRC or connectivity evidence. DRC inspects stored fills without regeneration or a blanket freshness warning. A completed empty fill is valid and contains no copper. Disabled pours and keepouts do not need fill data. Copper text/dimensions and footprint occupancy of rule areas report unsupported coverage. Missing fills and unsupported coverage make the report incomplete, even when its inspected geometry has no errors.

For native connection-dependent pads and vias, DRC retains enabled end rings
and saved zone flashes. Other layers retain a land when eligible same-net
copper reaches the drilled section on that layer. Contacts between two
conditionally flashed pads or pads from one footprint do not force a flash.
The checker uses the resolved lands for geometry and connectivity while
retaining the drill span. A contact inside the contour error allowance leaves
coverage partial. [KiCad 10 pad flashing](https://github.com/KiCad/kicad-source-mirror/blob/10.0/pcbnew/pad.cpp#L433-L506)
[KiCad 10 connectivity](https://github.com/KiCad/kicad-source-mirror/blob/10.0.1/pcbnew/connectivity/connectivity_data.cpp#L400-L455)

Layout can display native PCB data beyond the work bounds of copper analysis.
Native pad machining and some native via treatments remain outside the checker.
Native QR artwork leaves selected silkscreen checks partial.
Copper-to-edge clearance on castellated boards leaves OpenPE's report incomplete.

Explicit refill and automatic refresh apply the same accepted native net-class assignments and conditional-rule precedence as the checker, with their [bounded fill coverage](LAYOUT.md#saved-zone-fills). Refill never weakens a DRC limit or changes a check-only override to suppress a finding.

Copper-to-hole checks use a spatial index to find nearby drill candidates, then calculate exact supported clearances in native record order. DRC and connectivity share contours for exact owned pad geometry and unchanged board-level saved fills. Changed contours are decoded again, footprint-local contours use their current placement, and each board rechecks the aggregate saved-fill vertex limit.

DRC bounds include 15,000 copper objects, 120,000 vertices, two million geometry operations and the shared connectivity analyzer's limits. Excessive or invalid geometry returns an incomplete report with an actionable note in the query result. The issue list retains up to 1,000 findings. Checks continue within the geometry bounds after the report fills. The panel shows individual findings and identifies a truncated issue list. A no-issues conclusion requires a complete current report.

### Component placement rules

**Rules → Layout → Component placement** sets one project-wide minimum
component clearance from 0 to 1,000 mm. The default of 0 mm requires no extra
spacing. A positive clearance applies to placed components across the PCB,
including pairs without local rules and pairs on opposite board faces.
The severity selector beside the clearance field offers Error, Warning and
Off. Error is the default. Off skips the project clearance check and retains
its saved value. Existing same-side courtyard overlap remains a separate check.

Component rules set a minimum with **Keep away** or a maximum with **Keep close**.
Each direction chooses its own [distance type](#placement-distance-types).
Both Euclidean bounds between components must allow the project clearance.
A blank Euclidean Keep away inherits the project clearance, even when the
separate project-wide clearance check is Off. A blank Euclidean Keep close
keeps the direction and produces a coverage warning unless the reciprocal rule
has a numeric Euclidean maximum.

Adding a target or committing a rule edit updates the next automatic or manual
Layout DRC. The **Component distance** finding names the direction and uses
the severity under **Rules → Layout → Severity levels → Component placement**.
Clicking the finding locates both footprints. Placement edits remain available
while DRC reports violations.

### Pad placement rules

Select a PCB pad and open **Properties → Rule** to add a target pad or
component. In a component's Setup tab, choose a native PCB pad on another
footprint, including before placing the owning component. An empty pad distance
preserves a qualitative placement preference for the Agent. DRC checks explicit
pad distances. The project component clearance applies to Euclidean gaps
between whole components.

The **Pad distance** severity is under **Rules → Layout → Severity levels →
Component placement**. A distance finding identifies the pad and its target by
native IDs and locates the pair in Layout.

Agents read pad-owned rules through `pad.rules.list` or the per-pad query, and
component-owned pad targets through `part.rules.get`. A preference guides the
choice among feasible placements and carries no numerical threshold.
[API](API.md#pad-placement-capabilities)

### Placement distance types

New rule directions default to **Routed**. Distances are in
millimetres. A blank routed distance records a qualitative Keep away or Keep
close preference. Numerical rules authored from both ends of a pair use the
strictest bounds for each distance type separately.

**Euclidean** measures the shortest edge-to-edge gap in the PCB's XY
plane. Whole components use native courtyard contours from both faces,
including cutouts. A footprint without courtyard artwork uses an oriented
rectangle around its local pads and body artwork. Pads use their copper lands.
Malformed courtyards, missing geometry, ambiguous placements and distances
within the contour precision limit can produce coverage warnings. Hidden
layers do not change the measurement.

**Routed** measures the shortest supported centerline path
along existing same-net tracks and track arcs between distinct pads. Via and
plated pad transitions add zero centerline length. A whole component uses the
shortest supported path from any of its pads to the target pad or to a pad on
the target component. This measurement uses routed traces even when zones
provide additional electrical connectivity. When a numerical bound has no
measurable path due to disconnection, unavailable endpoints, unsupported
contacts or the route analysis work limit, DRC reports incomplete coverage.

Both distance types run in the `placement` scope. Electrical copper clearance
and courtyard overlap run independently.

## Live Altium rules

An [Altium import](FORMAT.md#altium-designer-import) translates the supported
native fields and compiles additional policies into the KiCad project. Save,
Save as and reopen use the project variable. No report or AD installation is
needed for execution. Import the original design again to upgrade an older
conversion. Preserve changes to older copies separately.

The compiler reads enabled rules in ascending AD rule priority. The [Layout
query editor](LAYOUT.md#altium-layout-tools) edits the same expressions used by
DRC, fills and routing. Expressions are parsed as data. Unsupported predicates
are reported and never treated as All. An unsupported scope on a key routing
constraint blocks automatic planning. Review the original rule and reimport after
correcting an unsupported constraint.

Supported expressions include nested parentheses, AND, OR, NOT, XOR,
comparisons, arithmetic, inclusive BETWEEN, IN lists and LIKE with * and ?
wildcards. Object checks can use net and component classes, footprints, pad
names, layer aliases, named pours, component parameters captured at import,
track size, via drill and position. An expression can combine them, for
example `IsTrack And InNetClass('Power') And AsMM(Width) Between 0.2 And 1`.
Use explicit units or AsMM and AsMils for dimensions. Query length is limited
to 4,096 characters and 512 tokens. These are supported subsets of the
[Altium query language](https://www.altium.com/documentation/altium-designer/query-language).

Width and via rules set route dimensions and DRC ranges. The two clearance
scopes can match in either order. Pair clearances participate in obstacle
checks, copper fills and DRC. Global project minimums remain floors. The
preview counts matching individual objects before applying rule priority,
layer and pair conditions. A match count alone does not indicate a violation.
Individual fields are subject to the operation limits below. A mapped rule can
have no current targets. A check that finds no targets establishes no coverage
for objects that could not be represented in the native board.

- Layout DRC checks absent pours, dangling track and arc ends, layer pairs,
  routing layers, height and testpoint coverage. It reuses native connectivity
  for UnRoutedNet and native copper contact for ShortCircuit. Allowed shorts
  keep a review warning. Silkscreen checks use actual strokes, the board
  boundary and pad apertures or exposed copper. Internal rigid-flex boundaries
  and arbitrary standalone mask artwork are outside the AD checks.
- A testpoint includes both its board object ID and side. Fabrication and
  assembly have separate style and usage policies. The site list ranks
  eligible pads and vias by preferred dimensions and checks grid, size, hole,
  openings, side and the projected body bounds. Binary fabrication flags and
  supported ASCII flags seed assignments. Review missing assembly assignments.
  Legacy VALID 0, 1 and 2 mean required, prohibited and optional. A missing
  usage mode is treated as optional with a note. Set it in the dialog.
  The supported usage model is per net. It excludes per-leaf allocation.
- Height checks use the declared package height, with a manual override for
  unknown or revised packages. They do not infer a precise solid from a STEP
  bounding box. Changes to 3D models require review of the declared height.
- [AD tools](LAYOUT.md#altium-layout-tools) use the same policy data.
  The interactive editor and Core reject new routes on disallowed layers.
  Existing split planes and solid regions retain separate settings. Regular
  copper pours use the highest-priority matching named or general polygon
  clearance and connection settings during creation and refill. Explicit
  minimum clearances and local pad overrides still apply.

## Verification

With `KICAD_CLI` pointing to KiCad 10, run `node --import tsx scripts/check-home-drc-kicad.ts`. It compares minimum-size and copper-clearance findings by rule, severity and object UUID on all eleven native Home boards. The comparison applies supported board minima, saved zone and net-class clearances and supported conditional rules. KiCad runs with `--all-track-errors` for a per-pair comparison. Reports and the remaining native finding counts are saved under `test-results/home-kicad-drc/`.

`tests/reference-drc.test.ts` checks all nine curated boards with the shared defaults, requiring zero errors, warnings only for missing fills and unchanged board data. The TPS61046 check also enables the saved-zone clearance source. `tests/pcb-drc.test.ts` checks missing-fill warnings, explicit refilling, shared sloped keepout boundaries, genuine filled-area intrusion and an issue-free native EMC Flyback report with unchanged board data. The native portability test requires complete, issue-free ERC reports for the ten simulation examples after a Save as round trip. `tests/pcb-dynamic-fill.test.ts` covers automatic fill refresh as part of accepted Core edits.

The component placement cases in `tests/pcb-drc.test.ts` cover project clearance,
reciprocal declarations, multiple targets, footprint positions on either side of
the board and partial reports for unquantified limits and missing placement.
Pad placement cases cover pad-to-pad and pad-to-component gaps and distinguish
numeric DRC limits from qualitative Agent preferences. Routed placement cases
check metric-specific limits and incomplete coverage when a path is unavailable.
`tests/pcb-routed-distance.test.ts` covers branches, arcs, via layers and
unavailable paths.

The EMC refill regression checks single-zone and all-zone commands, native Save/readback and exact undo/redo against the accepted net classes and conditional clearances. Fill, Worker and dynamic-edit regressions also cover reversed operand order, last-rule precedence, board floors, rule-only edits, unsupported-rule rejection and GUI/Agent native-file parity.

`tests/schematic-erc.test.ts`, `tests/pcb-drc.test.ts` and `tests/rule-check-capabilities.test.ts` cover rule findings, boundaries, immutable inputs and shared query lifecycle. `node scripts/check-rule-issue-actions.mjs` checks component markup and event handlers. `node scripts/check-rule-check-panel-ui.mjs` checks wrapping, stale and partial reports, ARC loading and failure states, and clean-result layout. `node scripts/check-model-checks-ui.mjs` checks ARC model rows and counts, recheck, locating, camera retention, both projections and themes, and read-only history. `node scripts/check-design-rules-ui.mjs` covers the workspace's Rule popups, footer counts, project settings, idle checks, locating, report isolation and native-file preservation with browser fixtures.
