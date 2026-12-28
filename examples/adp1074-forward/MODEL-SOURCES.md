# Active-Clamp Forward model sources

Keep `models/` beside `adp1074-forward.kicad_pro`. The board and local footprints use `${KIPRJMOD}/models/` paths.
The [manifest](manifest.json) lists SHA-256 digests for the supplied STEP files and SPICE library.

## Electrical model

See [SPICE.md](SPICE.md) for the scope of `models/OpenPE_ACF.lib` and [SOURCING.csv](SOURCING.csv) for the fitted parts.

## Package geometry

KiCad paths identify the original package library. Preserve STEP headers, [library terms](KICAD-LIBRARIES.txt), [credits](KICAD-CREDITS.txt) and [project notices](NOTICE.txt).
Files under `sources/` describe local fit models. Check critical dimensions against the component drawing.
See [mounting hardware](MOUNTING-HARDWARE.md) for the editable enclosure and board supports.

| STEP file in `models/` | PCB references | Source |
| --- | --- | --- |
| `ACF_J1.step` | J1, J2 | `sources/ACF_J1.geo` |
| `ACF_L1.step` | L1 | `sources/ACF_L1.geo` |
| `ACF_L2.step` | L2 | `sources/ACF_L2.geo` |
| `ACF_Q1.step` | Q1, Q4 | `sources/ACF_Q1.geo` |
| `ACF_Q2.step` | Q2 | `sources/ACF_Q2.geo` |
| `ACF_Q3.step` | Q3 | `sources/ACF_Q3.geo` |
| `ACF_T1.step` | T1 | `sources/ACF_T1.geo` |
| `ACF_U1.step` | U1 | `sources/ACF_U1.geo` |
| `C_0402_1005Metric.step` | C2, C11, C17, C20, C21, C22, C23, C24 | `KiCad · Capacitor_SMD.3dshapes/C_0402_1005Metric.step` |
| `C_0603_1608Metric.step` | C1, C10, C14, C15, C16, C18, C19, C25 | `KiCad · Capacitor_SMD.3dshapes/C_0603_1608Metric.step` |
| `C_1206_3216Metric.step` | C3, C4, C5, C6, C7, C8, C9, C12, C13 | `KiCad · Capacitor_SMD.3dshapes/C_1206_3216Metric.step` |
| `D_SMA.step` | D5, D9 | `KiCad · Diode_SMD.3dshapes/D_SMA.step` |
| `D_SOD-123.step` | D2, D10 | `KiCad · Diode_SMD.3dshapes/D_SOD-123.step` |
| `D_SOD-323.step` | D1, D3, D4, D6, D7, D8 | `KiCad · Diode_SMD.3dshapes/D_SOD-323.step` |
| `R_0402_1005Metric.step` | R1, R2, R3, R4, R6, R7, R8, R9, R10, R11, R12, R13, R14, R15, R16, R17, R18, R19, R20, R21, R22, R23, R24, R25, R26, R27 | `KiCad · Resistor_SMD.3dshapes/R_0402_1005Metric.step` |
| `R_1206_3216Metric.step` | R5 | `KiCad · Resistor_SMD.3dshapes/R_1206_3216Metric.step` |
| `SOT-23-dd5d1711.step` | Q5 | `KiCad · Package_TO_SOT_SMD.3dshapes/SOT-23.step` |
