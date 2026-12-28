# TPS61046 Boost

[All examples](README.md#catalog) · [Project](../../examples/references/tps61046-bga6-boost/tps61046-bga6-boost.kicad_pro) · [Schematic](../../examples/references/tps61046-bga6-boost/tps61046-bga6-boost.kicad_sch) · [Layout](../../examples/references/tps61046-bga6-boost/tps61046-bga6-boost.kicad_pcb) · [SPICE](TESTBENCHES.md#home-profiles-and-verification-scope) · [Datasheets](../components/datasheets.md#coverage)

Distinguish the boost switch node from the feedback test point.

## Design review

Trace J1 through L1 (2.2 µH) to SW on U1. Follow VOUT to C2, C3 and J2. TP1 taps the junction of R1 (232 kΩ) and R2 (10.2 kΩ), so it observes FB. Measure output voltage at J2 relative to GND.

## SPICE experiment

The bench uses 3.3 V at V1, a 1 kΩ load at R3 and the prebiased STEADY case. Compare the [final-20% mean](TESTBENCHES.md#output-checks) of V(VOUT) with 18–20 V. The [initial conditions](TESTBENCHES.md#electrical-assumptions) make this a steady operating case. At 19 V the load draws 19 mA. The [TI datasheet](https://www.ti.com/lit/ds/symlink/tps61046.pdf) specifies a typical 0.9 A peak switch current separately from this output current.

### Prebiased operating point

The declared capacitor voltages coexist with the original model’s bias solution. The 2 ms default covers about 2,000 switching cycles with the TI model, a 200 ns maximum step and 0.005 relative tolerance. The [shared integration settings](TESTBENCHES.md#convergence-and-retries) apply. This case cannot establish cold-start behaviour or long-term stability.

## Saved copper

The enabled VIN zone has no saved fill after removal of disconnected copper. Review the [refill record](MAINTENANCE.md#reference-circuit-conversion) before interpreting DRC. Layout Thermal requires a completed fill.
