# Synchronous SEPIC · Transient simulation

**6 ms, 50 ns maximum step** · OpenPE with bundled ngspice 47

Open [lt8710-sepic.kicad_pro](lt8710-sepic.kicad_pro) as a complete project. Keep the drawings and the models directory together. The virtual sources and loads are in the dashed frame at the top of the schematic.

Open **SPICE** to see the project models. If the project includes a matching completed run in `schematic-spice/`, OpenPE restores the timing and output waveform automatically. The saved files are local analysis results. Opening them never starts a simulation.

For a new experiment use **Save as**. Click the body of V1 to probe its current and select **Run**. Use **+ (Add waveform)** in the waveform header to add the signals below. A run without a probe can finish with the waveform dock hidden.

## Experiment

The 9 V bench drives two coupled 6.8 µH windings (k = 0.98). R3 and R4 are 10 mΩ Kelvin shunts. RV2 contributes 108.9 kΩ in series with R5. The SS voltage ramps both the duty feed-forward and the error amplifier reference over 0–3 V. The 300 kHz clock and pot settings are fixed assumptions. The 12 Ω output sees a 0.25 A step from 4 to 4.5 ms. R1 is unpopulated. Values follow the schematic when the old board fields differ.

Plot V(Output), I(I1) and V(BG). This study uses OpenPE behavioural subcircuits. No MCU or firmware is required.

## Model scope

OpenPE compiles all schematic pages and the native simulation settings. The bench is excluded from manufacturing. Connectors are terminal anchors. Unused pins, unpopulated options and mechanical details have no internal conduction unless explicitly modelled. The control equivalents represent the stated operating case at nominal temperature. The waveforms do not establish manufacturer accuracy or safe operating limits.

Edit source parameters and supported passive values in Properties. Duration and maximum step are in the SPICE dialog. Changes to required connections or model bindings can take the circuit outside its reviewed profile. The project uses one verified local SPICE library.

- [models/OpenPE_SEPIC.lib](models/OpenPE_SEPIC.lib) · SHA-256 `f9d502a3002c39ac41b43ead10dbbff509cf0ea41185ba3de576ad7890e565a8`

From the OpenPE source checkout, `npm run simulation:check-power -- lt8710-sepic` runs the offline acceptance case with the bundled solver. The report in `test-results/power-simulations/lt8710-sepic/summary.json` uses the full-resolution native time grid. Display traces are reduced for viewing.

The hardware terms are in [LICENSE.txt](LICENSE.txt). OpenPE-authored standalone SPICE libraries use [Apache-2.0](LICENSE-OpenPE.txt). Preserve the source notices of any upstream libraries.
