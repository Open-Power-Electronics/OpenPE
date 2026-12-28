# Design rules API

[Documentation](../README.md) · [Design rules](README.md) · [API reference](../API.md)

Use the pad placement commands to edit constraints and the check queries to inspect findings. [Design rules](README.md) defines coverage and the meaning of incomplete reports.

[Pad placement](#pad-placement-capabilities) · [Component rules](#component-rules) · [Check queries](#rule-check-queries) · [Settings and reports](#rule-settings-and-reports)

## Pad placement capabilities

| ID | Kind / level | Input | Result |
| --- | --- | --- | --- |
| `pad.rules.get` | query / — | `{padId}` | `PadPlacementRuleState` for the owning pad, with eligible target IDs and an editability reason when applicable. |
| `pad.rules.list` | query / — | `{offset?:number,limit?:number}` | `{boardId,total,offset,rules,nextOffset?}` for the accepted PCB. Defaults to offset 0 and 50 entries, and accepts at most 100 entries per page. |
| `pad.rules` | command / O | `{padId,rules:PadPlacementRule[]}` | `EditResult`. Replaces all rules owned by the pad in one undo edit. An empty list clears its rules. |

The owner and targets use native IDs from the current PCB. Use one record per
target and supply at least one directional field. Use `minimumMm` or
`maximumMm` for Euclidean gaps, and `minimumRoutedMm` or `maximumRoutedMm`
for the shortest routed distance. Supply at most one distance type per
direction. Numeric limits use 0–1,000 mm. A `null` value keeps the selected
direction and distance type as a qualitative placement preference for the
Agent. Numeric reciprocal pad-to-pad limits of the same distance type must
have a feasible interval. `pad.rules` uses the ordinary Source,
revision and close gates. Queries return the accepted data. Each list item
includes `padId`, `padReference` and `targetReference` alongside the rule,
with `null` labels for unavailable objects. The list exposes no file contents.
The per-owner query identifies each pad's parent footprint and native pad
number. An unnumbered pad has an empty number. The optional pad `value`
distinguishes duplicate numbers.
[Pad placement rules](drc.md#pad-placement-rules)

```ts
type PlacementDistances = {
  minimumMm?: number | null;
  maximumMm?: number | null;
  minimumRoutedMm?: number | null;
  maximumRoutedMm?: number | null;
};

type PadPlacementRule = PlacementDistances & {
  targetId: string;
  targetKind: 'pad' | 'footprint';
};

type PlacementPadTarget = {
  id: string;
  kind: 'pad';
  reference: string;
  parent: { id: string; reference: string };
  number: string;
  value?: string;
};

type PadPlacementRuleState = {
  rules: PadPlacementRule[];
  targets: (
    | PlacementPadTarget
    | { id: string; kind: 'footprint'; reference: string; value?: string }
  )[];
  editable: boolean;
  unavailableReason?: string;
};
```

## Rule-check queries

`schematic.erc` and `layout.drc` are Core-owned queries with mutation `false`, review `none` and no abstraction level. The Schematic and Layout controls invoke the same capability handlers available to Agent `openpe_query`; both checks are independent of SPICE and Layout Thermal. Both schemas reject extra keys. `schematicId` and `boardId` are required current project identities, each 1–200 characters. ERC checks the entire schematic tree. Supply any current sheet identity. Multi-sheet issues include a `schematicId` for their location. DRC targets the current PCB.

`workbench.rules.get` reads the applied `{erc,drc,arc}` severity maps for the
mounted project. `workbench.rules.configure` accepts `{erc?,drc?,arc?}`, requires at
least one map and returns all applied maps. A supplied map replaces that kind's
overrides, including `{}` to restore built-in severities. Discovery enumerates
the rule IDs and the `error`, `warning` and `ignore` values. This host command
changes session state with optional review. An active originating workspace and
applied Source are required. An open dialog, confirmation or retained Rule
settings draft blocks the command so the GUI's draft stays available.

`layout.drc.settings` is a Core document command at object level with optional
review. It takes `{boardId, thresholds, componentRuleBounds?}` and returns
`{revision, boardId, settings: PCBDesignRuleConfig, componentRuleBounds}`.
`thresholds` is a partial record of the numeric fields below, each in the range
0–1,000 mm. Omitted threshold fields retain their values. A supplied
`componentRuleBounds` sets the project-wide minimum component clearance in
millimetres through `clearanceMm`. An empty object restores the 0 mm default.
The result always includes the effective `componentRuleBounds.clearanceMm`.
Core validates the clearance against the accepted Euclidean component rules and
commits changed values and board minima in one undo edit behind the Source and
close gates. An unchanged request retains the revision and undo history.
Changed copper-clearance, edge or hole minima refresh already-filled enabled
pours in that transaction, using the [shared native fill rules](../layout/zones.md).
Other board objects stay fixed; queries and check-only overrides never refill.

## Component rules

| ID | Kind / level | Input | Result and behaviour |
| --- | --- | --- | --- |
| `part.rules.get` | query / — | `{fileId, partId}` | `ComponentRuleState`; reads inherited limits, local rules and eligible targets. |
| `part.rules` | command / O | `{fileId, partId, rules:ComponentRule[]}` | `EditResult`; validates and replaces the component's placement rules in one undo edit. |

`part.rules.get` uses the stable schematic ID from `schematic.list` as `fileId`
and a current schematic component ID as `partId`. The query reads validated
project data even while Source is pending and reports `editable:false` with the
reason when edits are unavailable. `part.rules` takes the same IDs and replaces
the component's complete rule list. An empty list clears the local rules. The
owner and component targets are board-included components with assigned
footprints in the schematic tree. A component can target another component
or a pad already on the accepted PCB, including before the owner is placed.
The owner's own pads are unavailable. Obtain target IDs from the owner's
query. Returned pads use the [placement target shape](#pad-placement-capabilities).
Their parent ID refers to the eligible schematic component when linked and to
the native footprint otherwise. Use `targetKind: 'pad'` in commands for these
targets. Supply one row per target and at least one direction per row, using
the [shared distance fields](#pad-placement-capabilities). For Euclidean
component pairs, a `null` minimum inherits project clearance and a `null`
maximum keeps the direction without a numerical maximum. For any routed bound
or a Euclidean pad bound, `null` keeps a qualitative preference. The project
supports up to 1,000 rows.
[Component placement rules](drc.md#component-placement-rules)

```ts
type ComponentRuleBounds = { clearanceMm?: number };

type ComponentRule = PlacementDistances & {
  targetId: string;
} & ({ targetKind?: never } | { targetKind: 'pad' });

type ComponentRuleState = {
  bounds: { clearanceMm: number };
  rules: ComponentRule[];
  targets: ({ id: string; reference: string; value: string } | PlacementPadTarget)[];
  editable: boolean;
  unavailableReason?: string;
};

type PCBDesignRuleConfig = {
  clearance: number;
  minTrackWidth: number;
  minThroughHole: number;
  minViaDiameter: number;
  minAnnularRing: number;
  copperToEdge: number;
  copperToHole: number;
  holeToHole: number;
  minSilkClearance: number;
  minTextHeight: number;
  minTextThickness: number;
  scopes: (
    | 'dimensions'
    | 'clearance'
    | 'edge'
    | 'holes'
    | 'silkscreen'
    | 'courtyards'
    | 'keepouts'
    | 'placement'
    | 'connectivity'
  )[];
  useZoneClearance: boolean;
  useKiCadClearance: boolean;
  clearanceOverrides: { key: string; clearance: number; enabled?: boolean }[];
  severities: Partial<Record<PCBDesignRuleId, 'error' | 'warning' | 'ignore'>>;
};

type RuleCheckIssue = {
  id: string;
  ruleId: string;
  severity: 'error' | 'warning';
  message: string;
  objectIds: string[];
  location?: Point;
  schematicContext?: {
    components: { reference: string; pin?: string }[];
    nets: string[];
  };
};

type RuleCheckResult = {
  kind: 'erc' | 'drc';
  complete: boolean;
  truncated: boolean;
  checkedRules: string[];
  issues: RuleCheckIssue[];
  notes: string[];
};
```

## Rule settings and reports

ERC and DRC use the applied Workbench severity maps when `settings.severities`
is omitted. An explicit map replaces the applied map for that check. Rules
absent from the effective map use built-in severities. Ignored rules are omitted
from `checkedRules` and their findings are suppressed, with `complete:false`.
Checks using the applied map reject if it changes while the check is running.

The `erc.sheet-interface` rule reports missing pins, missing ports and
direction mismatches on the affected instance. Its default severity is Error.
ERC findings with identified components, pins or net names include
`schematicContext` with up to 64 component entries and eight net names.

DRC settings are optional per-call overrides. Each supplied threshold is finite and within 0–1,000 mm. Supply at least one distinct supported scope when overriding `scopes`. A selected subset makes coverage partial. The result returns the full settings in canonical scope order. `useZoneClearance` enables saved-zone limits and `useKiCadClearance` enables the supported net-class and conditional limits. When clearance is in scope, `clearanceSources` lists `zones`, `netClasses`, `rules` and coverage `notes`.

Each source has a `key`, `label` and original `clearance`. Rule rows also return their `condition`. Supply up to 512 distinct source keys in `clearanceOverrides` to replace limits. Set `enabled:false` to skip an individual source. Only keys present in the current source list affect the check. Omitted fields use the saved board minima and [Layout DRC defaults](drc.md), which also define source precedence and coverage. Query overrides affect only that check. Use `layout.drc.settings` to commit board minima.

Issue IDs identify findings within the computed report. Rule IDs identify the rule, and object IDs refer to the checked document's objects. A location, when present, uses millimetres. Rerun after the returned string `revision` or applied rule settings change.

The two engines load by asynchronous import on demand. Core captures the immutable project and revision, then checks the cancellation signal, editing/close barrier, project identity, revision and pending Source again after loading, before running the synchronous bounded checks. Pending Source, a closing project, a missing target, cancellation or a superseded revision rejects the query instead of returning a report for older content. The host also aborts active requests on suspension, unregistration and disposal. These queries do not use a caller's `expectedRevision` as a command precondition; the returned revision identifies the checked state. CPU geometry work is bounded rather than interruptible mid-loop.

Checks neither apply Source nor commit an edit, advance Core revision, create undo, change selection or modify native files. Results and settings stay outside canonical project content, Source, recovery and Git history; the human adapter retains report/presentation state separately and marks old reports stale. Standard capability lifecycle events can be emitted, but a successful check emits no Core document-change event.

`workbench.rules.model` takes `{boardId}` and reads the exact current Assembly
Rule Check (ARC) report `{boardId,state,complete,errorCount,warningCount,truncated,issues}`. State is
`unopened`, `loading`, `ready` or `error`. Counts are `null` before a result is
available. The applied `arc` map accepts `model-unassigned` and uses Warning by
default. `complete` is false before the preview is ready, on preview failure and
when the rule is ignored. Up to 256 issue rows contain a fixed diagnostic `code`, `severity`
and an optional `footprintId`. Renderer messages, parser output, model contents
and native paths stay outside this result. This observation never opens Assembly.
`workbench.rules.locateModel` takes `{boardId,footprintId}` from a current ready
preview and returns the selected target. It uses the Rule row's focus and
selection path in an active Assembly view, respects selection and draft gates,
and opens Rule with the located component. Both require applied Source and a
live project.

ERC uses physical pin/wire/label/power topology, transformed embedded-library pin geometry and shared multi-unit physical pins. Simulation exclusion does not remove connections; incidental crossings do not join. It checks unconnected pins (including passive/unspecified pins, except free/no-connect pins and power markers), dangling wires/labels, no-connect placement/connections, conflicting references/net names, incompatible outputs and missing declared signal/power drivers. Output conflicts and connected no-connect findings default to Error. Conditional driver states are not simulated. Unknown pin types (`erc.pin-type-unsupported`) or inconsistent declarations for one physical pin (`erc.pin-type-inconsistent`) produce warning coverage findings with `complete:false`; ambiguous electrical types are not resolved by component order.

DRC checks supported pads, tracks, native via spans, copper graphics, holes, saved zone fills, closed Edge.Cuts, keepouts, selected silkscreen geometry, component clearance and local placement distances, and assigned-pad connectivity using the requested thresholds and applied project rules. It uses the stored fills. Unsupported geometry and ambiguous unassigned copper can make coverage partial. [Design rules](drc.md) owns the detailed coverage, including the KiCad clearance subset and curve approximations.

Both reports cap issues at 1,000 and set `truncated:true` and `complete:false` when truncated. A DRC request on an admitted board returns a report with ordinary findings and any coverage limitations. Unsupported geometry skips the affected checks, preserves independent findings and reports the skipped coverage. `checkedRules` lists the enabled rule families that the checker can attempt for the current board. `notes` and coverage findings identify incomplete work. `complete:true` describes completion of the bounded checks, including reports that contain design errors. [Design rules](README.md) defines the coverage and limits.

`pcb.courtyard-overlap` links both footprint IDs and returns a position at their shared area. `pcb.courtyard-malformed` links the affected footprint and leaves the report incomplete. `pcb.component-distance` links the two footprints involved. `pcb.pad-distance` links the owning pad and target pad or footprint. DRC resolves linked footprint references across the schematic tree on the same checked revision.
