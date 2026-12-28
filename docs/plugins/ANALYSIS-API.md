# Layout analysis API

[Documentation](../README.md) · [Plugins](README.md) · [Plugin API](API.md) · [API reference](../API.md)

Choose the matching study for its inputs and limits. See [Layout Thermal](layout-thermal.md), [Layout Parasitics](layout-parasitics.md), [Power Integrity](power-integrity.md) and [EMC Analysis](emc-analysis.md).

[Layout Thermal capabilities](#layout-thermal-capabilities) · [Layout Parasitics capabilities](#layout-parasitics-capabilities) · [Power Integrity capabilities](#power-integrity-capabilities) · [EMC Analysis capabilities](#emc-analysis-capabilities)

## Layout Thermal capabilities

Host commands `thermal.show` and `thermal.hide` take `{}`. Show requires an enabled plugin, an active project with a PCB and applied Source, switches to Layout and waits for the resident capabilities. Hide cancels active work and retains a completed session result.

The [Layout Thermal manifest](../../plugins/layout-thermal/manifest.json) declares the operations below for `plugin: 'pcb-thermal@openpe'`. Measurements describe the board. The model excludes junction temperature. Inputs require finite numbers and reject extra properties. Discover the mounted schemas before calling them.

| Capability | Input | Result / effect |
| --- | --- | --- |
| `thermal.status` | `{}` | Bounded settings, `heatInput`, `presentation`, visibility, solver availability, run state, extrema, statistics, assumptions and selected node. Zero-based node indices share the result's 200,000-node limit. No full volume mesh. |
| `thermal.configure` | `{config?:Partial<ThermalConfig>,heatInput?:'manual'/'spice'}` | Updates settings or heat-input mode in the visible panel with applied Source. `heatSources` replaces the complete list of `{footprintId,powerW}`. |
| `thermal.importSpice` | `{}` | Load supported signed average V·I heat inputs from full-resolution native SPICE output over the final 20% of a matching completed transient for the PCB-linked schematic tree. Both plugins must be enabled and the project saved. Session mutation; no solver/download. |
| `thermal.run` | `{}` | Refreshes verified completed electrical losses in SPICE heat-input mode, then performs a Gmsh/Elmer steady solve; requires active visible Layout, applied Source, verified resources and a saved desktop project. Archives the complete result; external mutation. |
| `thermal.cancel` | `{}` | `{cancelled:boolean}`; aborts owned work and discards incomplete fields. |
| `thermal.probe` | `{point:{x,y,z?}/null}` | Nearest actual solver node; omitted z uses the displayed front/back surface. Null clears it. |
| `thermal.presentation` | `{surface?:'front'/'back',shown?:boolean,outlinesShown?:boolean,probing?:boolean}` | Returns the resulting full presentation. Requires a visible current field and applied Source. Docked Layout supplies the overlay, outlines and probe mode. Changing surfaces clears the probe. Hiding the overlay exits probe mode. |
| `thermal.exportImage` | `{}` | Exports the current temperature map through the desktop image picker. External mutation with optional review. |

`ThermalConfig` is defined in [`plugins/layout-thermal/domain/thermal.ts`](../../plugins/layout-thermal/domain/thermal.ts): ambient °C, front/back/edge convection W/(m²·K), each copper-layer thickness mm, dielectric/copper conductivity W/(m·K), plating and mesh size mm, and per-footprint W into the PCB. Optional `spiceSource:{config:TransientConfig,startS,endS,resultBasis}` records host-verified imported sample provenance. Run and lookup revalidate it.

Selecting Manual or supplying explicit `heatSources` without `spiceSource` clears provenance. Selecting SPICE requires enabled desktop SPICE and defers import until requested or Run. Materials, all imported heat into pads and equal dielectric gaps are explicit assumptions. `thermal.changed` events and optional workspace `thermal` context are bounded observations. The result's original settings remain available when current settings change.

First opening a saved project's panel restores the latest matching verified field and its configuration through the load-only result route. Results and settings stay outside Core design state, undo, recovery and dirty state. See [Layout Thermal](layout-thermal.md) for geometry, persistence, lifecycle and numerical verification.

## Layout Parasitics capabilities

`parasitics.extractNetwork` is a read-only query owned by plugin
`layout-parasitics@openpe`. Its closed input schema is
`{boardId:string,netId:string,copperThicknessMm?:number,viaPlatingMm?:number,frequencyHz?:number,meshPitchMm?:number}`.
IDs are 1–200 characters. The net must be assigned on the identified current PCB.
Both thicknesses are in mm and accept finite values from 0.001 to 1 inclusive.
The defaults are 0.035 mm copper thickness and 0.025 mm via plating thickness.
`frequencyHz` accepts finite values from 0 to 1,000,000,000 inclusive and
defaults to 0 (DC). Optional `meshPitchMm` accepts 0.01–10 mm. Omit for automatic meshing.

The result is
`{boardId,revision,netId,netName,copperThicknessMm,viaPlatingMm,frequencyHz,meshPitchMm?,nodes,branches,islands,meshLayers,spice}`.
Each node has `{id,island,pad?,junction?}`. A pad object has `{id,reference,number}`.
A junction has `{x,y,layer}` with the actual routed branch point in PCB
millimetres and its copper layer. A junction identifies a shared trace cross-section or a branching via
contact. Numerical mesh nodes have no junction annotation.
`island` is a one-based copper island number or `null` for a node without branches.
Each branch has
`{id,sourceId,kind,from,to,layers,lengthMm,resistanceOhm,selfPartialInductanceNh,inductanceNh}`.
`kind` is `zone` for every planar mesh branch, including trace-only regions,
or `via` for a barrel interval. `sourceId` is the native via ID for a
barrel and `null` for a mesh branch. Planar trace IDs appear on the layer. `from` and `to` reference the network nodes
in the order of the two copper `layers`. Values use the returned frequency in
Hz. `selfPartialInductanceNh` is the isolated segment self term.
`inductanceNh` is the diagonal branch value. Signed mutual terms are
represented by the island PEEC projection. Each mesh layer has
`{layer,pitchMm,zoneIds,trackIds}` with nominal pitch and the native source
IDs used to build its shared copper geometry. `zoneIds` can be empty for a
layer without a filled zone. Each island has
`{id,subcircuit,ports,peec}`, where `ports` lists the external node IDs in SPICE
argument order. `peec` contains `{nodes,inductanceNh}` with pad node IDs in
port order followed by junction node IDs for multi-pad islands. The first
node is the reference.
The lower triangular matrix in nH contains the independent port self and
signed mutual terms. Single-port islands have no matrix rows. Net SPICE
uses the resistor mesh with coupled port inductors. The native schematic
uses scalar values and omits K terms. A valid net with zero modeled
branches returns an empty `spice` string. `revision` is the numeric Core revision.

The query requires an installed and enabled plugin, applied Source and an open
project. It reads the accepted PCB, including unsaved edits, and checks any
supplied capability revision. The dock and scoped Agent tools use the same
query. Browser development uses the bundled renderer capability and catalog.
[Copper R/L networks](layout-parasitics.md#copper-rl-networks)

`parasitics.measure` is a Layout Parasitics read-only query with the same
project, Source, plugin and revision gates as extraction. Its closed input
schema is `{boardId:string,startId:string,endId:string,copperThicknessMm?:number,viaPlatingMm?:number,frequencyHz?:number,meshPitchMm?:number}`.
The endpoint IDs identify two distinct assigned pads or vias on the same PCB
net. IDs, thicknesses, mesh pitch and frequency use the ranges above.

The result is
`{boardId,revision,netId,netName,startLayer,endLayer,copperThicknessMm,viaPlatingMm,frequencyHz,meshPitchMm?,equivalentResistanceOhm,equivalentInductanceNh,shortestLengthMm,shortestResistanceOhm,routeSelfInductanceNh,spice}`.
`equivalentResistanceOhm` is the real part of the coupled two-terminal impedance at the returned frequency. `equivalentInductanceNh` is the corresponding partial inductance in nH. `shortestResistanceOhm` and `routeSelfInductanceNh` refer to the shortest path by length, including signed mutual terms in the path inductance. The two-port subcircuit string in `spice` uses the route values for its series R and L. See [two-terminal measurement](layout-parasitics.md#two-terminal-measurement) for endpoint attachment, path selection, mutual terms and subcircuit comments. A planar measurement reports nominal `meshPitchMm` even with automatic sizing. Layer descriptions are strings. The numeric revision identifies the accepted PCB basis.

`parasitics.importSchematic` is a Layout Parasitics document command at the
operation level with optional review. It accepts exactly one of the closed
extraction and measurement input schemas above, with optional `parentSchematicId`
on either form. The command defaults to the root, while the dock supplies the
current sheet. It shares the project, Source, plugin and revision gates. It
creates a native child for the reduced Net connections or shortest Terminal route
and commits the parent block in the same project transaction. Net `branchCount`
counts the reduced connections imported into the child. Net `portCount` counts external pad terminals. Terminal returns
`branchCount: 1` and `portCount: 2`.
The result is `{schematicId,blockId,blockTitle,bounds,branchCount,portCount,frequencyHz,revision}`.
`schematicId` identifies the new child and `blockId` its native parent block.
`blockTitle` gives the native sheet name.
`bounds` describes the child artwork as `{x,y,width,height}` in millimetres.
`frequencyHz` gives the evaluation frequency, and `revision` is the numeric
revision after the successful import.
[Schematic import](layout-parasitics.md#importing-a-copper-network-into-schematic)

## Power Integrity capabilities

### DC analysis

`powerIntegrity.solveDc` is a read-only query from `power-integrity@openpe`.
It accepts `{boardId,sourceSupplyPadId,sourceReturnPadId,sourceVoltageV,loads,copperThicknessMm?,viaPlatingMm?,meshPitchMm?,includeField?}`.
Each of the 1–16 loads supplies `{supplyPadId,returnPadId,currentA,minimumVoltageV?}`.
Source voltage and load current are 0.000001–10,000 V or A. An optional minimum
load voltage is 0–10,000 V. Copper thickness and via plating use the Layout
Parasitics bounds and defaults, with both dimensions expressed in mm.
`meshPitchMm` is an optional requested copper sheet pitch from 0.10 to
10.00 mm. Omit it for Auto. Inspect Layout for board and pad IDs.

The result is `{boardId,revision,result}`. `result` contains `sourceVoltageV`,
`totalCurrentA`, `copperLossW`, effective `copperThicknessMm` and `viaPlatingMm`,
`meshPitchMm` (largest nominal pitch or `null`), and `unmappedTrackCount`.
`loads` preserves input order and adds `supplyVoltageV`, `returnVoltageV`,
`voltageV`, `dropV` and `meetsMinimum` when a minimum was supplied. `conductors`
contains `{id,kind,currentA,lossW}` for mapped native tracks and vias.
`lossBreakdown` ranks up to 12 `{kind,id,lossW,share}` records with layer or via
IDs and a fractional share of modeled copper losses. [Model and bounds](power-integrity.md)

With `includeField:true`, `result.field` is `{cells,tracks}`. Each cell has
`{layer,netId,rings,deviationV,currentDensityAmm2}`, with outer and hole rings
in PCB millimetres. `currentDensityAmm2` is `null` when the cell has no physical
sheet face. Each analytic track segment has
`{layer,netId,start,end,widthMm,startDeviationV,endDeviationV,currentDensityAmm2}`.
Field values use the same solved DC system as the load results. Only copper
connected to the source pads is included. Each selected net can retain up to
60,000 ring vertices for display. If either net exceeds that limit, the solver
returns the DC summary with `fieldUnavailable:"geometry-limit"`.

The requesting project must be active with an accepted PCB, active plugin and
no pending Source or close gate. One Worker runs per project at a time.
Disable, uninstallation, deactivation, close, cancellation and accepted project
changes terminate work or reject stale results. A GUI request also cancels when
its dock hides. The DC result stays in the requesting session.

### SPICE input selection

`powerIntegrity.spiceInputs` is a read-only query from the same plugin. An
empty object returns `{resultId,startS,endS,voltages,currents}` for the latest
matching completed transient. Each voltage and current choice has
`{vector,label}`. The interval is in seconds.

To load values, pass `{selection:{resultId,startS,endS,positive,negative,loads}}`.
`positive` and `negative` are voltage vectors from the catalog. Use `null`
for SPICE ground. Each of the 1–16 loads has `{index,vector,reverse}`, where
`index` is the zero-based load row and `vector` is a current choice. Both
indexes and current vectors must be unique. The result is
`{sourceVoltageV,loads:[{index,currentA}]}`. The calculation uses the saved
native samples and [stability bounds](power-integrity.md).

The import shares the DC query's project and revision gates and requires SPICE and a live saved-project grant. Its catalog identifies the matching
result and its native waveform. A changed result requires a fresh catalog. Both
steps are load-only and leave project data and undo history intact.

## EMC Analysis capabilities

`emc.inspectLayout` and `emc.reviewLayout` are read-only queries owned by
`emc-analysis@openpe`, registered per project through
`plugins/emc-analysis/renderer/capabilities.ts`. They require confirmed plugin
availability, an accepted PCB and clear Source/close barriers. Explicit expected
revisions must match. Results carry the numeric checked revision.

`emc.inspectLayout` accepts `{netIds:string[],segmentBudgetMm:number}` with 1–32
unique current board net IDs and a positive bounded segment budget. It reads only
the accepted PCB, returning `boardId`, revision, `completeness:"partial"`, the
budget, per-net track lengths/counts, via/pad/zone counts, missing-fill evidence,
over-budget segments with IDs/layers/endpoints, exact evidence counts and
truncation flags, plus `notVerified` coverage notes. It never refills copper or
infers return paths or EMC compliance. GUI and Agent call the same pure
domain function. Unknown fields and invalid/nonfinite budgets fail. Locating a
reported object uses a bounded Layout camera/selection port for tracks, vias,
footprints and pads, with current-board,
Source/close, visibility, selection-filter and draft gates; it adds no capability
or mutation authority. [EMC Analysis](emc-analysis.md) owns coverage, bounds and reference use.

`emc.reviewLayout` accepts exact `{nets,limits,decoupling,edgeConnectorIds}`.
`nets` contains up to 32 unique `{netId,role,referenceNetId?,referenceLayer?}`
records; role is `fast`, `switching`, `sensitive` or `supply`. Reference net and
layer are explicit current native identities. `limits` requires
`maxTrackLengthMm`, `maxVias`, `minEdgeClearanceMm`, `minNetSeparationMm`,
`maxReferenceViaDistanceMm`, `maxDecouplingDistanceMm` and
`maxConnectorEdgeDistanceMm`. Distances are finite positive mm; via count is a
bounded nonnegative integer. `decoupling` holds up to 32 explicit
`{targetPadId,capacitorFootprintId,referenceNetId}` assignments;
`edgeConnectorIds` holds up to 32 unique current footprint IDs. At least one
intent is required. Missing roles are not inferred. Unknown fields, stale IDs,
invalid relationships and work bounds reject without changing data.

The result is `{boardId,revision,result}`. The pure `result` contains
`completeness:"partial"`, exact `input`, `findings`, `checks`, `summary`,
`truncated` and `notes`. Findings retain original check/category identities,
warning/information/not-verified severity, geometric/limited/missing confidence,
textual evidence/remediation, exact net/object IDs and optional location,
measurement/limit quantities. Checks retain checked/not-verified/not-applicable
coverage. At most 500 findings return; summary counts include omitted findings.
No regulatory pass, field solve or implicit document edit is provided.

`emc.exportReport` is a plugin command with external mutation and optional
review. It requires the active project and takes
`{review:EmcReviewInput,manualReviews,exceptions,format:'html'/'json'}`. It
evaluates the explicit intent against the accepted PCB, validates the manual
evidence and downloads the requested format under a fixed filename.
`manualReviews` contains each of the eight discovered checklist IDs once as
`{checkId,status:'unreviewed'/'reviewed'/'needs-work',notes}`, with up to 2,000
characters per note. Each `{findingId,reason}` exception names a retained finding
from the computed result and supplies 1–1,000 characters. The result is
`{exported:true,name,boardId,revision}`. The GUI supplies the intent from its
checked report and requires that checked revision to remain current. Report
downloads share the bounded version-1 `openpe-emc-review` serializer and leave
native design and undo intact. [EMC reports](emc-analysis.md#manual-review-exceptions-and-reports)
