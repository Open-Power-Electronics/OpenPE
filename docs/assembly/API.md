# Assembly API

[Documentation](../README.md) · [Assembly](README.md) · [API reference](../API.md)

Component models are linked to footprints. Model CAD objects belong to the assembly. See [Assembly](README.md) for the corresponding editors and verification.

[Component STEP models](#component-step-models) · [Model CAD capabilities](#model-cad-capabilities)

## Component STEP models

Desktop `layout.model.draw` takes 1–64 independent solids in millimetres.
Each `ComponentStepBody` requires `kind`, `size:{x,y,z}`, `position:{x,y,z}`
and `rotation:number`. Optional `rotationX` and `rotationY` are numbers.
Position is the center within ±1,000 mm on each axis.

- Plain `box` and `cylinder` dimensions range from 0.01 to 1,000 mm.
  Cylinders require equal X and Y diameters. Only a plain cylinder accepts
  `bore`, the diameter of a concentric local Z through-hole from 0.01 to
  999.98 mm with at least 0.01 mm of radial wall. Omit it for a solid cylinder.
- `extrusion` requires `profile`. `boolean` requires `boolean`. These shapes,
  `topDiameterMm` on a cylinder and `edgeTreatment` on eligible solids
  follow the [Model CAD](#model-cad-capabilities) shape rules, including the 0.5 mm
  minimum dimension, operand frames and bounded nesting. Use a Difference
  for a hole in a prepared shape. A shape carries no `bore` in this case.
  Body IDs, name, appearance and footprint links do not belong in the shape.

Apply `rotation` about Z, then `rotationY` and `rotationX` before translation.
Angles are right-handed in degrees within ±360°. Omitted tilts are zero.
The [mounting frame](../components/publishing.md#custom-component-drawings) uses upward Y.
Omit `index` to append. Replacing an existing zero-based slot retains its
transform, visibility and opacity. The footprint must be unlocked.

The read-only `layout.model.transform` query takes
`{boardId,footprintId,bodies,selected,operation}` and returns `{bodies,selected}`
for further editing or submission to `layout.model.draw`. Selection is a zero-based
solid index. Every operation works in the local drawing frame before any slot transform.

- `{kind:'seat'}` moves the lowest point of the rotated solid to Z = 0. Boolean and edge-treated solids require an explicit center instead.
- `{kind:'mirrorX'}` or `{kind:'mirrorY'}` reflects the center, orientation, polygon vertices, edge indices and nested operand frames in the specified axis.
- `{kind:'alignPad',padId}` sets XY to a pad or its offset drill center, preserving Z.
- `{kind:'array',copies,spacing:{x,y,z}}` appends 1–63 copies and selects the last.
  Signed spacing is bounded by ±2,000 mm per axis. At least one component must be
  nonzero. Every copy must fit the position and total solid limits.

Authenticated desktop `POST /api/component-model/draw` accepts
`{bodies:ComponentStepBody[],name?:string}` within 32 KiB. Model uses the
same UTF-8 encoding as `layout.model.draw`, including the file stem.
An oversized array remains editable and undoable. Model flags it before Place,
and project Save stops before applying any related drawings. The capability
rechecks the encoded size before service I/O. A supplied name has
1–48 letters, digits, underscores or hyphens and starts with a letter or digit.
The name prefixes the content hash in the portable STEP filename. Up to two generations can run
concurrently. Disconnect or shutdown cancels preparation. The host validates
the closed geometry schema, constructs analytical STEP with the bundled CAD
kernel, normalizes the export timestamp and verifies tessellation before
returning `{path}` from the content-addressed store. Only the shared capability
can commit the assignment through Core. The route takes no script, model
bytes, destination, executable or grant. Browser development has no such route.

### Desktop STEP picker and model requests

`window.openpe.chooseComponentModel(fileId)` invokes `openpe:choose-component-model`. It requires a live project grant and trusted main frame, including for unsaved projects. It selects one local `.step`/`.stp` file, validates at most 32 MiB without links or changed bytes, and tessellates before returning `{path:string}` or `null` on cancellation. Frame and location checks surround asynchronous work. The path is a portable content-addressed `${KIPRJMOD}/models/<SHA-256>.step` reference. Shared Properties commits the assignment through Core after revision, selection and activation checks.

Authenticated `POST /api/component-model` accepts `{source:string,fileId?:string,index:number}` with exactly one selector. `footprintId:string` selects an existing PCB instance. `libraryId:string` (at most 500 characters) selects an exact downloaded NextPCB or JLCPCB footprint in the project's native library. The service parses the current project and resolves the requested model index. Project-relative reads use the granted location or the approved content-addressed cache.

A live unsaved grant also permits exact hash-verified bundled portable references for a PCB instance. Bounded official library references use the library service. Invalid or revoked grants and changed locations fail project-relative reads. The STEP worker pool returns bounded `{meshes:MeshData[]}` geometry and disconnect aborts preview. Local relative reads reject traversal, hidden paths, links and changed or oversized bytes. Absolute native references require reselection through the picker.

Authenticated `POST /api/component-model/library` accepts `{id:string,index:number}` from the current library chooser. It resolves only the existing bounded footprint/model catalog, parses the verified STEP bytes and stages an immutable portable component model, returning `{path:string}`. No document edit occurs until Core accepts the assignment.

Authenticated `POST /api/library-package` accepts a NextPCB or JLCPCB ID. The ID suffix
is at most 150 characters so its `.kicad_mod` filename fits the native 160-character
segment limit. It loads the validated native footprint and stages each supported
STEP in the component model store and changes only the native model path to the
returned content-addressed project reference. The result is footprint detail
with `projectAssets:true`; offset, scale, rotation, visibility and opacity are
retained. A confirmed unavailable STEP is omitted from the prepared package.
EasyEDA STEP responses of HTTP 403 or 404 also omit the affected model.
Temporary reads remain retryable. The renderer shares this preparation across package synchronization,
Properties and GUI/Agent placement. Core adds the package's `.kicad_mod` and
`fp-lib-table` in the same accepted edit. Save/Save as publishes native sidecars
and STEP bytes through existing granted writers. Prepared metadata is no grant
and cannot choose paths, model bodies or URLs. [Libraries](../components/nextpcb.md)
owns NextPCB asset matching and limits. [JLCPCB](../components/jlcpcb.md)
owns EasyEDA package conversion and attribution.

## Model CAD capabilities

`modelCad.get`, `modelCad.add`, `modelCad.update`, `modelCad.remove`,
`modelCad.duplicate`, `modelCad.machining`, `modelCad.machine`, `modelCad.sketch.extrude` and `modelCad.boolean` are Core-owned and require a current `boardId`. Commands
have mutation `document`, review `optional` and the same revision, pending
Source and close barriers as other document commands. The read queries return
validated document state while Source is pending. These operations retain the
PCB and schematic, and do not depend on simulation plugins.

| ID | Kind / level | Input | Result |
| --- | --- | --- | --- |
| `modelCad.get` | query / — | `{boardId}` | `{boardId,modelCad:ModelCAD/null}` |
| `modelCad.add` | command / O | `{boardId,object:ModelCadObject}` | `{revision,boardId,modelCad,object}`; rejects reused UUIDs. |
| `modelCad.update` | command / O | `{boardId,object:ModelCadObject}` | Same shape as add; replaces an existing object, retaining its UUID. |
| `modelCad.remove` | command / O | `{boardId,ids:string[]}` | `{revision,boardId,modelCad}`; all selected objects must exist. |
| `modelCad.duplicate` | command / P | `{boardId,ids:string[],offset:{x,y,z}}` | `{revision,boardId,modelCad,objects:ModelCadObject[]}`; returns the new copies with fresh body UUIDs. |
| `modelCad.machining` | query / — | `{boardId,objectId}` | `{boardId,part:MachiningPart}` with the stock center as the new drawing origin. |
| `modelCad.machine` | command / P | `{boardId,mode:'add'/'update',part:MachiningPart}` | `{revision,boardId,modelCad,object}` with one prepared solid. |
| `modelCad.sketch.extrude` | command / P | `{boardId,sketch:ModelCadSketchExtrusion}` | `{revision,boardId,modelCad,object}`; one prepared solid from ordered planar contours. |
| `modelCad.boolean` | command / P | `{boardId,operation:'union'/'difference'/'intersection',targetId,toolId,resultId?:string}` | `{revision,boardId,modelCad,object}`; removes both operands and inserts the prepared result at the target's position, as one undo edit. |

### Machining inputs

Machining inputs use a common drawing frame in mm. Each center is relative to
`origin` in PCB space. The stock axes initially match the PCB. Cut rotations
are intrinsic XYZ degrees about each cutter center. The final rotation acts
about the stock center after cutting. When both coordinate terms are nonzero,
the installed center is rounded to nine decimal places in mm.

```ts
type MachiningShape = (
  | { kind: 'box'; size: ModelCadVector }
  | { kind: 'cylinder'; diameterMm: number; heightMm: number; topDiameterMm?: number }
  | { kind: 'hexagon'; acrossFlatsMm: number; heightMm: number }
) & Pick<ModelCadShape, 'edgeTreatment'>;
type MachiningPart = Pick<ModelCadObject,
  'id' | 'name' | 'material' | 'opacity' | 'color' | 'rotation' | 'footprintId' | 'labels'
> & {
  origin: ModelCadVector;
  stock: { shape: MachiningShape; center: ModelCadVector };
  cuts: { shape: MachiningShape; center: ModelCadVector; rotation: ModelCadVector }[];
};
```

Use a fresh UUID for `add`. For `update`, obtain `part` with
`modelCad.machining`, edit dimensions or the ordered list of 0–31 cutters
and keep the same UUID. Each shape obeys the final CAD size and edge limits.
A regular hexagon has two vertices on X and flats parallel to X.
For a [cut pattern](cad.md), supply the expanded
ordered `cuts` in one `modelCad.machine` call. There is no pattern field.
Use `rotation.z` in degrees for an angled box. A round-ended slot of
length L and width W uses a box of size (L − W, W, depth) followed by
two unrotated ØW cylinders of the same depth. Place their centers at
−(L − W)/2 and +(L − W)/2 along the rotated box X axis relative to its
center. Keep L − W at least 0.5 mm. All three count toward the limit.

The query exposes rectangular and circular extrusion stock as box and
cylinder dimensions respectively. An update keeps the existing extrusion
profile while its stock type remains the same and untapered. Arbitrary
polygons and unsupported Boolean trees remain ineligible.
[Assembly](cad.md) defines editable cuts and
[EMC Flyback](../examples/emc-flyback.md#rebuild-in-assembly) gives a dimensioned example.

### Boolean operations and roles

GUI Boolean roles use ordered canvas body selection, without automatic operands.
Face/edge/line picks remain typed presentation selection until explicit Use owning
solids conversion. This command continues to accept two body IDs; it does not
execute independent curve or surface Booleans.

```ts
type ModelCAD = { version: 1; objects: ModelCadObject[] }; // At most 64.
type ModelCadVector = { x: number; y: number; z: number };
type ModelCadProfile =
  | { kind: 'rectangle' }
  | { kind: 'circle' }
  | { kind: 'polygon'; points: { x: number; y: number }[] };
type ModelCadShape = {
  kind: 'box' | 'cylinder' | 'sphere' | 'cone' | 'extrusion' | 'boolean';
  size: ModelCadVector; // 0.5–1,000 mm; Boolean uses a conservative envelope.
  topDiameterMm?: number; // Only on a tapered cylinder, smaller than the base.
  profile?: ModelCadProfile; // Required only for extrusion.
  edgeTreatment?: {
    kind: 'chamfer' | 'fillet';
    distanceMm: number; // 0.01–500 mm, with positive remaining height/area.
    edges: string[]; // Exact semantic base-edge IDs.
  };
  finishes?: {
    kind: 'chamfer' | 'fillet';
    distanceMm: number;
    edges: { min: ModelCadVector; max: ModelCadVector; lengthMm: number }[];
  }[];
  boolean?: {
    // Required only for Boolean.
    operation: 'union' | 'difference' | 'intersection';
    operands: [ModelCadOperand, ModelCadOperand];
  };
};
type ModelCadOperand = { shape: ModelCadShape; position: ModelCadVector; rotation: ModelCadVector };
type ModelCadObject = {
  id: string; // UUID; globally unique across the project.
  footprintId?: string; // Exact footprint UUID on the current board.
  name: string; // 1–80 characters, nonblank, no ASCII controls.
  kind: ModelCadShape['kind'];
  position: ModelCadVector; // Native axes, ±100,000 mm.
  rotation: ModelCadVector; // ±360°, intrinsic XYZ: Rx * Ry * Rz.
  size: ModelCadVector;
  material: 'aluminium' | 'pmma' | 'plastic';
  opacity: number; // 0.05–1.
  color?: string; // RGB #RRGGBB; absence uses the selected material color.
  labels?: { // 1–64 entries. Omit for an unmarked body.
    text: string; // 1–40 supported stroke characters, no controls.
    x: number; // ±500 mm from the local face centre.
    y: number; // ±500 mm.
    heightMm: number; // 0.5–20 mm.
    rotation: 0 | 90 | 180 | 270;
  }[];
  profile?: ModelCadShape['profile'];
  topDiameterMm?: number;
  edgeTreatment?: ModelCadShape['edgeTreatment'];
  finishes?: ModelCadShape['finishes'];
  boolean?: ModelCadShape['boolean'];
};
```

The [panel label checks](machining.md#panel-labels) apply to complete CAD objects
and machining parts. Label entries describe the resulting solid and are
excluded from shape operands. Replacing a complete part without `labels`
clears its printing.

### Assembly identity and footprint links

A [native Assembly companion](../projects/assembly.md) uses
`encoding: 'fcstd'` only for the matching `.FCStd` entry in `NativeFiles`.
Its `source` is the read-only `Document.xml` representation. FreeCAD resaves use the validated Assembly projection. Ordinary Source and
Agent file writes cannot replace it. Edit solids through the CAD commands.

Set `footprintId` on a solid or machining part to
[represent a package in Assembly](README.md#model-resolution-and-alignment).
Updates replace the whole object or part. Retain the field to keep a link
or omit it to unlink. The UUID must resolve on the requested PCB.

Unmarked object fields remain required; extra keys are rejected. Boxes and
cylinders use their current primitive fields. Rectangle profiles use X/Y dimensions; circle
profiles and cylinders require equal X/Y diameters. Polygon profiles have 3–128
vertices within ±500 mm, implicit closure, positive area, no self-crossing/touching
and centred bounds matching X/Y dimensions. Extrusion depth is Z.
An optional cylinder `topDiameterMm` (at least 0.5 mm and over 0.000001 mm
smaller than the base) forms a prepared analytical frustum. Its base is at
local −Z and its top at +Z. It permits whole-body selection and Booleans.
A sphere requires equal X, Y and Z diameters and has no selectable edges.
A cone uses equal base diameters X/Y and height Z. Its apex is at local +Z.
Its base edge is `profile:bottom:0`. Frusta use result edges.

Dedicated local-hole fields are unsupported, including empty `holes` arrays; native files containing them are rejected without rewriting. Openings use sketch contour Difference before extrusion. Edge treatment accepts 1–448 unique IDs: `profile:top:N`, `profile:bottom:N` or `side:N`. Indices address current base-profile segments. Circle profiles have only profile index 0 and no vertical seam. The host requires one exact matching base curve per ID; missing or ambiguous topology rejects the operation. For a prepared result, `finishes` applies 1–16 sequential groups on a shape.
Each group specifies a size of 0.01–500 mm and 1–64 unique edges. Each edge
uses its local minimum and maximum XYZ coordinates and positive length in mm
on the result of the preceding operation. The host resolves exactly one
curve. The full tree allows up to 448 result-edge references. UI selection
indices and tessellation are excluded. Component STEP bodies retain their
own shape set, including nested operands.

### Operand trees and sketch extrusion

Boolean operand trees omit IDs/material and contain at most 32 operations with
Boolean nesting depth four below the root. Operands retain local XYZ poses; the
declared centred envelope must conservatively contain the operation's result
bound. The kernel constructs operands, not the envelope. The entire CAD JSON is
at most 256,000 characters. Selection arrays contain 1–64 unique identities;
duplicate offsets use ±100,000 mm per axis and final positions remain bounded.
Emptying the model removes the native setting; an identical update adds no undo.

`ModelCadSketchExtrusion` requires `{id,name,plane,origin,contours,distance,direction,material,opacity}` with optional `color`. Plane is `XY`/`XZ`/`YZ`; origin uses native XYZ millimetres; direction is `positive`/`negative`/`symmetric`; distance is 0.5–1,000 mm. Each of 1–6 contours is `{operation,profile,size:{x,y},position:{x,y},cornerTreatment?}`, with local workplane coordinates, analytic `ModelCadProfile`, and `union`/`difference`/`intersection`. The first contour must use `union`.

Optional `cornerTreatment` is `{kind:'fillet'/'chamfer',distanceMm:0.01–500,corners:number[]}` with 1–128 unique zero-based original rectangle/polygon vertex indices. Circles, reflex/collinear/missing vertices, adjacent overlap and treatments consuming the profile are rejected; the final host kernel also verifies topology. The treatment compiles to analytical `side:N` extrusion edges before Boolean composition. GUI corner edits use shared `prepareModelCadSketchCorners`; clearing a treatment omits it.

Shared pure `extrudeModelCadSketch` compiles equal-depth analytic operands; planar Booleans distribute over extrusion, so one contour stores an extrusion and multiple contours store the same bounded immutable Boolean solid recipe. GUI and Agent use the same command, host proof, revision checks, native serialization and one undo transaction. Empty or invalid results cannot commit.

The synchronous Core validates recipes but requires exact host preparation for
new extrusion, Boolean or edge-treatment geometry. `registerProjectCapabilities`
previews the candidate, prepares pending shapes through the fixed kernel, then
rechecks revision/Source/close gates before one commit. Both human and Agent
transports use this wrapper. Source apply and `project.replace` share preflight;
direct Core commits cannot bypass the prepared-key gate. Unchanged top-level
pose, name, material, color or opacity can reuse current geometry. Native admission
checks structure before [initial preview](implementation.md). No arbitrary CAD
scripts, imported/Boolean edge-topology editing, mechanical-strength checks or whole-assembly
simulation are exposed.
