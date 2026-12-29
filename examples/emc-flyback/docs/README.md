# EMC Flyback

[Open project](../emc-flyback.kicad_pro) · [Parts list](SOURCING.csv) · [Model inventory](manifest.json) · [Notices](../LICENSES/NOTICE.txt)

[Transient simulation](#transient-simulation) · [Component selection](#component-selection) · [Model sources](#model-sources) · [Mounting hardware](#mounting-hardware)

## Transient simulation

**10 ms · 5 ns maximum step** · OpenPE with bundled ngspice 47

Open [emc-flyback.kicad_pro](../emc-flyback.kicad_pro) as a complete project. Keep the drawings and the models directory together. The virtual sources and loads are in the dashed frame at the top of the schematic.

Open **SPICE** to see the project models. If the project includes a matching completed run in `schematic-spice/`, OpenPE restores the timing and output waveform automatically. The saved files are local analysis results. Opening them never starts a simulation.

For a new experiment use **Save as**. Click the body of V1 to probe its current and select **Run**. Use **+ (Add waveform)** in the waveform header to add the signals below. A run without a probe can finish with the waveform dock hidden.

### Experiment

V1 supplies 24 V through R21 (10 mΩ) at J1/J2. R22 draws current through 100 Ω. I1 removes 0.5 A at 2 ms and restores it just after 4 ms. V2 defines the chassis potential. PGND and SGND have distinct roles.

Plot V(VOUT), I(T1), I(D3) and I(D7). The output is measured across the isolated secondary. Compare the rectifier currents before and after the load returns. The mean output during the last 2 ms should be between 11.8 V and 12.7 V.

The UC3845B, TL431B and LTV817 loop uses the upstream behavioural library. The fitted TL431A and the reference model have different grades. The bias regulator, LED indicators, jumper impedances and magnetics use nominal equivalents. R12 and C17 are unpopulated. This transient starts in operation and does not establish startup or EMC compliance.

### Model scope

OpenPE compiles all schematic pages and the native simulation settings. The bench is excluded from manufacturing. Connectors are terminal anchors. Unused pins, unpopulated options and mechanical details have no internal conduction unless explicitly modelled. The control equivalents represent the stated operating case at nominal temperature. The waveforms do not establish manufacturer accuracy or safe operating limits.

Edit source parameters and supported passive values in Properties. Duration and maximum step are in the SPICE dialog. Changes to required connections or model bindings can take the circuit outside its reviewed profile. The project uses one verified local SPICE library.

- [models/OpenPE_EMC.lib](../models/OpenPE_EMC.lib) · SHA-256 `65a1a7c660913611c30cf2e4c65d12563e04e21d38f1ee5c5742021635ca4063`

From the OpenPE source checkout, `npm run simulation:check-power -- emc-flyback` runs the offline acceptance case with the bundled solver. The report in `test-results/power-simulations/emc-flyback/summary.json` uses the full-resolution native time grid. Display traces are reduced for viewing.

The hardware, control loop and fitted power-device models use [CC BY 4.0](../LICENSES/LICENSE.txt). The indicator and bias regulator models use [Apache-2.0](../LICENSES/LICENSE-OpenPE.txt). Keep [NOTICE.txt](../LICENSES/NOTICE.txt) with the library.

## Component selection

**嘉立创EDA/EasyEDA官方库（JLCEDA/EasyEDA Official Library）** · [JLCEDA](https://lceda.cn/) · [EasyEDA](https://easyeda.com)

See [JLCEDA-NOTICE.txt](../LICENSES/JLCEDA-NOTICE.txt) for the full catalog attribution and [NOTICE.txt](../LICENSES/NOTICE.txt) for hardware provenance. Library rights remain with their respective owners.

### How to read the inventory

[SOURCING.csv](SOURCING.csv) lists every reference once across the complete drawing set. 84 reference positions have 50 distinct order codes. The last identity check was on 2026-12-23 UTC. These are selection records, not stock, price or assembly guarantees.

In OpenPE, select the JLCPCB catalog in the component chooser. Search by the exact LCSC Part # and compare the manufacturer, part number and package. A row marked LCSC uses the OpenPE LCSC pricing provider by exact manufacturer part number. Package text is left blank when the provider gives no package.

The native symbol and its linked footprint carry the order code. The KiCad footprint column identifies the installed KiCad land pattern. Alternate library pin counts can include mounting pegs, shared terminals, exposed pads and test features. Inspect pin one, lead forming, ratings, polarity and clearances before hardware use.

Simulation-only parts, mounting holes, copper features and unspecified DNP positions have no order code. Valued DNP options keep their selection for reference. Off-board accessories are listed separately from placement data.

### Assembly notes

Q1 uses IRF520NPBF in the bottom-mounted TO-220 site. The original drawing uses an IRF540N symbol with the same G/D/S order. U3 is TL431AIDBZR in SOT-23. Keep the case contact at MH5 distinct from the four mounting holes.

The right-angle Cliff jacks have one electrical connection and four mechanical pins. The [Keystone miniature test points](https://www.keyelco.com/category.cfm/Test-Points-color-keyed-Thru-Hole-Mount/Miniature-Style/id/747) use 1 mm mounting holes. Pin numbers in alternate CAD libraries may include the mechanical pins.

This is an unqualified study for offline simulation and inspection. The enclosure and markings are illustrative.

## Model sources

L2 and T1 are OpenPE analytical solids. `scripts/prepare-emc-analytical-models.ts` builds them with the bundled Gmsh/OpenCASCADE path in `server/model-cad-kernel.mjs`. No third-party license applies to these two files. The native board publishes neutral names and a Z-up placement. Model +Y is the opposite of footprint +Y, matching the board preview, and model Z = 0 is the board surface.

| Reference | File | Body | Terminals | Placement |
| --- | --- | --- | --- | --- |
| L2, shielded 8040 inductor | `L_8040_Shielded.step` | 8.0 × 8.0 × 4.0 mm, bottom on the board | Two 2.6 × 8.2 × 0.5 mm feet centered on the existing pads at x = ±2.8 mm | offset (0, 0, 2), rotate (0, 0, 0), scale (1, 1, 1) |
| T1, EFD25 SMD transformer | `T_EFD25_SMD.step` | 32.31 × 27.03 × 13.69 mm | Twelve 2.5 × 1.52 × 0.5 mm feet centered on the existing pads | offset (0, 0, 6.845), rotate (0, 0, 0), scale (1, 1, 1) |

The L2 body is the 8.0 × 8.0 × 4.0 mm shielded 8040 outline. Its feet use the footprint pad rectangles. The overall envelope is 8.2 × 8.2 × 4.0 mm because those pads are 8.2 mm long.

T1 follows Würth 750311591 datasheet revision IKK 007.001, dated 2023-07-11, order code 750311591: [750311591.pdf](https://www.we-online.com/components/products/datasheet/750311591.pdf). The dimensions drawing gives 32.31 mm maximum overall length, 27.03 mm maximum width and 13.69 mm maximum height. The recommended land pattern is a 30.38 mm row spacing, 2.5 × 1.52 mm pads and 3.76 mm pitch, which is the existing footprint (pads at x = ±15.19 mm). The tape cavity K0 of 14.10 mm typical contains the 13.69 mm height. The land extends to x = ±16.44 mm, 0.285 mm past the 32.31 mm maximum on each end, and the feet follow that land. The body is oriented with its length on footprint X.

[manifest.json](manifest.json) pins the file names, placement, sizes and SHA-256 hashes. Preparation generates a missing file and requires the pinned checksum. An existing different file is preserved and preparation fails.

| Reference | Manufacturer part | Model |
| --- | --- | --- |
| L1 | Würth 744822222 | Pinned derivative of [the official KiCad library model](https://github.com/WurthElektronik/KiCad-Library/tree/df5afb528e92371b558431a7dd41d654e09330ca) `3dmodels/Inductor_THT_Wurth.3dshapes/L_Wurth_WE-CMB-S.step` |

L1 is a clearly marked OpenPE modification of that WE-CMB-S model. The source library's root assembly frame is replaced with a centered frame matching the retained native offset `(3.85, 2.5, 0)`. Shape, topology, colours and dimensions remain unchanged. The four terminal centers are at `(±3.85, ±2.5)` mm; lead tips are at Z = −3 mm.
`node scripts/prepare-emc-cmb-model.mjs <manufacturer.step> <aligned.step>` reproduces the derivative from the pinned source hash and preserves the original shape records. Use the resulting bytes as `models/WE-CMB_744822222.step`.

The WE-CMB derivative keeps the Würth KiCad-library terms in [WURTH-KICAD-LICENSE.txt](../LICENSES/WURTH-KICAD-LICENSE.txt). The upstream project's CC BY 4.0 license does not relicense it. Sharing the marked derivative requires that attribution. Download availability does not establish manufacturing suitability.

## Mounting hardware

OpenPE builds `M3_8mm_StandOff_Assembly.step` from the three mounting solids
in `scripts/emc-flyback-model-cad.ts`. Dimensions follow Chengmin Li's
[EMC Flyback demo](https://github.com/ChengminLi/AI-PCB-layout/tree/e1b9a64ac9ac306647fa30094932fb792d17e373/examples/emc-flyback-demo)
under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).

The 8 mm hexagonal support has a central bore. Both screw heads are
simplified, with no shafts or threads. The three solids share a local axis.
Z = 0 lies on top of the 1.6 mm board. MH1–MH5 use the same geometry with
zero offset, zero rotation and unit scale. Assembly retains the material
and color of each editable CAD solid.
