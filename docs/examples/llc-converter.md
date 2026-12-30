# LLC Converter

[All examples](README.md#catalog) · [Project](../../examples/llc-converter/llc-converter.kicad_pro) · [Schematic](../../examples/llc-converter/llc-converter.kicad_sch) · [Layout](../../examples/llc-converter/llc-converter.kicad_pcb) · [Assembly](../../examples/llc-converter/llc-converter.FCStd) · [SPICE](../../examples/llc-converter/docs/README.md#transient-simulation) · [Parts](../../examples/llc-converter/docs/README.md#component-selection)

**High voltage. Use this example for unpowered inspection only.** Review the [resonant capacitor failure report](../../examples/llc-converter/docs/upstream/UPSTREAM-BUILD-NOTES.md) and [modification notice](../../examples/llc-converter/LICENSES/NOTICE.txt). The case does not establish safe isolation, cooling or a power rating.

## Design review

The overview links to six hardware sheets. Use **Visualization → Tags** to inspect the three editable component groups.

The included [upstream description](../../examples/llc-converter/docs/upstream/UPSTREAM-README.md) gives a 24 V design target. Custom pads limit [copper path previews](../layout/display.md#tag-connections). Component highlights remain available.

Start at J1 on the [DC/DC overview](../../examples/llc-converter/llc-converter.kicad_sch).
**Input and precharge** highlights F1 and C1. Compare the Q4 branch
through R6 and parallel D13 with the Q3 bypass.
Follow **Resonant half bridge** from the UCC25600 controller U12 through
U11 and R56/R58 to Q10 and Q11. Trace the switch node to the ETD39
transformer T1 and the split resonant capacitor banks C34–C37.
Open [Synchronous Rectification](../../examples/llc-converter/sheets/Synchronous%20Rectification.kicad_sch)
for the two secondary channels. T1 pin 3 feeds the U8/Q9 channel and pin 5
feeds U5/Q8. Compare TP4 and TP2 on the gate traces. NT2 and NT1 connect
the two Kelvin returns to the ground plane. **Synchronous rectifier** links
the two channels to T1. Follow the center tap to C20–C24, then through
L2 to C11/C13 and the fused output at J5.

## Parts and transformer

The [component guide](../../examples/llc-converter/docs/README.md#component-selection) documents the
14-pin 2EDR8259X driver U11, larger Y1 disc C4, 40 F storage capacitor
and the external 12 V fan. The new driver numbering omits two vacant
positions. The C4 change moves nearby components and modifies their routing.
Check the storage capacitor charge time and pulse current separately.
The [T1 winding sheet](../../examples/llc-converter/docs/T1-WINDING.md) gives the
29:2:2 winding sequence, lead assignment and upstream measurements alongside
the reduced model. The two ETD39 core halves have separate catalog codes.
The wire stock, two custom formers, insulating base and finished transformer
require separate sourcing or fabrication. Unmodified STEP and STL pairs in
`transformer/` come from the pinned DCDC source. The upstream video shows
an earlier 28-turn primary. Use the v9-4 build notes for the correction.
Record actual measurements in a copy of the
[inspection sheet](../../examples/llc-converter/docs/T1-INSPECTION.csv).

## Connectors

| Connector | Connection on the board |
| --- | --- |
| J1 HV IN | From left to right in top view, pin 3 HV+, pin 2 NC, pin 1 HV−. J7 and J6 are unpopulated rear alternatives. |
| J2 FAN | Pin 1 supply selected by JP1, pin 2 switched return. |
| J3 ENABLE | Pin 2 auxiliary 3.7 V rail, pin 1 start node. |
| J8 PTC | Pin 1 switched 12 V, pin 2 temperature sense. |
| J4 TAP | Pin 1 `24V_TP` ahead of F3, pin 2 ground. |
| J5 OUT | Pin 1 output after F3, pin 2 ground. |

## Board and mounting

The 29-solid assembly keeps the tall graphite sleeve over T1, with a 48 × 25 mm
front window and six slots in the 74 × 68 mm roof. H1, H3 and H4 support
the roof. H2 and H5 use short retainers on the exposed output deck beside
J4 and J5. Two rear cutouts expose J1 and both trimmers on the left and
J2, J3 and J8 on the right. The continuous lower rim ends 6.5 mm above
the PCB mid-plane at these openings.

The board retains the release's four-layer stack, rule file, routed copper
and vias with the changes listed in the notice. Five mounting stacks are
linked to H1–H5. The 176 fitted package instances use the upstream transformer,
pinned KiCad models and editable [fit studies](../../scripts/examples/llc-converter/models.ts).
Each [bare package](../assembly/README.md#model-resolution-and-alignment) represents
one of 12 DNP positions, six test pads, two net ties, one solder jumper
or seven markings. The original BOM and winding notes accompany the project.

### Reproducing the rectifier sheet

The [source manifest](../../resources/example-catalog/sources/llc-converter/manifest.json)
records release tag `v9-4r00` by commit and pins both hashes for the child
sheet. Three external datasheet extracts are omitted. To reproduce that one
input from an exact, byte-preserving release checkout, run
`node scripts/prepare-llc-rectifier.mjs <checkout>`. The offline intake verifies
the original SHA-256, removes only those image records and checks the result.
The generator adds editable channel notes and retains both rectifier channels.

## Source and verification

The 85.6 × 54 mm board uses 4 copper layers with 209 footprints, 752 track segments and 1129 vias. The 0.8 mm +12V_IN route between U1 and C4 uses three short horizontal sections joined by 45° diagonals. A 4 mm bottom-layer segment replaces the zero-length copper landing at T1. See the [conversion checks and DRC limits](MAINTENANCE.md#shared-converter-checks) and [enclosure comparison](README.md#enclosures).

OpenPE adapts [DCDC by Rootthecause / Liv](https://github.com/Rootthecause/DCDC/tree/2b2fd045f3d05059474f465867d82ad3e41d8c9d) under [CERN-OHL-W-2.0](../../examples/llc-converter/LICENSES/LICENSE.txt). Keep the license, credits, notices and corresponding source with the hardware.
