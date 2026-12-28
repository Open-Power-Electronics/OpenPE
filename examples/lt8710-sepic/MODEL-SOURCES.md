# Synchronous SEPIC model sources

Keep `models/` beside `lt8710-sepic.kicad_pro`. The board and local footprints use `${KIPRJMOD}/models/` paths.
The [manifest](manifest.json) lists SHA-256 digests for the supplied STEP files and SPICE library.

## Electrical model

See [SPICE.md](SPICE.md) for the scope of `models/OpenPE_SEPIC.lib` and [SOURCING.csv](SOURCING.csv) for the fitted parts.

## Package geometry

KiCad paths identify the original package library. Preserve STEP headers, [library terms](KICAD-LIBRARIES.txt), [credits](KICAD-CREDITS.txt) and [project notices](NOTICE.txt).
Files under `sources/` describe local fit models. Check critical dimensions against the component drawing.
See [mounting hardware](MOUNTING-HARDWARE.md) for the editable enclosure and board supports.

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
