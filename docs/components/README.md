# Component libraries and models

[Documentation](../README.md)

OpenPE bundles official KiCad libraries and pinned footprints for the example projects. Select NextPCB or JLCPCB to search online. The host uses prepared resources without scanning an installed KiCad library or running a conversion CLI. A catalog entry may contain features or models outside the supported editing and simulation scope.

See [project files](../projects/README.md) for native records, [Layout](../layout/README.md) for board synchronization and [Assembly](../assembly/README.md) for 3D editing.

## Choose or edit a component

| Task | Guide |
| --- | --- |
| Prepare local assets | [Resources](#resources-and-preparation) · [Add the official STEP library](#add-the-official-step-library) · [Licenses and checks](maintenance.md) |
| Find a part | [Chooser controls](chooser.md) · [Search and filters](search.md) · [NextPCB](nextpcb.md) · [JLCPCB](jlcpcb.md) |
| Inspect a listing | [Availability, pricing and PDF previews](catalog-data.md) · [Reviewed example datasheets](datasheets.md) |
| Place or configure | [Symbols](#symbols-and-embedded-designs) · [Footprint assignment](#footprint-assignment-and-layout) · [Component Properties](properties.md) · [Model assignment](properties.md#footprint-and-model-assignment) |
| Draw or replace an asset | [Drawing editor](drawing.md) · [Geometry and publication](publishing.md) · [STEP access and previews](models.md) |
| Call from the GUI or Agent | [Library API](API.md) · [Embedded drawing API](drawing-api.md) |

## Resources and preparation

[`resources/kicad-lock.json`](../../resources/kicad-lock.json) pins KiCad 10.0.0 symbol/footprint commits and the
optional model archive. `npm run libraries:download` prepares
`resources/kicad/10.0.0/`, starter symbols/search indexes and parser source
archives. Symbols may be packed `.kicad_sym` or `.kicad_symdir` directories.
Downloads/caches stay outside Git; locks, generators and notices remain tracked.
`npm run package` includes the KiCad symbol and footprint libraries, search index,
and the three starter STEP models. Curated examples retain their own model assets.
Schematic and PCB editing use these local libraries offline.

Source runs use the prepared index and loose native files. The library
worker validates relative names, the canonical resource root and read sizes.
For desktop distribution, `scripts/pack-libraries.mjs` groups sorted symbol
and footprint files into independent Brotli blocks of at most 1 MiB before
compression. It records file ranges and symbol inheritance in
`library-index.jsonl.br`, then verifies every member of `library-blocks.bin`
against the original bytes through the production reader. The package keeps
library notices and provenance alongside these two files. A repeat build
can reuse compressed blocks only after decoding and comparing their entire
contents with the current native inputs. It rebuilds the index on every run.

Packaged Electron selects `server/library/pack.mjs` in the library worker.
Catalog paths are lookup keys only. The worker decompresses and parses
each search catalog on first use and defers the native file index until a
request needs it. The index keeps complete ID and path pairs in library
order. A lookup parses only the runs for that kind and library. A snapshot
visits all runs in their original order. These three tables are separate
from the source blocks.
The reader opens the two fixed resource files and verifies each requested
block's size and SHA-256 before decoding it.
Symbol lookups follow definition names across files, including inherited
symbols in other blocks. Up to eight recent block reads are shared in memory.
A failed read is evicted and reported. The worker never extracts files,
downloads replacements or switches to loose sources.

Default preparation includes these STEP models:

- `Resistor_SMD:R_0805_2012Metric`
- `Capacitor_SMD:C_0805_2012Metric`
- `Package_TO_SOT_SMD:SOT-23`

`npm run libraries:download-models` prepares the optional hash-pinned collection
of 7,236 STEP files for a development checkout. Originals and notices live in
`resources/kicad/10.0.0/models/`; the archive stays under
`resources/third-party-source/`. Differing existing files are preserved as
conflicts.
`node scripts/download-kicad-models.mjs --verify` checks existing resources
offline; the complete collection is separate from default preparation.

### Add the official STEP library

Download the pinned KiCad 10.0.0 source archive from the
[official KiCad 3D model repository](https://gitlab.com/kicad/libraries/kicad-packages3D/-/tree/10.0.0).
Extract it, then copy the `*.3dshapes` folders and `LICENSE.md` from the extracted
repository directory into your OpenPE library model directory. Keep the folder
names and relative paths. For example, the resulting path ends in
`library-models/10.0.0/Package_SO.3dshapes/SOIC-8_3.9x4.9mm_P1.27mm.step`.

| Host | Library model directory |
| --- | --- |
| Windows | `%APPDATA%/OpenPE/library-models/10.0.0/` |
| macOS | `~/Library/Application Support/OpenPE/library-models/10.0.0/` |
| Linux | `$XDG_CONFIG_HOME/OpenPE/library-models/10.0.0/` (defaults to `~/.config/OpenPE/library-models/10.0.0/`) |

If you set `OPENPE_DATA_DIR`, use `library-models/10.0.0/` inside that directory.
Reopen the component preview to use the local STEP files offline.

## Symbols and embedded designs

`scripts/build-starter-symbols.mjs` generates
`lib/kicad/starter-symbols.json` from official geometry. Empty sheets embed
symbols when placed; loaded designs retain embedded variants, fields and pin
mappings. The worker resolves inheritance and validates supported geometry
before placement. Multi-unit instances have distinct UUIDs with shared
reference/value/fields; import/round trips check references and units.

New `Connector`/`Connector_*` symbols default to simulation-excluded; other
placements honour upstream defaults. The schematic chooser places components.
The #SPICE tag in Properties → Setup or `part.participation` edits
`simulation.excluded`, exported as `exclude_from_sim`, independently of model
support, Pulsim membership and plugin state.

A nonblank assigned Footprint determines physical styling and PCB participation
through `lib/schematic/symbol-role.ts`. Instance assignment overrides library defaults;
unplaced previews use defaults. Ground/power remain markers. Namespace and
simulation fields never determine physical role.

## Footprint assignment and Layout

The component's Footprint field and linked package share one Core transaction.
`PCBProjectSync` prepares library details/networks; Core validates acceptance.
Reassignment replaces geometry while retaining matching identity/placement;
clearing assignment removes its package and retains copper. Manual Layout
placement updates the schematic assignment.

Loaded boards remain authoritative until relevant primary-sheet inputs change.
Opening and saving do not refetch or normalize packages.
Source aliases survive until explicit reassignment. Ordinary Value, simulation
and custom captions retain native nets, fills and packages while refreshing
linked captions; power-symbol Values remain electrical. Participation-only
changes retain PCB bytes. Async preparation cannot replace pending Source,
newer revisions or a closing project. Accepted synchronization joins its
originating undo edit; clean materialization retains its baseline. Footprint and
Model browse buttons open an assigned online footprint by exact identity and
prefer the project's downloaded footprint and STEP files. Search remains
available to browse other packages. Detailed
connectivity/copper handling belongs in [Layout](../layout/sync.md#project-integrity-and-schematic-synchronization).
