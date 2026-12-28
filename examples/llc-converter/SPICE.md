# LLC Converter · Transient simulation

**1 ms · 50 ns maximum step** · OpenPE with bundled ngspice 47

Open [llc-converter.kicad_pro](llc-converter.kicad_pro) as a complete project. Keep the drawings and the models directory together. The virtual sources and loads are in the dashed frame at the top of the schematic.

Open **SPICE** to see the project models. If the project includes a matching completed run in `schematic-spice/`, OpenPE restores the timing and output waveform automatically. The saved files are local analysis results. Opening them never starts a simulation.

For a new experiment use **Save as**. Click the body of V1 to probe its current and select **Run**. Use **+ (Add waveform)** in the waveform header to add the signals below. A run without a probe can finish with the waveform dock hidden.

## Experiment

V1 gives 500 V through 0.3 Ω. The J5 load is 4.8 Ω. I1 adds 1 A from 400 µs to 600 µs. The input, bias supply, reservoir and resonant circuit start in operation.

Plot V(LOAD_24V), V(Gate high), V(Gate low), I(T1) and I(L2). The primary current should reverse. Each gate is measured against its Kelvin source. The final-window output mean should be between 23.4 V and 24.8 V.

The optocoupler controls switching frequency. The model includes synchronous rectification, external resonant components and a 29:2:2 ETD39 equivalent with 56 µH series leakage and 110 µH magnetizing inductance. A 1 MΩ numerical return defines primary common mode. The 12 V fan option is selected. There is no saturation, cold start, isolation, switching-loss or fault safety prediction.

See the [T1 winding sheet](T1-WINDING.md) for the pin order, winding polarity and the distinction between a primary inductance measurement with open secondaries and the coupled model.

## Model scope

OpenPE compiles all schematic pages and the native simulation settings. The bench is excluded from manufacturing. Connectors are terminal anchors. Unused pins, unpopulated options and mechanical details have no internal conduction unless explicitly modelled. The control equivalents represent the stated operating case at nominal temperature. The waveforms do not establish manufacturer accuracy or safe operating limits.

Edit source parameters and supported passive values in Properties. Duration and maximum step are in the SPICE dialog. Changes to required connections or model bindings can take the circuit outside its reviewed profile. The project uses one verified local SPICE library.

- [models/OpenPE_LLC.lib](models/OpenPE_LLC.lib) · SHA-256 `85902e71e0039f904194b6d172e976a92705d1d9c8551397fecf93ea03f463b9`

From the OpenPE source checkout, `npm run simulation:check-power -- llc-converter` runs the offline acceptance case with the bundled solver. The report in `test-results/power-simulations/llc-converter/summary.json` uses the full-resolution native time grid. Display traces are reduced for viewing.

The hardware terms are in [LICENSE.txt](LICENSE.txt). OpenPE-authored standalone SPICE libraries use [Apache-2.0](LICENSE-OpenPE.txt). Preserve the source notices of any upstream libraries.
