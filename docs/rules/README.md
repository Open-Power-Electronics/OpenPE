# Design rule checks

[Documentation](../README.md)

OpenPE provides read-only schematic ERC, Layout DRC and Assembly Rule Check (ARC) for the supported editor data. ERC and DRC inspect physical connectivity and geometry independently of SPICE participation, footprint classification and simulation plugin availability. ARC reports model assignment and preview diagnostics. These checks cover documented editor data and have no hardware or manufacturing qualification role.

| Task | Reference |
| --- | --- |
| Apply settings or locate a finding | [Run and locate](#running-and-locating) · [Project Rules and reports](controls.md) · [Commands and measurements](#project-rules-and-measurements) |
| Interpret results | [Schematic ERC](#schematic-erc) · [Layout DRC](drc.md) · [Assembly ARC](#assembly-checks) |
| Query a report | [Core and session state](#read-only-rule-checks) · [Design rules API](API.md) |
| Test a change | [Verification](#verification) |

## Running and locating

Open **Rule** from the Error/Warning summary at the left of the editor footer. Use **Run** or **Recheck** for an immediate check. Select a finding to locate it in the active editor. The [report controls](controls.md#rule-reports) explain the counts, icons, keyboard actions and full-screen view.

| Active editor | Report | What a location shows |
| --- | --- | --- |
| Schematic or Source | [ERC](#schematic-erc) checks the schematic hierarchy | The affected sheet and visible objects. Locating from Source carries the report into Schematic. |
| Layout | [DRC](drc.md) checks the linked board | The selected objects and a temporary marker. Wait for successful PCB synchronization before checking. |
| Assembly | [ARC](#assembly-checks) uses model and preview observations | The component framed in Assembly with Properties visible. |

Pending Source and project close disable Rule. Layout and Assembly need a PCB. Opening ERC or DRC displays the retained report immediately and schedules one idle refresh. You can locate current results until the refresh starts. Checks and navigation respect IME composition. Counts and reports belong to their originating project.

### Automatic and manual checks

Entering split view closes the Rule report, hides the footer summary in both panes and cancels queued or running footer ERC and DRC checks. Returning to one pane restores the summary and resumes normal scheduling for the remaining view. The project header still offers Rules settings. Assembly preview diagnostics and explicit Agent queries remain available under their usual guards.

The active workspace runs automatic electrical checks during browser idle time. With no retained report, a check queues after 50 ms of quiet input or immediately if there has been no input. Opening Rule with a retained report waits for 250 ms of settling and quiet input.

After an edit, stale Layout DRC waits for 150 ms and stale Schematic or Source ERC waits for 650 ms to combine nearby edits. A held pointer defers the check, and release or cancellation restarts the quiet-input wait. A current report is reused until its basis changes or Rule is reopened. Automatic refreshes of an existing report run without a progress label or spinner, including while Rule is open.

Automatic work pauses for pending native Source, project close, another modal or confirmation, and pending or failed PCB synchronization for DRC. Hidden projects and Home do not start checks.

A failed automatic attempt is not repeated for the same kind, revision, sheet or board, and applied rule settings. A new basis or opening Rule in the corresponding view can retry. Assembly admission and preview retries do not execute DRC.

Run or Recheck consumes any queued opening refresh. Manual and automatic ERC and DRC use the same guarded queries. Late results and errors cannot replace a newer project, revision or view. Changes to the document, active schematic or applied rule settings invalidate the report and disable locating until a fresh check completes.

### Locating and cancellation

Locate keeps Rule open, follows the existing navigation guards and positions the temporary marker beside the panel. Selecting or locating a finding never edits design data. Targets without a location stay read-only. Locating is unavailable while a check runs.

The footer toggle, **Close Rule** and Escape from the docked popup or its trigger cancel the active ERC or DRC query. A missing or stale check can resume when eligible. Changing views or projects, or returning to Home, hides the panel and marker and cancels obsolete queries. Opening a dialog or confirmation collapses Rule and cancels its active check.

### Editing and applying project rules

Open [Project Rules](controls.md#project-rules-dialog) from **Rules** in the top-right editor toolbar. Edit local placement rules through **Setup** on a component or **Rule** on a pad. Component tags affect highlighting only in this context.

Checks use applied settings while a draft is open. Reports and severity overrides belong to the mounted project session. Applied DRC thresholds update the native project file in one undo transaction and participate in dirty state, recovery, Save and Save as. See [project rules and measurements](#project-rules-and-measurements) for target identities and edits.

GUI and Agent checks share these applied severities. Agent severity changes update the same session settings after any open dialog or retained Rules draft is resolved. ERC and DRC revalidate cancellation, revision and applied severities before returning. [API](API.md#rule-check-queries)

## Schematic ERC

ERC checks the accepted schematic tree. Local geometry is checked on its owning
sheet. Matching parent pins and child ports, global labels and power nets join
across sheets. Selecting a finding displays its owning sheet.
ERC uses the [same contact scan](../architecture/host.md)
as PCB synchronization for net connectivity. Its separate checks for
dangling geometry keep their own search limits.

ERC uses transformed embedded-library pin geometry, physical pin identity and the same net grouping as the editor. Intentional junctions, attached labels, wire endpoints and shared physical pins connect; incidental wire crossings do not. Simulation exclusion and an absent footprint never remove physical ERC participation.

| Rule | Reported condition |
| --- | --- |
| `erc.reference-conflict` | Unrelated symbols or repeated units share a reference; valid units of one physical component share identity. |
| `erc.sheet-interface` | Missing parent pin, missing child port or mismatched direction. Same-name endpoints connect even when their directions disagree. |
| `erc.pin-type-unsupported` | An embedded pin has an unrecognized electrical type; pin classification is incomplete. |
| `erc.pin-type-inconsistent` | Units declare conflicting electrical types for one physical pin; driver classification is incomplete. |
| `erc.pin-unconnected` | A required pin is physically unconnected and has no valid no-connect marker. |
| `erc.input-undriven` | An input network has no declared signal driver. |
| `erc.power-undriven` | A power-input network has no declared power output. |
| `erc.output-conflict` | The default pin conflict table flags incompatible driver or power pin types sharing a network. |
| `erc.pin-conflict` | An unspecified pin shares a network with another electrical pin. |
| `erc.net-name-conflict` | One physical network has conflicting explicit net names; hidden power defaults apply only without explicit names. |
| `erc.wire-dangling` / `erc.wire-zero-length` | A wire has an unattached endpoint or zero length. |
| `erc.label-dangling` | A net label has no attached wire, pin or other label. |
| `erc.no-connect-misplaced` / `erc.no-connect-connected` | A no-connect marker misses a pin or label, or a declared no-connect pin or marked pin is connected. |

Ordinary input nets accept output, power output, bidirectional, tri-state or passive pins. A net with a power input, including a power symbol, requires a power output on that net. A power flag can declare an external supply. ERC reports one driver error per undriven net and reports the first matching driver conflict per net in fixed priority order. An unattached required pin or label is an error. Free pins, declared no-connect pins and pins with valid no-connect markers are exempt from the unconnected-pin check. A misplaced no-connect marker warns. A connected no-connect marker or declared no-connect pin reports an error. Project pin-map overrides, external library comparisons, net-chain drive inference and electrical operating limits are outside this check. [KiCad 10 ERC rules](https://docs.kicad.org/10.0/en/eeschema/eeschema.html)

Across the project, ERC accepts up to 2,000 components, 10,000 wires and
30,000 physical anchors. Each sheet can have up to 30,000 no-connect markers.
In addition to the shared [connectivity budget](../schematic/connectivity.md#sheet-connectivity-and-highlighting),
ERC permits two million operations across the project for pin, wire and
marker checks.
Excessive geometry fails visibly. Reports retain at most 1,000 issues and
64 object links per issue. Truncation or unsupported pin types make the
report incomplete. A failed or incomplete check is never a clean result.

The Schematic severity selector shows Error, Warning or Off. Output conflicts and connected no-connect findings default to Error. Off suppresses the findings and yields a partial report. Checks still use the same physical connectivity.

## Assembly checks

ARC reports model assignment and preview diagnostics for the current board,
linked schematic symbols and committed Model CAD. **No model assigned** applies
to a footprint, including a mounting hole, when it has neither a
[linked CAD solid](../assembly/README.md#model-resolution-and-alignment) nor an assigned
model after footprint resolution. A [bare catalog package](../assembly/README.md#model-resolution-and-alignment)
explicitly declares that no installed body is expected. ARC waits for linked solid previews.
A failed CAD import retains its geometry error. Removing the last link
restores the footprint's model checks. **Rules → Assembly** defaults this
rule to Warning. Error raises the severity. Off hides those findings and
leaves the report partial.

Workspace-specific model availability and renderer limitations retain fixed severities. Unavailable model resources and omitted visual details are Warnings. Model loading or parsing failures, copper rendering exceptions, fatal board-preview failures and CAD geometry failures are Errors.

Normal Assembly loading gathers the observations. ARC uses the [shared check indicators](controls.md#rule-reports) during loading and shows Check failed if the preview fails. The footer displays unknown counts while loading and retains the known count on failure. Recheck ARC reloads the current Assembly preview through its existing retry path. Recheck is available once the preview settles or fails and while Assembly is active with no conflicting draft, tool, measurement, annotation or pending Source. Opening the report uses the current preview observations.

Assembly preview errors retain their existing Retry actions. The mounted workbench applies ARC severity settings to the current observations for the footer, popup, locating and Agent query. Reports stay outside Core, native files, undo and recovery. The Agent query returns diagnostic codes, counts and footprint IDs. Renderer error messages remain local to the preview. [API](API.md#rule-check-queries)

Locating a component preserves camera orientation and centers and zooms to the footprint. Holes without a component mesh use their native footprint bounds. An Agent can locate a reported footprint through the same path after opening Assembly. Source, project close, changed preview basis, CAD drafts/tools, selection filters, inactive projects and IME composition block inapplicable locating. Issues without a component target remain plain read-only rows. Read-only history retains its own retryable preview Error/Warning summary and camera-only locating.

## Read-only rule checks

`schematic.erc` and `layout.drc` are Core queries with mutation `false`, review `none` and no level/plugin requirement. They lazily load pure engines, capture immutable identity/revision and recheck cancellation, pending Source and close/edit barriers after loading. Superseded content rejects. The desktop DRC port can terminate a running Worker. Direct synchronous geometry loops finish before cancellation can be observed. Query options do not impose command-style `expectedRevision`.

ERC returns the checked revision and the requesting sheet identity. An issue in a multi-sheet project also carries the sheet for its location. DRC returns the revision, board and effective settings. Stable object IDs and millimetre positions support locating, while issue IDs belong to that report only. The mounted capability adapter supplies the applied Workbench severity map when the caller omits it. Document or applied settings changes require a fresh matching report.

Checks never apply drafts, mutate Core, emit design changes, advance revision, create undo, write files or refill zones. Capability invocation events still occur. Reports and markers stay in the workbench session. DRC reads its board thresholds and component and pad placement rules from the same accepted native project revision.

The Rule panel omits explanatory coverage paragraphs and lists of checked rules. Core retains `checkedRules` and `notes` separately from issues. Unsupported pin or geometry coverage is reported explicitly. The report holds up to 1,000 issues. Truncation makes it incomplete. `complete:true` means the implemented checks finished. It makes no claim about KiCad parity or hardware qualification.

### Layout DRC worker

The desktop renderer runs Layout DRC in a dedicated Worker. It receives
board geometry, schematic parts, applied settings, placement rules and the
native texts needed to resolve clearance. For KiCad clearance checks, a
project file without an explicit Default class supplies a 0.2 mm Default
clearance. A standalone board has no implicit project class. The Worker
can use the [OpenPE kernel](../architecture/host.md)
for [airwire trees](../layout/display.md#airwires-and-copper-display) and
[saved copper contours](../layout/zones.md). It has no project
grant. Cancelling the query terminates that Worker. Core
rechecks the revision and editing gates before returning its result.

## Project rules and measurements

Workbench and Agent use the same Core preparation, target checks and commands. Properties queries Core for eligible targets. Source, close, undo and dirty-state rules apply to edits.

| Command | Effect |
| --- | --- |
| `layout.drc.settings` | Commit board thresholds and the inherited minimum Euclidean component clearance together. |
| `part.rules` | Replace a component’s rules. Component targets use primary schematic identities. A pad target uses the native PCB identity on a different footprint, including before placement of the owner. |
| `pad.rules` | Replace a selected pad’s rules after validating native PCB identities and numerical intervals. |

Removing components, pads or footprints reconciles affected live rules in the originating edit. Surviving units retain the physical component’s rules. Source Apply and history restore keep the rules in the accepted native content.

DRC checks numerical gaps involving pads through the Pad distance rule. [Euclidean and routed bounds](drc.md#placement-distance-types) validate independently. For routed measurements the PCB domain builds its graph from accepted native copper on demand.

Send captures bounded pad-owned rules for Agent guidance. Scoped Core queries expose rules from either owner. This path is independent of simulation lifecycle. See [placement checks](drc.md#component-placement-rules) for the supported measurements.

## Verification

With `KICAD_CLI` pointing to KiCad 10, run `node --import tsx scripts/check-home-drc-kicad.ts`. It compares minimum-size and copper-clearance findings by rule, severity and object UUID on all eighteen native Home boards. The sweep separately verifies the nine [coverage warnings](../examples/MAINTENANCE.md#shared-converter-checks) for Battery Balancer, the custom-rule warning for LLC Converter and one warning per unfilled, enabled reference zone. All comparisons are limited to the selected scopes and exclude footprint keepouts. The comparison applies supported board minima, saved zone and net-class clearances and supported conditional rules. KiCad runs with `--all-track-errors` for a per-pair comparison. The sweep writes `*.openpe-drc.json`, `*.kicad.json` and a summary with the remaining native finding counts under `test-results/home-kicad-drc/`.

`tests/examples/reference-drc.test.ts` checks all nine controller references with the shared defaults, requiring zero errors, warnings only for missing fills and unchanged board data. The TPS61046 check also enables the saved-zone clearance source. `tests/pcb/drc.test.ts` checks missing-fill warnings, explicit refilling, shared sloped keepout boundaries, genuine filled-area intrusion and an issue-free native EMC Flyback report with unchanged board data. The native portability test requires complete, issue-free ERC reports for the eighteen SPICE projects after a Save as round trip. `tests/pcb/dynamic-fill.test.ts` covers automatic fill refresh as part of accepted Core edits.

The component placement cases in `tests/pcb/drc.test.ts` cover project clearance,
reciprocal declarations, multiple targets, footprint positions on either side of
the board and partial reports for unquantified limits and missing placement.
Pad placement cases cover pad-to-pad and pad-to-component gaps and distinguish
numeric DRC limits from qualitative Agent preferences. Routed placement cases
check metric-specific limits and incomplete coverage when a path is unavailable.
`tests/pcb/routed-distance.test.ts` covers branches, arcs, via layers and
unavailable paths.

The EMC refill regression checks single-zone and all-zone commands, native Save/readback and exact undo/redo against the accepted net classes and conditional clearances. Fill, Worker and dynamic-edit regressions also cover reversed operand order, last-rule precedence, board floors, rule-only edits, unsupported-rule rejection and GUI/Agent native-file parity.

`tests/schematic/erc.test.ts`, `tests/pcb/drc.test.ts` and `tests/analysis/rule-check-capabilities.test.ts` cover rule findings, boundaries, immutable inputs and shared query lifecycle. `node scripts/check-rule-issue-actions.mjs` checks component markup and event handlers. `node scripts/ui/workspace/rule-check-panel.mjs` checks wrapping, stale and partial reports, ARC loading and failure states, and clean-result layout. `node scripts/ui/assembly/checks.mjs` checks ARC model rows and counts, recheck, locating, camera retention, both projections and themes, and read-only history. `node scripts/ui/workspace/design-rules.mjs` covers the workspace's Rule popups, footer counts, project settings, idle checks, locating, report isolation and native-file preservation with browser fixtures.
