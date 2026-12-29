# LLC Converter

[Open project](../llc-converter.kicad_pro) · [Parts list](SOURCING.csv) · [Model inventory](manifest.json) · [Notices](../LICENSES/NOTICE.txt)

[Transient simulation](#transient-simulation) · [Component selection](#component-selection) · [Model sources](#model-sources) · [Mounting hardware](#mounting-hardware)

## Transient simulation

**1 ms · 50 ns maximum step** · OpenPE with bundled ngspice 47

Open [llc-converter.kicad_pro](../llc-converter.kicad_pro) as a complete project. Keep the drawings and the models directory together. The virtual sources and loads are in the dashed frame at the top of the schematic.

Open **SPICE** to see the project models. If the project includes a matching completed run in `schematic-spice/`, OpenPE restores the timing and output waveform automatically. The saved files are local analysis results. Opening them never starts a simulation.

For a new experiment use **Save as**. Click the body of V1 to probe its current and select **Run**. Use **+ (Add waveform)** in the waveform header to add the signals below. A run without a probe can finish with the waveform dock hidden.

### Experiment

V1 gives 500 V through 0.3 Ω. The J5 load is 4.8 Ω. I1 adds 1 A from 400 µs to 600 µs. The input, bias supply, reservoir and resonant circuit start in operation.

Plot V(LOAD_24V), V(Gate high), V(Gate low), I(T1) and I(L2). The primary current should reverse. Each gate is measured against its Kelvin source. The final-window output mean should be between 23.4 V and 24.8 V.

The optocoupler controls switching frequency. The model includes synchronous rectification, external resonant components and a 29:2:2 ETD39 equivalent with 56 µH series leakage and 110 µH magnetizing inductance. A 1 MΩ numerical return defines primary common mode. The 12 V fan option is selected. There is no saturation, cold start, isolation, switching-loss or fault safety prediction.

See the [T1 winding sheet](T1-WINDING.md) for the pin order, winding polarity and the distinction between a primary inductance measurement with open secondaries and the coupled model.

### Model scope

OpenPE compiles all schematic pages and the native simulation settings. The bench is excluded from manufacturing. Connectors are terminal anchors. Unused pins, unpopulated options and mechanical details have no internal conduction unless explicitly modelled. The control equivalents represent the stated operating case at nominal temperature. The waveforms do not establish manufacturer accuracy or safe operating limits.

Edit source parameters and supported passive values in Properties. Duration and maximum step are in the SPICE dialog. Changes to required connections or model bindings can take the circuit outside its reviewed profile. The project uses one verified local SPICE library.

- [models/OpenPE_LLC.lib](../models/OpenPE_LLC.lib) · SHA-256 `85902e71e0039f904194b6d172e976a92705d1d9c8551397fecf93ea03f463b9`

From the OpenPE source checkout, `npm run simulation:check-power -- llc-converter` runs the offline acceptance case with the bundled solver. The report in `test-results/power-simulations/llc-converter/summary.json` uses the full-resolution native time grid. Display traces are reduced for viewing.

The hardware terms are in [LICENSE.txt](../LICENSES/LICENSE.txt). OpenPE-authored standalone SPICE libraries use [Apache-2.0](../LICENSES/LICENSE-OpenPE.txt). Preserve the source notices of any upstream libraries.

## Component selection

**嘉立创EDA/EasyEDA官方库（JLCEDA/EasyEDA Official Library）** · [JLCEDA](https://lceda.cn/) · [EasyEDA](https://easyeda.com)

See [JLCEDA-NOTICE.txt](../LICENSES/JLCEDA-NOTICE.txt) for the full catalog attribution and [NOTICE.txt](../LICENSES/NOTICE.txt) for hardware provenance. Library rights remain with their respective owners.

### How to read the inventory

[SOURCING.csv](SOURCING.csv) lists every reference once across the complete drawing set. 201 reference positions have 92 distinct order codes. The last identity check was on 2026-12-23 UTC. These are selection records, not stock, price or assembly guarantees.

In OpenPE, select the JLCPCB catalog in the component chooser. Search by the exact LCSC Part # and compare the manufacturer, part number and package. A row marked LCSC uses the OpenPE LCSC pricing provider by exact manufacturer part number. Package text is left blank when the provider gives no package.

The native symbol and its linked footprint carry the order code. The KiCad footprint column identifies the installed KiCad land pattern. Alternate library pin counts can include mounting pegs, shared terminals, exposed pads and test features. Inspect pin one, lead forming, ratings, polarity and clearances before hardware use.

Simulation-only parts, mounting holes, copper features and unspecified DNP positions have no order code. Valued DNP options keep their selection for reference. Off-board accessories are listed separately from placement data.

### Assembly notes

U11 uses [Infineon 2EDR8259XXUMA1](https://www.infineon.com/assets/row/public/documents/24/49/infineon-2edr8259x-datasheet-en.pdf) in a 14-pin package. The original drawing used 16 pins, including two absent positions. The output-side pins, copper and model now match the fitted driver.

C4 uses [Vishay VY1332M59Y5UQ63V0](https://www.vishay.com/docs/28537/vy1series.pdf#page=2), 3.3 nF, Y1, 15 mm maximum diameter, 10 mm inline lead spacing. The surrounding components and fan-out were moved. D8/D15/D16 are the unidirectional [Bourns CDSOD323-T15](https://www.bourns.com/docs/Product-Datasheets/CDSOD323-TxxC.pdf), with cathode at the protected node.

C_start1 uses [YMIN SLA3R8L4060820](https://www.ymin.com/uploads/files/20230506/c214df47b1e0cf42ef6b85c0d31cf0c5.pdf), 40 F at 3.8 V in an 8 × 20 mm can. This replaces 25 F. Charge time and pulse-current compatibility remain unverified. M1 is the external 12 V SF6025SM12 fan. The JP1 model joins 1 to 2. J5 and J5.1 are the board and cable halves of the XT60 pair.

F1 fits the two F1.1/F1.2 clips. JP1, NT1/NT2 and the test pads are copper. Q3/Q4 retain the staggered lead forming of the source board. Review [the upstream build notes](upstream/UPSTREAM-BUILD-NOTES.md), including the reported resonant-capacitor failure. Do not energize this study.

**T1 is a custom assembly.** Use the [winding sheet](T1-WINDING.md) and [inspection record](T1-INSPECTION.csv). Only the two core halves T1.1 and T1.2 have catalog codes. The two printed bobbins, isolator, litz stock T1.3–T1.5 and finished transformer require separate fabrication or sourcing. Keep the project’s transformer directory with the drawings.

This is an unqualified study for offline simulation and inspection. The enclosure and markings are illustrative.

## Model sources

Keep `models/` beside `llc-converter.kicad_pro`. The board and local footprints use `${KIPRJMOD}/models/` paths.
The [manifest](manifest.json) lists SHA-256 digests for the supplied STEP files and SPICE library.

### Electrical model

See [Transient simulation](#transient-simulation) for the scope of `models/OpenPE_LLC.lib` and [SOURCING.csv](SOURCING.csv) for the fitted parts.

### Package geometry

KiCad paths identify the original package library. Preserve STEP headers, [library terms](../LICENSES/KICAD-LIBRARIES.txt), [credits](../LICENSES/KICAD-CREDITS.txt) and [project notices](../LICENSES/NOTICE.txt).
Files under `sources/` describe local fit models. Check critical dimensions against the component drawing.
See [mounting hardware](#mounting-hardware) for the editable enclosure and board supports.

| STEP file in `models/` | PCB references | Source |
| --- | --- | --- |
| `AMASS_XT60-F_1x02_P7.2mm_Vertical.step` | J5 | `KiCad · Connector_AMASS.3dshapes/AMASS_XT60-F_1x02_P7.2mm_Vertical.step` |
| `CP_Radial_D12.5mm_P5.00mm.step` | C11, C13 | `KiCad · Capacitor_THT.3dshapes/CP_Radial_D12.5mm_P5.00mm.step` |
| `CP_Radial_D8.0mm_P3.50mm.step` | C_start1 | `KiCad · Capacitor_THT.3dshapes/CP_Radial_D8.0mm_P3.50mm.step` |
| `C_0603_1608Metric.step` | C14, C16, C17, C19, C25, C26, C28, C29, C30, C31, C32, C43, C44, C45, C47, C48, C49, C53 | `KiCad · Capacitor_SMD.3dshapes/C_0603_1608Metric.step` |
| `C_0805_2012Metric.step` | C5, C8, C12, C15, C18, C27, C33, C40, C41, C42, C46, C54 | `KiCad · Capacitor_SMD.3dshapes/C_0805_2012Metric.step` |
| `C_1206_3216Metric.step` | C6, C9, C39 | `KiCad · Capacitor_SMD.3dshapes/C_1206_3216Metric.step` |
| `C_1210_3225Metric.step` | C20, C21, C22, C23, C24, C34, C35, C36, C37 | `KiCad · Capacitor_SMD.3dshapes/C_1210_3225Metric.step` |
| `D_SMA.step` | D9, D13 | `KiCad · Diode_SMD.3dshapes/D_SMA.step` |
| `D_SMF.step` | D11, D12 | `KiCad · Diode_SMD.3dshapes/D_SMF.step` |
| `D_SOD-123.step` | D2, D10, D17, D18 | `KiCad · Diode_SMD.3dshapes/D_SOD-123.step` |
| `D_SOD-323.step` | D8, D15, D16 | `KiCad · Diode_SMD.3dshapes/D_SOD-323.step` |
| `ETD39 Transformer v9-3.step` | T1 | `Upstream · llc-converter/kicad/DC-DC 3D-Lib/ETD39 Transformer v9-3.step` |
| `LED_0603_1608Metric.step` | D1, D3, D4, D5, D6, D7 | `KiCad · LED_SMD.3dshapes/LED_0603_1608Metric.step` |
| `LLC_ASPI_4030S.step` | L1, L3 | `sources/LLC_ASPI_4030S.geo` |
| `LLC_Film_P27.5.step` | C1 | `sources/LLC_Film_P27.5.geo` |
| `LLC_Fuse_2410.step` | F3 | `sources/LLC_Fuse_2410.geo` |
| `LLC_Fuse_Clips_6.35x32.step` | F1 | `sources/LLC_Fuse_Clips_6.35x32.geo` |
| `LLC_Fuse_Holder_0154.step` | F2 | `sources/LLC_Fuse_Holder_0154.geo` |
| `LLC_HCM_1411.step` | L2 | `sources/LLC_HCM_1411.geo` |
| `LLC_Isolated_SIP7.step` | U1 | `sources/LLC_Isolated_SIP7.geo` |
| `LLC_MicroFit_2.step` | J3 | `sources/LLC_MicroFit_2.geo` |
| `LLC_MicroFit_3.step` | J1 | `sources/LLC_MicroFit_3.geo` |
| `LLC_PG-DSO-14_300mil.step` | U11 | `sources/LLC_PG-DSO-14_300mil.geo` |
| `LLC_SODFL5226.step` | D14 | `sources/LLC_SODFL5226.geo` |
| `LLC_TDSON_5x6.step` | Q8, Q9 | `sources/LLC_TDSON_5x6.geo` |
| `LLC_TO220_Staggered.step` | Q3, Q4 | `sources/LLC_TO220_Staggered.geo` |
| `LLC_VY1_D15_P10.step` | C4 | `sources/LLC_VY1_D15_P10.geo` |
| `LLC_WDFN8_2x2.step` | U5, U8 | `sources/LLC_WDFN8_2x2.geo` |
| `L_0603_1608Metric.step` | FB1 | `KiCad · Inductor_SMD.3dshapes/L_0603_1608Metric.step` |
| `PinHeader_1x02_P2.54mm_Vertical.step` | J2, J4, J8 | `KiCad · Connector_PinHeader_2.54mm.3dshapes/PinHeader_1x02_P2.54mm_Vertical.step` |
| `Potentiometer_Bourns_3296W_Vertical.step` | RV2 | `KiCad · Potentiometer_THT.3dshapes/Potentiometer_Bourns_3296W_Vertical.step` |
| `Potentiometer_Bourns_3314G_Vertical.step` | RV1 | `KiCad · Potentiometer_SMD.3dshapes/Potentiometer_Bourns_3314G_Vertical.step` |
| `R_0603_1608Metric.step` | R5, R7, R8, R9, R10, R11, R12, R15, R16, R17, R18, R21, R22, R23, R24, R25, R26, R27, R28, R29, R30, R31, R33, R34, R35, R36, R37, R38, R39, R40, R41, R43, R44, R45, R47, R48, R49, R50, R51, R52, R53, R55, R57, R59, R60, R61, R62, R63, R64, R65, R66, R67, R68, R69, R70, R75, TH2 | `KiCad · Resistor_SMD.3dshapes/R_0603_1608Metric.step` |
| `R_0805_2012Metric.step` | R2, R72 | `KiCad · Resistor_SMD.3dshapes/R_0805_2012Metric.step` |
| `R_1206_3216Metric.step` | R6, R13, R19, R32, R42, R46, R54, R56, R58 | `KiCad · Resistor_SMD.3dshapes/R_1206_3216Metric.step` |
| `R_2512_6332Metric.step` | R1, R71 | `KiCad · Resistor_SMD.3dshapes/R_2512_6332Metric.step` |
| `SO-4_4.4x2.3mm_P1.27mm.step` | U9 | `KiCad · Package_SO.3dshapes/SO-4_4.4x2.3mm_P1.27mm.step` |
| `SOIC-8-1EP_3.9x4.9mm_P1.27mm_EP2.29x3mm.step` | U3 | `KiCad · Package_SO.3dshapes/SOIC-8-1EP_3.9x4.9mm_P1.27mm_EP2.29x3mm.step` |
| `SOIC-8_3.9x4.9mm_P1.27mm.step` | U12 | `KiCad · Package_SO.3dshapes/SOIC-8_3.9x4.9mm_P1.27mm.step` |
| `SOT-23-6.step` | U4 | `KiCad · Package_TO_SOT_SMD.3dshapes/SOT-23-6.step` |
| `SOT-23-8.step` | U6, U10, U14 | `KiCad · Package_TO_SOT_SMD.3dshapes/SOT-23-8.step` |
| `SOT-23-dd5d1711.step` | Q1, Q2, Q5, Q6, Q7, U2, U7, U13 | `KiCad · Package_TO_SOT_SMD.3dshapes/SOT-23.step` |
| `TO-263-7_TabPin8.step` | Q10, Q11 | `KiCad · Package_TO_SOT_SMD.3dshapes/TO-263-7_TabPin8.step` |

## Mounting hardware

Open [llc-converter.kicad_pro](../llc-converter.kicad_pro) and select **Assembly** to inspect the supports, tray and cover in [llc-converter.FCStd](../llc-converter.FCStd).
The PCB outline spans 85.6 × 54 mm. Board thickness is 1.6 mm.

The insulating tray spans 99.6 × 68 × 15 mm and the clear service cover spans 99.6 × 68 × 3 mm (X × Y × Z).

Each row locates a mounting hole and lists the Assembly solids linked to that footprint.
Coordinates are in millimetres from the upper left of the PCB bounding box, with X increasing right and Y increasing down.

| Support | X | Y | Linked solids |
| --- | ---: | ---: | --- |
| H1 | 3.1 | 3.1 | board spacer, cover post, through bolt, socket head, foot |
| H2 | 82.5 | 3.1 | board spacer, cover post, through bolt, socket head, foot |
| H3 | 58.9 | 34.4 | board spacer, cover post, through bolt, socket head, foot |
| H4 | 3.1 | 50.9 | board spacer, cover post, through bolt, socket head, foot |
| H5 | 82.495 | 50.9 | board spacer, cover post, through bolt, socket head, foot |

Dimensions describe the example geometry, rounded to 0.001 mm. Verify clearances, fastener fit and insulation before fabrication.
