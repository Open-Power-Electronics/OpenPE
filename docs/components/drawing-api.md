# Embedded drawing API

[Documentation](../README.md) · [Components](README.md)

These operations change the project copies of symbols and footprints. For picking and assigning library assets, see the [component API](API.md).

[Embedded symbol drawing](#embedded-symbol-drawing) · [Embedded footprint drawing](#embedded-footprint-drawing)

## Embedded symbol drawing

`schematic.symbol.get` is a Core query accepting `{schematicId,partId}` and returning
`{schematicId,partId,name,referencePrefix,value,position,drawing:SymbolDrawing}`.
It returns an independent editable drawing for a supported single-unit symbol;
it does not rewrite native data. Multi-unit/alternate bodies, unsupported
primitives and rounded rectangles reject explicitly without discarding their
native records.

`schematic.symbol.draw` is a Core object command accepting
`{schematicId,name,drawing:SymbolDrawing,partId?,referencePrefix?,value?,position?,footprint?}`.
Omit `partId` to create a component; supply its current identity to edit it.
The optional companion `footprint` takes
`{boardId?,name,drawing:FootprintDrawing,position?,reference?,value?,models?,referencePoints?}`.
Supply the current board ID if a PCB exists. Core creates the PCB when the
companion is supplied and the project has no PCB. A companion requires a
primary-sheet symbol without a placed footprint. The result is `EditResult`
with `selection:[partId]` and the companion's `footprintId` when supplied.
GUI and Agent use
`prepareSymbolDrawing` and the same revision, Source, close and whole-project
transaction gates. An identical drawing adds no undo edit.

```ts
type SymbolDrawingGraphic = (
  | { type: 'rectangle'; start: Point; end: Point }
  | { type: 'circle'; center: Point; radius: number }
  | { type: 'polyline'; points: Point[] }
) & { fill?: 'none' | 'background' | 'outline'; width?: number };
type SymbolDrawingPin = Point & {
  number: string;
  name: string;
  rotation: 0 | 90 | 180 | 270;
  length: number;
  type?:
    | 'input'
    | 'output'
    | 'bidirectional'
    | 'tri_state'
    | 'passive'
    | 'free'
    | 'unspecified'
    | 'power_in'
    | 'power_out'
    | 'open_collector'
    | 'open_emitter'
    | 'no_connect';
  shape?:
    | 'line'
    | 'inverted'
    | 'clock'
    | 'inverted_clock'
    | 'input_low'
    | 'clock_low'
    | 'output_low'
    | 'edge_clock_high'
    | 'non_logic';
  hidden?: boolean;
};
type SymbolDrawing = { graphics: SymbolDrawingGraphic[]; pins: SymbolDrawingPin[] };
```

Both arrays are complete replacements, each capped at 256 entries, with at least
one graphic or pin overall. Local millimetres use +X right and +Y down; positions
are within ±100,000 mm. Drawing coordinates, radii, strokes and pin lengths use
0.0001 mm precision. Pin rotation follows KiCad: 0° points right and 90° up.
Pin length is 0–100,000 mm. Pin numbers are unique printable nonblank strings of
1–64 characters, names at most 128. Circles have positive radius ≤100,000 mm;
rectangles need nonzero width/height; polylines have 2–128 points with distinct
geometry. Stroke width is 0–100 mm. Name is 1–80 printable characters without a
colon; `referencePrefix` matches `#?[A-Za-z][A-Za-z0-9_]{0,15}` and value is printable
text of at most 4,096 characters. New position defaults to `{x:0,y:0}` and uses the
schematic placement grid; omitted prefix/value default to `U`/name. New symbols
start excluded from simulation and have no assigned footprint.

Edits retain the component UUID, reference, fields, participation, assignment and
supported hidden native metadata. They create an instance-specific embedded
`OpenPE:<name>_<UUID>` symbol definition, leaving other instances and bundled
libraries unchanged. Pins retain native metadata by number. Wired/labelled/marked
terminal positions cannot move or disappear; disconnect them first. Existing pin
numbers cannot be removed while `Sim.Pins`, `Sim.Device` or `Sim.Library` is
nonblank. Normal project validation and project-wide PCB synchronization apply.

## Embedded footprint drawing

`layout.footprint.get` is a Core query taking
`{boardId,footprintId,estimateContacts?:boolean}`. It returns
`{boardId,footprintId,name,side,modelCount,drawing:FootprintDrawing,contacts?:ComponentStepBody[]}`.
Pass `drawing` to the drawing command after editing it. With `estimateContacts:true`,
the query also returns [editable contact estimates](publishing.md#custom-component-drawings)
in the untransformed STEP frame. An empty set produces `[]`. Estimates outside
the STEP bounds reject the request. Omit the option to read the 2D drawing alone.

`layout.footprint.draw` is a Core object command accepting
`{boardId,name,drawing:FootprintDrawing,footprintId?,partId?,position?,reference?,value?,models?,referencePoints?}`.
It returns `{revision,boardId,footprintId,selection:[footprintId]}`. Omit
`footprintId` to create an embedded package, or supply its current identity to
replace its local drawing. Optional `partId` links a new package to an unplaced
primary-sheet component. A new drawing accepts native `models` with validated
paths, placement and display attributes. Prepare online assets through the
library package service before passing their portable references. A new drawing
can also carry up to 256 native `referencePoints` with local millimetre
coordinates and size (`x`, `y`, `size`) and a native `layer`. Core assigns
their UUIDs. Existing packages retain their models, reference points and
schematic assignment.
GUI and Agent share `prepareFootprintDrawing`, complete project validation and
one undo transaction, including required refresh of already-filled enabled zones.

```ts
import type { FootprintDrawing } from '../lib/footprint-drawing';
```

Supply both complete arrays: at most 2,000 pads and 10,000 graphics. Their schemas
derive from the generated canonical pad/graphic definitions, rather than a second
property schema. The query omits connectivity, locks, preserved native metadata
and SMD land offsets. Runtime discovery lists editable geometry, text, layer and
corner fields. Omitting `drillSlot` on a drilled pad selects a round hole.
Omitting `drillOffset` centers the hole. Changed plated slots and offset
holes must leave a positive copper margin.

Pad types are `smd`, `thru_hole` and `np_thru_hole`. Shapes are `rect`, `circle`,
`oval`, `roundrect`, `trapezoid` and `custom`. Custom pad outlines use the [Layout
limits](../layout/objects.md#pads-and-net-ties), with `customAnchor:'circle'` for a circular
anchor. Pad dimensions and through-hole drills are 0.0001–1,000 mm, with a
0.000001 mm minimum for circular custom anchors. Circular pads and anchors
require equal dimensions, plated drills must fit
inside the copper, and SMD pads cannot have drills. Rounded pads require a
0–0.5 corner ratio.
Local coordinates use ±100,000 mm at 0.000001 mm precision; pad rotation is within
±360°. Graphics support lines, arcs, circles, cubic Bézier curves, polygons and
text, using the same canonical record fields as board graphics. New and edited
arc sweeps require three distinct non-collinear points including `mid` and
must stay within the coordinate bounds. Curves require two control `points`, polygons require
intermediate `points`, text requires `text`, and fill applies only to circles and
polygons. Footprint dimensions are rejected. Full project geometry and aggregate
limits also apply.

New names match `[A-Za-z0-9][A-Za-z0-9_.-]{0,79}` and create an `OpenPE:<name>`
embedded identity. Position defaults to `{x:0,y:0}`, rotation to zero and side to
front. An unlinked package defaults to an unused `FP<number>` reference and value
equal to its name; `reference`/`value` override these creation defaults. Linked
captions come from the schematic. Existing name, position, reference and value
remain unchanged by drawing replacement; their ordinary Properties commands
remain available.

Existing pad IDs preserve identity and nets; omit IDs for new pads/graphics.
Without a pad ID, a unique existing pad number identifies the retained pad;
repeated numbers require explicit existing IDs. IDs from another package reject.
Edits preserve package pose, side, models, fabrication overrides, retained native
metadata and unrelated route geometry. Connected pads cannot be removed,
renumbered or converted to mechanical holes. Pads touching routed copper cannot
move or change type/layer membership. Locks and bounded copper collision checks
reject blocked changes; these checks do not establish complete KiCad DRC parity.
An unchanged drawing adds no undo edit.
