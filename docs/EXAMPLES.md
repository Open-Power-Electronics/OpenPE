# OpenPE examples

In the desktop app, add a native KiCad project directory under `examples/`, then return to Home or focus the window. Discovery exposes `.kicad_pro` entries
first, then standalone schematics if there is no project file, then standalone
boards if there is no schematic. Each opens through the same native reader as
File Open, using the native hierarchy and primary-board admission rules.
The [home manifest](../resources/example-catalog/home-manifest.json) supplies
display metadata, stable identities and ordering for all sixteen projects.
Browser development uses the same catalog.
On desktop, **Local projects** holds other discovered designs. [Recent](../DESIGN.md#home-projects-and-recovery)
shows native history and saved pins independently. New profiles start without pins.

Discovery inspects directory entries without reading project contents or
creating grants or Git history. It skips links and private/generated
directories and permits up to 1,024 entries per directory, 128 immediate
project directories and 256 projects. An oversized listing fails. The host resolves opaque `local-<SHA-256>`
identities through discovery again on open and recovery.

## Catalog

**Home → Examples** starts with six projects. Select **Load more** to append
the nine controller examples in the same grid. Select it again to reveal
DC Electronic Load. The **File** menu keeps both submenus shown below.

| File submenu       | File stem                 | Circuit             | Controller package |
| -------------- | ------------------------- | ------------------- | ------------------ |
| Examples | `emc-flyback` | [EMC Flyback](EMC-FLYBACK.md) | SOIC-8 |
| Examples | `pfc-boost-stm32` | [Boost PFC](PFC-BOOST-STM32.md) | Two 1×20 sockets |
| Examples | `usb-c-buck-boost` | [USB-C Buck-Boost](POWER-EXAMPLES.md#usb-c-buck-boost) | HTSSOP-28 |
| Examples | `bldc-inverter` | [BLDC Inverter](POWER-EXAMPLES.md#bldc-inverter) | LQFP-32 |
| Examples | `battery-balancer` | [Battery Balancer](POWER-EXAMPLES.md#battery-balancer) | HTQFP-64 |
| Examples | `llc-converter` | [LLC Converter](POWER-EXAMPLES.md#llc-converter) | SOIC-8 |
| Reference circuits | `lm2596-to220-5-buck`     | LM2596 Buck         | TO-220-5           |
| Reference circuits | `tps61046-bga6-boost`     | TPS61046 Boost      | BGA-6              |
| Reference circuits | `lm2735-msop8-sepic`      | LM2735 SEPIC        | MSOP-8             |
| Reference circuits | `lm25017-wson8-flybuck`   | LM25017 Fly-Buck    | WSON-8             |
| Reference circuits | `lm5001-soic8-boost`      | LM5001 Boost        | SOIC-8             |
| Reference circuits | `lm27761-wson8-pump`      | LM27761 Charge Pump | WSON-8             |
| Reference circuits | `lmr12010-sot236-buck`    | LMR12010 Buck       | SOT-23-6           |
| Reference circuits | `lmr70503-bga8-buckboost` | LMR70503 Buck-Boost | BGA-8              |
| Reference circuits | `lm2598-to220-7-buck`     | LM2598 Buck         | TO-220-7           |
| Reference circuits | `dc-electronic-load` | [DC Electronic Load](POWER-EXAMPLES.md#dc-electronic-load) | DIP-8 |

The manifest's `bench` field marks fifteen SPICE projects. All six featured examples
include their complete [transient experiments](SIMULATION.md#power-hardware-transients).
The nine controller references have separate model preparation requirements.
DC Electronic Load remains a Reference circuit with a native project, tags and
enclosure. Its folder and each of the six featured folders carry their own
`LICENSE.txt`, `NOTICE.txt` and applicable library credits. Keep them with the hardware and its editable sources.

See [Datasheets](DATASHEETS.md) for the reviewed controller records and optional
local PDFs. [EMC Flyback](EMC-FLYBACK.md) owns that example's native conversion,
testbench and enclosure verification.

### Thumbnail and project data

The reviewed [native files](../examples/) are the sole design input for all
sixteen projects. [File pins](../resources/example-catalog/native-files.json)
list the native and supporting files separately. Format generation and
`npm run check:architecture` verify every entry before writing Home data.
A changed, missing or linked file fails the build. Unlisted files, including
personal projects in the same root, are never build inputs. Only the library
credit file `KICAD-LIBRARIES.txt` admits both LF and CRLF.

`scripts/build-home-previews.mjs` generates two ignored outputs. It verifies
the length, checksum and SHA-256 digest of cached gzip streams before reuse.
Unchanged files keep their timestamps.

- `lib/home-preview-sheets.json` contains only drawing elements and text.
  The generator draws each root sheet with the same component as Recent.
  Reuse requires matching hashes for the root, drawing code and dependencies,
  plus the reviewed `thumbnailSha256`. A miss redraws the affected card.
  Active cards load after first paint in idle time, with local symbol IDs
  and current theme colours. Leaving Home or folding cancels pending updates.
- `lib/home-project-data/` maps catalog IDs to literal browser imports.
  Opening a project loads one pack of original file bytes, relative names,
  lengths, entry point and conversion provenance. A change to native bytes
  invalidates that project's pack. The browser bounds the expanded size,
  verifies its digest and decodes UTF-8 and FreeCAD archives.
  It assigns fresh linked identifiers and uses the native project reader
  to build an editable copy. The first editor mount reuses the validated
  private native files and their parse. No parsed project is stored in either output.

Desktop opens the [original files](#original-project-directories-and-portable-assets).
For Local projects the host resolves the listed ID when the card
becomes visible and reads the native root sheet for the thumbnail.

## Reference circuit conversion

The [reference manifest](../resources/example-catalog/manifest.json) pins the
nine curated projects' source identities and SHA-256 hashes. The original
`input.kicad_sch` and `expert.kicad_pcb` files live under
`resources/example-catalog/sources/<stem>/`. The converter retains each
reviewed `.kicad_pro` including the LM2596 board, sheet and library settings.
The [conversion audit](../resources/example-catalog/conversion-audit.json)
and [EMC record](../resources/example-catalog/emc-flyback-provenance.json)
carry provenance that cannot be reconstructed from the native files.
Model bindings, tags and Assembly objects come from the files themselves.

Tests read the native projects directly. The independent
[baseline](../tests/fixtures/home-baseline.json) checks file counts, names,
contents, model paths and provenance. FreeCAD contents use the validated
`Document.xml` for this comparison. The file pins also check the entire
archive. XML netlist digests for all sixteen projects and SPICE deck and
default-setting digests for the fifteen benches come from the earlier
packaged compilers. No generator updates the baseline. The fidelity suite
also compares against pinned upstream geometry.

The reference projects ship their curated controller definitions in a local
`Reference` symbol library matching the embedded definitions. Conversion uses
official `PWR_FLAG` symbols to declare the input supply and return, including
the separate LM25017 secondary return. The nine reference schematics and EMC
Flyback align the flags with the virtual sources and loads within the width of
the circuit below. Each flag connects to its rail through a matching net label
at the flag pin. Conversion corrects controller pin types and
keeps the two LM2735 NC pin tips clear of the EN wire. Physical pin numbers,
simulation mappings, package placement, pads, nets, tracks, vias and zone
ownership are retained.
Of the 28 copper-zone outlines, the 20 touching the board edge are clipped to a
rectangle inset 0.5 mm from the board boundary, following the existing saved-copper
margins. Internal split-rail lines and the eight local-zone outlines stay fixed;
holes, wiring, package models and pinned source hashes remain unchanged. Eight
reference boards retain their exact source filled polygons. TPS61046's three
enabled zones use KiCad 10.0.1 during example generation with a 0.25 mm minimum
clearance. Generation transfers the native fill records by zone UUID and keeps
source pads, tracks, vias, nets, placement and the inset boundaries. KiCad removes
the disconnected VIN copper. The native board retains the resulting fills.
KiCad writes no fill record for the empty VIN zone. OpenPE reports
that zone as missing saved copper and Layout Thermal requires a completed fill
before Run.

The build-only PCB adapter represents rectangles as exact polygons, splits
multi-layer zones per layer and preserves their filled polygons. Reference
curation clips only copper-zone outer boundaries to the board inset; the
independent KiCad check derives this expected boundary change and compares all
other copper geometry, zone holes and settings exactly. TPS61046's declared fill
and minimum-clearance changes are checked against an independent KiCad 10.0.1
refill by zone UUID, layer, contour coordinates and island flags.
`tests/reference-drc.test.ts` checks the saved copper with the zone clearance
source enabled. The adapter omits
printing settings and ancillary records such as sheet names, source paths, tags
and pin descriptions from converted boards. The pinned originals retain them.
Package model references remain structured footprint data. Unsupported
electrical/geometry features fail conversion. The runtime native adapter validates a bounded PCB subset. Refill and check zones in KiCad before manufacturing.

## Editing and Agent access

The nine controller references ship without preassigned tags. EMC Flyback ships
[three power loops and one gate charge tag](EMC-FLYBACK.md#loop-tags).
[Boost PFC](PFC-BOOST-STM32.md#design-review) and each of the
[five additional boards](POWER-EXAMPLES.md) ship three editable circuit groups.
The converters omit **Default**. Opening an example preserves its saved
memberships and deletions. [Core](CORE.md#component-tags) assigns new components
and copies in the same way as in other projects.

Examples use ordinary [Core](CORE.md) validation, Source/revision gates
and undo. Human/Agent commands have the same model and geometry boundaries;
presentation, conversations and simulation results stay outside native designs.

## Original project directories and portable assets

The sixteen bundled projects live at `examples/<stem>/<stem>.kicad_pro`.
Each has a matching KiCad 10 root schematic and board. EMC Flyback,
Boost PFC and BLDC Inverter use native frames on a single drawing. USB-C
Buck-Boost and LLC Converter separate their six hardware stages into child
sheets. Battery Balancer has five hardware children and a **Testbench** child
for the 16-cell stack. Its mounting holes are on the overview. Open a sheet
from the tree to edit the circuit. Frame outlines have no electrical role.

During preparation, [the wiring plans](../scripts/example-wire-layouts.json)
set shorter rows and columns for individual circuits in 1.27 mm grid steps.
The [generator](../scripts/example-routing.ts) moves bends and junctions with
the corresponding tracks and keeps each symbol and its fields together.
The four-switch bridge shares a centre line through L2. Each balancer
connector feeds its own adjacent fuse bank, with matching cell ports across
the three banks. The six featured schematics use the EMC Flyback style
with thin dashed outlines and short headings inside each section. The
drawings keep pin assignments, assembly options and safety notes. Guides
and study instructions live in the project files alongside the drawings.

DC Electronic Load and each featured example have a sibling editable `.FCStd`
enclosure. Compare the [six housing designs](POWER-EXAMPLES.md#enclosures)
in Assembly. Their covers are clear and unprinted. DC Electronic
Load retains its [panel labels](LAYOUT.md#panel-labels). The converters use
`scripts/example-native-files.ts` for native publication.

Discovery ignores Finder metadata named exactly `.DS_Store`.
`scripts/pack-examples.mjs` stages reviewed bytes under `examples-native/`.
It preserves filenames, guides, licenses and ten project-local SPICE
libraries. It generates only the referenced portable STEP sidecars from
verified assets in the package directory. The complete sorted list of
relative names and SHA-256 hashes must match each project's reviewed
installation digest. No filesystem glob selects files for shipping.

Source shows the actual project directory, including empty folders,
editable ordinary text and existing PDFs. Personal files, solver results,
vendor PDFs, TI libraries, backups, user settings and
[KiCad lock markers](FORMAT.md#editing-in-one-application-at-a-time) stay local.

Opening and clean recovery read current disk bytes. Save writes to that
destination and Save as creates a separate personal project. The [opening
contract](VERSION-HISTORY.md#per-project-opening-and-concurrency) covers
on-demand validation, concurrency and private Git history.

The nine controller references show simulation sources and loads beside their
connectors. The six featured projects group those components in a dashed
testbench on the first sheet or, for the balancer, on **Testbench**.
They connect through named nets and have no PCB footprint. Their native values
and source parameters drive the transient experiment.
Unassigned components render as Virtual; physical/virtual classification is
independent of model support and SPICE membership.

TI simulation models live in ignored `models/` sidecars. Their sources are pinned in
[reference-models-lock.json](../resources/reference-models-lock.json) and, for
LM2596, [lib/reference-models.ts](../lib/reference-models.ts). Desktop packages
include the reference designs with their model bindings and omit TI libraries
and vendor PDFs. Use the [SPICE model chooser](SIMULATION.md#portable-models-and-bundled-solver)
to obtain TI libraries and [datasheet queries](DATASHEETS.md#submission-and-on-demand-context)
for the reviewed PDF pages. The six hardware profiles use tracked project-local libraries.
Preparation verifies them against the [EMC lock](../resources/emc-flyback-models-lock.json)
and [other five model records](../resources/power-models-lock.json).
[Simulation](SIMULATION.md#portable-models-and-bundled-solver) defines model
references and resolution.

Keep the KiCad files, library tables and required `models/`,
`footprints/` and `symbols/` assets together when moving a project. Custom
libraries use `footprints/<stem>.pretty/` and `symbols/<stem>.kicad_sym`.
Project rules use `<stem>.kicad_dru`. Save as renames these project-bound paths
and updates library-table URIs while retaining `fp-lib-table`, `sym-lib-table`
and internal library IDs. [Libraries](LIBRARIES.md#step-access-and-previews)
owns pinned package/STEP delivery.

## Regeneration and resource preparation

Regular builds verify all designs and leave project directories untouched.
The following maintainer commands intentionally rewrite standard projects.
Run them only in a clean checkout after preparing the pinned assets.

```sh
npm run examples
npm run simulation:build-power
```

This rebuilds the native projects, `lib/reference-simulation.json`, conversion
audits, notices, power profiles and service formats. Review intentional changes
against their upstream inputs before updating affected file pins, installation
digests and independent test expectations. Builds never approve new hashes.
Set `KICAD_CLI` to KiCad 10.0.1 for the refills, upgrades and checks. Use
`npm run examples:emc-flyback` to regenerate only EMC Flyback. The independent
`npm run examples:pfc-boost-stm32` conversion uses the prepared KiCad 10
symbol and footprint libraries for native parity checks.
[The power converter scripts](POWER-EXAMPLES.md#regeneration) regenerate the
other five projects with `npm run examples:power`. Change the generator or
source definitions to change the output.

Prepare solver resources and original simulation sidecars separately.
These commands may download pinned resources.

```sh
npm run simulation:prepare
npm run simulation:download-examples
```

`npm run examples:prepare` generates the two OpenPE analytical STEP bodies
for EMC Flyback L2 and T1, verifies the [mounting assembly](EMC-FLYBACK.md#enclosure-cad),
downloads the WE-CMB manufacturer model and shared
simulation libraries, generates service formats, prepares simulation and
portable model sidecars, and verifies the original native file sets, pinned
footprint/STEP assets and notices.
`scripts/prepare-emc-analytical-models.ts` reads `analyticalModels` and `mountingModel`
in [the EMC manifest](../resources/example-catalog/footprints/emc-flyback/manifest.json).
L2 (`L_8040_Shielded.step`) is an 8.0 × 8.0 × 4.0 mm shielded body with two
terminals on the existing pads. T1 (`T_EFD25_SMD.step`) is the Würth 750311591
datasheet envelope, revision IKK 007.001 (32.31 × 27.03 × 13.69 mm), with twelve
terminals on the existing pads. Both use the bundled Gmsh/OpenCASCADE analytical
STEP path. A missing file is generated and must match the pinned SHA-256 and
size. An existing different file is preserved and preparation fails. No
third-party license applies to these two files. The published placement is Z-up,
with model +Y opposite footprint +Y.

All five mounting footprints use the same [M3 assembly](../resources/example-catalog/footprints/emc-flyback/MOUNTING-HARDWARE.md).
The repository includes its pinned STEP file because native OpenCASCADE
exports can differ between hosts. Preparation checks its size, SHA-256 and
vertical placement on every platform. If the file is missing, generation
must reproduce the exact pin. Restore the tracked file if the local writer
produces different bytes.

`scripts/download-manufacturer-models.mjs` fetches only Würth WE-CMB, the
pinned rigid alignment of the official KiCad-library source produced by
`scripts/prepare-emc-cmb-model.mjs`. That download allows only the recorded
`approvedHosts`, rejects any other redirect, and must match the pinned SHA-256
and size. An existing different file is preserved and preparation fails.
[MODEL-SOURCES](../resources/example-catalog/footprints/emc-flyback/MODEL-SOURCES.md)
records the substitution and the WE-CMB terms. The Würth KiCad-library terms
allow sharing the marked WE-CMB derivative with attribution. End users do not
download manufacturer models. The EMC generator places the model manifest,
mounting notes, model sources note and Würth terms beside the native design.
This keeps the license and file hashes available when its folder is copied.
The [prepared display meshes](LIBRARIES.md#assembly-lifetime-and-caches) are
losslessly encoded OCCT tessellations for viewing only. Component STEP sources,
placements and notices remain authoritative.
Project copies, including `examples/emc-flyback/models/D_SMA.step`, are
written from those pinned bytes and are not downloaded again.
`scripts/download-example-models.ts` writes shared Home libraries such as
`resources/example-catalog/simulation/models/lm2596-5-<sha256>.lib` from the
official TI and KiCad URLs already pinned for those models. Both build and
development startup run this step before the renderer starts. Runtime opening
reads those original files without generating, downloading or copying Home
content. Missing or corrupt required assets need preparation or installation
repair. Packaging follows the resource rules in
[Original project directories and portable assets](#original-project-directories-and-portable-assets).

Model preparation verifies the native bindings against the compiled deck.
Development and `npm run examples:prepare` prepare missing portable sidecars
in the checkout. Use `npm run simulation:download-examples` for just the
reference simulation sidecars. Keep downloaded vendor models out of Git.

## Catalog parts and project guides

Each featured project includes a reference-level `SOURCING.csv`, selection
notes in `SOURCING.md` and a runnable experiment in `SPICE.md`. These accompany
the upstream hardware notices, `LICENSE-OpenPE.txt` and `JLCEDA-NOTICE.txt`.
The [shared selection table](../resources/example-catalog/power-sourcing.json)
is keyed by native project stem and order code. The generators apply the
same identity to the schematic and the linked layout. Each table entry
records an identity seen through the OpenPE JLCPCB catalog, or through the
LCSC price service for the ETD39 core. Library attribution is
**嘉立创EDA/EasyEDA官方库（JLCEDA/EasyEDA Official Library）** · [JLCEDA](https://lceda.cn/) · [EasyEDA](https://easyeda.com/).

Run `npm run examples:check-sourcing` offline to check the assignment table.
The separate `-- --online` option rechecks the 292 selected identities
through the same providers using only public order codes or the core MPN.
The 796 positions include valued DNP options and off-board accessories.
The profiles identify custom magnetics, unvalued DNP sites, external fixtures
and mechanical or copper features separately. A catalog match does not
establish present stock, electrical suitability or manufacturing readiness.
See [Power hardware](POWER-EXAMPLES.md) for the board-specific limits.
The [LLC transformer files](POWER-EXAMPLES.md#llc-converter) and project guides
are ordinary project files. Use the original folder for those documents.
A native Save as carries design files and their linked models. It does not
duplicate the separate fabrication or sourcing documents.

## Verification and simulation scope

`npm test -- tests/native-example-portability.test.ts tests/example-native-libraries.test.ts`
opens the originals, saves copies under new names and reopens them. It checks
project-local models, custom libraries, Source, CAD, and schematic and analysis
inputs.

Use the focused checks below with the
[engineering verification requirements](../AGENTS.md#verification-and-delivery).

| Command                                                            | Scope                                                                                                |
| ------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------- |
| `node scripts/check-example-text-ui.mjs` | Inspect field and stroke intersections on all 34 sheets plus port, outline and note collisions on the 24 featured sheets |
| `node scripts/check-reference-ui.mjs`                              | All nine controller reference schematic/Layout views in an isolated headless renderer with mocked services      |
| `npm run examples:check-models -- --render`                        | Offline STEP parsing and rendering of the Home Assembly views                                        |
| `npm run examples:check-models -- --render --studio`               | Verify Home views at the configured sample count, WebGPU presentation and unchanged native data     |
| `python scripts/check-reference-kicad.py --cli /path/to/kicad-cli` | Actual KiCad 10 connectivity, native geometry and SVG checks; run under KiCad's Python with `pcbnew` |

[SPICE verification](SIMULATION.md#verification-commands) covers the offline Home
sweep. [EMC Flyback](EMC-FLYBACK.md#electrical-comparison) covers the electrical
and thermal checks against that project's native bench. The pinned
[verification.json](../resources/example-catalog/verification.json) records
structural and connectivity checks for the generated files under KiCad 10.0.1.

Example generation requires a complete OpenPE ERC report with zero issues
for all sixteen projects. Native portability tests exercise
Save as and reopen the renamed copies across the catalog. To check the
same designs with KiCad 10, run `kicad-cli sch erc --exit-code-violations` on
each root `.kicad_sch` in its original project directory with the standard KiCad
symbol libraries configured.

[Simulation](SIMULATION.md#home-profiles-and-verification-scope) owns
profile timing, acceptance criteria, controller derivatives and electrical
assumptions. Recorded runs apply to their matching inputs, models and solver.
Use the explicit [ERC/DRC reports](DESIGN-RULES.md) for supported rules.

## Provenance and fixture boundary

The nine controller references retain source author `fleaxiao`, commit
`3e94f7eb08821dcaf3309ac433f530cb56418030`, original file paths and SHA-256 hashes.
The nine controller reference designs are available under [Apache-2.0](../LICENSE).
Embedded KiCad data retains its upstream terms. See
[the reference-circuit notice](../public/licenses/reference/NOTICE.txt),
[footprints/LICENSE.md](../resources/example-catalog/footprints/LICENSE.md) and About OpenPE > Third-party
licenses. Preserve original model notices and all pinned source bytes/hashes.

The [regression fixture index](../tests/fixtures/README.md) records which test
inputs are derived from Home projects and which are synthetic.
