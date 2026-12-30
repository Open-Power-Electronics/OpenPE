# Synchronous Buck

[All examples](README.md#catalog) · [Project](../../examples/synchronous-buck/synchronous-buck.kicad_pro) · [Schematic](../../examples/synchronous-buck/synchronous-buck.kicad_sch) · [Layout](../../examples/synchronous-buck/synchronous-buck.kicad_pcb) · [Assembly](../../examples/synchronous-buck/synchronous-buck.FCStd) · [SPICE](../../examples/synchronous-buck/docs/README.md#transient-simulation) · [Parts](../../examples/synchronous-buck/docs/README.md#component-selection)

**Reduced-load study.** The upstream title specifies 120 W, but F1 is marked 0.75 A. The example uses a resistive fuse equivalent and a light load. The board is marked 12 V. A via at (136, 69.5) mm ties the C7 and R3 return to the back plane. The revised layout drops an overlapping VIN stub, an unused SW via and isolated ground copper.

Trace **Input protection** through J1 and F1, then follow **Buck commutation** through Q1, Q3, L1 and the output capacitors to J2. The local drawing names the 33 µH choke L1. The shared Q3 drain tab uses pad 5. The local controller symbol identifies VCC as the regulator output and VOUT as the sense input.

## SPICE experiment

Compare V(SW), V(High gate), V(Low gate) and V(Output) with I(I1). The gate measurements use the source terminals of their respective switches. The 24 V bench switches at 200 kHz with 15 Ω at J2. I1 adds 0.2 A at 2 ms and releases it after 500 µs. C5 is 680 nF in this revision to slow the soft-start ramp. The behavioural study approximates feedback, soft start and undervoltage lockout. It does not predict current limiting or a fuse trip.

### TI startup comparison

[TI](https://www.ti.com/product/LM5116) provides the unencrypted [SNVM958A transient archive](https://www.ti.com/lit/zip/snvm958). A separate [developer check](../../scripts/check-lm5116-ti.ts) validates the archive and library hashes and substitutes the original LM5116_TRANS only at U1 in a private deck. No vendor library ships with the example. With network access, prepare the archive once. Run the second command offline with solver approval.

```sh
npm run simulation:check-lm5116-ti -- --prepare
npm run simulation:check-lm5116-ti
```

The check records the first 400 µs at native time points in `test-results/power-simulations/synchronous-buck/ti/startup.json`. In the earlier 470 nF design the unmodified TI macro encountered a timestep failure near 458 µs during the 3.5 ms trial on Windows x64. The short comparison cannot establish regulation or load response. The default experiment uses the local model for its entire run.

## Assembly and source

The 40.9 × 70.9 mm board rests in edge saddles. Fins project 4 mm beyond
each long edge of the lid, with a horizontal slot through each bank.
Separate open bays expose the wire faces and screws of J1 and J2, retaining
a divider between them. The lid has six graded transverse vents over L1.
The [editable enclosure](README.md#enclosures) is a fit study. Q3 uses five rectangular solder mask windows covering the same area as the source comb. Its copper and paste openings are unchanged.

OpenPE adapts [harsh-hw-dev/120W-Synchronous-Buck-Converter-LM5116](https://github.com/harsh-hw-dev/120W-Synchronous-Buck-Converter-LM5116/tree/7868f5db7ecdb23f1316e8248935ba2096134b6f) under the [MIT license](../../examples/synchronous-buck/LICENSES/LICENSE.txt). Keep the [notice](../../examples/synchronous-buck/LICENSES/NOTICE.txt), [source manifest](../../resources/example-catalog/sources/lm5116-buck/manifest.json) and editable package sources with the design. The default [OpenPE_BUCK.lib](../../examples/synchronous-buck/models/OpenPE_BUCK.lib) uses OpenPE behavioural models. See [SPICE checks](TESTBENCHES.md#power-hardware-transients) for the acceptance windows.
