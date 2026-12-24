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

Edit source parameters and supported passive values in Properties. Duration and maximum step are in the SPICE dialog. Changes to required connections or model bindings can take the circuit outside its reviewed profile. The example uses these checked local files.

- [models/EMC_flyback_control.lib](models/EMC_flyback_control.lib) · SHA-256 `a14c4f15e04f71b14516bf0c0310a340542007455366d3027be6b347e2ffd990`
- [models/EMC_IRF520N.lib](models/EMC_IRF520N.lib) · SHA-256 `18f550ce97364443584040a446fda2da0f80112e8f8a3e5e19c540db14fabf24`
- [models/EMC_ES2D.lib](models/EMC_ES2D.lib) · SHA-256 `efdb2de11b34a6ac43143733dab76c0b56fc8d9d763e2ebc7084d9d16affa1e7`
- [models/EMC_SS510C.lib](models/EMC_SS510C.lib) · SHA-256 `f514e87c3677bd64e0b28b6ad5189f41dc790ec10812d36e1d23c69df3cc3291`
- [models/EMC_board.lib](models/EMC_board.lib) · SHA-256 `ab2daa925f4af01198c160a2cc9ceef5d16c8ca83629675ceb10bb8fa8a61af3`

From the OpenPE source checkout, `npm run simulation:check-power -- emc-flyback` runs the offline acceptance case with the bundled solver. The report in `test-results/power-simulations/emc-flyback/summary.json` uses the full-resolution native time grid. Display traces are reduced for viewing.

The hardware terms are in [LICENSE.txt](LICENSE.txt). OpenPE-authored standalone SPICE libraries use [Apache-2.0](LICENSE-OpenPE.txt). Preserve the source notices of any upstream libraries.
