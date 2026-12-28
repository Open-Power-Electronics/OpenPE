# BLDC Inverter model sources

Keep `models/` beside `bldc-inverter.kicad_pro`. The board and local footprints use `${KIPRJMOD}/models/` paths.
The [manifest](manifest.json) lists SHA-256 digests for the supplied STEP files and SPICE library.

## Electrical model

See [SPICE.md](SPICE.md) for the scope of `models/OpenPE_BLDC.lib` and [SOURCING.csv](SOURCING.csv) for the fitted parts.

## Package geometry

KiCad paths identify the original package library. Preserve STEP headers, [library terms](KICAD-LIBRARIES.txt), [credits](KICAD-CREDITS.txt) and [project notices](NOTICE.txt).
Files under `sources/` describe local fit models. Check critical dimensions against the component drawing.
See [mounting hardware](MOUNTING-HARDWARE.md) for the editable enclosure and board supports.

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
