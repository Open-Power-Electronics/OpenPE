# Battery Balancer

[Open project](../battery-balancer.kicad_pro) · [Parts list](SOURCING.csv) · [Model inventory](manifest.json) · [Notices](../LICENSES/NOTICE.txt)

[Transient simulation](#transient-simulation) · [Component selection](#component-selection) · [Model sources](#model-sources) · [Mounting hardware](#mounting-hardware)

## Transient simulation

**6 ms · 1 µs maximum step** · OpenPE with bundled ngspice 47

Open [battery-balancer.kicad_pro](../battery-balancer.kicad_pro) as a complete project. Keep the drawings and the models directory together. The virtual sources and loads are on the **Testbench** child sheet.

Open **SPICE** to see the project models. If the project includes a matching completed run in `schematic-spice/`, OpenPE restores the timing and output waveform automatically. The saved files are local analysis results. Opening them never starts a simulation.

For a new experiment use **Save as**. Click the body of V1 to probe its current and select **Run**. Use **+ (Add waveform)** in the waveform header to add the signals below. A run without a probe can finish with the waveform dock hidden.

### Experiment

V1–V16 supply individual cells through 35 mΩ each. All seventeen taps enter the harness before the fuses. V8 is 3.83 V. The 1–4 ms balancing window uses 3.78 V pickup and 3.74 V release thresholds.

Plot V(Cell 8), V(Cell 7), V(Cell 9), I(R304) and V(+8V8). Cell 8 should draw 80–105 mA of bleed current. Compare its voltage sag with the adjacent channels. Check that the bleed current falls below 100 µA after the window.

The monitor evaluates the sixteen channels independently. The simulation starts at the DC operating point. The 8.8 V buck is averaged and the isolated link is idle. No firmware, electrochemistry, state-of-charge or temperature evolution is included.

### Model scope

OpenPE compiles all schematic pages and the native simulation settings. The bench is excluded from manufacturing. Connectors are terminal anchors. Unused pins, unpopulated options and mechanical details have no internal conduction unless explicitly modelled. The control equivalents represent the stated operating case at nominal temperature. The waveforms do not establish manufacturer accuracy or safe operating limits.

Edit source parameters and supported passive values in Properties. Duration and maximum step are in the SPICE dialog. Changes to required connections or model bindings can take the circuit outside its reviewed profile. The project uses one verified local SPICE library.

- [models/OpenPE_BMS.lib](../models/OpenPE_BMS.lib) · SHA-256 `ca6dba9aa1c9a739da8816fc49fcaf5d942d80b3fc04b5e7b1721c12df6f897a`

From the OpenPE source checkout, `npm run simulation:check-power -- battery-balancer` runs the offline acceptance case with the bundled solver. The report in `test-results/power-simulations/battery-balancer/summary.json` uses the full-resolution native time grid. Display traces are reduced for viewing.

The hardware terms are in [CERN-OHL-P-2.0.txt](../LICENSES/CERN-OHL-P-2.0.txt). OpenPE-authored standalone SPICE libraries use [Apache-2.0](../LICENSES/LICENSE-OpenPE.txt). Preserve the source notices of any upstream libraries.

## Component selection

**嘉立创EDA/EasyEDA官方库（JLCEDA/EasyEDA Official Library）** · [JLCEDA](https://lceda.cn/) · [EasyEDA](https://easyeda.com)

See [JLCEDA-NOTICE.txt](../LICENSES/JLCEDA-NOTICE.txt) for the full catalog attribution and [NOTICE.txt](../LICENSES/NOTICE.txt) for hardware provenance. Library rights remain with their respective owners.

### How to read the inventory

[SOURCING.csv](SOURCING.csv) lists every reference once across the complete drawing set. 230 reference positions have 35 distinct order codes. The last identity check was on 2026-12-23 UTC. These are selection records, not stock, price or assembly guarantees.

In OpenPE, select the JLCPCB catalog in the component chooser. Search by the exact LCSC Part # and compare the manufacturer, part number and package. A row marked LCSC uses the OpenPE LCSC pricing provider by exact manufacturer part number. Package text is left blank when the provider gives no package.

The native symbol and its linked footprint carry the order code. The KiCad footprint column identifies the installed KiCad land pattern. Alternate library pin counts can include mounting pegs, shared terminals, exposed pads and test features. Inspect pin one, lead forming, ratings, polarity and clearances before hardware use.

Simulation-only parts, mounting holes, copper features and unspecified DNP positions have no order code. Valued DNP options keep their selection for reference. Off-board accessories are listed separately from placement data.

### Assembly notes

U201 uses BQ79616PAPRQ1. The 64 signal and supply pins and exposed pad 65 are retained. The connector numbers follow the board-side mating orientation. Preserve the pin 1 marks and verify the harness independently.

J201 and J401 use [M80-500 series](https://content.harwin.com/asset/d4ebb836-b6ed-4f77-9fa4-5aa8f7c8ae78/DRG-01208-Technical-Drawing-Datasheet-M80-500-pdf.pdf) signal holes. J501 and J502 use [M80-5T10442MC](https://www.harwin.com/products/M80-5T10442MC). All four use 0.70 mm holes at 2 mm pitch. Check the polarising key and row numbering against [Harwin C005, Appendix 1](https://content.harwin.com/m/af82fc432c606a31/original/C005-C005XX-Component-Specification-Datamate-M80-and-M83-Series-2-00mm-4-00mm-pitch-High-Reliability.pdf#page=6) before making a harness.

Use the wide-terminal RCL1225 resistors for the fitted bleed paths. R603 uses ERA3AEB184V (180 kΩ, 0.1%). Optional links and alternate input components are listed as DNP. Do not populate every catalogued part simultaneously.

This is an unqualified study for offline simulation and inspection. The enclosure and markings are illustrative.

## Model sources

Keep `models/` beside `battery-balancer.kicad_pro`. The board and local footprints use `${KIPRJMOD}/models/` paths.
The [manifest](manifest.json) lists SHA-256 digests for the supplied STEP files and SPICE library.

### Electrical model

See [Transient simulation](#transient-simulation) for the scope of `models/OpenPE_BMS.lib` and [SOURCING.csv](SOURCING.csv) for the fitted parts.

### Package geometry

KiCad paths identify the original package library. Preserve STEP headers, [library terms](../LICENSES/KICAD-LIBRARIES.txt), [credits](../LICENSES/KICAD-CREDITS.txt) and [project notices](../LICENSES/NOTICE.txt).
See [mounting hardware](#mounting-hardware) for the editable enclosure and board supports.

| STEP file in `models/` | PCB references | Source |
| --- | --- | --- |
| `BQ79616-Q1.step` | U201 | `KiCad · lancer/design/kicad-libraries/3d_models/custom_3dmodels.3dshapes/BQ79616-Q1.step` |
| `Bourns_CDSOD323-TxxC_SOD-323.step` | D501, D502, D503, D504 | `KiCad · lancer/design/kicad-libraries/3d_models/custom_3dmodels.3dshapes/Bourns_CDSOD323-TxxC_SOD-323.step` |
| `Bourns_SMBJ-Q_DO-214AA.step` | D601 | `KiCad · lancer/design/kicad-libraries/3d_models/custom_3dmodels.3dshapes/Bourns_SMBJ-Q_DO-214AA.step` |
| `C_0603_1608Metric.step` | C205, C206, C301, C302, C303, C304, C305, C306, C307, C308, C309, C310, C311, C312, C313, C314, C315, C316, C317, C318, C319, C320, C321, C322, C323, C324, C325, C326, C327, C328, C329, C330, C331, C332, C333, C334, C501, C502, C503, C504, C505, C506, C606 | `KiCad · Capacitor_SMD.3dshapes/C_0603_1608Metric.step` |
| `C_0805_2012Metric.step` | C202, C203, C204, C209, C210, C211, C212, C213, C214, C215, C216, C217 | `KiCad · Capacitor_SMD.3dshapes/C_0805_2012Metric.step` |
| `C_1206_3216Metric.step` | C201, C208 | `KiCad · Capacitor_SMD.3dshapes/C_1206_3216Metric.step` |
| `C_1210_3225Metric.step` | C207, C601, C602, C603, C604, C605 | `KiCad · Capacitor_SMD.3dshapes/C_1210_3225Metric.step` |
| `Harwin_Datamate_M80-5001642.step` | J201 | `KiCad · lancer/design/kicad-libraries/3d_models/custom_3dmodels.3dshapes/Harwin_Datamate_M80-5001642.step` |
| `Harwin_Datamate_M80-5002042.step` | J401 | `KiCad · lancer/design/kicad-libraries/3d_models/custom_3dmodels.3dshapes/Harwin_Datamate_M80-5002042.step` |
| `Harwin_Datamate_M80-5T10442MC.step` | J501, J502 | `KiCad · lancer/design/kicad-libraries/3d_models/custom_3dmodels.3dshapes/Harwin_Datamate_M80-5T10442MC.step` |
| `JST_XH_B20B-XH-A_1x20_P2.50mm_Vertical.step` | Library only | `KiCad · lancer/design/kicad-libraries/3d_models/custom_3dmodels.3dshapes/JST_XH_B20B-XH-A_1x20_P2.50mm_Vertical.step` |
| `LTC3639_MSE16-12.step` | U601 | `KiCad · lancer/design/kicad-libraries/3d_models/custom_3dmodels.3dshapes/LTC3639_MSE16-12.step` |
| `L_Wuerth_WE-PD-Robust-7332.step` | L601 | `KiCad · lancer/design/kicad-libraries/3d_models/custom_3dmodels.3dshapes/L_Wuerth_WE-PD-Robust-7332.step` |
| `Littelfuse_470-Series_Fuse.step` | F401, F402, F403, F404, F405, F406, F407, F408, F409, F410, F411, F412, F413, F414, F415, F416, F417, F601 | `KiCad · lancer/design/kicad-libraries/3d_models/custom_3dmodels.3dshapes/Littelfuse_470-Series_Fuse.step` |
| `R_0603_1608Metric.step` | R203, R204, R205, R206, R207, R208, R209, R210, R211, R212, R213, R214, R215, R216, R217, R218, R219, R220, R221, R222, R223, R224, R225, R226, R301, R302, R303, R305, R306, R307, R308, R309, R310, R311, R314, R315, R316, R317, R318, R321, R322, R323, R324, R325, R328, R329, R330, R331, R332, R335, R336, R337, R338, R339, R342, R343, R344, R345, R346, R349, R350, R351, R352, R353, R356, R357, R358, R359, R360, R501, R502, R503, R504, R505, R506, R602, R603, R604 | `KiCad · Resistor_SMD.3dshapes/R_0603_1608Metric.step` |
| `R_0805_2012Metric.step` | R201, R202, R601 | `KiCad · Resistor_SMD.3dshapes/R_0805_2012Metric.step` |
| `SM91502AL.step` | T501, T502 | `KiCad · lancer/design/kicad-libraries/3d_models/custom_3dmodels.3dshapes/SM91502AL.step` |
| `SOT-223.step` | Q201 | `KiCad · Package_TO_SOT_SMD.3dshapes/SOT-223.step` |
| `Vishay_RCL1225_2W.step` | R304, R312, R313, R319, R320, R326, R327, R333, R334, R340, R341, R347, R348, R354, R355, R361, R362 | `KiCad · lancer/design/kicad-libraries/3d_models/custom_3dmodels.3dshapes/Vishay_RCL1225_2W.step` |

## Mounting hardware

Open [battery-balancer.kicad_pro](../battery-balancer.kicad_pro) and select **Assembly** to inspect the supports, tray and cover in [battery-balancer.FCStd](../battery-balancer.FCStd).
The PCB outline spans 99 × 61 mm. Board thickness is 1.708 mm.

The insulating tray spans 109 × 87 × 3 mm and the clear service cover spans 109 × 71 × 3 mm (X × Y × Z).

Each row locates a mounting hole and lists the Assembly solids linked to that footprint.
Coordinates are in millimetres from the upper left of the PCB bounding box, with X increasing right and Y increasing down.

| Support | X | Y | Linked solids |
| --- | ---: | ---: | --- |
| H1 | 95 | 4 | board spacer, cover post, through bolt, socket head, foot |
| H2 | 95 | 57 | board spacer, cover post, through bolt, socket head, foot |
| H3 | 4 | 57 | board spacer, cover post, through bolt, socket head, foot |
| H4 | 4 | 4 | board spacer, cover post, through bolt, socket head, foot |

Dimensions describe the example geometry, rounded to 0.001 mm. Verify clearances, fastener fit and insulation before fabrication.
