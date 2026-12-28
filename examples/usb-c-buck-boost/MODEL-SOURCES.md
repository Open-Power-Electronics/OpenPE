# USB-C Buck-Boost model sources

Keep `models/` beside `usb-c-buck-boost.kicad_pro`. The board and local footprints use `${KIPRJMOD}/models/` paths.
The [manifest](manifest.json) lists SHA-256 digests for the supplied STEP files and SPICE library.

## Electrical model

See [SPICE.md](SPICE.md) for the scope of `models/OpenPE_USB.lib` and [SOURCING.csv](SOURCING.csv) for the fitted parts.

## Package geometry

KiCad paths identify the original package library. Preserve STEP headers, [library terms](KICAD-LIBRARIES.txt), [credits](KICAD-CREDITS.txt) and [project notices](NOTICE.txt).
Files under `sources/` describe local fit models. Check critical dimensions against the component drawing.
See [mounting hardware](MOUNTING-HARDWARE.md) for the editable enclosure and board supports.

| STEP file in `models/` | PCB references | Source |
| --- | --- | --- |
| `CP_Elec_10x10.step` | C28, C33 | `KiCad · Capacitor_SMD.3dshapes/CP_Elec_10x10.step` |
| `C_0603_1608Metric.step` | C1, C2, C3, C4, C5, C7, C10, C12, C13, C15, C16, C17, C18, C19, C20, C21, C22, C23, C34, C35, C39, C40, C41 | `KiCad · Capacitor_SMD.3dshapes/C_0603_1608Metric.step` |
| `C_0805_2012Metric.step` | C8, C9, C11, C14, C37, C38 | `KiCad · Capacitor_SMD.3dshapes/C_0805_2012Metric.step` |
| `C_1206_3216Metric.step` | C6, C24, C25, C26, C27, C29, C30, C31, C32, C36 | `KiCad · Capacitor_SMD.3dshapes/C_1206_3216Metric.step` |
| `D_SMB.step` | D1, D6 | `KiCad · Diode_SMD.3dshapes/D_SMB.step` |
| `D_SOD-123.step` | D2, D3, D4, D5 | `KiCad · Diode_SMD.3dshapes/D_SOD-123.step` |
| `ESP32-S3-WROOM-1.step` | U4 | `KiCad · RF_Module.3dshapes/ESP32-S3-WROOM-1.step` |
| `HTSSOP-28-1EP_4.4x9.7mm_P0.65mm_EP3.4x9.5mm.step` | U5 | `KiCad · Package_SO.3dshapes/HTSSOP-28-1EP_4.4x9.7mm_P0.65mm_EP3.4x9.5mm.step` |
| `LED_0603_1608Metric.step` | D7, D8, D9 | `KiCad · LED_SMD.3dshapes/LED_0603_1608Metric.step` |
| `L_Changjiang_FNR4030S.step` | L3 | `KiCad · Inductor_SMD.3dshapes/L_Changjiang_FNR4030S.step` |
| `L_Coilcraft_XAL7070-XXX.step` | L2 | `KiCad · Inductor_SMD.3dshapes/L_Coilcraft_XAL7070-XXX.step` |
| `L_Sunlord_SWPA4030S.step` | L1 | `KiCad · Inductor_SMD.3dshapes/L_Sunlord_SWPA4030S.step` |
| `PinHeader_1x04_P2.54mm_Vertical.step` | J3 | `KiCad · Connector_PinHeader_2.54mm.3dshapes/PinHeader_1x04_P2.54mm_Vertical.step` |
| `QFN-24-1EP_4x4mm_P0.5mm_EP2.7x2.7mm.step` | U1 | `KiCad · Package_DFN_QFN.3dshapes/QFN-24-1EP_4x4mm_P0.5mm_EP2.7x2.7mm.step` |
| `R_0603_1608Metric.step` | R1, R3, R4, R5, R6, R7, R8, R9, R10, R11, R12, R13, R14, R15, R16, R17, R18, R19, R20, R21, R22, R23, R24, R26, R28, R29, R30, R31, R32, R33, R34, R35, R36, R37, R38, R39, R40, R41, R42 | `KiCad · Resistor_SMD.3dshapes/R_0603_1608Metric.step` |
| `R_1206_3216Metric.step` | R2, R25, R27 | `KiCad · Resistor_SMD.3dshapes/R_1206_3216Metric.step` |
| `SOT-23-6.step` | U2, U6, U8 | `KiCad · Package_TO_SOT_SMD.3dshapes/SOT-23-6.step` |
| `SOT-23-dd5d1711.step` | Q7 | `KiCad · Package_TO_SOT_SMD.3dshapes/SOT-23.step` |
| `SW_SPST_PTS810.step` | SW1, SW2 | `KiCad · Button_Switch_SMD.3dshapes/SW_SPST_PTS810.step` |
| `TDSON-8-1.step` | Q2, Q3, Q4, Q5, Q6 | `KiCad · Package_TO_SOT_SMD.3dshapes/TDSON-8-1.step` |
| `TO-252-2.step` | Q1 | `KiCad · Package_TO_SOT_SMD.3dshapes/TO-252-2.step` |
| `TSOT-23-6.step` | U3 | `KiCad · Package_TO_SOT_SMD.3dshapes/TSOT-23-6.step` |
| `TSSOP-10_3x3mm_P0.5mm.step` | U7 | `KiCad · Package_SO.3dshapes/TSSOP-10_3x3mm_P0.5mm.step` |
| `TerminalBlock_Phoenix_MKDS-1,5-2-5.08_1x02_P5.08mm_Horizontal.step` | J2 | `KiCad · TerminalBlock_Phoenix.3dshapes/TerminalBlock_Phoenix_MKDS-1,5-2-5.08_1x02_P5.08mm_Horizontal.step` |
| `alps_ec11e_vertical_h20.step` | SW3 | `sources/alps_ec11e_vertical_h20.geo` |
| `usb_c_hro_type-c-31-m-12.step` | J1 | `sources/usb_c_hro_type-c-31-m-12.geo` |
