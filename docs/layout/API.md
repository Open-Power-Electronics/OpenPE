# Layout API

[Documentation](../README.md) · [Layout](README.md) · [API reference](../API.md)

[Board editing](README.md) covers gesture behaviour. See also [footprint drawing](../components/drawing-api.md#embedded-footprint-drawing), [pad placement](../rules/API.md#pad-placement-capabilities) and [board analyses](../plugins/ANALYSIS-API.md).

[Layout capabilities](#layout-capabilities) · [Layout object Properties](#layout-object-properties)

## Layout capabilities

Owner is `core`; every command declares mutation `document`. Every Layout input includes a current **`boardId`**. The table shows its remaining fields. Queries do not alter the document or regenerate source fills.

```ts
type Layer = 'F.Cu' | 'In1.Cu' | 'In2.Cu' | 'B.Cu';
type BoardObject = {
  kind: 'footprint' | 'track' | 'via' | 'graphic' | 'zone';
  id: string;
};
type ViaSize = { diameter: number; drill: number };
type RouteLeg = { layer: Layer; points: Point[]; via?: ViaSize };
```

| ID | Kind / level | Input in addition to `boardId` | Result and behaviour |
| --- | --- | --- | --- |
| `layout.get` | query / — | `{}` | `{boardId,layers,thickness,counts:{packages,tracks,vias,zones,graphics,nets},project:CanonicalProject}`. |
| `layout.drc` | query / — | `{settings?:Partial<PCBDesignRuleConfig>}` | `RuleCheckResult & {revision:string, boardId:string, settings:PCBDesignRuleConfig}`; see [Rule-check queries](../rules/API.md#rule-check-queries). |
| `layout.route.preview` | query / — | `{netId, layer:Layer, width, clearance, start:Point, end:Point, mode?:'straight'/'45', posture?:boolean}` | `{points:Point[],blocked:boolean,message:string}`; bounded Walk Around planning. |
| `layout.move` | command / O | `{selection:BoardObject[], delta:Point, footprintPlacement?:'free'}` | `RevisionResult`. |
| `layout.pose` | command / P | `{selection:BoardObject[],anchor:Point,target:Point,operations:('rotate'/'rotateReverse'/'flip')[], footprintPlacement?:'free'}` | `RevisionResult`; one canvas pickup transaction with up to 128 ordered quarter-turn rotations/package flips, followed by anchor-to-target translation. Rotations use the shared group pivot; flips change only selected footprints and reflect their origins across the anchor's horizontal axis. |
| `layout.drag` | command / P | `{selection:BoardObject[], delta:Point, clearance, pickup?:Point, mode?:'connected'/'corner', endpointTolerance?:number, posture?:boolean, obstacleMode?:'shove'/'walk-around', constrain?:boolean, previousDelta?:Point, footprintPlacement?:'free'}` | `{revision,changedIds:string[],requestedDelta:Point,appliedDelta:Point,constrained:boolean,constraintReason?:string}`. Connected mode accepts a footprint-only or track-only selection. Footprints carry attached track ends using Walk Around. Track-only drag defaults to Shove. Corner requires one track and pickup, with a default tolerance of 0.5 mm. Explicit constrain accepts a revalidated boundary and enables previousDelta. |
| `layout.rotate` | command / O | `{selection:BoardObject[], degrees?:number, pivot?:Point/'selection'}` | `RevisionResult`; `degrees` defaults to 90. Use `pivot:'selection'` for the canvas selection center. |
| `layout.flip` | command / O | `{selection:BoardObject[]}` | `RevisionResult`; flips selected physical packages. |
| `layout.delete` | command / O | `{selection:BoardObject[]}` | `RevisionResult`; linked package deletion clears its schematic assignment in the same edit. |
| `layout.duplicate` | command / O | `{selection:BoardObject[], delta:Point}` | `{revision,selection:BoardObject[]}`; copies get fresh UUIDs and mechanical package references. Assigned packages cannot be duplicated. |
| `layout.route` | command / P | `{netId, width, clearance, legs:RouteLeg[]}` | `{revision,trackIds:string[],viaIds:string[]}`; shares the canvas route validation and preparation. |
| `layout.via` | command / O | `{netId, position:Point, diameter, drill, clearance}` | `{revision,viaId}`; validates all-layer copper, holes and keepouts. |
| `layout.zone` | command / O | `ZoneChanges` | `{revision,zoneId}`; creates or updates a typed zone. |
| `layout.teardrops` | command / P | `{action:'add'/'replace'/'remove',netId?,targets?,roundOnly?,settings?,allowPartial?}` | [Teardrop operation](#teardrop-operation) with counts and one revision. |
| `layout.fill` | command / P | `{zoneId?:string,clearance?:number}` | `RevisionResult`; enables/fills the selected ordinary board zone, or all enabled pours when zoneId is absent, retaining teardrops, with minimum 0.0001–1,000 mm clearance (default 0.25 mm or a smaller supported positive board minimum); retains larger rules and saves rules/contours in one undo edit. |
| `layout.net` | command / O | `{name:string}` | `{revision,netId}`; trimmed name must be nonempty and unique. Does not join schematic networks. |
| `layout.properties` | command / O | `{thickness?:number, layers?:['F.Cu','B.Cu']/['F.Cu','In1.Cu','In2.Cu','B.Cu']}` | `RevisionResult`; validates the complete board. |
| `layout.track.properties` | command / O | `{trackId, netId?:string, layer?:Layer, width?:number, locked?:boolean}` | `RevisionResult`; explicit `locked:false` unlocks before other copper edits. Canonical tracks store `locked:true` or omit it. |

```ts
type ZoneChanges = {
  zoneId?: string;
  netId?: string | null;
  layer?: import('../lib/pcb/board').BoardLayer;
  outline?: Point[];
  holes?: Point[][] | null;
  clearance?: number; // For rule areas, pour exclusion margin; defaults to 0 mm.
  minThickness?: number;
  thermalGap?: number;
  thermalBridge?: number;
  priority?: number | null; // Integer, 0–10,000.
  padConnection?: 'yes' | 'no' | 'thru_hole_only' | null;
  islandRemovalMode?: number | null; // Integer, 0–2.
  fillEnabled?: boolean | null;
  keepout?: {
    tracks: boolean;
    vias: boolean;
    pads: boolean;
    copperpour: boolean;
    footprints: boolean;
  } | null;
};
```

Widths, thickness, via dimensions and zone minimum thickness use `0 < value ≤ 1,000` mm in these schemas. The `via` nested inside a `RouteLeg` has the narrower `0 < diameter/drill ≤ 20` mm schema. Routing/via clearance is 0.05–20 mm; zone clearance and thermal gap/bridge are 0–1,000 mm. Actual board and drill relationships receive domain validation too. Selection arrays are unique and at most 30,000 entries. A new zone requires `outline`, `layer` and an explicit `netId` (`null` for a keepout); `zoneId` updates must resolve an existing zone. Outline/hole rings have at least three points, with schema and complete-board geometry limits.

Routes contain 1–65 legs and at most 15,000 points in total. Each non-final leg must end at the next leg's start, change layer and supply a through via; the final leg cannot contain an unfinished via transition. Blocked routes/drags fail before committing. Copper, boundary and zone-rule edits automatically refresh already-filled enabled zones, including footprint-owned zones, in the same transaction. Unfilled/disabled zones remain unfilled unless explicitly filled. Fill failure rejects the complete edit without clearing accepted contours. Route validation and the separate read-only `layout.drc` query have bounded coverage; neither provides automatic routing, complete KiCad rule parity or manufacturing qualification. Saved fills require final review; Gerber export neither refills nor proves manufacturing readiness. See [Layout](README.md).

`layout.lock` is a Core object command taking `{boardId, targets:[{kind,id}], locked:boolean}` and returning `RevisionResult`. Targets cover footprint, pad, track, via, graphic and zone; text/dimensions are graphics and rule areas are zones. It changes all requested locks in one transaction. Unlock a parent footprint before changing a pad lock, or unlock both together. Canonical locks store `locked:true` or omit it. GUI Properties uses the same preparation. Source, revision and close barriers apply.

Move, rotation, deletion and object-property replacements reject changes to locked objects before writes. Connected drag, corner drag and Shove keep locked neighbours fixed. Lock changes have whole-project undo and native persistence; changing only locks retains saved copper fills. Explicit unlocking may share one `layout.track.properties` transaction with a net, layer or width change. Native Source remains an explicit editing path.

`layout.placement.preview` is a Core query taking `{boardId,footprintIds,spacing}`.
It returns `{poses:[{id,x,y,rotation}]}` in board order, with an empty array when
no complete suggestion fits. Supply two to eight distinct footprint IDs and an
explicit Layout grid spacing of 0.1, 0.2, 0.25, 0.5 or 1 mm.
`layout.placement.apply` is a Core operation command with review optional. It
takes the original inputs and the nonempty `poses` array, then returns
`{revision,poses}` after one board edit. It rechecks the current board and
requires the recomputed poses to match every supplied coordinate and rotation
in order. Source and close barriers apply to both operations. The
[Layout placement planner](placement.md#placement-suggestions) owns geometry and bounds.

### Teardrop operation

`layout.teardrops` uses the current board and the [interactive eligibility
and scope rules](zones.md#teardrops). Omit `netId` for the whole board.
A supplied ID must name an existing board net. `add` requires no active
teardrops in scope. `replace` and `remove` require an existing set or enabled
owner. Both affect the complete scope. `remove` accepts only `boardId`,
`action` and the optional `netId`.

For creation, `targets` is a nonempty array of distinct values from `pth`,
`smd`, `via` and `track_end`. The first three are the default. Targets limit
creation only. Both `roundOnly` and `allowPartial` default to false. A blocked
site rejects the transaction unless the request expressly allows partial
placement and at least one other site succeeds.

The optional `settings` object accepts these fields. Ratios are fractions.

| Field | Default | Accepted values |
| --- | --- | --- |
| `bestLengthRatio` | 0.5 | Greater than 0 through 2 |
| `bestWidthRatio`, `filterRatio` | 0.9 | Greater than 0 through 1 |
| `maxLength`, `maxWidth` | 1 mm, 2 mm respectively | Greater than 0 through 1,000 mm |
| `curvedEdges`, `allowTwoSegments`, `preferZoneConnections` | true | Boolean |

The result includes `revision`, counts of `created` and `removed` contours,
`enabled` owners in scope, `covered` solid connections, `blocked` candidates
and `byTarget` counts of newly placed `pth`, `smd`, `via` and `track_end`
connections. On replacement the counts describe the old and new sets, even
when a retained joint keeps its identity. An identical replacement preserves
the revision and adds no undo step. The regular `layout.fill` operation
preserves saved teardrops and rejects direct targeting of one.

## Layout object Properties

Canonical footprint records returned with `layout.get` can include `referencePoints`,
an array of `{id,x,y,size,layer}`. Coordinates are local to the footprint and
`layer` is `F.Fab` or `B.Fab`. These points follow their parent footprint and are
editable through native Source. [Project files and Source](../projects/records.md) defines the native limits.

Canonical pad `layers` retain KiCad's `*.SilkS` membership for both sides.
A retained native custom pad can have an empty `primitives` array while its
anchor provides the geometry. [Project files and Source](../projects/README.md) defines these records.

`layout.region.fillet` is a Core object command taking
`{boardId,kind:'zone'|'graphic',id,radius}` and returning `RevisionResult`.
It rounds every corner of one unlocked board zone/rule area or polygon graphic
through the same pure preparation as the GUI preview. Radius must be positive
and at most 1,000 mm. Only simple convex outer rings without collinear vertices
are supported; cutouts remain unchanged and must stay strictly inside the result.
The accepted native polygon has at most 10,000 vertices, six-decimal coordinates
and a maximum 0.01 mm deviation from circular fillets. Excessive radii, precision
collapse and geometry work over two million operations reject unchanged. Source,
revision, close and whole-project undo gates apply; previously filled enabled
zones refresh in the same accepted transaction.

`layout.object` is a read-only Core query taking `{boardId,kind,id}`, where `kind`
is `footprint`, `pad`, `track`, `via`, `graphic` or `zone`. It returns an independent
copy of that complete native board record. No host path permissions or private
project backing are included. Use it before editing to retain unrelated metadata.

Native placement `zone` records expose a read-only `nativePlacement` field
with `sourceKind` (`sheetname`, `component_class` or `group`) and `sourceName`.
`layout.zone` retains the field. [Project files and Source](../projects/README.md) owns placement and
saved technical artwork coverage.

A `track` result for an imported copper arc also contains its native `mid` point.
Workbench track editing on these boards follows [imported routing](objects.md#imported-routing).

A Bézier `graphic` record has `kind: "curve"` with two control points in
`points`, between its native `start` and `end` coordinates. `layout.graphic`
uses that record shape and the same [geometry edit limits](objects.md#imported-routing)
as Layout Properties.

A `graphic` selection or query ID also identifies native footprint text.
Its canonical `keepUpright:false` field preserves free rotation with the
package. The field applies only to footprint text.
Move and rotate preserve its parent and edit text geometry in its local frame.
Delete hides footprint fields and removes ordinary footprint text. Duplicate
skips fields and copies ordinary footprint text within its owner.

These Core object commands require `boardId` and return `{revision}`, with
`layout.graphic` additionally returning `graphicId`. Each uses one whole-project
transaction and the same Source/revision/close gates as GUI edits. Copper and
boundary edits refresh already-filled enabled zones; captions/model-only edits retain them.

| ID | Additional input | Behaviour |
| --- | --- | --- |
| `layout.pad.properties` | `{padId,changes}` | Shared `setPCBPadProperties`: position, rotation, size/shape, drill/offset/slot, rounded/chamfered corners, fabrication and thermal overrides. Identity, pin number, net, type and layers cannot change. Custom pads retain their outline and anchor shape, and size describes the anchor. Circles and circular anchors normalize diameter. Shape changes remove inapplicable corner overrides. |
| `layout.via.properties` | `{viaId,changes}` | Existing via X/Y, net, diameter and drill, with complete Core geometry validation, matching numerical Properties edits. |
| `layout.footprint.properties` | `{footprintId,changes}` | X/Y, rotation, side, board-only reference/value, complete model array and fabrication margins. Side changes share `flipPCBFootprint`, including local pads/artwork/models. Linked captions require `part.properties`; IDs, assignments, pad nets and geometry arrays cannot change here. |
| `layout.graphic` | `{graphicId?,graphic}` | Create a board graphic or replace a board graphic or footprint text. `graphic` is the native record without `id`. Updates preserve the UUID and footprint owner. Footprint field identity and Reference/Value content are retained. |
| `layout.rectangle.resize` | `{selection:BoardObject[],bounds:{minX,minY,maxX,maxY}}` | Shared canvas/Properties boundary resize for an Edge.Cuts rectangle or one zone, including its holes. Preserves object UUIDs and rejects nonrectangular outline selections or degenerate bounds. |
| `layout.rectangle.properties` | `{selection:BoardObject[],width}` | Updates every native edge of a rectangular Edge.Cuts outline in one undo transaction through `setPCBRectangleWidth`; width is 0.0001–1,000 mm. One edge or the complete rectangle can identify the group; zones, nonrectangular selections and locked edges are rejected. |

Property `changes` omit keys to retain them; `null` clears optional pad/footprint
overrides (including the explicit `models` member). Pads accept copper clearance,
zone connection mode, thermal gap and spoke width. Footprints accept inherited
copper clearance and zone connection mode. Required
geometry cannot be cleared. Runtime discovery contains the exact generated
nested schemas, including model XYZ transforms, opacity and visibility, board
text effects and dimension formatting. Domain validation remains authoritative.
Imported via records can include their native layer span, treatment, tenting,
padstack and saved layer-connection settings. PCB pad records can contain
trapezoid geometry and native padstack, pruning and post-machining metadata.
Operations that depend on unsupported native geometry return the same Core
diagnostic from Agent commands and numerical Properties.

`part.properties` accepts rotation within ±360°, rounds it to four decimals and
normalizes it to [0°, 360°), using the same preparation as GUI numerical Properties.
Component X/Y use the 1.27 mm schematic grid.

`layout.track.properties` also accepts optional exact `start`/`end` points.
It shares `setPCBTrackEndpoints`; a locked track rejects endpoint edits unless
the same transaction explicitly includes `locked:false`. Endpoints retain native
precision independently of display grid. `layout.zone` accepts supported board
layers, nonnegative signed 32-bit priorities, island area thresholds in mm² and
zero thermal gap/bridge as native Properties do.
Its input shape is generated from canonical zone definitions, excluding identity,
lock and stored fills: outline rings have at most 10,000 points and at most 100
holes. Omitted fields retain their values; `null` clears optional overrides,
including `padConnection:null` to restore default thermal relief. `netId:null`
explicitly means unassigned and remains present. Updates share
`preparePCBZoneProperties`, retain absent defaults and refresh already-filled
enabled zones once in the accepted transaction.
