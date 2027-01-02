# Maintaining example projects

Use the [catalog](README.md#catalog) to open and study a project. This guide covers how Home discovers projects, how builds package them and how maintainers reproduce and check the files.

[Catalog](#catalog-identity-and-discovery) · [Home data](#thumbnail-and-project-data) · [Project files](#original-project-directories-and-portable-assets) · [Regeneration](#regeneration-and-resource-preparation) · [Models](#model-preparation) · [Attribution](#parts-and-attribution) · [Checks](#verification-and-simulation-scope)

## Catalog identity and discovery

The [Home manifest](../../resources/example-catalog/home-manifest.json) defines the display title, stable ID, directory, file stem and order. The `examples` and `references` lists match the File submenus. The separate `bench` flag selects projects with SPICE profiles. All eighteen projects have a profile.

Name each featured project for its application or topology. Start the Home description with the controller model. Use the lowercase title with spaces replaced by hyphens for both the directory and file stem. For example, **Boost PFC** opens `examples/boost-pfc/boost-pfc.kicad_pro`. Keep the catalog ID stable across renames. The PFC and standalone converter generators use that ID for source inventories, licence directories and generated UUIDs. Use the published stem for model locks, sourcing and simulation profiles.

Write one guide per Home project at `docs/examples/<file-stem>.md`. Use the manifest title for its heading and [catalog](README.md#catalog) link. Use the manifest's directory and file stem to link to the [original files](../../examples/). For example, the ID `emc-flyback-demo` identifies [EMC Flyback](emc-flyback.md), whose file stem is `emc-flyback`.

Put shared workflows in the catalog, cross-project measurements in [SPICE testbenches](TESTBENCHES.md) and project-specific evidence in the individual guide. Keep the installation inputs, including testbench notes, parts lists and attribution, with the original project. The project converters write the design files separately from these guides.

Desktop discovery checks files in the example root and project folders directly
under that root or its reserved `references/` folder. It stops at each project
folder and inspects directory entries without reading project contents or
creating grants or Git history. It skips links, private/generated directories
and Finder metadata named exactly `.DS_Store`. Both groups share the limits
of 128 project directories and 256 projects. Each directory can contain up to
1,024 entries. The host resolves opaque `local-<SHA-256>`
identities through discovery again on open and recovery.

Opening and clean recovery read current disk bytes. The [opening contract](../projects/version-history.md#per-project-opening-and-concurrency) covers on-demand validation, concurrency and private Git history.

## Thumbnail and project data

The reviewed [native files](../../examples/) are the sole design input for all
eighteen projects. [File pins](../../resources/example-catalog/native-files.json)
list the native and supporting files separately. Format generation and
`npm run check:architecture` verify every entry before writing Home data.
A changed, missing or linked file fails the build. Unlisted files, including
personal projects in the same root, are never build inputs. Only the library
credit file `LICENSES/KICAD-LIBRARIES.txt` admits both LF and CRLF.

`scripts/build-home-previews.mjs` generates two ignored outputs. It verifies
the anonymous header, length, checksum and SHA-256 digest of cached gzip
streams before reuse. Drawing streams use the default deflate strategy.
Native project packs use filtered matching with smaller blocks.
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

## Original project directories and portable assets

The nine featured project folders sit directly under [examples/](../../examples/).
The nine controller circuits live in [examples/references/](../../examples/references/).
The manifest's `directory` is relative to the single example root. Installers
preserve these paths under `examples-native/`. Each project folder contains the
project, root schematic, board and any matching Assembly document. The featured multi-page projects keep child drawings under `sheets/`. The generator writes the same relative path to the parent sheet block and each linked PCB footprint.
The converters publish these files through [native-files.ts](../../scripts/examples/shared/native-files.ts).

`scripts/pack-examples.mjs` stages reviewed bytes under `examples-native/`.
It preserves filenames, guides, licenses and nine project-local SPICE
libraries. It generates only the referenced portable STEP sidecars from
verified assets in the package directory. The complete sorted list of
relative names and SHA-256 hashes must match each project's reviewed
installation digest. No filesystem glob selects files for shipping.

Source shows the actual project directory, including empty folders,
editable ordinary text and existing PDFs. Personal files, solver results,
vendor PDFs, TI libraries, backups, user settings and
[KiCad lock markers](../projects/save.md#editing-in-one-application-at-a-time) stay local.

Keep the KiCad files, library tables and required `models/`,
`footprints/` and `symbols/` assets together when moving a project. Custom
libraries use `footprints/<stem>.pretty/` and `symbols/<stem>.kicad_sym`.
Project rules use `<stem>.kicad_dru`. Save as renames these project-bound paths
and updates library-table URIs while retaining `fp-lib-table`, `sym-lib-table`
and internal library IDs. [Libraries](../components/models.md)
owns pinned package/STEP delivery.

Use the [featured folder layout](README.md#catalog-parts-and-project-guides) for the nine featured projects only. Keep child sheets, custom rules, source geometry and licence files specific to each design. The USB-C Buck-Boost and BLDC Inverter generators derive local symbols for new placements from the embedded KiCad definitions with the local package defaults. Existing placements retain their original library IDs.

[Project guides](../../scripts/examples/power/project-guides.ts) combine simulation, part selection, model sources and mounting notes into one `docs/README.md` per featured project. Keep the machine-readable inventory in `docs/manifest.json` and the parts table in `docs/SOURCING.csv`. Inventory paths are relative to the project root. These records describe the distributed revision and grant no runtime access.

[Model notes](../../scripts/examples/shared/featured-guides.ts) verify the original EMC Flyback manufacturer and mounting records before combining them. Its published inventory pins the combined guide and the Würth terms. For the other eight projects, derive the model inventory and mounting notes from the board, local packages, Assembly and pinned model catalogs. Include library-only packages. Check the inventory against the packaged `models/` directory. Update the reviewed file list and installation digests with regenerated output.

## Regeneration and resource preparation

Production builds verify the original files without rewriting project directories. Preparing missing model files and regenerating the designs are separate operations. Change generator code or source definitions to change generated output.

### Prepare resources

`npm run examples:prepare` generates the two OpenPE analytical STEP bodies
for EMC Flyback L2 and T1, verifies the [mounting assembly](emc-flyback.md#enclosure-cad),
downloads the WE-CMB manufacturer model and shared
simulation libraries, generates service formats, prepares simulation and
portable model sidecars, and verifies the original native file sets, pinned
footprint/STEP assets and notices.

The [pinned file helper](../../scripts/examples/shared/pinned-file.mjs) handles
EMC analytical and manufacturer STEP models, shared reference SPICE libraries
and the separate [datasheet downloads](../components/datasheets.md). It checks
the parent directories and file type before reading. Verification creates no
directories. After the caller verifies the bytes, a complete temporary file in
the same directory is linked to the missing destination. An identical file
published by another run is reused. A different file is preserved and
preparation fails. Only the writer that created the temporary file removes it.

Prepare solver resources and original simulation sidecars separately.
These commands may download pinned resources.

```sh
npm run simulation:prepare
npm run simulation:download-examples
```

### Rebuild designs

Set `KICAD_CLI` to KiCad 10.0.1 for refills, upgrades and checks. Use the prepared symbol and footprint libraries. If the device or bench sources changed, [prepare the SPICE libraries](TESTBENCHES.md#power-hardware-transients) first.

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

| Command or converter | Projects | Implementation and checks |
| --- | --- | --- |
| `npm run examples:emc-flyback` | EMC Flyback | [Conversion and verification](emc-flyback.md#conversion-and-verification) |
| `npm run examples:pfc-boost-stm32` | Boost PFC | [Conversion and verification](boost-pfc.md#conversion-and-verification) |
| `npm run examples:power` | USB-C Buck-Boost, BLDC Inverter, Battery Balancer and LLC Converter | [Shared converter](#shared-converter) |
| `npm run examples:converters` | Synchronous Buck, Active-Clamp Forward and Synchronous SEPIC | [Three standalone converters](#standalone-converters) |
| [Reference converter](../../scripts/build-reference-examples.ts) in `npm run examples` | Nine controller references | [Reference circuit conversion](#reference-circuit-conversion) |

The [project converters](../../scripts/examples/) share [drawing, routing and enclosure helpers](../../scripts/examples/shared/).
The nine [finish palettes](../../scripts/examples/shared/finishes.ts) supply the case and cover colors to the FreeCAD recipes and the [mask tint](../projects/records.md#project-metadata) to all nine KiCad project settings.
The [EMC enclosure recipe](../../scripts/emc-flyback-model-cad.ts) keeps the path named
in the mounting instructions. The PFC converter copies [module geometry](../../scripts/pfc-module-step.ts)
and [STEP styling](../../scripts/example-step-style.ts) verbatim into the native project's
`sources/` directory.

[Sheet layout](../../scripts/examples/power/sheet-layout.ts) places the first frame at (12.7, 12.7) mm with the two headings 6.35 mm above it. Move complete drawings in 1.27 mm steps to retain pin and port contacts. The [sheet guide](README.md#sheets-and-testbenches) describes the reading order.

[Board routing](../../scripts/examples/shared/board-routes.ts) mitres individual bends between straight runs, corrects shared junctions on the native nanometre grid, routes the LLC bias link through the U1 and C4 gap and replaces the ADP1074 track arcs with tangent segments. Regenerate the copper fills after these changes and compare KiCad pin partitions before publishing. Retain the rounded board edges and mechanical cutouts.

During preparation, [the wiring plans](../../scripts/examples/shared/wire-layouts.json)
set shorter rows and columns for individual circuits in 1.27 mm grid steps.
The [generator](../../scripts/examples/shared/routing.ts) moves bends and junctions with
the corresponding tracks and keeps each symbol and its fields together.
The four-switch bridge shares a centre line through L2. Each balancer
connector feeds its own adjacent fuse bank, with matching cell ports across
the three banks. The nine featured schematics use the EMC Flyback style
with thin dashed outlines and short headings inside each section. The
drawings keep pin assignments, assembly options and safety notes. Guides
and study instructions live in the project files alongside the drawings.

### Shared converter

The [generator](../../scripts/build-power-examples.ts)
verifies SHA-256 inventories in `resources/example-catalog/sources/<stem>/manifest.json`.
Run `npm run examples:power` from the repository root. The first process prepares the [portable model catalog](../../resources/example-catalog/power-assets.json).
The second loads that catalog, applies the reviewed instance fields, component
groups, local library links and enclosure drawings, then checks the design
before publishing each folder and the browser native bundles. Scratch files
and native check reports stay under `test-results/<stem>/build/`.

The [enclosure drawings](../../scripts/examples/power/enclosures.ts) check board dimensions and connector poses during generation. Each mounting footprint links its spacer, post or retainer, through bolt, head and foot. LLC Converter has five stacks. The other three designs produced by this converter have four each.

[Fit models](../../scripts/examples/power/fit-models.ts) reconstruct the four upstream
VRML envelopes from their actual geometry and colors at the original 2.54 mm
scale. The projects retain the original VRML, editable geometry and generated
STEP. Preserve each project's license, notices, credits, model headers and
sources with redistributions. The upstream links in each guide identify the
original revisions. OpenPE modifications are distributed with the project files.

### Standalone converters

The [build script](../../scripts/build-converter-examples.ts) verifies each source manifest before working on copies in `test-results/`. KiCad 10.0.1 upgrades the boards and modern schematics. [SEPIC conversion](../../scripts/examples/converters/sepic.ts) reads the pinned legacy drawing and cache. The build compares every exported schematic net with the corresponding set of PCB pads by reference and pin number. After checking the pin groups, the build synchronizes legacy net names across pads, tracks, vias and pours. KiCad regenerates the affected planes, including matching teardrops on Active-Clamp Forward. Publication requires empty ERC, DRC, unconnected and schematic parity reports under the enabled project rules.

[Local packages](../../scripts/examples/shared/local-libraries.ts) preserve fitted variants and normalize back-side placement for library use. The preparation pass builds [fit bodies](../../scripts/examples/converters/packages.ts) alongside the reviewed KiCad models and records [package and STEP pins](../../resources/example-catalog/converter-assets.json). The publishing pass links portable files and generates the [tray and lid](../../scripts/examples/converters/enclosure.ts). After reviewing changed STEP inputs, [refresh and verify the preview lock](../components/models.md#assembly-lifetime-and-caches) before building. Keep the original hardware licenses and the editable geometry sources.

**Upstream BOM** identifies source positions without a selected catalog code. **OpenPE revision** covers the revised C5 on Synchronous Buck. These boards are outside the 796 catalog assignments. See the [experiment table](TESTBENCHES.md#power-hardware-transients) for load cases and the individual guides for connection changes.

## Reference circuit conversion

The [reference manifest](../../resources/example-catalog/manifest.json) pins the
nine controller references' source identities, model IDs and SHA-256 hashes.
Use [Home references](../../lib/home-examples.ts) to select projects and
resolve native paths in build scripts and checks. The [catalog regression](../../tests/examples/reference-home.test.ts)
compares the two lists by ID, file stem and order. The original
`input.kicad_sch` and `expert.kicad_pcb` files live under
`resources/example-catalog/sources/<stem>/`. The converter retains each
reviewed `.kicad_pro` including the LM2596 board, sheet and library settings.
The [conversion audit](../../resources/example-catalog/conversion-audit.json)
and [EMC record](../../resources/example-catalog/emc-flyback-provenance.json)
carry provenance that cannot be reconstructed from the native files.
Model bindings, tags and Assembly objects come from the files themselves.

The reference simulation generator stores each distinct binding once in
`lib/reference-simulation.json`. Each instance keeps its reference, binding
index and value in sheet order. The inspector and compiler use the same
ordered definitions. A recognized controller library with mismatched pins
stops selection before any later controller can match.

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
`tests/examples/reference-drc.test.ts` checks the saved copper with the zone clearance
source enabled. The adapter omits
printing settings and ancillary records such as sheet names, source paths, tags
and pin descriptions from converted boards. The pinned originals retain them.
Package model references remain structured footprint data. Unsupported
electrical/geometry features fail conversion. The runtime native adapter validates a bounded PCB subset. Refill and check zones in KiCad before manufacturing.

## Model preparation

### SPICE libraries

TI simulation models live in ignored `models/` sidecars. Their sources are pinned in
[reference-models-lock.json](../../resources/reference-models-lock.json) and, for
LM2596, [lib/reference-models.ts](../../lib/reference-models.ts). Desktop packages
include the reference designs with their model bindings and omit TI libraries
and vendor PDFs. Use [Download SPICE models](../plugins/spice-simulation.md#download-spice-models)
to obtain TI libraries and [datasheet queries](../components/datasheets.md#submission-and-on-demand-context)
for the reviewed PDF pages.

Each featured project ships one tracked `models/OpenPE_<CODE>.lib` file.
The [shared model lock](../../resources/power-models-lock.json) records the
lowercase `openpe-<code>` ID, relative path and SHA-256 for each project.
[Verification](../../scripts/verify-power-models.ts) checks the native
reference, installed bytes and compiled deck against the same record.
[SPICE](../plugins/spice-simulation.md#portable-models-and-bundled-solver) defines model
references and resolution.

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

### EMC Flyback package models

`scripts/prepare-emc-analytical-models.ts` reads `analyticalModels` and `mountingModel`
in [the EMC manifest](../../resources/example-catalog/footprints/emc-flyback/manifest.json).
L2 (`L_8040_Shielded.step`) is an 8.0 × 8.0 × 4.0 mm shielded body with two
terminals on the existing pads. T1 (`T_EFD25_SMD.step`) is the Würth 750311591
datasheet envelope, revision IKK 007.001 (32.31 × 27.03 × 13.69 mm), with twelve
terminals on the existing pads. Both use the bundled Gmsh/OpenCASCADE analytical
STEP path. A missing file is generated and must match the pinned SHA-256 and
size. An existing different file is preserved and preparation fails. No
third-party license applies to these two files. The published placement is Z-up,
with model +Y opposite footprint +Y.

All five mounting footprints use the same [M3 assembly](../../resources/example-catalog/footprints/emc-flyback/MOUNTING-HARDWARE.md).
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
[MODEL-SOURCES](../../resources/example-catalog/footprints/emc-flyback/MODEL-SOURCES.md)
records the substitution and the WE-CMB terms. The Würth KiCad-library terms
allow sharing the marked WE-CMB derivative with attribution. End users do not
download manufacturer models. The EMC generator places the model manifest,
mounting notes, model sources note and Würth terms beside the native design.
This keeps the license and file hashes available when its folder is copied.
The [prepared display meshes](../components/models.md#assembly-lifetime-and-caches) are
losslessly encoded OCCT tessellations for viewing only. Component STEP sources,
placements and notices remain authoritative.
Project copies, including `examples/emc-flyback/models/D_SMA.step`, are
written from those pinned bytes and are not downloaded again.

## Parts and attribution

Keep the [supporting files](README.md#catalog-parts-and-project-guides) with the hardware and editable sources. Each `LICENSES/` folder includes the hardware terms, `NOTICE.txt`, `LICENSE-OpenPE.txt`, `JLCEDA-NOTICE.txt` and applicable library credits. Keep a single copy of the hardware license in each project. Boost PFC and Battery Balancer retain the SPDX filename used by the source notices. The other seven use `LICENSE.txt`.

The [shared selection table](../../resources/example-catalog/power-sourcing.json)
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

The nine controller references retain source author `fleaxiao`, commit
`3e94f7eb08821dcaf3309ac433f530cb56418030`, original file paths and SHA-256 hashes.
The nine controller reference designs are available under [Apache-2.0](../../LICENSE).
Embedded KiCad data retains its upstream terms. See
[the reference-circuit notice](../../public/licenses/reference/NOTICE.txt),
[footprints/LICENSE.md](../../resources/example-catalog/footprints/LICENSE.md) and About OpenPE > Third-party
licenses. Preserve original model notices and all pinned source bytes/hashes.

## Verification and simulation scope

Tests read the native projects directly. The independent
[baseline](../../tests/fixtures/home-baseline.json) checks file counts, names,
contents, model paths and provenance. FreeCAD contents use the validated
`Document.xml` for this comparison. The file pins also check the entire
archive. XML netlist, SPICE deck and default-setting digests cover all eighteen
projects. Earlier projects retain their packaged compiler baselines. The three standalone converter entries capture the reviewed native imports. No project generator updates the
baseline. The fidelity suite also compares against pinned upstream geometry.

The [connector access test](../../tests/examples/power.test.ts) checks the eight
open-edge designs against board-relative rectangles extending from the fitted
connectors out through the case. Each overlapping solid must have a cut
clearing the full approach above its specified sill height. Recheck these
dimensions against placed STEP models after package or placement changes.
The test covers case geometry only. It does not check mating plugs, cable
bend radii, tool clearance or electrical protection.

The [regression fixture index](../../tests/fixtures/README.md) records which test
inputs are derived from Home projects and which are synthetic.

`npm test -- tests/native/example-portability.test.ts tests/examples/native-libraries.test.ts`
opens the originals, saves copies under new names and reopens them. It checks
project-local models, custom libraries, Source, CAD, and schematic and analysis
inputs.

Use the focused checks below with the
[engineering verification requirements](../../AGENTS.md#verification-and-delivery).

| Command                                                            | Scope                                                                                                |
| ------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------- |
| `node scripts/ui/examples/text.mjs` | Inspect field and stroke intersections on all 36 sheets plus port, outline and note collisions on the 27 featured sheets |
| `node scripts/ui/examples/reference.mjs`                              | All nine controller reference schematic/Layout views in an isolated headless renderer with mocked services      |
| `npm run examples:check-models -- --render`                        | Offline STEP parsing and rendering of the Home Assembly views                                        |
| `npm run examples:check-models -- --render --studio`               | Verify Home views at the configured sample count, WebGPU presentation and unchanged native data     |
| `python scripts/check-reference-kicad.py --cli /path/to/kicad-cli` | Actual KiCad 10 connectivity, native geometry and SVG checks; run under KiCad's Python with `pcbnew` |

[SPICE verification](../plugins/spice-simulation.md#verification) covers the offline Home
sweep. [EMC Flyback](emc-flyback.md#electrical-comparison) covers the electrical
and thermal checks against that project's native bench. The pinned
[verification.json](../../resources/example-catalog/verification.json) records
structural and connectivity checks for the generated files under KiCad 10.0.1.

Example generation requires a complete OpenPE ERC report with zero issues
for all eighteen projects. Native portability tests exercise
Save as and reopen the renamed copies across the catalog. To check the
same designs with KiCad 10, run `kicad-cli sch erc --exit-code-violations` on
each root `.kicad_sch` in its original project directory with the standard KiCad
symbol libraries configured.

[Reference testbenches](TESTBENCHES.md#home-profiles-and-verification-scope) cover
profile timing, acceptance criteria, controller derivatives and electrical
assumptions. Recorded runs apply to their matching inputs, models and solver.
Use the explicit [ERC/DRC reports](../rules/README.md) for supported rules.

### Shared converter checks

The [shared converter](#shared-converter) compares complete KiCad netlist partitions by physical reference and pin before and after conversion. Group counts include singleton pins and account for the explicit U11 pin mapping in LLC Converter. Generation requires empty KiCad ERC, DRC, unconnected and schematic parity reports under the
enabled project checks. LLC Converter clears the release's 68 DRC exclusions.
The conversion enables the dangling-via check and keeps all 1,129 vias.
Solid connections on T1 pin 1 and J5 pin 2 join the eight vias inside the
original thermal gaps. The +HV and secondary pour boundaries near R72, NT1
and F2 allow the larger saved zone clearances. OpenPE ERC
must also complete without findings. The OpenPE layout checks have narrower
[rule coverage](../rules/drc.md).

| Project | Pin groups | Expected OpenPE layout report |
| --- | ---: | --- |
| [USB-C Buck-Boost](usb-c-buck-boost.md) | 104 | Partial. Four footprint-keepout findings for the module antenna region, one per copper layer. |
| [BLDC Inverter](bldc-inverter.md) | 62 | Complete under the implemented rules with no findings. |
| [Battery Balancer](battery-balancer.md) | 133 | Partial. Custom annular and silkscreen constraints and eight copper knockout markings are outside the implemented checks. |
| [LLC Converter](llc-converter.md) | 105 | Partial. Its layer-specific custom clearance rules are outside the implemented checks. |

Run `npm test -- tests/examples/power.test.ts tests/workspace/panel-labels.test.ts tests/examples/power-sourcing.test.ts`
to check native round trips, renamed projects, linked hardware, unprinted
covers, physical pin groups and coverage limits. These checks do not qualify a design for production.
