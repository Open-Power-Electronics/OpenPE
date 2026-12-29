# BLDC Inverter

[Open project](../bldc-inverter.kicad_pro) · [Parts list](SOURCING.csv) · [Model inventory](manifest.json) · [Notices](../LICENSES/NOTICE.txt)

[Transient simulation](#transient-simulation) · [Component selection](#component-selection) · [Model sources](#model-sources) · [Mounting hardware](#mounting-hardware)

## Transient simulation

**10 ms · 400 ns maximum step** · OpenPE with bundled ngspice 47

Open [bldc-inverter.kicad_pro](../bldc-inverter.kicad_pro) as a complete project. Keep the drawings and the models directory together. The virtual sources and loads are in the dashed frame at the top of the schematic.

Open **SPICE** to see the project models. If the project includes a matching completed run in `schematic-spice/`, OpenPE restores the timing and output waveform automatically. The saved files are local analysis results. Opening them never starts a simulation.

For a new experiment use **Save as**. Click the body of V1 to probe its current and select **Run**. Use **+ (Add waveform)** in the waveform header to add the signals below. A run without a probe can finish with the waveform dock hidden.

### Experiment

A 24 V bus with 50 mΩ source resistance feeds the three half bridges. Each phase at J3 has 1.2 Ω, 550 µH and a 3 V peak, 200 Hz back EMF. The star point floats.

Plot V(Phase U–V), I(L901), I(L902) and I(L903). The last 5 ms cover one electrical period. Each winding should carry 2.1–3 A RMS. The three instantaneous winding currents should sum to less than 10 µA in magnitude.

The timer produces 20 kHz sinusoidal PWM with dead time. The gate drivers and bootstrap supplies are connected. The bias supply starts charged. Rotor speed is fixed. The sensor, clock and CAN models represent idle loads. No closed-loop motor firmware or mechanical dynamics are included.

### Model scope

OpenPE compiles all schematic pages and the native simulation settings. The bench is excluded from manufacturing. Connectors are terminal anchors. Unused pins, unpopulated options and mechanical details have no internal conduction unless explicitly modelled. The control equivalents represent the stated operating case at nominal temperature. The waveforms do not establish manufacturer accuracy or safe operating limits.

Edit source parameters and supported passive values in Properties. Duration and maximum step are in the SPICE dialog. Changes to required connections or model bindings can take the circuit outside its reviewed profile. The project uses one verified local SPICE library.

- [models/OpenPE_BLDC.lib](../models/OpenPE_BLDC.lib) · SHA-256 `d54cd05aee1d27e9c17c874be296d636a3127c390d6e9cc35174650544d78c18`

From the OpenPE source checkout, `npm run simulation:check-power -- bldc-inverter` runs the offline acceptance case with the bundled solver. The report in `test-results/power-simulations/bldc-inverter/summary.json` uses the full-resolution native time grid. Display traces are reduced for viewing.

The hardware terms are in [LICENSE.txt](../LICENSES/LICENSE.txt). OpenPE-authored standalone SPICE libraries use [Apache-2.0](../LICENSES/LICENSE-OpenPE.txt). Preserve the source notices of any upstream libraries.

## Component selection

**嘉立创EDA/EasyEDA官方库（JLCEDA/EasyEDA Official Library）** · [JLCEDA](https://lceda.cn/) · [EasyEDA](https://easyeda.com)

See [JLCEDA-NOTICE.txt](../LICENSES/JLCEDA-NOTICE.txt) for the full catalog attribution and [NOTICE.txt](../LICENSES/NOTICE.txt) for hardware provenance. Library rights remain with their respective owners.

### How to read the inventory

[SOURCING.csv](SOURCING.csv) lists every reference once across the complete drawing set. 83 reference positions have 36 distinct order codes. The last identity check was on 2026-12-23 UTC. These are selection records, not stock, price or assembly guarantees.

In OpenPE, select the JLCPCB catalog in the component chooser. Search by the exact LCSC Part # and compare the manufacturer, part number and package. A row marked LCSC uses the OpenPE LCSC pricing provider by exact manufacturer part number. Package text is left blank when the provider gives no package.

The native symbol and its linked footprint carry the order code. The KiCad footprint column identifies the installed KiCad land pattern. Alternate library pin counts can include mounting pegs, shared terminals, exposed pads and test features. Inspect pin one, lead forming, ratings, polarity and clearances before hardware use.

Simulation-only parts, mounting holes, copper features and unspecified DNP positions have no order code. Valued DNP options keep their selection for reference. Off-board accessories are listed separately from placement data.

### Assembly notes

The three half bridges use BSC028N06LS3 G and IR2104STRPBF. Keep the shared drain pads and the SOT-89 tab on the ground net of U2. Check the connector orientation against the U/V/W markings at J3.

U3 is the STM32G431KBT6. U7 and U8 are the MT6701CT-STD and TCAN332GDR. The project does not include firmware or a motor assembly.

This is an unqualified study for offline simulation and inspection. The enclosure and markings are illustrative.

## Model sources

Keep `models/` beside `bldc-inverter.kicad_pro`. The board and local footprints use `${KIPRJMOD}/models/` paths.
The [manifest](manifest.json) lists SHA-256 digests for the supplied STEP files and SPICE library.

### Electrical model

See [Transient simulation](#transient-simulation) for the scope of `models/OpenPE_BLDC.lib` and [SOURCING.csv](SOURCING.csv) for the fitted parts.

### Package geometry

KiCad paths identify the original package library. Preserve STEP headers, [library terms](../LICENSES/KICAD-LIBRARIES.txt), [credits](../LICENSES/KICAD-CREDITS.txt) and [project notices](../LICENSES/NOTICE.txt).
Files under `sources/` describe local fit models. Check critical dimensions against the component drawing.
See [mounting hardware](#mounting-hardware) for the editable enclosure and board supports.

| STEP file in `models/` | PCB references | Source |
| --- | --- | --- |
| `CP_Elec_8x10.5.step` | C1, C2 | `KiCad · Capacitor_SMD.3dshapes/CP_Elec_8x10.5.step` |
| `C_0603_1608Metric.step` | C4, C7, C8, C9, C10, C11, C12, C14, C15, C16, C17, C18, C20, C21, C22, C23, C25, C26, C27, C28, C30, C31, C32, C33, C34 | `KiCad · Capacitor_SMD.3dshapes/C_0603_1608Metric.step` |
| `C_0805_2012Metric.step` | C3, C5, C6, C13, C19, C24, C29 | `KiCad · Capacitor_SMD.3dshapes/C_0805_2012Metric.step` |
| `Crystal_SMD_3225-4Pin_3.2x2.5mm.step` | Y1 | `KiCad · Crystal.3dshapes/Crystal_SMD_3225-4Pin_3.2x2.5mm.step` |
| `D_SMA.step` | D1 | `KiCad · Diode_SMD.3dshapes/D_SMA.step` |
| `D_SOD-123.step` | D2, D3, D4 | `KiCad · Diode_SMD.3dshapes/D_SOD-123.step` |
| `JST_GH_SM03B-GHS-TB_1x03-1MP_P1.25mm_Horizontal.step` | J4, J5 | `KiCad · Connector_JST.3dshapes/JST_GH_SM03B-GHS-TB_1x03-1MP_P1.25mm_Horizontal.step` |
| `LED_0603_1608Metric.step` | D5, D6, D7 | `KiCad · LED_SMD.3dshapes/LED_0603_1608Metric.step` |
| `LQFP-32_7x7mm_P0.8mm.step` | U3 | `KiCad · Package_QFP.3dshapes/LQFP-32_7x7mm_P0.8mm.step` |
| `L_0603_1608Metric.step` | FB1 | `KiCad · Inductor_SMD.3dshapes/L_0603_1608Metric.step` |
| `L_Changjiang_FNR4030S.step` | L1 | `KiCad · Inductor_SMD.3dshapes/L_Changjiang_FNR4030S.step` |
| `PinHeader_2x05_P1.27mm_Vertical_SMD.step` | J2 | `KiCad · Connector_PinHeader_1.27mm.3dshapes/PinHeader_2x05_P1.27mm_Vertical_SMD.step` |
| `R_0603_1608Metric.step` | R1, R2, R4, R5, R7, R8, R10, R11, R12, R13, R14, R15, R16, R17, R18, TH1 | `KiCad · Resistor_SMD.3dshapes/R_0603_1608Metric.step` |
| `R_2512_6332Metric.step` | R3, R6, R9 | `KiCad · Resistor_SMD.3dshapes/R_2512_6332Metric.step` |
| `SO-8_3.9x4.9mm_P1.27mm.step` | U7 | `KiCad · Package_SO.3dshapes/SO-8_3.9x4.9mm_P1.27mm.step` |
| `SOIC-8_3.9x4.9mm_P1.27mm.step` | U4, U5, U6, U8 | `KiCad · Package_SO.3dshapes/SOIC-8_3.9x4.9mm_P1.27mm.step` |
| `SOT-89-3.step` | U2 | `KiCad · k/design/EMC_Demo.3dshapes/SOT-89-3.step` |
| `SW_SPDT_PCM12.step` | SW1 | `KiCad · Button_Switch_SMD.3dshapes/SW_SPDT_PCM12.step` |
| `TDSON-8-1.step` | Q1, Q2, Q3, Q4, Q5, Q6 | `KiCad · Package_TO_SOT_SMD.3dshapes/TDSON-8-1.step` |
| `TSOT-23-6.step` | U1 | `KiCad · Package_TO_SOT_SMD.3dshapes/TSOT-23-6.step` |
| `maixu_mx126_5.0_02p.step` | J1 | `sources/maixu_mx126_5.0_02p.geo` |
| `maixu_mx126_5.0_03p.step` | J3 | `sources/maixu_mx126_5.0_03p.geo` |

## Mounting hardware

Open [bldc-inverter.kicad_pro](../bldc-inverter.kicad_pro) and select **Assembly** to inspect the supports, tray and cover in [bldc-inverter.FCStd](../bldc-inverter.FCStd).
The PCB outline spans 84 × 66 mm. Board thickness is 1.6 mm.

The insulating tray spans 98 × 80 × 25 mm and the clear service cover spans 98 × 80 × 3 mm (X × Y × Z).

Each row locates a mounting hole and lists the Assembly solids linked to that footprint.
Coordinates are in millimetres from the upper left of the PCB bounding box, with X increasing right and Y increasing down.

| Support | X | Y | Linked solids |
| --- | ---: | ---: | --- |
| H1 | 4.6 | 4.6 | board spacer, cover post, through bolt, socket head, foot |
| H2 | 79.4 | 4.6 | board spacer, cover post, through bolt, socket head, foot |
| H3 | 4.6 | 61.4 | board spacer, cover post, through bolt, socket head, foot |
| H4 | 79.4 | 61.4 | board spacer, cover post, through bolt, socket head, foot |

Dimensions describe the example geometry, rounded to 0.001 mm. Verify clearances, fastener fit and insulation before fabrication.
