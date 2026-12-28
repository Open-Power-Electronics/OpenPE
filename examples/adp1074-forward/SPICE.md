# Active-Clamp Forward · Transient simulation

**3.5 ms, 50 ns maximum step** · OpenPE with bundled ngspice 47

Open [adp1074-forward.kicad_pro](adp1074-forward.kicad_pro) as a complete project. Keep the drawings and the models directory together. The virtual sources and loads are in the dashed frame at the top of the schematic.

Open **SPICE** to see the project models. If the project includes a matching completed run in `schematic-spice/`, OpenPE restores the timing and output waveform automatically. The saved files are local analysis results. Opening them never starts a simulation.

For a new experiment use **Save as**. Click the body of V1 to probe its current and select **Run**. Use **+ (Add waveform)** in the waveform header to add the signals below. A run without a probe can finish with the waveform dock hidden.

## Experiment

The 48 V fixture drives the parallel primary. The secondary uses a 2.5 Ω load and a 0.5 A step from 2 to 2.5 ms. The assumed effective transformer ratio is 5:1, with 94.5 µH magnetizing inductance and a separate bias winding. Observe the active clamp, forward transfer and L2 current. The secondary is measured relative to GNDA. A 250 kHz PWM approximation replaces the internal isolators, timing and protection.

Plot V(Output), I(I1) and V(NGATE). This study uses OpenPE behavioural subcircuits. No MCU or firmware is required.

## Model scope

OpenPE compiles all schematic pages and the native simulation settings. The bench is excluded from manufacturing. Connectors are terminal anchors. Unused pins, unpopulated options and mechanical details have no internal conduction unless explicitly modelled. The control equivalents represent the stated operating case at nominal temperature. The waveforms do not establish manufacturer accuracy or safe operating limits.

Edit source parameters and supported passive values in Properties. Duration and maximum step are in the SPICE dialog. Changes to required connections or model bindings can take the circuit outside its reviewed profile. The project uses one verified local SPICE library.

- [models/OpenPE_ACF.lib](models/OpenPE_ACF.lib) · SHA-256 `5e3d145f7e627546e3c36d86fb46f045e627446b05a3bbe46967976527a76f88`

From the OpenPE source checkout, `npm run simulation:check-power -- adp1074-forward` runs the offline acceptance case with the bundled solver. The report in `test-results/power-simulations/adp1074-forward/summary.json` uses the full-resolution native time grid. Display traces are reduced for viewing.

The hardware terms are in [LICENSE.txt](LICENSE.txt). OpenPE-authored standalone SPICE libraries use [Apache-2.0](LICENSE-OpenPE.txt). Preserve the source notices of any upstream libraries.
