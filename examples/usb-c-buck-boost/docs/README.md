# USB-C Buck-Boost

[Open project](../usb-c-buck-boost.kicad_pro) · [Parts list](SOURCING.csv) · [Model inventory](manifest.json) · [Notices](../LICENSES/NOTICE.txt)

[Transient simulation](#transient-simulation) · [Component selection](#component-selection) · [Model sources](#model-sources) · [Mounting hardware](#mounting-hardware)

## Transient simulation

**2 ms · 80 ns maximum step** · OpenPE with bundled ngspice 47

Open [usb-c-buck-boost.kicad_pro](../usb-c-buck-boost.kicad_pro) as a complete project. Keep the drawings and the models directory together. The virtual sources and loads are in the dashed frame at the top of the schematic.

Open **SPICE** to see the project models. If the project includes a matching completed run in `schematic-spice/`, OpenPE restores the timing and output waveform automatically. The saved files are local analysis results. Opening them never starts a simulation.

For a new experiment use **Save as**. Click the body of V1 to probe its current and select **Run**. Use **+ (Add waveform)** in the waveform header to add the signals below. A run without a probe can finish with the waveform dock hidden.

### Experiment

An established USB PD contract supplies 15 V at J1 through 60 mΩ. The 12 Ω output at J2 draws about 1 A. I1 adds 0.5 A from 0.9 ms to 1.4 ms.

Plot V(OUT_P), I(L2), V(Inductor) and V(Shunt). Check that inductor current increases and then returns to the base load. The final-window output mean should be between 11.7 V and 12.3 V.

The four-switch bridge uses a behavioural LM5176 PWM loop, finite switch impedances, DAC feedback and output disconnect. The auxiliary supply is averaged. Input and output capacitors start charged. The default case exercises step-down operation. USB packets, PD negotiation and ESP32 firmware are outside the model.

For the separate step-up case, use a copy and set V1 to 9 V. Set the initial voltage of C1, C4, C6, C13, C24–C28 and C36 to 9 V, C5 to −8 V and C37 to 19.6 V. Set L2 initial current to 1.45 A. Keep the same duration, load pulse and output checks. This changes the input contract and its starting charge together. The offline check runs both cases and puts the second result in the boost subdirectory.

### Model scope

OpenPE compiles all schematic pages and the native simulation settings. The bench is excluded from manufacturing. Connectors are terminal anchors. Unused pins, unpopulated options and mechanical details have no internal conduction unless explicitly modelled. The control equivalents represent the stated operating case at nominal temperature. The waveforms do not establish manufacturer accuracy or safe operating limits.

Edit source parameters and supported passive values in Properties. Duration and maximum step are in the SPICE dialog. Changes to required connections or model bindings can take the circuit outside its reviewed profile. The project uses one verified local SPICE library.

- [models/OpenPE_USB.lib](../models/OpenPE_USB.lib) · SHA-256 `4a4a211afac9ef051b72b3081477d276f2fb7beb85983a7e024afad5b5d71868`

From the OpenPE source checkout, `npm run simulation:check-power -- usb-c-buck-boost` runs the offline acceptance case with the bundled solver. The report in `test-results/power-simulations/usb-c-buck-boost/summary.json` uses the full-resolution native time grid. Display traces are reduced for viewing.

The hardware terms are in [LICENSE.txt](../LICENSES/LICENSE.txt). OpenPE-authored standalone SPICE libraries use [Apache-2.0](../LICENSES/LICENSE-OpenPE.txt). Preserve the source notices of any upstream libraries.

## Component selection

**嘉立创EDA/EasyEDA官方库（JLCEDA/EasyEDA Official Library）** · [JLCEDA](https://lceda.cn/) · [EasyEDA](https://easyeda.com)

See [JLCEDA-NOTICE.txt](../LICENSES/JLCEDA-NOTICE.txt) for the full catalog attribution and [NOTICE.txt](../LICENSES/NOTICE.txt) for hardware provenance. Library rights remain with their respective owners.

### How to read the inventory

[SOURCING.csv](SOURCING.csv) lists every reference once across the complete drawing set. 116 reference positions have 55 distinct order codes. The last identity check was on 2026-12-23 UTC. These are selection records, not stock, price or assembly guarantees.

In OpenPE, select the JLCPCB catalog in the component chooser. Search by the exact LCSC Part # and compare the manufacturer, part number and package. A row marked LCSC uses the OpenPE LCSC pricing provider by exact manufacturer part number. Package text is left blank when the provider gives no package.

The native symbol and its linked footprint carry the order code. The KiCad footprint column identifies the installed KiCad land pattern. Alternate library pin counts can include mounting pegs, shared terminals, exposed pads and test features. Inspect pin one, lead forming, ratings, polarity and clearances before hardware use.

Simulation-only parts, mounting holes, copper features and unspecified DNP positions have no order code. Valued DNP options keep their selection for reference. Off-board accessories are listed separately from placement data.

### Assembly notes

J1 uses TYPE-C-31-M-12. Preserve the shell stakes and the board edge. U4 uses ESP32-S3-WROOM-1-N8R8 with the upstream antenna keepout. The exposed pad includes stitching vias.

The CSD18563Q5A power devices have parallel source leads and a common drain land. The project keeps the shared drain copper. Review the antenna clearance, thermal lands and encoder and display opening against the intended assembly before fabrication.

This is an unqualified study for offline simulation and inspection. The enclosure and markings are illustrative.

## Model sources

Keep `models/` beside `usb-c-buck-boost.kicad_pro`. The board and local footprints use `${KIPRJMOD}/models/` paths.
The [manifest](manifest.json) lists SHA-256 digests for the supplied STEP files and SPICE library.

### Electrical model

See [Transient simulation](#transient-simulation) for the scope of `models/OpenPE_USB.lib` and [SOURCING.csv](SOURCING.csv) for the fitted parts.

### Package geometry

KiCad paths identify the original package library. Preserve STEP headers, [library terms](../LICENSES/KICAD-LIBRARIES.txt), [credits](../LICENSES/KICAD-CREDITS.txt) and [project notices](../LICENSES/NOTICE.txt).
Files under `sources/` describe local fit models. Check critical dimensions against the component drawing.
See [mounting hardware](#mounting-hardware) for the editable enclosure and board supports.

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

## Mounting hardware

Open [usb-c-buck-boost.kicad_pro](../usb-c-buck-boost.kicad_pro) and select **Assembly** to inspect the supports, tray and cover in [usb-c-buck-boost.FCStd](../usb-c-buck-boost.FCStd).
The PCB outline spans 100 × 80 mm. Board thickness is 1.6 mm.

The insulating tray spans 116 × 96 × 5.5 mm and the clear service cover spans 116 × 96 × 3 mm (X × Y × Z).

Each row locates a mounting hole and lists the Assembly solids linked to that footprint.
Coordinates are in millimetres from the upper left of the PCB bounding box, with X increasing right and Y increasing down.

| Support | X | Y | Linked solids |
| --- | ---: | ---: | --- |
| H1 | 4 | 4 | board spacer, cover post, through bolt, socket head, foot |
| H2 | 96 | 4 | board spacer, cover post, through bolt, socket head, foot |
| H3 | 4 | 76 | board spacer, cover post, through bolt, socket head, foot |
| H4 | 96 | 76 | board spacer, cover post, through bolt, socket head, foot |

Dimensions describe the example geometry, rounded to 0.001 mm. Verify clearances, fastener fit and insulation before fabrication.
