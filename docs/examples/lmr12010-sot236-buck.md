# LMR12010 Buck

[All examples](README.md#catalog) · [Project](../../examples/references/lmr12010-sot236-buck/lmr12010-sot236-buck.kicad_pro) · [Schematic](../../examples/references/lmr12010-sot236-buck/lmr12010-sot236-buck.kicad_sch) · [Layout](../../examples/references/lmr12010-sot236-buck/lmr12010-sot236-buck.kicad_pcb) · [SPICE](TESTBENCHES.md#home-profiles-and-verification-scope) · [Datasheets](../components/datasheets.md#coverage)

Separate the power terminals, bootstrap network and enable header on a six-pin buck converter.

## Design review

J1 and J2 carry input and return. Trace the switch node on U1 (LMR12010X) to D2 and L1 (82 µH). C3 links this node to the cathode of D1. Follow L1 to C4, C5 and J3, with J4 as the output return. Compare J5 on EN with the R2/R3 divider on FB.

## SPICE experiment

V1 supplies 12 V and R4 loads VOUT with 100 Ω. Compare the [final-20% mean](TESTBENCHES.md#output-checks) of V(VOUT) with 4.8–5.3 V. Compare the voltage at J3 with the switching waveform on the opposite end of L1.
