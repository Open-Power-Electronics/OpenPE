# Battery Balancer · Transient simulation

**6 ms · 1 µs maximum step** · OpenPE with bundled ngspice 47

Open [battery-balancer.kicad_pro](battery-balancer.kicad_pro) as a complete project. Keep the drawings and the models directory together. The virtual sources and loads are on the **Testbench** child sheet.

Open **SPICE** to see the project models. If the project includes a matching completed run in `schematic-spice/`, OpenPE restores the timing and output waveform automatically. The saved files are local analysis results. Opening them never starts a simulation.

For a new experiment use **Save as**. Click the body of V1 to probe its current and select **Run**. Use **+ (Add waveform)** in the waveform header to add the signals below. A run without a probe can finish with the waveform dock hidden.

## Experiment

V1–V16 supply individual cells through 35 mΩ each. All seventeen taps enter the harness before the fuses. V8 is 3.83 V. The 1–4 ms balancing window uses 3.78 V pickup and 3.74 V release thresholds.

Plot V(Cell 8), V(Cell 7), V(Cell 9), I(R304) and V(+8V8). Cell 8 should draw 80–105 mA of bleed current. Compare its voltage sag with the adjacent channels. Check that the bleed current falls below 100 µA after the window.

The monitor evaluates the sixteen channels independently. The simulation starts at the DC operating point. The 8.8 V buck is averaged and the isolated link is idle. No firmware, electrochemistry, state-of-charge or temperature evolution is included.

## Model scope

OpenPE compiles all schematic pages and the native simulation settings. The bench is excluded from manufacturing. Connectors are terminal anchors. Unused pins, unpopulated options and mechanical details have no internal conduction unless explicitly modelled. The control equivalents represent the stated operating case at nominal temperature. The waveforms do not establish manufacturer accuracy or safe operating limits.

Edit source parameters and supported passive values in Properties. Duration and maximum step are in the SPICE dialog. Changes to required connections or model bindings can take the circuit outside its reviewed profile. The project uses one verified local SPICE library.

- [models/OpenPE_BMS.lib](models/OpenPE_BMS.lib) · SHA-256 `ca6dba9aa1c9a739da8816fc49fcaf5d942d80b3fc04b5e7b1721c12df6f897a`

From the OpenPE source checkout, `npm run simulation:check-power -- battery-balancer` runs the offline acceptance case with the bundled solver. The report in `test-results/power-simulations/battery-balancer/summary.json` uses the full-resolution native time grid. Display traces are reduced for viewing.

The hardware terms are in [LICENSE.txt](LICENSE.txt). OpenPE-authored standalone SPICE libraries use [Apache-2.0](LICENSE-OpenPE.txt). Preserve the source notices of any upstream libraries.
