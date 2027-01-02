# Project records and byte preservation

[Documentation](../README.md) · [Project files](README.md)

The [file inventory](README.md#project-files) lists the original documents. This page maps fields to their owners and describes what an edit may rewrite.

- [Board participation](#board-participation)
- [Embedded definitions and component models](#embedded-definitions-and-component-models)
- [Project transactions](#project-transactions)
- [New projects](#new-projects)
- [Validation and byte preservation](#validation-and-byte-preservation)
- [Schematic notes and images](#schematic-notes-and-images)
- [PCB records and identifiers](#pcb-records-and-identifiers)
- [Zones and rule areas](#zones-and-rule-areas)
- [Project metadata](#project-metadata)
- [Component tags](#component-tags)
- [Board minima](#board-minima)
- [Placement rules](#placement-rules)

## Board participation

Schematic section membership uses Footprint assignment and the native symbol
`on_board` attribute. Components without a Footprint and components with
`on_board no` belong to Virtual; assigned, board-included components belong
to Real. Power and electrical markers use the same rule. This does not replace
`exclude_from_sim` or simulation model fields.
Opening and switching views do not rewrite these flags or infer membership from
a library namespace. Explicit board-inclusion edits update all units of the
component in one Core transaction.
Setting board inclusion without a Footprint leaves the component in Virtual.
Moving to Virtual removes its linked PCB package while retaining copper and
the saved Footprint assignment; returning to Real uses normal package
preparation. [Schematic sections](../schematic/README.md#real-and-virtual-sections)
share the same canvas. Save, Source, recovery and history retain the complete sheet.

## Embedded definitions and component models

Custom single-unit symbols are native embedded `.kicad_sch` definitions. Editing
one instance forks its embedded name while preserving its original `lib_id`
through native `lib_name` aliasing where needed. Custom footprints are native
embedded `.kicad_pcb` pads/artwork. These drawing tools do not synthesize reusable
`.kicad_sym`/`.pretty` libraries or modify bundled resources. Existing supporting
library files retain their ordinary native preservation contract.

Drawn component models use standard STEP sidecars. The PCB stores a native
model link to `${KIPRJMOD}/models/<name>-<SHA-256>.step` when a drawing name
is supplied. The hash identifies the verified bytes. Save and Save as publish
the verified bytes through the existing component model store. Profiles,
Boolean operands, edge selections and local drawing IDs stay in the editor
draft. Component drawing adds no Assembly CAD variable or sketch sidecar. Replacing a model draws a new file and retains the
slot’s transform and display settings. Imported package models retain their
native transforms and display flags through the same Save writer. Existing STEP
files supply their exact reference geometry in Model.

## Project transactions

`ProjectCore` owns validated models, Source drafts, revisions and whole-project
undo. `lib/kicad/project.ts` maps bounded native file sets to those models and
back. Save, recovery and history consume the current validated native texts,
including canvas edits. Unchanged files retain their bytes; edits preserve
supported metadata and ordering. Unsupported electrical or geometry content
fails before commit or write. Native acceptance is not complete KiCad parity,
ERC/DRC or general simulation model support.

Geometry determines connectivity. UUIDs, embedded libraries, fields,
assignments, copper and model transforms survive supported round trips.

The [Layout Parasitics import](../plugins/layout-parasitics.md#importing-a-copper-network-into-schematic)
adds a native child schematic and a block on its parent. The child contains
embedded passive symbols, wires and local connection labels. The native symbols
use `on_board no` and `exclude_from_sim yes` initially. Save, Source, recovery
and history retain both files.

## New projects

A new [Untitled project](../../lib/project/blank.ts) starts with three files in its clean baseline. Source lists `untitled.kicad_pro`, `untitled.kicad_sch` and `untitled.kicad_pcb`. The project settings store the empty [Default tag](../schematic/nets.md#component-tags) in `OPENPE_COMPONENT_TAGS`. Opening Assembly leaves the files unchanged. Creating the first solid adds `untitled.FCStd`.

## Validation and byte preservation

Local footprint checks may reuse an exact internally owned collection only with
the same owned schematic, nets and copper stack. Every validation still
checks its UUIDs against the complete project and includes its fill vertices in
the board total. A failed board validation publishes no new reusable result.

The native writer keys each retained footprint chunk by its owned record,
linked captions and path, schematic identity and exact ordered net table.
It freezes every list in a generated PCB chunk and registers the whole record
for reuse. When a merge changes individual fields, only the original frozen
fields can share that ownership. New metadata goes through normal copying.
For changed native boards of at least 262,144 characters, preparation may
yield between generating the board, parsing its immutable chunks and merging
complete groups of records. Both scheduled and synchronous callers use the
same writer and expose only complete file sets.

An unchanged board keeps its original native bytes. For a schematic-backed
packet the parser can release its second PCB model after retaining the exact
comparison text, layer table and group lock IDs. Board-only packets still
depend on the receiving schematic. The first merge can reuse a weak reference
to the private normalized parse of that exact immutable board file. Editable
imports never supply this reference. If it has expired the writer parses
the same original bytes again.

Requesting Layout starts first-edit
preparation alongside the saved-copper display worker. After the initial
paint opportunity the [shared scheduler](../../components/project/project-preparation.ts)
checks a six-millisecond budget between batches. A single large record can
run longer. The metadata index omits polygon coordinates
already held in the editable board and original file. Leaving Layout or
starting a conflicting edit can interrupt preparation. A real edit still
checks the complete merge and reports failures.

Private snapshot component checks reuse only exact internally owned flattened
components after the complete document check succeeds. Changed, mutable and
caller-frozen data receive fresh checks; schema, network/order, project-wide
identity, pin association, aggregate bounds and native validation remain in force.
The owned schematic certificate also retains its PCB association tuples when
needed; UUIDs are replayed globally and embedded-library identity remains part
of board acceptance. Native validation checks track locks without separate
snapshot compatibility metadata.

## Schematic notes and images

Supported notes include horizontal plain/bold/italic text with bounded stroke
thickness and inert HTTP(S) links, and finite unfilled polylines, rectangles
and horizontal text boxes. [Schematic Properties](../schematic/README.md#selection-and-edits)
updates applicable text, position, size and line style or width in the native
record. Outline positions use the upper-left bounds. Polyline resizing scales
vertices along each edited axis and a zero-extent axis permits translation only.
Edits retain the UUID, explicit text-box margins and unrelated native records.
Quoted native strings can contain
literal tabs, including in embedded-library descriptions.
Notes can also display up to 16 embedded PNG images per sheet, with dimensions up
to 4,096 pixels on either axis, at most 16 million pixels in total and up to 1 MB
of base64 text per image. Source
retains the native image data and placement. The canvas uses the recorded scale
and image density and edits the image only through Source.

## PCB records and identifiers

Native footprint, pad, track, via, graphic and zone locks map
to optional `locked: true`; unlocked objects omit it. Serialization synchronizes
the canonical lock state with retained native text. Properties and `layout.lock`
share lock/unlock transactions; locked objects reject ordinary property/geometry
edits and removal. Source remains explicit native editing. See
[object locking](../layout/sync.md#object-locking) for ownership and selection rules.
Pad pin-function/type metadata, native test-point and castellation properties,
non-rendered footprint properties, placement state and unit records survive
edits. Pad and footprint copper clearances and zone-connection modes,
pad thermal gap and spoke width, and zone island area thresholds retain their
native fields. A pad's explicit zero copper clearance stays distinct from an
unset override. Footprint
mask/paste margins are retained; pad mask overrides take precedence over the
footprint default. Up to 256 native `point` records per footprint are retained
with their native identifiers and sizes. They follow footprint movement,
rotation and side changes. Source edits their native values. Manufacturing
output excludes these reference markers.
An unlinked footprint retains an explicitly blank native Reference or Value.

## Zones and rule areas

Multi-layer zones have one instance per layer. The first retains the native
UUID when supplied. Instances without a native UUID receive deterministic
editor identities. Clean files retain their exact bytes. A PCB edit writes
per-layer fills and rules with the areas that own them.
Footprint rule areas retain dormant inner-layer membership. Physical views and
checks apply those areas only on active layers in the board stack.
Enabled placement areas retain their sheet, component class or group source.
Layout shows the area and its source on each layer. Edited files keep one
native channel record with its original layer set, UUID and group membership.
Per-layer changes must agree on shared placement geometry and settings.
Use Source for layer membership, differing per-layer changes and placement
assignments. KiCad performs multichannel repeat. [KiCad placement areas](https://docs.kicad.org/10.0/en/pcbnew/pcbnew.html#_multichannel_design_procedure_board)
Native hatch settings, per-layer hatch position and corner smoothing retain
their parameters and saved native contours. A smoothing style can omit its
radius. An explicit unstroked contour declaration is preserved. Native empty
zones retain their metadata and have no drawable or electrical area. Single
contour native rule areas can have circular outlines or arc edges. Layout
draws their exact arcs. Checked copper operations on boards with curved rule
areas require native Source. Imported boards support up to 400,000 saved fill
vertices. Layout displays large fills directly from the stored contours.
Copper recomputation and analysis retain their separate work
bounds. Solder-mask zones display their saved apertures on the mask layers.
Filled `Edge.Cuts` zones display their saved polygons as technical artwork.
Board outlines and electrical analysis use their own geometry. Edit this
artwork in Source and plot it in KiCad.
OpenPE stores the rule area's pour margin in its native `connect_pads`
clearance. KiCad displays the saved contours and uses the rule area's
unexpanded outline when refilling.
Zone names remain metadata. The EMC generator uses the official
KiCad upgrader and exact custom-pad/keepout decomposition; pinned inputs remain
unchanged.

## Project metadata

Native `.kicad_pro` text variables retain application-owned project metadata:

| Variable / private extension | Content |
| --- | --- |
| `OPENPE_PROJECT_NAME` | Project display name, a string of 1–4096 characters. Absent names use the native entry's filename stem. Display-only edits retain filenames and unrelated settings. The desktop file rename option also changes the destination stem. |
| `OPENPE_ASSEMBLY_MASK_COLOR` | Optional `#RRGGBB` text variable for the initial [Assembly solder mask tint](../assembly/scene.md) on both sides. A missing value selects the standard green. The display tint leaves the KiCad stackup and manufacturing output unchanged. |
| `OPENPE_COMPONENT_TAGS` | Version 1 component tag names, colors and schematic member IDs. |
| `OPENPE_COMPONENT_RULES` | Version 1 project component clearance and directed rules owned by primary-schematic component UUIDs. Targets are schematic components or native PCB pads. |
| `OPENPE_PAD_PLACEMENT_RULES` | Version 1 directed pad-to-pad and pad-to-footprint placement rules identified by native PCB UUIDs. |

## Component tags

`OPENPE_COMPONENT_TAGS` stores a JSON string with exactly `version: 1` and
`tags`. Each tag contains exactly `id`, `name`, `color` and `componentIds`.
IDs are nonempty strings of up to 200 characters. Tag IDs are unique, and
each tag lists distinct schematic symbol IDs. Names are unique after Unicode
normalization and lowercasing and contain 1–64 characters. Names and IDs
exclude controls and leading or trailing whitespace. Colors use `#RRGGBB`.
An untagged component has no membership entry.
The limits are 128 tags, 4,096 total memberships
and 512,000 characters for the variable. Absence means no stored tags.

SPICE and Pulsim reserve their names and IDs. **SPICE** (`openpe:spice`) reflects native symbol `exclude_from_sim` and is never serialized in the tag variable. **Pulsim** (`openpe:pulsim`, `#b65acd`) uses the same positive ID list as a custom tag. Without a record its membership is empty. The [system tag labels and highlight colors](../schematic/API.md#component-tags) are independent of stored metadata. Only stored records count against the limits. Reading a project adds no records.
Clearing the last tag removes the variable.
Source validates the structure and retains unavailable IDs. See
[component identity and edits](../schematic/nets.md#component-tags).

## Board minima

Applied DRC minima are native project settings under
`board.design_settings.rules` in `.kicad_pro`. OpenPE reads the saved values,
uses its defaults for absent fields and edits only the changed recognized
threshold keys. The shared minimum drill diameter uses
`min_through_hole_diameter` for both via and pad checks. The ordinary project
transaction carries these edits through Source, recovery, undo, Save and Save as.
See [Design rules](../rules/drc.md) for coverage and precedence.

## Placement rules

`OPENPE_COMPONENT_RULES` stores a JSON string with exactly `version`, `bounds`
and `rules`. Each rule has `componentId`, `targetId` and at least one distance
field. A component target uses its primary-schematic UUID. A pad target uses
its native PCB UUID and `targetKind: 'pad'`. The `bounds` object accepts
`clearanceMm` and defaults to 0 mm when it is absent. With a component target,
Euclidean `minimumMm: null` inherits the project minimum and Euclidean
`maximumMm: null` retains the direction without a number. Absent metadata means
0 mm project clearance and no local rules.

`OPENPE_PAD_PLACEMENT_RULES` stores a JSON string with exactly `version` and
`rules`. Each rule has `padId`, `targetId`, `targetKind` (`pad` or `footprint`)
and at least one distance field. Absent metadata means no pad placement rules.

Both variables use `minimumMm` and `maximumMm` for Euclidean distances, and
`minimumRoutedMm` and `maximumRoutedMm` for shortest routed distances. Each
direction accepts at most one distance field. Numeric limits use 0–1,000 mm.
`null` preserves a qualitative preference for routed bounds and for Euclidean
bounds with a pad endpoint. Each string holds up to 512,000 characters and
1,000 directed rules. Source verifies fields, ranges, inheritance and pair
consistency and retains unavailable identities. Rule edits update the project
settings without rewriting PCB or schematic bytes. Save, Save as, recovery,
history and KiCad carry the native text variables.
[Placement distance types](../rules/drc.md#placement-distance-types)
