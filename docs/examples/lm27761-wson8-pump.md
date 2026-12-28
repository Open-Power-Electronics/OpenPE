# LM27761 Charge Pump

[All examples](README.md#catalog) · [Project](../../examples/references/lm27761-wson8-pump/lm27761-wson8-pump.kicad_pro) · [Schematic](../../examples/references/lm27761-wson8-pump/lm27761-wson8-pump.kicad_sch) · [Layout](../../examples/references/lm27761-wson8-pump/lm27761-wson8-pump.kicad_pcb) · [SPICE](TESTBENCHES.md#home-profiles-and-verification-scope) · [Datasheets](../components/datasheets.md#coverage)

Identify the flying capacitor and compare the pump output with the regulated negative rail.

## Design review

Trace C2 between C+ and C− on U1. C3 connects CPOUT to ground. C4 connects VOUT to ground at J2. R1 (17.4 kΩ) and R2 (10.2 kΩ) meet at VFB. Check the ground and output pins on J2 before choosing the voltage polarity.

## SPICE experiment

V1 supplies 5 V. R3 loads the output with 100 Ω. C3 starts at −5 V and C4 at −3.3 V. Compare the [final-20% mean](TESTBENCHES.md#output-checks) of V(VOUT) with −3.45 to −3.15 V over the last 0.4 ms. This preconditioned test covers the modeled enable and soft-start sequence.
