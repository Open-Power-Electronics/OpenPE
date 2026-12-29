# Synchronous Buck

[Open project](../synchronous-buck.kicad_pro) · [Parts list](SOURCING.csv) · [Model inventory](manifest.json) · [Notices](../LICENSES/NOTICE.txt)

[Transient simulation](#transient-simulation) · [Component selection](#component-selection) · [Model sources](#model-sources) · [Mounting hardware](#mounting-hardware)

## Transient simulation

**3.5 ms, 50 ns maximum step** · OpenPE with bundled ngspice 47

Open [synchronous-buck.kicad_pro](../synchronous-buck.kicad_pro) as a complete project. Keep the drawings and the models directory together. The virtual sources and loads are in the dashed frame at the top of the schematic.

Open **SPICE** to see the project models. If the project includes a matching completed run in `schematic-spice/`, OpenPE restores the timing and output waveform automatically. The saved files are local analysis results. Opening them never starts a simulation.

For a new experiment use **Save as**. Click the body of V1 to probe its current and select **Run**. Use **+ (Add waveform)** in the waveform header to add the signals below. A run without a probe can finish with the waveform dock hidden.

### Experiment

The 24 V bench uses a 15 Ω load and a 0.2 A step from 2 to 2.5 ms. Read the output across J2 pins 2 and 1. The source 33UH1 becomes L1 (33 µH). Q3 pad 5 denotes the shared 5–8 drain. C5 is increased from 470 nF to 680 nF to slow startup. The 200 kHz controller approximates the soft start, UVLO, gate drives and FB loop. The original 0.75 A fuse selection is inconsistent with a 120 W load. The fuse model is a resistance. Do not infer a 10 A rating from this study.

Plot V(Output), I(I1) and V(SW). This study uses OpenPE behavioural subcircuits. No MCU or firmware is required.

### Model scope

OpenPE compiles all schematic pages and the native simulation settings. The bench is excluded from manufacturing. Connectors are terminal anchors. Unused pins, unpopulated options and mechanical details have no internal conduction unless explicitly modelled. The control equivalents represent the stated operating case at nominal temperature. The waveforms do not establish manufacturer accuracy or safe operating limits.

Edit source parameters and supported passive values in Properties. Duration and maximum step are in the SPICE dialog. Changes to required connections or model bindings can take the circuit outside its reviewed profile. The project uses one verified local SPICE library.

- [models/OpenPE_BUCK.lib](../models/OpenPE_BUCK.lib) · SHA-256 `ce51e77cd3f8aebbbcc52e8fd4535050f08c40abfcc0dbb665a8bf35d9a0f5f0`

From the OpenPE source checkout, `npm run simulation:check-power -- synchronous-buck` runs the offline acceptance case with the bundled solver. The report in `test-results/power-simulations/synchronous-buck/summary.json` uses the full-resolution native time grid. Display traces are reduced for viewing.

The hardware terms are in [LICENSE.txt](../LICENSES/LICENSE.txt). OpenPE-authored standalone SPICE libraries use [Apache-2.0](../LICENSES/LICENSE-OpenPE.txt). Preserve the source notices of any upstream libraries.

## Component selection

**嘉立创EDA/EasyEDA官方库（JLCEDA/EasyEDA Official Library）** · [JLCEDA](https://lceda.cn/) · [EasyEDA](https://easyeda.com)

See [JLCEDA-NOTICE.txt](../LICENSES/JLCEDA-NOTICE.txt) for the full catalog attribution and [NOTICE.txt](../LICENSES/NOTICE.txt) for hardware provenance. Library rights remain with their respective owners.

### How to read the inventory

[SOURCING.csv](SOURCING.csv) lists every reference once across the complete drawing set. 0 reference positions have 0 distinct order codes. The last identity check was on 2026-12-23 UTC. These are selection records, not stock, price or assembly guarantees.

In OpenPE, select the JLCPCB catalog in the component chooser. Search by the exact LCSC Part # and compare the manufacturer, part number and package. A row marked LCSC uses the OpenPE LCSC pricing provider by exact manufacturer part number. Package text is left blank when the provider gives no package.

The native symbol and its linked footprint carry the order code. The KiCad footprint column identifies the installed KiCad land pattern. Alternate library pin counts can include mounting pegs, shared terminals, exposed pads and test features. Inspect pin one, lead forming, ratings, polarity and clearances before hardware use.

Simulation-only parts, mounting holes, copper features and unspecified DNP positions have no order code. Valued DNP options keep their selection for reference. Off-board accessories are listed separately from placement data.

### Assembly notes

Upstream BOM identifies a part from the original drawing. OpenPE revision identifies added parts and revised values. No order codes have been assigned for this design. Custom package envelopes use pad positions and approximate dimensions. The editable sources are in `sources/`.

This is an unqualified study for offline simulation and inspection. The enclosure and markings are illustrative.

## Model sources

Keep `models/` beside `synchronous-buck.kicad_pro`. The board and local footprints use `${KIPRJMOD}/models/` paths.
The [manifest](manifest.json) lists SHA-256 digests for the supplied STEP files and SPICE library.

### Electrical model

See [Transient simulation](#transient-simulation) for the scope of `models/OpenPE_BUCK.lib` and [SOURCING.csv](SOURCING.csv) for the fitted parts.

### Package geometry

KiCad paths identify the original package library. Preserve STEP headers, [library terms](../LICENSES/KICAD-LIBRARIES.txt), [credits](../LICENSES/KICAD-CREDITS.txt) and [project notices](../LICENSES/NOTICE.txt).
Files under `sources/` describe local fit models. Check critical dimensions against the component drawing.
See [mounting hardware](#mounting-hardware) for the editable enclosure and board supports.

| STEP file in `models/` | PCB references | Source |
| --- | --- | --- |
| `BUCK_D1.step` | D1, D2 | `sources/BUCK_D1.geo` |
| `BUCK_F1.step` | F1 | `sources/BUCK_F1.geo` |
| `BUCK_J1.step` | J1, J2 | `sources/BUCK_J1.geo` |
| `BUCK_L1.step` | L1 | `sources/BUCK_L1.geo` |
| `BUCK_Q1.step` | Q1 | `sources/BUCK_Q1.geo` |
| `BUCK_Q3.step` | Q3 | `sources/BUCK_Q3.geo` |
| `CP_Elec_10x10.step` | C1 | `KiCad · Capacitor_SMD.3dshapes/CP_Elec_10x10.step` |
| `C_0805_2012Metric.step` | C5, C6, C7, C8, C9, C10, C15, C16, C17 | `KiCad · Capacitor_SMD.3dshapes/C_0805_2012Metric.step` |
| `C_1210_3225Metric.step` | C11, C12, C13, C14 | `KiCad · Capacitor_SMD.3dshapes/C_1210_3225Metric.step` |
| `C_1812_4532Metric.step` | C2, C3, C4 | `KiCad · Capacitor_SMD.3dshapes/C_1812_4532Metric.step` |
| `HTSSOP-20-1EP_4.4x6.5mm_P0.65mm_EP3.4x6.5mm_Mask2.75x3.43mm.step` | U1 | `KiCad · Package_SO.3dshapes/HTSSOP-20-1EP_4.4x6.5mm_P0.65mm_EP3.4x6.5mm_Mask2.75x3.43mm.step` |
| `R_0603_1608Metric.step` | R4 | `KiCad · Resistor_SMD.3dshapes/R_0603_1608Metric.step` |
| `R_0805_2012Metric.step` | R1, R2, R3, R6, R8, R9, R10, R11, R12 | `KiCad · Resistor_SMD.3dshapes/R_0805_2012Metric.step` |
| `R_1206_3216Metric.step` | R7 | `KiCad · Resistor_SMD.3dshapes/R_1206_3216Metric.step` |
| `R_2010_5025Metric.step` | R5 | `KiCad · Resistor_SMD.3dshapes/R_2010_5025Metric.step` |

## Mounting hardware

Open [synchronous-buck.kicad_pro](../synchronous-buck.kicad_pro) and select **Assembly** to inspect the supports, tray and cover in [synchronous-buck.FCStd](../synchronous-buck.FCStd).
The PCB outline spans 40.9 × 70.9 mm. Board thickness is 1.6 mm.

The recessed tray spans 58.9 × 88.9 × 26 mm and the clear service cover spans 58.9 × 88.9 × 3 mm (X × Y × Z).

The board rests on edge saddles. Each row locates a saddle centre, which can lie outside the PCB outline. These positions are not drill targets.
Coordinates are in millimetres from the upper left of the PCB bounding box, with X increasing right and Y increasing down.

| Support | X | Y | Saddle X × Y × Z (mm) |
| --- | ---: | ---: | --- |
| West rear saddle | -2.25 | 19.852 | 7.5 × 6 × 6.2 |
| West front saddle | -2.25 | 43.958 | 7.5 × 6 × 6.2 |
| East rear saddle | 43.15 | 19.852 | 7.5 × 6 × 6.2 |
| East front saddle | 43.15 | 43.958 | 7.5 × 6 × 6.2 |

Dimensions describe the example geometry, rounded to 0.001 mm. Verify clearances, fastener fit and insulation before fabrication.
