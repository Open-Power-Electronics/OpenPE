# Active-Clamp Forward

[Open project](../active-clamp-forward.kicad_pro) · [Parts list](SOURCING.csv) · [Model inventory](manifest.json) · [Notices](../LICENSES/NOTICE.txt)

[Transient simulation](#transient-simulation) · [Component selection](#component-selection) · [Model sources](#model-sources) · [Mounting hardware](#mounting-hardware)

## Transient simulation

**3.5 ms, 50 ns maximum step** · OpenPE with bundled ngspice 47

Open [active-clamp-forward.kicad_pro](../active-clamp-forward.kicad_pro) as a complete project. Keep the drawings and the models directory together. The virtual sources and loads are in the dashed frame at the top of the schematic.

Open **SPICE** to see the project models. If the project includes a matching completed run in `schematic-spice/`, OpenPE restores the timing and output waveform automatically. The saved files are local analysis results. Opening them never starts a simulation.

For a new experiment use **Save as**. Click the body of V1 to probe its current and select **Run**. Use **+ (Add waveform)** in the waveform header to add the signals below. A run without a probe can finish with the waveform dock hidden.

### Experiment

The 48 V fixture drives the parallel primary. The secondary uses a 2.5 Ω load and a 0.5 A step from 2 to 2.5 ms. The assumed effective transformer ratio is 5:1, with 94.5 µH magnetizing inductance and a separate bias winding. Observe the active clamp, forward transfer and L2 current. The secondary is measured relative to GNDA. A 250 kHz PWM approximation replaces the internal isolators, timing and protection.

Plot V(Output), I(I1) and V(NGATE). This study uses OpenPE behavioural subcircuits. No MCU or firmware is required.

### Model scope

OpenPE compiles all schematic pages and the native simulation settings. The bench is excluded from manufacturing. Connectors are terminal anchors. Unused pins, unpopulated options and mechanical details have no internal conduction unless explicitly modelled. The control equivalents represent the stated operating case at nominal temperature. The waveforms do not establish manufacturer accuracy or safe operating limits.

Edit source parameters and supported passive values in Properties. Duration and maximum step are in the SPICE dialog. Changes to required connections or model bindings can take the circuit outside its reviewed profile. The project uses one verified local SPICE library.

- [models/OpenPE_ACF.lib](../models/OpenPE_ACF.lib) · SHA-256 `5e3d145f7e627546e3c36d86fb46f045e627446b05a3bbe46967976527a76f88`

From the OpenPE source checkout, `npm run simulation:check-power -- active-clamp-forward` runs the offline acceptance case with the bundled solver. The report in `test-results/power-simulations/active-clamp-forward/summary.json` uses the full-resolution native time grid. Display traces are reduced for viewing.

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

Keep `models/` beside `active-clamp-forward.kicad_pro`. The board and local footprints use `${KIPRJMOD}/models/` paths.
The [manifest](manifest.json) lists SHA-256 digests for the supplied STEP files and SPICE library.

### Electrical model

See [Transient simulation](#transient-simulation) for the scope of `models/OpenPE_ACF.lib` and [SOURCING.csv](SOURCING.csv) for the fitted parts.

### Package geometry

KiCad paths identify the original package library. Preserve STEP headers, [library terms](../LICENSES/KICAD-LIBRARIES.txt), [credits](../LICENSES/KICAD-CREDITS.txt) and [project notices](../LICENSES/NOTICE.txt).
Files under `sources/` describe local fit models. Check critical dimensions against the component drawing.
See [mounting hardware](#mounting-hardware) for the editable enclosure and board supports.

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

## Mounting hardware

Open [active-clamp-forward.kicad_pro](../active-clamp-forward.kicad_pro) and select **Assembly** to inspect the supports, tray and cover in [active-clamp-forward.FCStd](../active-clamp-forward.FCStd).
The PCB outline spans 55.88 × 44.196 mm. Board thickness is 1.6 mm.

The recessed tray spans 73.88 × 62.196 × 23 mm and the clear service cover spans 73.88 × 62.196 × 3 mm (X × Y × Z).

The board rests on edge saddles. Each row locates a saddle centre, which can lie outside the PCB outline. These positions are not drill targets.
Coordinates are in millimetres from the upper left of the PCB bounding box, with X increasing right and Y increasing down.

| Support | X | Y | Saddle X × Y × Z (mm) |
| --- | ---: | ---: | --- |
| West rear saddle | -2.25 | 12.375 | 7.5 × 6 × 6.2 |
| West front saddle | -2.25 | 27.402 | 7.5 × 6 × 6.2 |
| East rear saddle | 58.13 | 12.375 | 7.5 × 6 × 6.2 |
| East front saddle | 58.13 | 27.402 | 7.5 × 6 × 6.2 |

Dimensions describe the example geometry, rounded to 0.001 mm. Verify clearances, fastener fit and insulation before fabrication.
