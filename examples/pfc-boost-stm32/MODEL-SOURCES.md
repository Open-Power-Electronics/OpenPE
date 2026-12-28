# Boost PFC model sources

Keep `models/` beside `pfc-boost-stm32.kicad_pro`. The board and local footprints use `${KIPRJMOD}/models/` paths.
The [manifest](manifest.json) lists SHA-256 digests for the supplied STEP files and SPICE library.

## Electrical model

See [SPICE.md](SPICE.md) for the scope of `models/OpenPE_PFC.lib` and [SOURCING.csv](SOURCING.csv) for the fitted parts.

## Package geometry

KiCad paths identify the original package library. Preserve STEP headers, [library terms](KICAD-LIBRARIES.txt), [credits](KICAD-CREDITS.txt) and [project notices](NOTICE.txt).
Files under `sources/` describe local fit models. Check critical dimensions against the component drawing.
See [mounting hardware](MOUNTING-HARDWARE.md) for the editable enclosure and board supports.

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
