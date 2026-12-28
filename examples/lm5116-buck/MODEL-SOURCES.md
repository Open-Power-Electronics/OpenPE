# Synchronous Buck model sources

Keep `models/` beside `lm5116-buck.kicad_pro`. The board and local footprints use `${KIPRJMOD}/models/` paths.
The [manifest](manifest.json) lists SHA-256 digests for the supplied STEP files and SPICE library.

## Electrical model

See [SPICE.md](SPICE.md) for the scope of `models/OpenPE_BUCK.lib` and [SOURCING.csv](SOURCING.csv) for the fitted parts.

## Package geometry

KiCad paths identify the original package library. Preserve STEP headers, [library terms](KICAD-LIBRARIES.txt), [credits](KICAD-CREDITS.txt) and [project notices](NOTICE.txt).
Files under `sources/` describe local fit models. Check critical dimensions against the component drawing.
See [mounting hardware](MOUNTING-HARDWARE.md) for the editable enclosure and board supports.

| STEP file in `models/` | PCB references | Source |
| --- | --- | --- |
| `BUCK_D1.step` | D1, D2 | `sources/BUCK_D1.geo` |
| `BUCK_F1.step` | F1 | `sources/BUCK_F1.geo` |
| `BUCK_J1.step` | J1, J2 | `sources/BUCK_J1.geo` |
| `BUCK_L1.step` | L1 | `sources/BUCK_L1.geo` |
| `BUCK_Q1.step` | Q1 | `sources/BUCK_Q1.geo` |
| `BUCK_Q3.step` | Q3 | `sources/BUCK_Q3.geo` |
| `CP_Elec_10x10.step` | C1 | `KiCad · Capacitor_SMD.3dshapes/CP_Elec_10x10.step` |
| `C_0805_2012Metric.step` | C5, C6, C7, C8, C9, C10, C15, C16, C17 | `KiCad · Capacitor_SMD.3dshapes/C_0805_2012Metric.step` |
| `C_1210_3225Metric.step` | C11, C12, C13, C14 | `KiCad · Capacitor_SMD.3dshapes/C_1210_3225Metric.step` |
| `C_1812_4532Metric.step` | C2, C3, C4 | `KiCad · Capacitor_SMD.3dshapes/C_1812_4532Metric.step` |
| `HTSSOP-20-1EP_4.4x6.5mm_P0.65mm_EP3.4x6.5mm_Mask2.75x3.43mm.step` | U1 | `KiCad · Package_SO.3dshapes/HTSSOP-20-1EP_4.4x6.5mm_P0.65mm_EP3.4x6.5mm_Mask2.75x3.43mm.step` |
| `R_0603_1608Metric.step` | R4 | `KiCad · Resistor_SMD.3dshapes/R_0603_1608Metric.step` |
| `R_0805_2012Metric.step` | R1, R2, R3, R6, R8, R9, R10, R11, R12 | `KiCad · Resistor_SMD.3dshapes/R_0805_2012Metric.step` |
| `R_1206_3216Metric.step` | R7 | `KiCad · Resistor_SMD.3dshapes/R_1206_3216Metric.step` |
| `R_2010_5025Metric.step` | R5 | `KiCad · Resistor_SMD.3dshapes/R_2010_5025Metric.step` |
