# LLC Converter model sources

Keep `models/` beside `llc-converter.kicad_pro`. The board and local footprints use `${KIPRJMOD}/models/` paths.
The [manifest](manifest.json) lists SHA-256 digests for the supplied STEP files and SPICE library.

## Electrical model

See [SPICE.md](SPICE.md) for the scope of `models/OpenPE_LLC.lib` and [SOURCING.csv](SOURCING.csv) for the fitted parts.

## Package geometry

KiCad paths identify the original package library. Preserve STEP headers, [library terms](KICAD-LIBRARIES.txt), [credits](KICAD-CREDITS.txt) and [project notices](NOTICE.txt).
Files under `sources/` describe local fit models. Check critical dimensions against the component drawing.
See [mounting hardware](MOUNTING-HARDWARE.md) for the editable enclosure and board supports.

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
