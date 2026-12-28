# Battery Balancer model sources

Keep `models/` beside `battery-balancer.kicad_pro`. The board and local footprints use `${KIPRJMOD}/models/` paths.
The [manifest](manifest.json) lists SHA-256 digests for the supplied STEP files and SPICE library.

## Electrical model

See [SPICE.md](SPICE.md) for the scope of `models/OpenPE_BMS.lib` and [SOURCING.csv](SOURCING.csv) for the fitted parts.

## Package geometry

KiCad paths identify the original package library. Preserve STEP headers, [library terms](KICAD-LIBRARIES.txt), [credits](KICAD-CREDITS.txt) and [project notices](NOTICE.txt).
See [mounting hardware](MOUNTING-HARDWARE.md) for the editable enclosure and board supports.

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
