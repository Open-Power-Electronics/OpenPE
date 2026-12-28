# Boost PFC · Transient simulation

**20 ms · 400 ns maximum step** · OpenPE with bundled ngspice 47

Open [pfc-boost-stm32.kicad_pro](pfc-boost-stm32.kicad_pro) as a complete project. Keep the drawings and the models directory together. The virtual sources and loads are in the dashed frame at the lower left of the schematic.

Open **SPICE** to see the project models. If the project includes a matching completed run in `schematic-spice/`, OpenPE restores the timing and output waveform automatically. The saved files are local analysis results. Opening them never starts a simulation.

For a new experiment use **Save as**. Click the body of V1 to probe its current and select **Run**. Use **+ (Add waveform)** in the waveform header to add the signals below. A run without a probe can finish with the waveform dock hidden.

## Experiment

V1 supplies a 311 V peak, 50 Hz sine wave through 0.5 Ω. R902 loads the bus with 1.5 kΩ. I1 adds 50 mA from 10 ms to 15 ms. The DC link starts at 380 V with the auxiliary supply active.

Plot V(Line), −I(V1), V(Gate / source) and V(DC bus). The sign follows power delivered by the line. The one-cycle check requires both current polarities, active gate pulses, a power factor above 0.88 and a final-window bus mean of 365–395 V.

J5 models the commands, PWM and feedback of the plug-in DKX controller at the socket. A1 is its off-board ordering reference. J7 models the single on-module regulator. The check monitors V(Controller input) and V(Logic supply) for 5 V and 3.3 V within ±5% from 1 ms onwards. The driver, shunt, comparator, latch, contacts and bridge remain electrical devices. No controller firmware, relay dynamics, conducted EMI or cold-start qualification is included.

## Model scope

OpenPE compiles all schematic pages and the native simulation settings. The bench is excluded from manufacturing. Connectors are terminal anchors. Unused pins, unpopulated options and mechanical details have no internal conduction unless explicitly modelled. The control equivalents represent the stated operating case at nominal temperature. The waveforms do not establish manufacturer accuracy or safe operating limits.

Edit source parameters and supported passive values in Properties. Duration and maximum step are in the SPICE dialog. Changes to required connections or model bindings can take the circuit outside its reviewed profile. The project uses one verified local SPICE library.

- [models/OpenPE_PFC.lib](models/OpenPE_PFC.lib) · SHA-256 `876206ea5993d24dc9843d0e430ed46c05aa2e046e7b4d2c8406cfadcab7730c`

From the OpenPE source checkout, `npm run simulation:check-power -- pfc-boost-stm32` runs the offline acceptance case with the bundled solver. The report in `test-results/power-simulations/pfc-boost-stm32/summary.json` uses the full-resolution native time grid. Display traces are reduced for viewing.

The hardware terms are in [LICENSE.txt](LICENSE.txt). OpenPE-authored standalone SPICE libraries use [Apache-2.0](LICENSE-OpenPE.txt). Preserve the source notices of any upstream libraries.
