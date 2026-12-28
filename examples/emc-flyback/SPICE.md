# EMC Flyback · Transient simulation

**10 ms · 5 ns maximum step** · OpenPE with bundled ngspice 47

Open [emc-flyback.kicad_pro](emc-flyback.kicad_pro) as a complete project. Keep the drawings and the models directory together. The virtual sources and loads are in the dashed frame at the top of the schematic.

Open **SPICE** to see the project models. If the project includes a matching completed run in `schematic-spice/`, OpenPE restores the timing and output waveform automatically. The saved files are local analysis results. Opening them never starts a simulation.

For a new experiment use **Save as**. Click the body of V1 to probe its current and select **Run**. Use **+ (Add waveform)** in the waveform header to add the signals below. A run without a probe can finish with the waveform dock hidden.

## Experiment

V1 supplies 24 V through R21 (10 mΩ) at J1/J2. R22 draws current through 100 Ω. I1 removes 0.5 A at 2 ms and restores it just after 4 ms. V2 defines the chassis potential. PGND and SGND have distinct roles.

Plot V(VOUT), I(T1), I(D3) and I(D7). The output is measured across the isolated secondary. Compare the rectifier currents before and after the load returns. The mean output during the last 2 ms should be between 11.8 V and 12.7 V.

The UC3845B, TL431B and LTV817 loop uses the upstream behavioural library. The fitted TL431A and the reference model have different grades. The bias regulator, LED indicators, jumper impedances and magnetics use nominal equivalents. R12 and C17 are unpopulated. This transient starts in operation and does not establish startup or EMC compliance.

## Model scope

OpenPE compiles all schematic pages and the native simulation settings. The bench is excluded from manufacturing. Connectors are terminal anchors. Unused pins, unpopulated options and mechanical details have no internal conduction unless explicitly modelled. The control equivalents represent the stated operating case at nominal temperature. The waveforms do not establish manufacturer accuracy or safe operating limits.

Edit source parameters and supported passive values in Properties. Duration and maximum step are in the SPICE dialog. Changes to required connections or model bindings can take the circuit outside its reviewed profile. The project uses one verified local SPICE library.

- [models/OpenPE_EMC.lib](models/OpenPE_EMC.lib) · SHA-256 `65a1a7c660913611c30cf2e4c65d12563e04e21d38f1ee5c5742021635ca4063`

From the OpenPE source checkout, `npm run simulation:check-power -- emc-flyback` runs the offline acceptance case with the bundled solver. The report in `test-results/power-simulations/emc-flyback/summary.json` uses the full-resolution native time grid. Display traces are reduced for viewing.

The hardware, control loop and fitted power-device models use [CC BY 4.0](LICENSE.txt). The indicator and bias regulator models use [Apache-2.0](LICENSE-OpenPE.txt). Keep [NOTICE.txt](NOTICE.txt) with the library.
