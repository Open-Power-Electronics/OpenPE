# BLDC Inverter · Transient simulation

**10 ms · 400 ns maximum step** · OpenPE with bundled ngspice 47

Open [bldc-inverter.kicad_pro](bldc-inverter.kicad_pro) as a complete project. Keep the drawings and the models directory together. The virtual sources and loads are in the dashed frame below the DC input and logic supplies.

Open **SPICE** to see the project models. If the project includes a matching completed run in `schematic-spice/`, OpenPE restores the timing and output waveform automatically. The saved files are local analysis results. Opening them never starts a simulation.

For a new experiment use **Save as**. Click the body of V1 to probe its current and select **Run**. Use **+ (Add waveform)** in the waveform header to add the signals below. A run without a probe can finish with the waveform dock hidden.

## Experiment

A 24 V bus with 50 mΩ source resistance feeds the three half bridges. Each phase at J3 has 1.2 Ω, 550 µH and a 3 V peak, 200 Hz back EMF. The star point floats.

Plot V(Phase U–V), I(L901), I(L902) and I(L903). The last 5 ms cover one electrical period. Each winding should carry 2.1–3 A RMS. The three instantaneous winding currents should sum to less than 10 µA in magnitude.

The timer produces 20 kHz sinusoidal PWM with dead time. The gate drivers and bootstrap supplies are connected. The bias supply starts charged. Rotor speed is fixed. The sensor, clock and CAN models represent idle loads. No closed-loop motor firmware or mechanical dynamics are included.

## Model scope

OpenPE compiles all schematic pages and the native simulation settings. The bench is excluded from manufacturing. Connectors are terminal anchors. Unused pins, unpopulated options and mechanical details have no internal conduction unless explicitly modelled. The control equivalents represent the stated operating case at nominal temperature. The waveforms do not establish manufacturer accuracy or safe operating limits.

Edit source parameters and supported passive values in Properties. Duration and maximum step are in the SPICE dialog. Changes to required connections or model bindings can take the circuit outside its reviewed profile. The project uses one verified local SPICE library.

- [models/OpenPE_BLDC.lib](models/OpenPE_BLDC.lib) · SHA-256 `d54cd05aee1d27e9c17c874be296d636a3127c390d6e9cc35174650544d78c18`

From the OpenPE source checkout, `npm run simulation:check-power -- bldc-inverter` runs the offline acceptance case with the bundled solver. The report in `test-results/power-simulations/bldc-inverter/summary.json` uses the full-resolution native time grid. Display traces are reduced for viewing.

The hardware terms are in [LICENSE.txt](LICENSE.txt). OpenPE-authored standalone SPICE libraries use [Apache-2.0](LICENSE-OpenPE.txt). Preserve the source notices of any upstream libraries.
