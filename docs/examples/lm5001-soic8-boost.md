# LM5001 Boost

[All examples](README.md#catalog) · [Project](../../examples/references/lm5001-soic8-boost/lm5001-soic8-boost.kicad_pro) · [Schematic](../../examples/references/lm5001-soic8-boost/lm5001-soic8-boost.kicad_sch) · [Layout](../../examples/references/lm5001-soic8-boost/lm5001-soic8-boost.kicad_pcb) · [SPICE](TESTBENCHES.md#home-profiles-and-verification-scope) · [Datasheets](../components/datasheets.md#coverage)

Follow a boost stage and separate its oscillator, enable and compensation networks.

## Design review

Trace J1 through L1 (100 µH) to the switch and D1. The cathode feeds C4 and J2. On U1, compare R3 on RT, the R1/R2 enable divider and the C3/R4 path between COMP and FB. R5 and R6 sense the output.

## SPICE experiment

V1 supplies 24 V and R7 loads VOUT with 100 Ω. Compare the [final-20% mean](TESTBENCHES.md#output-checks) of V(VOUT) with 46.5–49.5 V. This model uses a 10 ns maximum step to preserve oscillator operation. Generic diodes and ideal coupled inductors are approximations. The simulated load does not establish a hardware rating. Changes to the [shared numerical settings](TESTBENCHES.md#convergence-and-retries) need separate verification.
