# Synchronous SEPIC

[Open project](../synchronous-sepic.kicad_pro) · [Parts list](SOURCING.csv) · [Model inventory](manifest.json) · [Notices](../LICENSES/NOTICE.txt)

[Transient simulation](#transient-simulation) · [Component selection](#component-selection) · [Model sources](#model-sources) · [Mounting hardware](#mounting-hardware)

## Transient simulation

**6 ms, 50 ns maximum step** · OpenPE with bundled ngspice 47

Open [synchronous-sepic.kicad_pro](../synchronous-sepic.kicad_pro) as a complete project. Keep the drawings and the models directory together. The virtual sources and loads are in the dashed frame at the top of the schematic.

Open **SPICE** to see the project models. If the project includes a matching completed run in `schematic-spice/`, OpenPE restores the timing and output waveform automatically. The saved files are local analysis results. Opening them never starts a simulation.

For a new experiment use **Save as**. Click the body of V1 to probe its current and select **Run**. Use **+ (Add waveform)** in the waveform header to add the signals below. A run without a probe can finish with the waveform dock hidden.

### Experiment

The 9 V bench drives two coupled 6.8 µH windings (k = 0.98). R3 and R4 are 10 mΩ Kelvin shunts. RV2 contributes 108.9 kΩ in series with R5. The SS voltage ramps both the duty feed-forward and the error amplifier reference over 0–3 V. The 300 kHz clock and pot settings are fixed assumptions. The 12 Ω output sees a 0.25 A step from 4 to 4.5 ms. R1 is unpopulated. Values follow the schematic when the old board fields differ.

Plot V(Output), I(I1) and V(BG). This study uses OpenPE behavioural subcircuits. No MCU or firmware is required.

### Model scope

OpenPE compiles all schematic pages and the native simulation settings. The bench is excluded from manufacturing. Connectors are terminal anchors. Unused pins, unpopulated options and mechanical details have no internal conduction unless explicitly modelled. The control equivalents represent the stated operating case at nominal temperature. The waveforms do not establish manufacturer accuracy or safe operating limits.

Edit source parameters and supported passive values in Properties. Duration and maximum step are in the SPICE dialog. Changes to required connections or model bindings can take the circuit outside its reviewed profile. The project uses one verified local SPICE library.

- [models/OpenPE_SEPIC.lib](../models/OpenPE_SEPIC.lib) · SHA-256 `f9d502a3002c39ac41b43ead10dbbff509cf0ea41185ba3de576ad7890e565a8`

From the OpenPE source checkout, `npm run simulation:check-power -- synchronous-sepic` runs the offline acceptance case with the bundled solver. The report in `test-results/power-simulations/synchronous-sepic/summary.json` uses the full-resolution native time grid. Display traces are reduced for viewing.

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

Keep `models/` beside `synchronous-sepic.kicad_pro`. The board and local footprints use `${KIPRJMOD}/models/` paths.
The [manifest](manifest.json) lists SHA-256 digests for the supplied STEP files and SPICE library.

### Electrical model

See [Transient simulation](#transient-simulation) for the scope of `models/OpenPE_SEPIC.lib` and [SOURCING.csv](SOURCING.csv) for the fitted parts.

### Package geometry

KiCad paths identify the original package library. Preserve STEP headers, [library terms](../LICENSES/KICAD-LIBRARIES.txt), [credits](../LICENSES/KICAD-CREDITS.txt) and [project notices](../LICENSES/NOTICE.txt).
Files under `sources/` describe local fit models. Check critical dimensions against the component drawing.
See [mounting hardware](#mounting-hardware) for the editable enclosure and board supports.

| STEP file in `models/` | PCB references | Source |
| --- | --- | --- |
| `CP_Elec_10x12.5.step` | C11, C12, C13 | `KiCad · Capacitor_SMD.3dshapes/CP_Elec_10x12.5.step` |
| `C_0805_2012Metric.step` | C3, C4, C5, C6, C20, C21, C22, C23, C24, C25 | `KiCad · Capacitor_SMD.3dshapes/C_0805_2012Metric.step` |
| `C_1206_3216Metric.step` | C1, C2, C7, C8, C9, C10, C14, C15, C16, C17, C18, C19 | `KiCad · Capacitor_SMD.3dshapes/C_1206_3216Metric.step` |
| `D_SMC.step` | D1 | `KiCad · Diode_SMD.3dshapes/D_SMC.step` |
| `D_SOD-123.step` | U2, U3 | `KiCad · Diode_SMD.3dshapes/D_SOD-123.step` |
| `HTSSOP-20-1EP_4.4x6.5mm_P0.65mm_EP3.4x6.5mm_Mask2.75x3.43mm.step` | U1 | `KiCad · Package_SO.3dshapes/HTSSOP-20-1EP_4.4x6.5mm_P0.65mm_EP3.4x6.5mm_Mask2.75x3.43mm.step` |
| `LED_0805_2012Metric_Castellated.step` | D2, D3, D4 | `KiCad · LED_SMD.3dshapes/LED_0805_2012Metric_Castellated.step` |
| `PinHeader_1x02_P2.54mm_Vertical.step` | JP1 | `KiCad · Connector_PinHeader_2.54mm.3dshapes/PinHeader_1x02_P2.54mm_Vertical.step` |
| `Potentiometer_Bourns_3296W_Vertical.step` | RV2 | `KiCad · Potentiometer_THT.3dshapes/Potentiometer_Bourns_3296W_Vertical.step` |
| `R_0805_2012Metric.step` | R2, R5, R6, R7, R8, R9, R10, R11 | `KiCad · Resistor_SMD.3dshapes/R_0805_2012Metric.step` |
| `R_2512_6332Metric.step` | R3, R4 | `KiCad · Resistor_SMD.3dshapes/R_2512_6332Metric.step` |
| `SEPIC_F1.step` | F1 | `sources/SEPIC_F1.geo` |
| `SEPIC_J1.step` | J1, J2 | `sources/SEPIC_J1.geo` |
| `SEPIC_L1.step` | L1 | `sources/SEPIC_L1.geo` |
| `SEPIC_RV1.step` | RV1, RV3 | `sources/SEPIC_RV1.geo` |
| `TDSON-8-1.step` | Q1, Q2 | `KiCad · Package_TO_SOT_SMD.3dshapes/TDSON-8-1.step` |

## Mounting hardware

Open [synchronous-sepic.kicad_pro](../synchronous-sepic.kicad_pro) and select **Assembly** to inspect the supports, tray and cover in [synchronous-sepic.FCStd](../synchronous-sepic.FCStd).
The PCB outline spans 100 × 50 mm. Board thickness is 1.6 mm.

The recessed tray spans 118 × 68 × 27 mm and the clear service cover spans 118 × 68 × 3 mm (X × Y × Z).

Each row locates a mounting hole and lists the Assembly solids linked to that footprint.
Coordinates are in millimetres from the upper left of the PCB bounding box, with X increasing right and Y increasing down.

| Support | X | Y | Linked solids |
| --- | ---: | ---: | --- |
| H1 | 4 | 4 | spacer, stud, retainer |
| H2 | 96 | 46 | spacer, stud, retainer |
| H3 | 96 | 4 | spacer, stud, retainer |
| H4 | 4 | 46 | spacer, stud, retainer |

Dimensions describe the example geometry, rounded to 0.001 mm. Verify clearances, fastener fit and insulation before fabrication.
