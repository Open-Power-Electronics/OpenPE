# FreeCAD assembly files

[Documentation](../README.md) · [Project files](README.md)

See [Assembly](../assembly/README.md) for the editor and [design exchange](export.md#design-exchange) for generated files.

[Upgrading older Assembly projects](#upgrading-older-assembly-projects) · [FreeCAD files and supported operations](#freecad-files-and-supported-operations) · [Archive validation and byte preservation](#archive-validation-and-byte-preservation) · [Model CAD parameters](#model-cad-parameters)

Assembly saves `<project-stem>.FCStd` beside the KiCad project. The native reader admits one matching, regular, root-level companion with its PCB. Matching is case-insensitive. Unrelated FreeCAD files stay untouched.

## Upgrading older Assembly projects

Save any open work and back up the entire project folder before upgrading
from a version earlier than 0.3.0. OpenPE rejects a `.kicad_pro` containing
the `OPENPE_MODEL_CAD` text variable, even if its list of solids is empty.
There is no automatic conversion. Keep the earlier version available and
use it to export STEP if you need a copy of the geometry.

Keep the KiCad project and its matching `.FCStd` file together. Follow the
[file locking guidance](save.md#editing-in-one-application-at-a-time) when switching
between OpenPE, FreeCAD and KiCad.

## FreeCAD files and supported operations

The reader rejects unsupported documents before editing or saving. See
[Edit in FreeCAD and return to Assembly](../examples/emc-flyback.md#edit-in-freecad-and-return-to-assembly).

OpenPE writes a stored ZIP in FreeCAD's sequential read order. `Document.xml`
comes first, then placed OpenCASCADE BReps and binary edge lists, followed by
`GuiDocument.xml`. Each final part has an OpenPE UUID, material, optional
footprint link and exact recipe. The orthographic view frames the solids.
Editable Part primitives and supported machining operations use native
dependencies. A `Part::Cut` references stock and a tool or a `Part::MultiFuse`
of tools. Their placements are relative to the parent operation. A rectangular
or circular extrusion uses a native box or cylinder and keeps its Assembly
profile. The tree fits up to 256 objects, including helpers, with a place
reserved for each of the 64 possible final parts when present. Polygon stock,
finished Boolean results and operations that exceed the remaining helper
budget use a placed `Part::Feature` with the full editable Assembly recipe.
FreeCAD can move these parts or use them in new operations. Their earlier
dimensions remain editable in Assembly.

FreeCAD can resave the document with DEFLATE compression, updated placements,
labels, uniform colors and transparency. The reader follows explicit Base,
Tool and Shapes links. It recognizes complete Part boxes, cylinders, reducing
cones and spheres, cuts, fusions, intersections and equal-distance fillets
and chamfers on supported edges. For multi-part intersections the saved
mode determines whether to intersect all inputs or intersect the first
with the union of the rest. The reader rejects results that would merge
separate solids. A new cut or edge operation carries forward the first
part's identity. New independent primitives receive stable IDs.
Source and final part counts, stock dimensions, operation depth and global
UUID and footprint validation still apply. Keep the OpenPE properties intact.
Part Design bodies, Sketcher constraints, arbitrary shapes, expressions,
external references, shared operands and unrecognized attachments are outside
the supported subset. Unsupported input leaves the project and file alone.

## Archive validation and byte preservation

Both the archive and its expanded members are bounded to 32,000,000 bytes.
The host checks directory records, member names, sizes, CRCs, links and XML
before reconstruction. It never extracts supplied paths or executes a
document. For a FreeCAD resave the host rebuilds solids from supported data
and compares their tessellations with the saved BReps in an isolated WASM
reader. The check compares mesh count, bounds and surface moments within
0.025 mm, and area and volume within 0.015% with an absolute tolerance floor
of 0.00005 in the respective units. This is a consistency check. It cannot
establish exact mathematical equivalence or suitability for manufacture.

The native packet carries a read-only `Document.xml` representation with
encoding `fcstd`. OpenPE archives use their exact member. A FreeCAD resave
uses the normalized Assembly projection of the validated tree. Assembly
owns edits. Undo, dirty comparison, recovery and history keep that projection
and the validated `org.openpe.model-cad` extension. The desktop grant or
mounted browser document retains the verified archive for byte-exact reuse
while the projected design is unchanged. Changed solids regenerate the
supported tree, appearance and camera. FreeCAD window, selection, view and
operation history do not transfer. A CAD-only edit preserves every KiCad
byte. Paths, display meshes and solver results stay out of the design.

## Model CAD parameters

A top-level body may store `footprintId`, the exact UUID of one footprint
on the project PCB. Several bodies may reference it. Native loading and
Source reject missing targets. The link stays in the Assembly document and
is excluded from geometry keys and Boolean operands. It carries no path
or file permission. [Model resolution](../assembly/README.md#model-resolution-and-alignment)
defines its relationship to native PCB model assignments.

The version-1 recipe holds up to 64 boxes, cylinders, spheres, cones, profile
extrusions or Boolean results. Each body may retain a
`color` override as a six-digit RGB hex string (`#RRGGBB`); absent color uses the
selected material palette. Color is independent of material and opacity, survives
native Save/Source/history and is excluded from geometry recipes and kernel keys.

Optional [panel labels](../assembly/machining.md#panel-labels) persist on the body in the
OpenPE recipe inside the matching `.FCStd`. They follow the validated part
on a FreeCAD resave. OpenPE draws the print in Assembly. It creates no
FreeCAD text features, engraved edges or additional STEP geometry. See
[the CAD fields](../assembly/API.md#model-cad-capabilities) for the serialized limits.

Extrusions use local XY
rectangle/circle profiles or 3–128-point simple implicitly closed polygons;
polygon bounds are centred and match X/Y dimensions. Z is extrusion depth.
A base chamfer or fillet stores up to 448 distinct rim and vertical edge IDs.
Additional finishes on the resulting solid use ordered groups of local curve
bounds and lengths. A missing or ambiguous match stops preparation. Display
indices and kernel tags are transient. Boolean operations preserve the ordered
target and tool as geometry with local pose. The tree allows four Boolean
levels below the root and 32 operations. Its size records a centred envelope.
Sketch regions compile to extrusions and Boolean operands. Selected sketch
corners become `side:N` treatments. The plane, datum, draft and selection
remain local until a solid is committed.

Cylinders and circular extrusions have equal X/Y diameters. A smaller
`topDiameterMm` defines a frustum. A cone has a single base diameter and an
apex. Spheres have one common diameter on all axes. The complete CAD recipe is
bounded to 256,000 characters. UUIDs remain unique across the project. See the
[API limits](../assembly/API.md#model-cad-capabilities), [editing workflow](../assembly/cad.md)
and [EMC Flyback example](../examples/emc-flyback.md#enclosure-cad).
