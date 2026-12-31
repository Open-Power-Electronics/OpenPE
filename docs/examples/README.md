# Example projects

[Documentation](../README.md)

Choose a project from **Home → Examples**. Each guide below links to the original project, schematic, board and any matching Assembly, parts or simulation files.

**On desktop, Save writes to the original example.** Use **Save as** before experimenting to keep a separate copy. With Git installed, opening prepares [local history](../projects/version-history.md#per-project-opening-and-concurrency) for that project. Browser development opens an editable [copy of the selected project](MAINTENANCE.md#thumbnail-and-project-data).

[Catalog](#catalog) · [Open and save](#open-and-save-project-files) · [Testbench sheets](#sheets-and-testbenches) · [SPICE profiles and checks](TESTBENCHES.md) · [Enclosures](#enclosures) · [PCB artwork](#pcb-artwork) · [Parts](#catalog-parts-and-project-guides) · [Verification limits](#verification-limits) · [Maintenance](MAINTENANCE.md)

## Catalog

Home shows six cards by default. Starred projects come first, followed by featured examples and controller references. Swipe horizontally or use the arrows to see the rest. The **File** menu separates **Examples** and **Reference circuits**. The tables follow the [Home catalog](../../resources/example-catalog/home-manifest.json) in that order.

### Examples

All nine featured projects include routed boards, [editable enclosures](#enclosures), [parts guides](#catalog-parts-and-project-guides) and [SPICE experiments](TESTBENCHES.md#power-hardware-transients) with local models.

| Project guide | File stem | Main device or module package | What to inspect |
| --- | --- | --- | --- |
| [EMC Flyback](emc-flyback.md) | `emc-flyback` | SOIC-8 | Primary, secondary and clamp loops, gate drive and an editable U-channel |
| [Boost PFC](boost-pfc.md) | `boost-pfc` | Two 1×20 sockets | Rectifier, inrush and boost switching on a non-isolated high-voltage board |
| [USB-C Buck-Boost](usb-c-buck-boost.md) | `usb-c-buck-boost` | HTSSOP-28 | USB-C input and a four-switch supply operating in buck and boost |
| [BLDC Inverter](bldc-inverter.md) | `bldc-inverter` | LQFP-32 | Three half bridges and a floating star load |
| [Battery Balancer](battery-balancer.md) | `battery-balancer` | HTQFP-64 | Cell sensing, passive balancing and isolated communication |
| [LLC Converter](llc-converter.md) | `llc-converter` | SOIC-8 | Precharge, resonant half bridge and synchronous rectification |
| [Synchronous Buck](synchronous-buck.md) | `synchronous-buck` | HTSSOP-20 | LM5116 synchronous gates and reduced-load startup |
| [Active-Clamp Forward](active-clamp-forward.md) | `active-clamp-forward` | LGA-24 | ADP1074 primary clamp and secondary current |
| [Synchronous SEPIC](synchronous-sepic.md) | `synchronous-sepic` | TSSOP-20 | LT8710 coupled windings, Kelvin sensing and adjustment |

### Reference circuits

All nine reference circuits have [reviewed controller data](../components/datasheets.md#coverage) and [SPICE profiles](TESTBENCHES.md#home-profiles-and-verification-scope). Desktop installers omit TI libraries and vendor PDFs. Use [Download SPICE models](../plugins/spice-simulation.md#download-spice-models) on the Schematic toolbar to obtain a required library.

Each controller guide gives the target range for the time-weighted mean over the final 20% of the run. Use the [output checks](TESTBENCHES.md#output-checks) to interpret ripple and drift.

| Project guide | File stem | Main device or module package | What to inspect |
| --- | --- | --- | --- |
| [LM2596 Buck](lm2596-to220-5-buck.md) | `lm2596-to220-5-buck` | TO-220-5 | Adjustable feedback divider and a precharged output |
| [TPS61046 Boost](tps61046-bga6-boost.md) | `tps61046-bga6-boost` | BGA-6 | Boost feedback test point and saved zone fills |
| [LM2735 SEPIC](lm2735-msop8-sepic.md) | `lm2735-msop8-sepic` | MSOP-8 | Coupling capacitor and two inductor paths |
| [LM25017 Fly-Buck](lm25017-wson8-flybuck.md) | `lm25017-wson8-flybuck` | WSON-8 | Two output rails with separate returns |
| [LM5001 Boost](lm5001-soic8-boost.md) | `lm5001-soic8-boost` | SOIC-8 | Oscillator, compensation and enable networks |
| [LM27761 Charge Pump](lm27761-wson8-pump.md) | `lm27761-wson8-pump` | WSON-8 | Flying capacitor and regulated negative output |
| [LMR12010 Buck](lmr12010-sot236-buck.md) | `lmr12010-sot236-buck` | SOT-23-6 | Bootstrap network and separate enable terminals |
| [LMR70503 Buck-Boost](lmr70503-bga8-buckboost.md) | `lmr70503-bga8-buckboost` | BGA-8 | Inverting stage with feedback referenced to VREF |
| [LM2598 Buck](lm2598-to220-7-buck.md) | `lm2598-to220-7-buck` | TO-220-7 | FLAG pull-up, soft start and delay |

## Open and save project files

Follow a guide in the catalog or browse the [nine featured projects](../../examples/) and [nine reference circuits](../../examples/references/). Each project includes a `.kicad_pro` file, a matching root schematic and a board. Use **Source** to see the files in the project directory. [Project files and Source](../projects/README.md) explains what opens together and which files Save writes.

Keep the project files, matching `.FCStd`, library tables and required `models/`, `footprints/` and `symbols/` assets together. [Save as](../projects/save.md#saving-a-native-project) carries the design and linked models. Consult the original folder for the accompanying testbench notes, fabrication documents and notices.

### Local projects

In a desktop checkout, place a project directory under `examples/`, then return to Home or focus the window. **Local projects** lists discovered designs outside the catalog. Discovery lists project files first, standalone schematics when there is no project file, and standalone boards when neither is present. Opening uses the same [project reader](../projects/README.md#project-files) as File Open.

[Recent](../projects/home.md) tracks previously opened projects and pins independently. New profiles start without pins.

## Sheets and testbenches

Read the project name and controller at the upper left of each featured root sheet. Follow the power path at the upper right, then the numbered circuit sections below. Six projects fit on one sheet. **USB-C Buck-Boost**, **Battery Balancer** and **LLC Converter** each have an overview and six child sheets. Select a child in the tree to open it. Its heading gives the page number and function on the left and the project and controller on the right. Frame outlines and headings have no electrical role.

The nine featured boards use horizontal, vertical and 45° copper tracks. Curved board edges, pads, teardrops and zone contours keep their own geometry.

The nine controller references show simulation sources and loads beside their
connectors. Eight featured projects group these components in a dashed
testbench across the top of the first sheet. **Battery Balancer** has a
dedicated **Testbench** sheet for the 16-cell stack.
They connect through named nets and have no PCB footprint. Their native values
and source parameters drive the transient experiment.
[Real and Virtual](../schematic/README.md#real-and-virtual-sections) describe board participation independently of model support and SPICE membership.

Open **SPICE** on any sheet to see model bindings and matching saved waveforms. Choose **Run** to compute a result. Use **Add waveform** for the probes in the project guide. See [SPICE](../plugins/spice-simulation.md) for storage options and model limits.

## Editing and Agent access

Use **Visualization → Tags** to compare the same components in Schematic, Layout and Assembly. A group can include alternate switching states or both sides of a transformer. [Highlighted paths](../layout/display.md#tag-connections) show connectivity. They do not measure current.

The nine featured designs include editable component groups. The nine controller references start without tags. The converters omit **Default**. Opening preserves saved memberships and deletions. [Core](../schematic/nets.md#component-tags) governs new components and copies.

Human and Agent edits share [Core validation and undo](../CORE.md), including Source and revision checks. Presentation, conversations and simulation results stay outside the design.

## Enclosures

Each featured project pairs a case finish with a [solder mask preview](../assembly/controls.md). The finish colors are independent of the stock materials.

| Project | Enclosure and accents | PCB tint |
| --- | --- | --- |
| EMC Flyback | Graphite U-channel, silver hardware and staggered cover vents | Pine gray |
| Boost PFC | Black radial grille, clear controller hatch and three open wiring bays | Blue graphite |
| USB-C Buck-Boost | White chamfered shell, clear vented window, black dial and open USB edge | Dark teal |
| BLDC Inverter | Graphite guard with silver fin rails stepped down at the plugs | Smoked burgundy |
| Battery Balancer | Charcoal strap plate, light gray bridges and a honeycomb cover cut back on three sides | Spruce gray |
| LLC Converter | Dark transformer tower, light gray pan and exposed output deck | Violet gray |
| Synchronous Buck | Charcoal fins, smoked lid and divided front terminal opening | Steel blue |
| Active-Clamp Forward | Black mounting flanges and stepped white cover with opposite header cutouts | Carbon |
| Synchronous SEPIC | Gray tray, graphite frame, wide vented window and raised adjustment bezel | Olive gray |

Boost PFC, USB-C Buck-Boost and Synchronous SEPIC each have a separate 2 mm PMMA panel in an opaque plastic cover. Select the hatch or window in **Assembly** to edit it independently. EMC Flyback, Battery Balancer, LLC Converter and Synchronous Buck use clear or smoked PMMA for the main cover. All these PMMA parts use 28% opacity.

BLDC Inverter retains its aluminium cover and Active-Clamp Forward has an opaque plastic lid. All main covers use 3 mm stock without printed markings. In **Top view**, choose the cover and use **Sketch** to edit the [cut profiles](../assembly/cad.md).

The project guides describe enclosure geometry and mounting details. These are editable fit studies. Check cable clearance, fastener tolerances,
insulation, thermal performance and protection against contact separately.

## PCB artwork

Two featured boards carry graphic logos. In **Layout**, inspect the indicated layers to see the artwork independently of the enclosure and components.

| Board | Front | Back |
| --- | --- | --- |
| [LLC Converter](llc-converter.md#board-and-mounting) | `F.SilkS` has the GitHub QR code (LOGO1), high-voltage symbols (LOGO2 and LOGO5), designer credit (LOGO3), DC/DC revision mark (LOGO4) and Open Source Hardware logo (LOGO6). | `B.SilkS` repeats the high-voltage symbol (LOGO7). |
| [Synchronous SEPIC](synchronous-sepic.md#assembly-and-source) | `F.SilkS` has a smiling character (LOGO1) near the left edge. | The KiCad mark (LOGO2) uses `B.Cu` with matching openings in `B.Mask`. |

## Catalog parts and project guides

Open the `.kicad_pro` file in the project root. Its matching root schematic, board and FreeCAD assembly stay beside it, along with the two library tables and any custom `.kicad_dru` rules. Keep the whole directory together when copying the example. Local settings and analysis results can appear alongside these files after use.

| To find | Open |
| --- | --- |
| Child schematics in the three multi-page projects | `sheets/` |
| Symbols, footprints, STEP geometry and the SPICE library | `symbols/`, `footprints/` and `models/` |
| Simulation, component selection, model sources and mounting details | [Project guide](../../examples/emc-flyback/docs/README.md) in `docs/` |
| Part numbers by reference and model checksums | `docs/SOURCING.csv` and `docs/manifest.json` |
| Hardware provenance, modifications and terms | `LICENSES/NOTICE.txt` and the accompanying files in `LICENSES/` |

Boost PFC adds its [controller pin map](../../examples/boost-pfc/docs/A1-PINOUT.csv). LLC Converter includes [winding instructions](../../examples/llc-converter/docs/T1-WINDING.md), an [inspection record](../../examples/llc-converter/docs/T1-INSPECTION.csv) and original materials in `docs/upstream/`. Editable model geometry stays in `sources/` and transformer parts in `transformer/` where supplied.

The [catalog selections](MAINTENANCE.md#parts-and-attribution) include valued DNP options and off-board accessories. Check the listed exceptions for custom magnetics, unvalued positions and fixtures. Retain the hardware licenses and notices when redistributing a project.

## Verification limits

Read the design-specific warnings and verification limits in the project guide before using hardware. Some examples are intended solely for unpowered inspection.

Check [ERC, DRC and ARC coverage](../rules/README.md) for each board. A clean result under the implemented rules or a completed simulation cannot establish safety or production readiness. See [example maintenance](MAINTENANCE.md) for source pins, conversion checks, preparation and packaging.
