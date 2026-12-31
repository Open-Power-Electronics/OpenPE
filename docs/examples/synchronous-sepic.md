# Synchronous SEPIC

[All examples](README.md#catalog) · [Project](../../examples/synchronous-sepic/synchronous-sepic.kicad_pro) · [Schematic](../../examples/synchronous-sepic/synchronous-sepic.kicad_sch) · [Layout](../../examples/synchronous-sepic/synchronous-sepic.kicad_pcb) · [Assembly](../../examples/synchronous-sepic/synchronous-sepic.FCStd) · [SPICE](../../examples/synchronous-sepic/docs/README.md#transient-simulation) · [Parts](../../examples/synchronous-sepic/docs/README.md#component-selection)

The [LT8710](https://www.analog.com/en/products/lt8710.html) study uses a coupled inductor and synchronous rectification. In **Energy transfer**, trace the path through C1, C7, C8 and Q2. Compare the Kelvin connections at R3 and R4. **Output trim** highlights RV2 and the feedback path.

## SPICE experiment

The 9 V bench drives two 6.8 µH windings with coupling 0.98 at 300 kHz. RV2 contributes 108.9 kΩ. R1 is unpopulated. Compare V(Transfer), V(BG), V(TG) and V(Output) across the 12 Ω load. I1 adds 0.25 A from 4 to 4.5 ms. In the behavioural controller, the 0–3 V ramp at SS drives both the feed-forward target and the error amplifier reference. This limits integrator windup during startup. Compare the startup peak with the settled mean.

The conversion uses the legacy schematic and symbol cache for component values and the original board for pad positions and routing. The project keeps the 0.127 mm default net clearance. The overlapping back-side ground pours have explicit priority and are refilled by KiCad. The F1 courtyard encloses the end pads. Shorter silk lines clear both shunts and the RV3 value is on F.Fab.

## Assembly and source

Four spacer assemblies follow H1–H4 on the 100 × 50 mm board. J1 and J2
face inward. The shared front opening reaches behind both blocks to expose
the wire entries and screws. The 102 × 50 mm PMMA **Power stage window**
follows the same opening and spans F1, the [smiling character](README.md#pcb-artwork)
and L1. The graphite frame retains all four corner screws. A raised gray
bezel groups the three adjustment holes in the window. Seven window vents and three banks
of rear slots remain editable. The [editable enclosure](README.md#enclosures) is a fit study. The revised pours follow their polygon vertices without the old 0.1 mm fillets.

OpenPE adapts [blazra/sepic](https://github.com/blazra/sepic/tree/6daf7505fb38e8d51d824e1b3037f360eb696293) under the [0BSD license](../../examples/synchronous-sepic/LICENSES/LICENSE.txt). Keep the [notice](../../examples/synchronous-sepic/LICENSES/NOTICE.txt), [source manifest](../../resources/example-catalog/sources/lt8710-sepic/manifest.json) and editable package sources with the design. The default [OpenPE_SEPIC.lib](../../examples/synchronous-sepic/models/OpenPE_SEPIC.lib) uses OpenPE behavioural models. See [SPICE checks](TESTBENCHES.md#power-hardware-transients) for the acceptance windows.
