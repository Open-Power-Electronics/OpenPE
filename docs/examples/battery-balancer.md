# Battery Balancer

[All examples](README.md#catalog) · [Project](../../examples/battery-balancer/battery-balancer.kicad_pro) · [Schematic](../../examples/battery-balancer/battery-balancer.kicad_sch) · [Layout](../../examples/battery-balancer/battery-balancer.kicad_pcb) · [Assembly](../../examples/battery-balancer/battery-balancer.FCStd) · [SPICE](../../examples/battery-balancer/docs/README.md#transient-simulation) · [Parts](../../examples/battery-balancer/docs/README.md#component-selection)

Trace one cell through the fuse bank, monitor and passive balancing network. The **Testbench** child sheet contains the virtual 16-cell stack. The hardware needs external supervision.

## Design review

The overview contains the mounting holes and links to five hardware sheets and the **Testbench** sheet. Use **Visualization → Tags** to inspect the three editable component groups.

Copper knockout text limits [copper path previews](../layout/display.md#tag-connections). Component highlights remain available.

On **Battery monitor**, follow the eight GPIO lines around the right edge
of the divider bank to J201. Each filter capacitor taps its own signal at
a junction dot. The other crossings are electrically separate.

Follow **Cell inputs** from J401 through F401 and F402 to the top cell.
Compare its VC16/VC15 measurement inputs (R307, R316, C306) with its
CB16/CB15 balance connections (R313, R320, C305) on U201. F417 and R357
show the reference at VC0. The board monitors a 16-cell string and supports passive balancing.
J402 and J403 are off-board alternatives.
Their shared footprint and STEP remain in the project library. Only J401
is fitted. The cell sheet spreads the 51 fuses over three banks at 5.08 mm
pitch while keeping the connector pin grids. The monitor sheet separates
the temperature-divider and filter columns. J201 exposes temperature/GPIO
connections. **Auxiliary converter** follows the 8.8 V supply from the
C603–C605 input bank through U601 and L601 to C601/C602 and F601.
**Isolated communication** follows each differential pair from U201 through
its series resistors to T501 or T502 and the isolated headers. J501 and J502
use opposite pin order for the positive and negative signals. J401 has
17 cell taps and three unused positions. The two rows of J201 carry
GPIO1–8 and eight returns. The 44 contacts have a 2 mm pitch.
The [four Harwin headers](../../examples/battery-balancer/docs/README.md#component-selection)
use 0.70 mm signal holes in the board and local package library.

## Board and mounting

The 24-solid assembly has a charcoal base with four strap slots. The cover
narrows between the mounting tabs to expose J401 on the left and J501/J502
on the right. The rear bridge drops below J201, leaving the temperature
harness accessible from above and behind. Nineteen hexagonal vents form
five staggered rows between the harnesses.

Each plated mount H1–H4 has nine touching lands numbered 1. The conversion
keeps one isolated node per mount and uses 1.02 mm satellite lands around
the original 0.5 mm drills. It preserves the custom rule file and refills
the board. See the [modification notice](../../examples/battery-balancer/LICENSES/NOTICE.txt),
[upstream notices](../../examples/battery-balancer/LICENSES/UPSTREAM-NOTICE.md) and
[component library information](../../examples/battery-balancer/LICENSES/LIBRARY-NOTICE.md).

## Source and verification

The 99 × 61 mm board uses 8 copper layers with 198 footprints, 1320 track segments and 368 vias. See the [conversion checks and DRC limits](MAINTENANCE.md#shared-converter-checks) and [enclosure comparison](README.md#enclosures).

OpenPE adapts [Cell monitoring unit by Gerhard Malberg](https://github.com/gerhardmalberg/bms-cmu-bq79616-hardware/tree/9aa976c289820253000bae025cf8e88dceaa9ef1) under [CERN-OHL-P-2.0](../../examples/battery-balancer/LICENSES/CERN-OHL-P-2.0.txt). Keep the license, credits, notices and corresponding source with the hardware.
