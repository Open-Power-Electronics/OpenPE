# Electrical files and schematic hierarchy

[Documentation](../README.md) · [Project files](README.md)

Check what the editor can read, change and preserve before editing a native design. [Project records](records.md) explains how accepted fields are written back.

[Electrical file compatibility](#electrical-file-compatibility) · [Schematic hierarchy](#schematic-hierarchy)

## Electrical file compatibility

The reader checks each file type independently. [Schematic versions](../../lib/circuit.ts) must fall between `20200100` and `20260306` and use supported records. A readable sheet does not guarantee that its board can open. See the [KiCad file format reference](https://dev-docs.kicad.org/en/file-formats/).

PCB admission accepts the stable KiCad 10 board stamp (`20260206`) or another
date stamp with unambiguous KiCad 10 release metadata from `pcbnew`. Both paths
validate the same geometry and nets. The writer uses KiCad 10's stable board
stamp when compiling board edits. Schematic and supporting files have separate
format checks. [KiCad 10 board format version](https://github.com/KiCad/kicad-source-mirror/blob/10.0/pcbnew/pcb_io/kicad_sexpr/pcb_io_kicad_sexpr.h)

Opening a supported board starts clean and retains its original bytes in Source.
Board edits use the native merge. Save and Save as preserve unchanged PCB bytes.
The native reader and writer run without an installed KiCad application.

### Board identity, groups and layers

Board and footprint groups and board text properties remain native metadata.
PCB captions resolve direct board property references for display while retaining
their native expressions. OpenPE edits individual board items. If a member is
listed in several declarations, its last declared group determines locks and
ownership. Save retains the original living declarations. Deletion removes
their group memberships and removes groups that lose their last owned member.
When a PCB edit splits a multi-layer zone, its group receives the per-layer
instances. Group locks apply to members and protect their owning footprint.
Native Source owns group locks.
Groups with missing or unsupported members reject before admission.
Compact `0-0-0-0-…` PCB UUIDs receive deterministic editor identities, including
their group and route-generator member references. Separately named board zones
with a reused UUID receive independent identities when no member reference is
ambiguous. Copied footprint caption IDs receive the same treatment across
distinct footprint scopes. Zone UUIDs reused across board and footprint scopes
receive distinct editor identities when their kind and ownership are unambiguous.
Clean Save retains the original native IDs and spelling.

Boards retain ordered two- to 32-layer even copper stacks and technical
`User.1` through `User.45` artwork, including native layer names and types.
Native board and footprint reference points display on their recorded layer
and carry no copper. Embedded worksheet, font, model and other file records
retain their native bytes.
Layout does not extract those payloads from the board.

### Pads and footprints

Native compound custom pads retain their anchor, clearance mode and geometric
primitives, including line, arc, circle, rectangle and polygon strokes and fills.
A custom pad with an empty `primitives` record retains its anchor as the pad shape.
Embedded footprint format and generator fields retain their native spelling.
Pad layer membership retains `*.SilkS` for both front and back silkscreen.
Native edge-connector pad type, anonymous footprint identity and absent board-only
captions survive edits and Save. A missing board thickness uses KiCad's 1.6 mm default.
Native SMD offset records shift the land without creating a hole. Round drills
retain a second native dimension when supplied and use the first for the diameter.
Rounded rectangular pads use KiCad's 0.25 corner ratio when the ratio is omitted.
Save preserves the omission while the native default still applies.

### Text, images and artwork

PCB text boxes retain their boundary, margins, border, text and font data.
Stored PCB text line spacing scales the baseline advance, including zero spacing.
Explicitly hidden standard footprint captions can use KiCad's default stroke
font without an effects record. Native merge preserves that omission.
Named PCB fonts retain the original face and text. Outline-font caches preserve
their native polygons and coordinate tokens. Each text accepts up to 4,096
polygons with up to 4,096 vertices each and the board allows 200,000 cached
vertices in total. Cache and pose changes use native Source.

Board-level reference images retain their embedded PNG and native placement,
scale, layer, UUID and lock through Source and Save. The reader accepts up to 16
images, each with up to 1,000,000 base64 characters and 4,096 pixels per side.
The board may contain up to 16 million image pixels in total. [Layout](../layout/README.md)
owns their canvas visibility.

Board-level tables retain their native cells, borders and separators. The
reader accepts up to 32 rectangular-grid tables with up to 256 unmerged cells
each. Supported cells keep their native positions, orientation and text.

Board and placed footprint Bézier artwork (`gr_curve` and `fp_curve`) retains
its two endpoints and two control points in native order, along with its stroke,
layer and identity. [Layout](../layout/objects.md#imported-routing) owns the operation bounds.

QR and Data Matrix records support printable ASCII payloads on the outer
copper, silkscreen and Edge.Cuts layers. Layout shows the encoded payload and
its native size, rotation, layer and knockout. The preview encoder can choose a
different symbol matrix for the same payload. KiCad owns exact barcode
fabrication. Edit native images, tables and barcodes through Source.

### Routes, padstacks and variants

Native routed arcs retain their start, midpoint, end, width, copper layer, net,
UUID and lock. Blind, buried and microvia records preserve their layer span.
Via backdrill and tertiary drill records preserve their separate diameters,
entry sides and must-cut copper layers.
Straight and curved tracks retain same-side mask membership and explicit
mask margins, including tracks without a net.
Per-via tenting records retain independent front and back settings. Native
pad/via [teardrop options and generated zones](../layout/zones.md#teardrops)
retain their settings, kind and saved copper. Native length-tuning patterns
retain their bounded parameters and routed member IDs. [Layout](../layout/objects.md#imported-routing)
owns editing, checking and export coverage for these records.
Plated padstacks retain front/inner/back shapes and custom copper-layer shapes
with offsets from the shared drill. Layout uses the recorded shape on each
layer. Circular pads use their native X diameter and retain the stored second
axis in the source. Pad and via layer pruning, end-only via rings and
post-machining retain their native settings. Operations that need unsupported
connectivity or machining require native KiCad.

Board assembly variants and footprint overrides remain native metadata.
Layout displays the base board, and variant-specific assembly export uses
KiCad.

### Simulation fields

Component simulation data retains optional `initialVoltage` and `initialCurrent` strings in the canonical component record, represented natively by `OpenPE.InitialVoltage` and `OpenPE.InitialCurrent`. Unset values remain absent; inspection does not write defaults.

Model selection retains optional canonical `simulation.modelSource` (`basic` or `external`) as native `OpenPE.ModelSource`, independently of the saved external Sim.Library/Sim.Name/Sim.Pins. An absent override follows the current native library binding. Selecting an intrinsic model preserves external settings, and undo/save/recovery retain both. An explicit passive choice uses canonical `simulation.passiveModel` (R, C or L) and native `OpenPE.PassiveModel`. It preserves physical pins, Value, stored simulation fields and the participation flag. Clearing an unassigned two-pin connector removes the explicit passive selection. Declaration catalogs and model bodies are not native fields.

Voltage-source and EMC IPULSE current-source waveform selection stores optional canonical simulation.sourceType (DC, PULSE or SIN) as native OpenPE.SourceType. It applies to the active intrinsic source independently of inactive external Device/Type/Pins and uses the existing Sim.Params/Value storage; native symbol IDs, geometry and connectivity stay unchanged.

## Schematic hierarchy

Native projects admit one root and up to 96 schematic files. Several blocks
can reference the same child file, including its nested sheets. The expanded
tree is limited to 256 instances, 32 levels including the root and 96 MB of
schematic text counted once per occurrence. Relative `Sheetfile` paths must
resolve to a contained schematic in the file set. Unrelated files in a submitted
native set, missing targets, cycles and escaping paths fail admission.
Desktop opening follows references from the root declared
by KiCad 10's `schematic.top_level_sheets` or identified by the project filename.
When deletion detaches a branch and the root has a different filename, Core
records that root in the native setting if it was implicit. Detached sheet
files stay on disk and leave the project's native set only after their last
reachable instance is detached.

OpenPE places new and extracted child files in the project's `sheets/`
directory at every hierarchy depth. Each `Sheetfile` is relative to its parent
drawing. For example, the root refers to `sheets/Stage.kicad_sch` and Stage
refers to its child as `Driver.kicad_sch`. From an existing drawing in
`legacy/`, the same child is `../sheets/Driver.kicad_sch`. Upward references
are accepted only when they match the direct relative path to a file in
the project's `sheets/` directory. Opening, saving and Save as preserve
existing child locations and references.

The native `sheet` record retains its UUID, geometry, pin shapes, properties and
instances. A manually positioned name uses the native `Sheetname` property
coordinates. One block can have up to 256 distinct pins and one drawing can
have up to 1,024 hierarchical labels. [ERC](../rules/README.md) reports missing
or inconsistent interfaces after opening.

Each shared instance has a separate editor identity for its page, symbols
and drawing objects. KiCad's root and sheet block UUID path selects each
symbol's reference and unit. PCB and XML links use the native path and symbol
UUID. The shared file is emitted once, including on Save as. Changes to
geometry and component values affect every instance. Placing a new component
allocates references for the other instances. Use Source to reuse a child
filename, edit shared port definitions and their parent pins together, or
create or extract nested sheets within a shared drawing.

The root remains the primary schematic. Child edits replace the corresponding
native file through the same Core transaction. Creating a sheet writes its
parent block and child file with matching labels in one edit. Existing sheet
names and pin names or types can be edited with matching port records, and new
pin/port pairs use fresh UUIDs. Moving a pin changes its parent `at` record
while retaining the child port, pin UUID and electrical metadata. Deleting a
pin removes its native record and matching child labels together on an
unshared child. Shared child labels remain for other instances. Sheet block
poses and deletion update the parent native file and its referenced file set
through Core. Source supports arbitrary
geometry edits within the admitted native format.
[Layout](../layout/sync.md#project-integrity-and-schematic-synchronization)
owns synchronization and native PCB links across sheets. Private snapshots keep
root footprints under their root components and carry explicit child symbol UUIDs
with the corresponding PCB footprints. Schematic ERC and KiCad XML netlist
export use the accepted sheet tree.

Save retains the complete native tree. Save as updates project-owned instance
names and preserves child filenames and sheet identities. Source, recovery and
history retain the same file set.
[KiCad hierarchical sheet format](https://dev-docs.kicad.org/en/file-formats/sexpr-schematic/#_hierarchical_sheet_section)
