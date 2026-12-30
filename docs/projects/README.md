# Project files and Source

[Documentation](../README.md)

OpenPE works with the original files in a project folder. Schematic, Layout, Assembly and Source share one design and undo history. Choose **Save as** for a separate working copy. When moving between applications, [save and close the project](save.md#editing-in-one-application-at-a-time) before opening it elsewhere.

## Work with a project

| Task | Guide |
| --- | --- |
| Open a design | [Home, Recent and recovery](home.md) · [File types](#project-files) · [Altium import](#altium-designer-import) |
| Understand the original files | [Electrical compatibility and hierarchy](electrical.md) · [FreeCAD assembly](assembly.md) · [Record ownership and preservation](records.md) |
| Edit and save | [Source and ordinary files](source.md) · [Save, Save as and access limits](save.md) · [Version history](version-history.md) |
| Deliver derived files | [Design exchange](export.md#design-exchange) · [Manufacturing export](export.md#manufacturing-export) |
| Integrate and verify | [Project and Workbench API](API.md) · [Desktop grants and file operations](desktop.md) · [Verification](#verification) |

## Project files

On desktop, **Open project** accepts a single project or board, or opens the [Altium Designer import](#altium-designer-import) workflow. The other files below travel with the project or appear in Source.

| Files | How OpenPE uses them | What Save changes |
| --- | --- | --- |
| KiCad project (`.kicad_pro`) | Loads project settings, the [sheet hierarchy](electrical.md#schematic-hierarchy), the primary board when present and supported companion files. | Writes the accepted design to the opened project. |
| Sheets (`.kicad_sch`) and board (`.kicad_pcb`) | Edit drawings in Schematic and Layout or their text in Source. Opening a board uses a matching project when present. | Preserves unchanged files byte for byte. A standalone board prompts for a project destination on first Save. |
| FreeCAD assembly (`.FCStd`) | Loads the [matching document](assembly.md) beside the project when there is a PCB. Edit supported solids in Assembly. Source is read-only for this document. | Saves the companion alongside the electrical files. |
| Rules, symbols, footprints and library tables | Keeps project definitions, assignments and references with the design. | [Save as](save.md#saving-a-native-project) updates project-bound names and table URIs. |
| Linked STEP models and SPICE libraries | Uses [component models](../components/models.md) and [verified simulation libraries](../plugins/spice-simulation.md#portable-models-and-bundled-solver) through their project references. | Carries required portable assets to the destination. |
| Altium Designer (`.PrjPcb`, `.SchDoc`, `.PcbDoc`) | Converts supported content into a new KiCad project after review. | Writes only to the new project. The Altium originals stay unchanged. |
| Other text, PDFs and binary files | [Source](source.md#source-transactions) can edit fully loaded ordinary text and preview eligible PDFs. Binary and truncated views are read-only. | Saves ordinary text drafts separately. Unrelated files stay in place. |

Project settings use JSON. Schematics and boards use S-expressions. Source edits the actual text. Applying a change validates the complete design. Private snapshots serve IPC, recovery, fixtures and history. [Design exchange](export.md#design-exchange) and [manufacturing export](export.md#manufacturing-export) produce separate files.

For Assembly projects from versions earlier than 0.3.0, read the [upgrade guidance](assembly.md#upgrading-older-assembly-projects).

## Altium Designer import

On desktop, use **File → Import Altium Designer…** or **Open project** to select a `.PrjPcb`, individual `.SchDoc` or `.PcbDoc` files,
or a selection of sheets and one board. A project reads only contained design
documents listed under `[DocumentN]`. Choose the files directly for designs
with external references or several boards. The importer accepts up to 31
sheets and one board, 64 MB each and 96 MB combined, with a 2 MB project descriptor.
The native validation and size limits still apply.

Review the counts and warnings, choose **Choose folder…**, then select the parent
directory. **Import here** creates `<name>-OpenPE` and opens a native project.
Repeated imports append a number. Save edits the copy. Importing a revised Altium Designer
design creates another independent project with no merge or write-back.

The local worker reads supported [Altium binary records](https://dev-docs.kicad.org/en/import-formats/altium/)
and pipe-delimited ASCII. It converts placed symbols, pins, wires, junctions,
labels, board contours, footprints, pads, tracks, vias and copper regions.
Multiple flat sheets share a generated parent. Power ports and sheet ports become
global labels. Footprints match symbols by reference. Hierarchical sheet blocks,
buses and ambiguous duplicate references reject import. Check port positions,
temporary references, field text, pin types and connectivity against the original.

Each import includes a local `Altium/` folder containing the selected design
files and project descriptor, plus `import-report.json`. The report records
source sizes and hashes, native count checks, rule fields applied, original
rule and class records, layer order, plane boundary strokes, No ERC decisions
and unresolved model names. Keep this folder with the original import. It is
outside the editable native bundle, so Save as does not duplicate the archive.

- Active, all-check No ERC markers on isolated pins become no-connects.
  Other active directives are annotated for review. No global ERC check is disabled.
- Copper layers use physical stack order. Supported manual mask and paste
  apertures and drill offsets follow the pad. Mechanical cutouts stay on the
  corresponding user layer as outlines. Board cutouts use Edge.Cuts.
- Solid regions and cached polygon contours retain their vertices and hole
  paths. The worker requests a native fill only for assigned zones without
  contours, then reads the result back. Review generated copper, especially
  negative planes, against the source. An unsuccessful fill leaves a warning
  and the original boundary. Solid copper imported as a zone can change on refill.
- The converter maps applicable board minima, placement gap, default net-class
  dimensions, mask margins and plane or polygon thermal settings. The mapping
  list is per field. Rules with no native equivalent stay in the report.
  Review unmapped fields, local overrides and defaults before using the copy.
- Embedded STEP packages use hash-named files under `models/`. Matching
  bodies share exact bytes and have individual poses. Simple prismatic AD
  bodies use generated STEP solids. External model paths grant no access.
  The worker accepts up to 32 MiB per STEP file and 256 MiB of expanded
  model data per import. Check orientation and model fit in Assembly.
- Non-uniform binary pad stacks, unsupported pad shapes and slots at angles
  other than multiples of 90° reject import. Some graphics, 3D bodies, simulation assets
  and rule expressions cannot be represented exactly. Compare connectivity,
  run ERC and DRC, and review the report before manufacturing.

## Verification

Workbench tests read selected text through **File → Copy file contents** and complete file sets
through the public file list. Parse settings as JSON and designs as native
S-expressions. Helpers retain encoding/selection and edit existing files only.

| Check | Scope |
| --- | --- |
| `tests/native/project-files.test.ts`, `tests/native/save.test.ts`, `tests/native/save-participation.test.ts` | File-set bounds, writes, exact backing and simulation flags |
| `tests/kicad/pcb-version.test.ts`, `tests/kicad/pcb-metadata.test.ts` | KiCad 10 admission, group membership and locks across edits |
| `tests/kicad/pcb-native-custom-pad.test.ts`, `tests/kicad/pcb-native-text.test.ts` | Native custom pad primitives, absent captions, outline-font caches and edit barriers |
| `tests/kicad/pcb-arc.test.ts`, `tests/kicad/pcb-teardrops.test.ts` | Native copper round trips, tuning-pattern membership, analytical Gerber arcs and edit barriers |
| `tests/kicad/manufacturing-export.test.ts`, `tests/native/export.test.ts` | Gerber/drill/CSV/ZIP geometry and syntax, standalone archive parity, output bounds, format pickers and source protection |
| `tests/pcb/dxf.test.ts`, `tests/schematic/netlist-export.test.ts` | DXF outline entities and closure, XML metadata and connectivity |
| `tests/examples/native-libraries.test.ts` | Home custom-library Source, project naming, Save as references and edited package preservation |
| `tests/project/directory.test.ts`, `node scripts/ui/project/directory.mjs` | Grant-bound directory observations, read limits, stale/linked files, empty folders, read-only previews and native draft retention |
| `node scripts/ui/project/native-source.mjs` | Isolated native file selection, per-file history, Apply/validation/undo |
| `node scripts/e2e/project.mjs`, `node scripts/e2e/workspace.mjs` | Desktop native writes, recovery and independent projects |
| `node scripts/e2e/history.mjs` | Desktop version restore |

Desktop checks require explicit authorization and isolated profiles; see
[AGENTS.md](../../AGENTS.md). Documentation changes need static checks only.
