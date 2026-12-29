# Schematic API

[Documentation](../README.md) · [Schematic](README.md) · [API reference](../API.md)

See [component assignments](../components/API.md), [placement constraints](../rules/API.md#component-rules) and [embedded drawing commands](../components/drawing-api.md) for related operations.

[Schematic and component capabilities](#schematic-and-component-capabilities) · [Sheet operations](#sheet-operations) · [Note properties](#note-properties) · [Selection, movement and drafting](#selection-movement-and-drafting) · [Component tags](#component-tags) · [Net deletion](#net-deletion)

## Schematic and component capabilities

`part.section` is a Core object command with closed input
`{schematicId,partId,section:'hardware'|'simulation'}` and `EditResult` output.
It changes the component's native board-inclusion flag across its units, preserving
simulation participation, model fields and Footprint assignment. Setting `simulation`
removes linked PCB packages and retains copper in the same undo transaction;
Setting `hardware` enables native board inclusion; a component without a Footprint
still belongs to Virtual. The UI names are Real for `hardware` and Virtual for
`simulation`. Assigned components use normal package preparation.
Source, close,
revision and validation gates apply. [Native section ownership](../projects/records.md)
and [view behavior](README.md#real-and-virtual-sections) are separate
from this document edit.

### Schematic commands

The following Core commands share canvas/Properties preparation. They return
`EditResult`; creation commands additionally return the created or retained ID
in `selection`. All require `schematicId` and share the normal revision, Source,
validation and undo gates.

| ID | Additional input | Behaviour |
| --- | --- | --- |
| `schematic.label` | `{id?,text?,position?,scope?:'global',shape?}` | Create a local/global label or update an existing label. Creation requires position, defaults text to `NET` and global shape to `input`; updates preserve omitted properties and UUID. Positions snap to 1.27 mm. Shape is `input`, `output`, `bidirectional`, `tri_state` or `passive` and requires a global label. Names must be nonblank and at most 4,096 characters. |
| `schematic.noConnect` | `{position:Point}` | Place on an existing component pin; retain an existing marker without an undo edit. |
| `schematic.text.position` | `{id,position:Point}` | Set a component field, sheet name or annotation position through `moveText`. Component field IDs use `field/<component UUID>/<field name>` for Reference, Value and Sim.Params. Sheet name IDs use `field/<sheet block UUID>/Sheetname`. |
| `schematic.simplify` | `{}` | Apply the canvas menu's topology-preserving wire simplification once. |

Owner is `core`; editing commands declare mutation `document`. `schematic.place` and `part.footprint` are host-backed object commands documented under [Library capabilities](../components/API.md).

### Commands and queries by ID

| ID | Kind / level | Input | Result and behaviour |
| --- | --- | --- | --- |
| `schematic.list` | query / — | `{}` | `{id,name,primary,parentId?,blockId?}[]` in hierarchy order. The root has `primary:true`. Each child instance identifies its parent instance and block. |
| `schematic.get` | query / — | `{schematicId:string}` | `CanonicalProject` for the current schematic. |
| `schematic.erc` | query / — | `{schematicId:string,settings?:{severities?:SchematicRuleSeverities}}` | `RuleCheckResult & {revision:string, schematicId:string}`; checks the project schematic. See [Rule-check queries](../rules/API.md#rule-check-queries). |
| `schematic.drafting` | query / — | `{schematicId:string}` | Read-only `SchematicDraftingReport` with current revision, validated-sheet pin/body geometry and advisory label-linked physical islands. Pending Source is reported, never applied. |
| `schematic.operations` | command / P | `{schematicId, operations:Operation[]}` | `EditResult`; 1–100 operations applied atomically. |
| `schematic.move` | command / O | `{schematicId, ids:string[], delta:Point}` | `EditResult`; leaves unselected wires in place. |
| `schematic.drag` | command / P | `{schematicId, ids:string[], delta:Point}` | `EditResult`; repositions components and child-sheet ports with attached wire rerouting and original pin connections in one undo transaction. |
| `schematic.tags.assign` | command / P | `{schematicId, assignments:{tagId,partIds:string[],name?,color?}[]}` | `{revision:string,assigned:number}`. Add [component tags](#component-tags) in one undo edit. |
| `schematic.organize` | command / P | `{schematicId, moves:{ids:string[],delta:Point}[], simplify?:boolean}` | `EditResult`; resolve up to 32 ordered group displacements of 1–256 symbols or blocks each, then reroute to the final poses once. Optional full-sheet wire simplification and net partition checks share the same edit. |
| `schematic.transform` | command / O | `{schematicId, ids:string[], operation:'rotate'/'rotateReverse'/'mirrorX'/'mirrorY', pivot?:Point}` | `EditResult`; one transform transaction. |
| `schematic.pose` | command / P | `{schematicId,ids:string[],anchor:Point,target:Point,operations:SchematicMoveOperation[],connected:boolean}` | `EditResult`; applies a complete canvas pickup pose in one undo transaction, including ordered rotations/mirrors and final translation. Connected mode reroutes attached networks; disconnected mode leaves unselected wires in place. |
| `schematic.delete` | command / P | `{schematicId, ids:string[]}` | `EditResult`; shared deletion rules remove complete attached leads and orphan annotations while preserving surviving shared networks. |
| `schematic.duplicate` | command / O | `{schematicId, ids:string[], delta?:Point}` | `EditResult` with newly created selection IDs; copies receive fresh UUIDs/references. Default delta is `{x:10.16,y:10.16}` mm. |
| `schematic.paste` | command / P | `{schematicId,source:string,ids:string[],delta:Point}` | `EditResult` with fresh selection IDs; pastes retained objects/native annotations from a validated same-sheet snapshot without replacing current objects. Shares GUI clipboard preparation and reference allocation. |
| `schematic.wire` | command / P | `{schematicId, points:Point[]}` | `EditResult`; commits all route legs and deliberate segment splits once. 2–30,000 points. |
| `schematic.wires` | command / P | `{schematicId, routes:Point[][]}` | `EditResult`; 1–100 explicit polylines, each with at least two points, at most 30,000 points in total. Reuses ordered canvas wire preparation and commits once. |
| `schematic.annotation` | command / O | `{schematicId, text:string, position:Point, id?:string}` | `EditResult`. Creates native plain text at a grid-snapped position. An existing plain-text UUID updates its text and retains its position. |
| `schematic.note.properties` | command / O | `{schematicId, id, changes:NoteProperties}` | `EditResult`. Edits the selected native annotation, text box, rectangle or polyline through the same preparation as the Properties dock. |
| `part.properties` | command / O | `{schematicId, partId, reference?:string, value?:string, fields?:FieldRow[], position?:Point, rotation?:number}` | `EditResult`; resolves stable ID, shares reference/value/fields across units and applies value-linked simulation rules. |
| `part.tags.get` | query / — | `{partId}` | [Component tags](#component-tags) and assignment state. |
| `part.tags` | command / O | `{partId, tagId, assigned, name?, color?}` | `{revision}` after a [component tag edit](#component-tags). |
| `project.tags.delete` | command / O | `{tagId}` | `{revision}` after deleting the [whole tag](#component-tags). |
| `project.net.delete.preview` | query / — | `{side,name}` | [Affected connections](#net-deletion) without editing. |
| `project.net.delete` | command / P | `{side,name}` | [Affected connections](#net-deletion) and string revision. |
| `part.participation` | command / O | `{schematicId, partId, included:boolean}` | `EditResult`; updates SPICE tag membership independently of plugin installation and physical connectivity. |

## Sheet operations

`schematic.sheet.create` is an object command with closed input
`{schematicId,name,fileName,position:Point,pins:{name,shape}[]}`. The command
snaps the position to the schematic grid. Supply `fileName` as a bare
`.kicad_sch` filename. Creation and extraction use the project's
[`sheets/` directory](../projects/electrical.md#schematic-hierarchy).
Up to 256 named pins may use `input`, `output`,
`bidirectional`, `tri_state` or `passive`. The result
`{revision,schematicId,blockId}` identifies the new child sheet and its block in
the parent. Both files share one revision and undo step.

`schematic.sheet.extract` is an operation command with input
`{schematicId,ids:string[]}`. At least one ID must identify a component on the
parent sheet. It creates a numbered native child and returns
`{revision,schematicId,blockId}`. The [Core](../CORE.md) defines the moved geometry
and inferred pins. `schematic.sheet.update` is an object command with input
`{schematicId,blockId,name,pins:{id?,name,shape}[]}`. `schematicId` identifies the
parent sheet. Include every existing pin ID once and omit the ID for each added
pin. The command keeps existing attachment coordinates and writes paired
parent pins and child ports. It returns `{revision,blockId}`. Use the instance
IDs from `schematic.list` for repeated drawings. Shared interface changes
follow the [native Source rules](../projects/electrical.md#schematic-hierarchy).

`schematic.sheet.resize` is an object command with closed input
`{schematicId,blockId,width,height,handle?}`. Dimensions are absolute millimetres.
The handle is `nw`, `n`, `ne`, `e`, `se`, `s`, `sw` or `w` and defaults to `se`.
Keep the current width for `n` or `s` and the current height for `e` or `w`.
The command fixes opposite edges, moves pins on resized edges, and reroutes
their attached parent wires. Sizes below the frame's pin clearance
or poses that change existing connectivity are rejected. The result is
`{revision,selection:[blockId]}`.

`schematic.sheet.pin.move` is an object command with closed input
`{schematicId,blockId,pinId,position:Point}`. Position is in parent-sheet
millimetres. It projects onto the nearest frame edge and snaps along the edge.
The replacement lead exits outward, clears the frame and rejoins the existing
parent route. An occupied pin position, a blocked exterior route or a pose
that changes existing connectivity is rejected. It returns
`{revision,selection:[blockId]}`.

## Note properties

`NoteProperties` accepts a nonempty subset of the applicable fields below.
Use the retained note UUID from `schematic.get`. Omitted fields and the native
identity are preserved. Coordinates and dimensions are exact millimetres.
Plain annotation text must be nonblank. Text boxes accept an empty caption.
Text is limited to 4,096 characters in both cases.

| Native record | Fields |
| --- | --- |
| `text` | `x`, `y`, `text`, `textSize` |
| `text_box` | `x`, `y`, `width`, `height`, `lineWidth`, `lineStyle`, `text`, `textSize` |
| `rectangle` or `polyline` | `x`, `y`, `width`, `height`, `lineWidth`, `lineStyle` |

`x` and `y` are the note anchor or the minimum outline coordinates. Points
stay within ±100,000 mm. Outline width and height allow up to 200,000 mm,
with zero allowed only as an unchanged zero-span polyline axis. Text-box
dimensions are positive, limited to 100,000 mm and must accommodate their
native margins. `lineWidth` is 0–100 mm and `textSize` is greater than zero
and at most 1,000 mm. `lineStyle` is `default`, `solid`, `dash`, `dot`,
`dash_dot` or `dash_dot_dot`. A change set is applied or rejected as one
transaction.

```ts
type Operation =
  | { type: 'setValue'; ref: string; value: string }
  | {
      type: 'addPart';
      kind: 'R' | 'C' | 'L' | 'D' | 'NMOS' | 'GND' | 'Port';
      x: number;
      y: number;
      value?: string;
    }
  | { type: 'removePart'; ref: string };
type FieldRow = { name: string; value: string; fresh?: boolean };
type SchematicMoveOperation = 'rotate' | 'rotateReverse' | 'mirrorX' | 'mirrorY';
```

## Selection, movement and drafting

Selection-ID arrays are unique and bounded to 30,000. `Operation` component coordinates are bounded to ±1,000 mm and operation values to 200 characters. Properties accepts up to 200 field rows, with field names/values and text values bounded to 4,096 characters. Part participation does not add solver support. Geometry validates connectivity and preserves shared branches; an edit can fail even when it passes the input schema.

The `schematic.move`, `schematic.drag`, `schematic.transform`,
`schematic.pose` and `schematic.delete` commands accept sheet block IDs
on the active target sheet. Connected drag follows parent pin connections.
Deleting a block removes its descendants from the project in the same edit.
The `schematic.delete` command also accepts parent sheet pin IDs. It removes
the corresponding child ports and prunes attached leads on both sheets in
the same edit.

`schematic.wires` uses the same exact coordinates, deliberate splits and junction
rules as repeated `schematic.wire` gestures. Routes are processed in input order
on a private candidate; invalid input or final validation rejects the whole edit.
It does not choose component placement, insert bends or find routes. Supply every
planned bend and retain off-grid imported pin anchors. The batch shares revision,
Source, close, validation and whole-project undo gates with ordinary edits.

`schematic.drafting` reads the accepted schematic, including while native Source
is pending. Its result includes `revision`, `sourcePending`, `editingBlocked`,
`units: 'mm'`, `grid: 1.27`, `advisory: true`, full counts, declared collection
limits and truncation notes. Bounded component entries contain identity, pose,
exact transformed pins, body bounds and Reference/Value annotation positions
with canonical field IDs accepted by `schematic.text.position`;
wires, labels and junctions carry stable IDs and geometry. `labelLinks` describes
ordinary named nets whose component pins occupy separate physical drawing
islands, with per-island pins, wire/label IDs and short single-pin stub evidence.
Physical grouping uses the same geometric joins as electrical grouping, before
label/power names link remote islands. Power notation and intentional remote
links are valid. These observations do not certify text clearance, readability,
ERC, SPICE or hardware correctness and never gate an otherwise supported edit.
Details omitted at the declared bounds remain explicitly truncated; counts do
not imply a complete detailed review. No native backing, resource bytes or host
paths are returned. [`lib/schematic/drafting.ts`](../../lib/schematic/drafting.ts)
owns the exact report type and current observation limits.

`schematic.pose` accepts up to 128 ordered operations around `anchor`, then translates
that anchor to `target`, through `previewSchematicMove`. `schematic.paste.source` is
the canonical JSON string from `source.get().source` or a JSON serialization of
`project.get`/`schematic.get`, bounded to 8 MB of UTF-8 and validated before use. The snapshot must contain the current
schematic ID; conflicting embedded definitions for copied symbols are rejected.
Copied old values and deleted objects remain available, while existing objects,
native annotations and unrelated live data are retained. Both commands use the
ordinary revision, pending Source and close barriers.

## Component tags

`part.tags.get` takes the native schematic `partId` and returns
`{tags: [{id, name, color, assigned, count}]}`. Each row includes the
component's membership and the number of current components with that tag.
The first rows are **#SPICE** (`openpe:spice`, `#009fce`) and **#Pulsim** (`openpe:pulsim`, `#f05b3a`). Both remain available even with no plugins enabled or no members. Supply only the ID for these tags. Deletion, renaming and recoloring are rejected. Stored custom tags follow, including the [initial Default tag](nets.md#component-tags).

`part.tags` takes `{partId, tagId, assigned, name?, color?}`. To create a
tag, supply a unique ID, `assigned: true`, a name and a six-digit RGB color
with a leading #. To assign or remove an existing tag, omit the name and color.
Removing the final assignment removes a custom tag. To rename or recolor an
already assigned tag, supply `assigned: true` and the changed fields. This
changes the shared label or color for every member. The command returns a
string revision. An unchanged request creates no undo entry. See the
[native limits](../projects/records.md#component-tags) and [ownership rules](nets.md#component-tags).

`project.tags.delete` takes a custom `tagId` and removes the entire tag
and all memberships. It returns a string revision.

`schematic.tags.assign` accepts 1–128 assignment rows, one per tag ID, and
up to 4,096 part IDs across the batch. Each row lists one or more distinct
native symbol IDs on `schematicId`. Include both `name` and `color` for a new
tag and omit both for an existing tag. Any invalid row rejects the entire
batch. The result counts newly added component memberships in `assigned`.
Existing memberships and repeated units of the same component count only
once per tag. No existing membership is removed.

## Net deletion

Use `project.net.delete.preview` with `side` set to `schematic` or `pcb` and
the exact displayed net `name` (1–4,096 characters). The result identifies
the matched `schematic` and `pcb` names when present. Counts cover `sheets`,
`wires`, `labels`, `powerLabels`, `junctions`, `tracks`, `vias`, `zones` and
`pads` (connections cleared). Send the same target to `project.net.delete`
for the [project edit](nets.md#net-deletion). The command returns the same
fields plus `revision`.
