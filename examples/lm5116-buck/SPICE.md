# Synchronous Buck · Transient simulation

**3.5 ms, 50 ns maximum step** · OpenPE with bundled ngspice 47

Open [lm5116-buck.kicad_pro](lm5116-buck.kicad_pro) as a complete project. Keep the drawings and the models directory together. The virtual sources and loads are in the dashed frame at the top of the schematic.

Open **SPICE** to see the project models. If the project includes a matching completed run in `schematic-spice/`, OpenPE restores the timing and output waveform automatically. The saved files are local analysis results. Opening them never starts a simulation.

For a new experiment use **Save as**. Click the body of V1 to probe its current and select **Run**. Use **+ (Add waveform)** in the waveform header to add the signals below. A run without a probe can finish with the waveform dock hidden.

## Experiment

The 24 V bench uses a 15 Ω load and a 0.2 A step from 2 to 2.5 ms. Read the output across J2 pins 2 and 1. The source 33UH1 becomes L1 (33 µH). Q3 pad 5 denotes the shared 5–8 drain. C5 is increased from 470 nF to 680 nF to slow startup. The 200 kHz controller approximates the soft start, UVLO, gate drives and FB loop. The original 0.75 A fuse selection is inconsistent with a 120 W load. The fuse model is a resistance. Do not infer a 10 A rating from this study.

Plot V(Output), I(I1) and V(SW). This study uses OpenPE behavioural subcircuits. No MCU or firmware is required.

## Model scope

OpenPE compiles all schematic pages and the native simulation settings. The bench is excluded from manufacturing. Connectors are terminal anchors. Unused pins, unpopulated options and mechanical details have no internal conduction unless explicitly modelled. The control equivalents represent the stated operating case at nominal temperature. The waveforms do not establish manufacturer accuracy or safe operating limits.

Edit source parameters and supported passive values in Properties. Duration and maximum step are in the SPICE dialog. Changes to required connections or model bindings can take the circuit outside its reviewed profile. The project uses one verified local SPICE library.

- [models/OpenPE_BUCK.lib](models/OpenPE_BUCK.lib) · SHA-256 `ce51e77cd3f8aebbbcc52e8fd4535050f08c40abfcc0dbb665a8bf35d9a0f5f0`

From the OpenPE source checkout, `npm run simulation:check-power -- lm5116-buck` runs the offline acceptance case with the bundled solver. The report in `test-results/power-simulations/lm5116-buck/summary.json` uses the full-resolution native time grid. Display traces are reduced for viewing.

The hardware terms are in [LICENSE.txt](LICENSE.txt). OpenPE-authored standalone SPICE libraries use [Apache-2.0](LICENSE-OpenPE.txt). Preserve the source notices of any upstream libraries.
