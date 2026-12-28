# LM2735 SEPIC

[All examples](README.md#catalog) · [Project](../../examples/references/lm2735-msop8-sepic/lm2735-msop8-sepic.kicad_pro) · [Schematic](../../examples/references/lm2735-msop8-sepic/lm2735-msop8-sepic.kicad_sch) · [Layout](../../examples/references/lm2735-msop8-sepic/lm2735-msop8-sepic.kicad_pcb) · [SPICE](TESTBENCHES.md#home-profiles-and-verification-scope) · [Datasheets](../components/datasheets.md#coverage)

Use the two inductor connections to identify the SEPIC energy-transfer capacitor.

## Design review

From J1, follow L1 to SW on U1 (LM2735Y). C2 bridges SW to the anode of D1, where L2 returns to GND. Both inductors are 10 µH. The cathode feeds J2 and C4. Compare the enable input at J3 with the R2/R3 feedback divider. C3 spans the upper resistor R2.

## SPICE experiment

V1 supplies 5 V and R4 loads VOUT with 100 Ω. R2 (180 kΩ) and R3 (60.4 kΩ) set the nominal 5 V target. Compare the [final-20% mean](TESTBENCHES.md#output-checks) of V(VOUT) with 4.75–5.25 V. The diode model is an approximation.
