# LMR70503 Buck-Boost

[All examples](README.md#catalog) · [Project](../../examples/references/lmr70503-bga8-buckboost/lmr70503-bga8-buckboost.kicad_pro) · [Schematic](../../examples/references/lmr70503-bga8-buckboost/lmr70503-bga8-buckboost.kicad_sch) · [Layout](../../examples/references/lmr70503-bga8-buckboost/lmr70503-bga8-buckboost.kicad_pcb) · [SPICE](TESTBENCHES.md#home-profiles-and-verification-scope) · [Datasheets](../components/datasheets.md#coverage)

Trace an inverting buck-boost stage and identify the reference used by the feedback divider.

## Design review

Follow the switch node on U1 to L1 (1 µH) and the cathode of D1. The opposite end of L1 is grounded. C3 and C4 connect VOUT to GND at J2. R3 and C2 run from VOUT to FB, while R4 connects FB to VREF. Compare the R1/R2 divider at EN.

## SPICE experiment

V1 supplies 5 V and R5 loads the output with 100 Ω. Compare the [final-20% mean](TESTBENCHES.md#output-checks) of V(VOUT) with −4.15 to −3.7 V. C3 and C4 start at −3.3 V. The [event-state approximation](#event-model-and-design-limits) is sensitive to reset timing. The inductor model excludes saturation.

### Event model and design limits

`plugins/spice-simulation/host/spice-model-adapters.mjs` accepts only model ID `reference-lmr70503` with SHA-256 `1d661a243a8a44cab8f6e67448dfdafcc96249dea54f35927b25283e01e7aba9`. After verifying original bytes, it creates a private event-state closure for the one-shot feedback while retaining the original timing resistors/capacitors, reset circuit, switch and physical terminals. The profile omits the numerical `cshunt=2f` otherwise used by the shunted Home profiles; other profiles retain their existing options. The derivative uses `psa` parsing, leaves the separate TI file/notices and project/PCB unchanged, and enters the completed-result cache identity.

This is a near-reset approximation, not exact PSpice equivalence. Comparisons
show reset-gap sensitivity. A completed 100 Ω run describes its own observed
switching and output; it does not validate other pulse/reset conditions or
adapter changes.

The model uses constant inductance; simulated current is an observation rather than a hardware measurement or saturation model. Compatibility and a settled voltage do not establish component ratings, thermal margins, hardware safety or production suitability.
