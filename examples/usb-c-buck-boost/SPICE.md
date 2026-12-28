# USB-C Buck-Boost · Transient simulation

**2 ms · 80 ns maximum step** · OpenPE with bundled ngspice 47

Open [usb-c-buck-boost.kicad_pro](usb-c-buck-boost.kicad_pro) as a complete project. Keep the drawings and the models directory together. The virtual sources and loads are in the dashed frame at the top of the schematic.

Open **SPICE** to see the project models. If the project includes a matching completed run in `schematic-spice/`, OpenPE restores the timing and output waveform automatically. The saved files are local analysis results. Opening them never starts a simulation.

For a new experiment use **Save as**. Click the body of V1 to probe its current and select **Run**. Use **+ (Add waveform)** in the waveform header to add the signals below. A run without a probe can finish with the waveform dock hidden.

## Experiment

An established USB PD contract supplies 15 V at J1 through 60 mΩ. The 12 Ω output at J2 draws about 1 A. I1 adds 0.5 A from 0.9 ms to 1.4 ms.

Plot V(OUT_P), I(L2), V(Inductor) and V(Shunt). Check that inductor current increases and then returns to the base load. The final-window output mean should be between 11.7 V and 12.3 V.

The four-switch bridge uses a behavioural LM5176 PWM loop, finite switch impedances, DAC feedback and output disconnect. The auxiliary supply is averaged. Input and output capacitors start charged. The default case exercises step-down operation. USB packets, PD negotiation and ESP32 firmware are outside the model.

For the separate step-up case, use a copy and set V1 to 9 V. Set the initial voltage of C1, C4, C6, C13, C24–C28 and C36 to 9 V, C5 to −8 V and C37 to 19.6 V. Set L2 initial current to 1.45 A. Keep the same duration, load pulse and output checks. This changes the input contract and its starting charge together. The offline check runs both cases and puts the second result in the boost subdirectory.

## Model scope

OpenPE compiles all schematic pages and the native simulation settings. The bench is excluded from manufacturing. Connectors are terminal anchors. Unused pins, unpopulated options and mechanical details have no internal conduction unless explicitly modelled. The control equivalents represent the stated operating case at nominal temperature. The waveforms do not establish manufacturer accuracy or safe operating limits.

Edit source parameters and supported passive values in Properties. Duration and maximum step are in the SPICE dialog. Changes to required connections or model bindings can take the circuit outside its reviewed profile. The project uses one verified local SPICE library.

- [models/OpenPE_USB.lib](models/OpenPE_USB.lib) · SHA-256 `4a4a211afac9ef051b72b3081477d276f2fb7beb85983a7e024afad5b5d71868`

From the OpenPE source checkout, `npm run simulation:check-power -- usb-c-buck-boost` runs the offline acceptance case with the bundled solver. The report in `test-results/power-simulations/usb-c-buck-boost/summary.json` uses the full-resolution native time grid. Display traces are reduced for viewing.

The hardware terms are in [LICENSE.txt](LICENSE.txt). OpenPE-authored standalone SPICE libraries use [Apache-2.0](LICENSE-OpenPE.txt). Preserve the source notices of any upstream libraries.
