# Boost PFC

[Open project](../boost-pfc.kicad_pro) · [Parts list](SOURCING.csv) · [Model inventory](manifest.json) · [Notices](../LICENSES/NOTICE.txt)

[Transient simulation](#transient-simulation) · [Component selection](#component-selection) · [Model sources](#model-sources) · [Mounting hardware](#mounting-hardware)

## Transient simulation

**20 ms · 400 ns maximum step** · OpenPE with bundled ngspice 47

Open [boost-pfc.kicad_pro](../boost-pfc.kicad_pro) as a complete project. Keep the drawings and the models directory together. The virtual sources and loads are in the dashed frame at the top of the schematic.

Open **SPICE** to see the project models. If the project includes a matching completed run in `schematic-spice/`, OpenPE restores the timing and output waveform automatically. The saved files are local analysis results. Opening them never starts a simulation.

For a new experiment use **Save as**. Click the body of V1 to probe its current and select **Run**. Use **+ (Add waveform)** in the waveform header to add the signals below. A run without a probe can finish with the waveform dock hidden.

### Experiment

V1 supplies a 311 V peak, 50 Hz sine wave through 0.5 Ω. R902 loads the bus with 1.5 kΩ. I1 adds 50 mA from 10 ms to 15 ms. The DC link starts at 380 V with the auxiliary supply active.

Plot V(Line), −I(V1), V(Gate / source) and V(DC bus). The sign follows power delivered by the line. The one-cycle check requires both current polarities, active gate pulses, a power factor above 0.88 and a final-window bus mean of 365–395 V.

J5 models the commands, PWM and feedback of the plug-in DKX controller at the socket. A1 is its off-board ordering reference. J7 models the single on-module regulator. The check monitors V(Controller input) and V(Logic supply) for 5 V and 3.3 V within ±5% from 1 ms onwards. The driver, shunt, comparator, latch, contacts and bridge remain electrical devices. No controller firmware, relay dynamics, conducted EMI or cold-start qualification is included.

### Model scope

OpenPE compiles all schematic pages and the native simulation settings. The bench is excluded from manufacturing. Connectors are terminal anchors. Unused pins, unpopulated options and mechanical details have no internal conduction unless explicitly modelled. The control equivalents represent the stated operating case at nominal temperature. The waveforms do not establish manufacturer accuracy or safe operating limits.

Edit source parameters and supported passive values in Properties. Duration and maximum step are in the SPICE dialog. Changes to required connections or model bindings can take the circuit outside its reviewed profile. The project uses one verified local SPICE library.

- [models/OpenPE_PFC.lib](../models/OpenPE_PFC.lib) · SHA-256 `876206ea5993d24dc9843d0e430ed46c05aa2e046e7b4d2c8406cfadcab7730c`

From the OpenPE source checkout, `npm run simulation:check-power -- boost-pfc` runs the offline acceptance case with the bundled solver. The report in `test-results/power-simulations/boost-pfc/summary.json` uses the full-resolution native time grid. Display traces are reduced for viewing.

The hardware terms are in [CERN-OHL-S-2.0.txt](../LICENSES/CERN-OHL-S-2.0.txt). OpenPE-authored standalone SPICE libraries use [Apache-2.0](../LICENSES/LICENSE-OpenPE.txt). Preserve the source notices of any upstream libraries.

## Component selection

**嘉立创EDA/EasyEDA官方库（JLCEDA/EasyEDA Official Library）** · [JLCEDA](https://lceda.cn/) · [EasyEDA](https://easyeda.com)

See [JLCEDA-NOTICE.txt](../LICENSES/JLCEDA-NOTICE.txt) for the full catalog attribution and [NOTICE.txt](../LICENSES/NOTICE.txt) for hardware provenance. Library rights remain with their respective owners.

### How to read the inventory

[SOURCING.csv](SOURCING.csv) lists every reference once across the complete drawing set. 82 reference positions have 47 distinct order codes. The last identity check was on 2026-12-23 UTC. These are selection records, not stock, price or assembly guarantees.

In OpenPE, select the JLCPCB catalog in the component chooser. Search by the exact LCSC Part # and compare the manufacturer, part number and package. A row marked LCSC uses the OpenPE LCSC pricing provider by exact manufacturer part number. Package text is left blank when the provider gives no package.

The native symbol and its linked footprint carry the order code. The KiCad footprint column identifies the installed KiCad land pattern. Alternate library pin counts can include mounting pegs, shared terminals, exposed pads and test features. Inspect pin one, lead forming, ratings, polarity and clearances before hardware use.

Simulation-only parts, mounting holes, copper features and unspecified DNP positions have no order code. Valued DNP options keep their selection for reference. Off-board accessories are listed separately from placement data.

### Assembly notes

L1 uses the [Murata 1422514C dimensions](https://docs.rs-online.com/6760/0900766b81675048.pdf#page=1), with 28.7 mm lead spacing and 1.3 mm holes. C11/C12 use [Panasonic ECWFA2J105J](https://industrial.panasonic.com/jp/products/pt/film-cap-electroequip/models/ECWFA2J105J) at 22.5 mm. R1 is a 330 Ω Vishay AC05 at 25.4 mm. The footprints, adjacent routes, copper and fit models follow those choices.

K1/K2 are [Songle SRD-12VDC-SL-C](https://s3.amazonaws.com/snapeda/datasheet/SRD-12VDC-SL-C_Songle_Relay.pdf#page=2) with 12 V coils. The five 1.3 mm holes use the Form C arrangement. The AC marking does not establish a DC interruption rating at this bus voltage. Do not energize this study.

A1 is the external [LCKFB-DKX-STM32F103C8T6 board](https://item.szlcsc.com/24005615.html) C22396880. Its two 20-pin headers face the component side to mate with J5 and J7. The [kit guide](https://wiki.lckfb.com/zh-hans/dkx-stm32f103c8t6/beginner/) shows the loose headers. The carrier requires inverted installation with USB-C facing L1. Read [the pin map](A1-PINOUT.csv) from the USB-C end. Check the module revision and clearances separately. Leave USB and SWD disconnected.

U4 feeds 5 V to J7.18. The A1 regulator shown on page 2 of the C22396880 product sheet supplies the 3.3 V logic rail at J7.20 and J5.3. Leave the alternate U7 unpopulated to avoid driving the same rail twice. Its part number is retained as a DNP option. The available output current, headroom and thermal margins of the module require hardware review.

J5/J7 are the two Samtec socket rows. C3/C20/C21/C22/C27 and R2/R22/R37 are unspecified DNP sites. No electrical values or order codes are assigned to these eight sites.

This is an unqualified study for offline simulation and inspection. The enclosure and markings are illustrative.

## Model sources

Keep `models/` beside `boost-pfc.kicad_pro`. The board and local footprints use `${KIPRJMOD}/models/` paths.
The [manifest](manifest.json) lists SHA-256 digests for the supplied STEP files and SPICE library.

### Electrical model

See [Transient simulation](#transient-simulation) for the scope of `models/OpenPE_PFC.lib` and [SOURCING.csv](SOURCING.csv) for the fitted parts.

### Package geometry

KiCad paths identify the original package library. Preserve STEP headers, [library terms](../LICENSES/KICAD-LIBRARIES.txt), [credits](../LICENSES/KICAD-CREDITS.txt) and [project notices](../LICENSES/NOTICE.txt).
Files under `sources/` describe local fit models. Check critical dimensions against the component drawing.
See [mounting hardware](#mounting-hardware) for the editable enclosure and board supports.

| STEP file in `models/` | PCB references | Source |
| --- | --- | --- |
| `1422514C_D31.1mm_P28.70mm.step` | L1 | `sources/1422514C_D31.1mm_P28.70mm.geo` |
| `AC05_D7.5x18mm_P25.40mm.step` | R1 | `sources/AC05_D7.5x18mm_P25.40mm.geo` |
| `CP_Radial_D18.0mm_P7.50mm.step` | C23, C24 | `KiCad · Capacitor_THT.3dshapes/CP_Radial_D18.0mm_P7.50mm.step` |
| `C_1206_3216Metric.step` | C1, C2, C4, C5, C6, C7, C8, C20, C21, C26, C27, C28, C29, C31, C32, C33, C34 | `KiCad · Capacitor_SMD.3dshapes/C_1206_3216Metric.step` |
| `C_1812_4532Metric.step` | C3, C22 | `KiCad · Capacitor_SMD.3dshapes/C_1812_4532Metric.step` |
| `C_Rect_L18.0mm_W6.0mm_P15.00mm_FKS3_FKP3.step` | C17, C19 | `KiCad · Capacitor_THT.3dshapes/C_Rect_L18.0mm_W6.0mm_P15.00mm_FKS3_FKP3.step` |
| `Converter_ACDC_Hi-Link_HLK-PMxx.step` | PS1 | `KiCad · Converter_ACDC.3dshapes/Converter_ACDC_Hi-Link_HLK-PMxx.step` |
| `DKX_F103_2x20_Inverted.step` | J5 | `sources/pfc-module-step.ts` |
| `D_SMA.step` | D17, D18, D19 | `KiCad · Diode_SMD.3dshapes/D_SMA.step` |
| `D_SOD-123.step` | D5, D6 | `KiCad · Diode_SMD.3dshapes/D_SOD-123.step` |
| `Diode_Bridge_Vishay_GBU.step` | D16 | `KiCad · Diode_THT.3dshapes/Diode_Bridge_Vishay_GBU.step` |
| `ECWFA2J105J_26x11.1mm_P22.50mm.step` | C11, C12 | `sources/ECWFA2J105J_26x11.1mm_P22.50mm.geo` |
| `JST_PH_B4B-PH-K_1x04_P2.00mm_Vertical.step` | J14 | `KiCad · Connector_JST.3dshapes/JST_PH_B4B-PH-K_1x04_P2.00mm_Vertical.step` |
| `JST_XH_B2B-XH-A_1x02_P2.50mm_Vertical.step` | J11 | `KiCad · Connector_JST.3dshapes/JST_XH_B2B-XH-A_1x02_P2.50mm_Vertical.step` |
| `JST_XH_B5B-XH-A_1x05_P2.50mm_Vertical.step` | J2 | `KiCad · Connector_JST.3dshapes/JST_XH_B5B-XH-A_1x05_P2.50mm_Vertical.step` |
| `PinSocket_1x20_P2.54mm_Vertical_SMD_Pin1Left.step` | J5, J7 | `KiCad · Connector_PinSocket_2.54mm.3dshapes/PinSocket_1x20_P2.54mm_Vertical_SMD_Pin1Left.step` |
| `R_1206_3216Metric.step` | R3, R4, R5, R6, R7, R8, R15, R16, R17, R19, R21, R23, R24, R25, R26, R27, R28, R29, R30, R31, R33, R34, R35, R36, R37, R38, R39, R40 | `KiCad · Resistor_SMD.3dshapes/R_1206_3216Metric.step` |
| `R_2512_6332Metric.step` | R2, R20, R22 | `KiCad · Resistor_SMD.3dshapes/R_2512_6332Metric.step` |
| `SOIC-14_3.9x8.7mm_P1.27mm.step` | U1, U5 | `KiCad · Package_SO.3dshapes/SOIC-14_3.9x8.7mm_P1.27mm.step` |
| `SOIC-8_3.9x4.9mm_P1.27mm.step` | U3 | `KiCad · Package_SO.3dshapes/SOIC-8_3.9x4.9mm_P1.27mm.step` |
| `SOT-223.step` | U4, U7 | `KiCad · Package_TO_SOT_SMD.3dshapes/SOT-223.step` |
| `SOT-23-5.step` | U2, U6 | `KiCad · Package_TO_SOT_SMD.3dshapes/SOT-23-5.step` |
| `SOT-23-dd5d1711.step` | D1, D2, D3, Q4, Q5, Q6 | `KiCad · Package_TO_SOT_SMD.3dshapes/SOT-23.step` |
| `Songle_SRD-12VDC-SL-C.step` | K1, K2 | `sources/Songle_SRD-12VDC-SL-C.geo` |
| `TO-220-2_Horizontal_TabUp.step` | D15 | `KiCad · Package_TO_SOT_THT.3dshapes/TO-220-2_Horizontal_TabUp.step` |
| `TO-220-3_Horizontal_TabUp.step` | Q3 | `KiCad · Package_TO_SOT_THT.3dshapes/TO-220-3_Horizontal_TabUp.step` |
| `TerminalBlock_Phoenix_MKDS-1,5-2-5.08_1x02_P5.08mm_Horizontal.step` | J1, J10 | `KiCad · TerminalBlock_Phoenix.3dshapes/TerminalBlock_Phoenix_MKDS-1,5-2-5.08_1x02_P5.08mm_Horizontal.step` |

## Mounting hardware

Open [boost-pfc.kicad_pro](../boost-pfc.kicad_pro) and select **Assembly** to inspect the supports, tray and cover in [boost-pfc.FCStd](../boost-pfc.FCStd).
The PCB outline spans 100 × 100 mm. Board thickness is 1.6 mm.

The insulating tray spans 122 × 112 × 31.2 mm and the clear service cover spans 122 × 112 × 3 mm (X × Y × Z).

The board rests on edge saddles. Each row locates a saddle centre, which can lie outside the PCB outline. These positions are not drill targets.
Coordinates are in millimetres from the upper left of the PCB bounding box, with X increasing right and Y increasing down.

| Support | X | Y | Saddle X × Y × Z (mm) |
| --- | ---: | ---: | --- |
| Station 1 lower saddle | -2.75 | 28 | 9 × 6 × 18 |
| Station 2 lower saddle | 102.75 | 28 | 9 × 6 × 18 |
| Station 3 lower saddle | -2.75 | 94 | 9 × 6 × 18 |
| Station 4 lower saddle | 102.75 | 90 | 9 × 6 × 18 |

Dimensions describe the example geometry, rounded to 0.001 mm. Verify clearances, fastener fit and insulation before fabrication.
