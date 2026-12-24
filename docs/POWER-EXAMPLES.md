# Power hardware examples

Open **Home → Examples** to inspect six routed projects. [EMC Flyback](EMC-FLYBACK.md)
covers isolated conversion and [Boost PFC](PFC-BOOST-STM32.md) covers an AC input
stage. The other four cover power delivery, motor control, energy storage
and resonant conversion. Select **Load more** twice in the same grid to find
DC Electronic Load. Select **Visualization → Tags** to trace the highlighted
groups across Schematic, Layout and Assembly. Use **Save as** for a separate
working copy. [Examples](EXAMPLES.md) describes the catalog and native files.

Tags highlight components together. A group can include alternate switching
states or both ends of a transformer. On BLDC Inverter and LLC Converter,
custom pads prevent the [copper path preview](LAYOUT.md#tag-connections).
Battery Balancer has the same limit due to copper knockout text. The component
highlights remain available on these boards.

| Hardware | Design source | License in the project | Sheets | PCB (mm) | Copper layers | Footprints | Track segments | Vias |
| --- | --- | --- | ---: | --- | ---: | ---: | ---: | ---: |
| [USB-C Buck-Boost](../examples/usb-c-buck-boost/usb-c-buck-boost.kicad_pro) | [PD Brick by enkhbold470](https://github.com/enkhbold470/kicad-projects/tree/ed46643a839d66541489124677bd557a8f830163/pd-brick) | [CERN-OHL-S-2.0](../examples/usb-c-buck-boost/LICENSE.txt) | 7 | 100 × 80 | 4 | 120 | 908 | 208 |
| [BLDC Inverter](../examples/bldc-inverter/bldc-inverter.kicad_pro) | [Spinner by enkhbold470](https://github.com/enkhbold470/kicad-projects/tree/ed46643a839d66541489124677bd557a8f830163/spinner) | [CERN-OHL-S-2.0](../examples/bldc-inverter/LICENSE.txt) | 1 | 84 × 66 | 4 | 87 | 734 | 167 |
| [Battery Balancer](../examples/battery-balancer/battery-balancer.kicad_pro) | [Cell monitoring unit by Gerhard Malberg](https://github.com/gerhardmalberg/bms-cmu-bq79616-hardware/tree/9aa976c289820253000bae025cf8e88dceaa9ef1) | [CERN-OHL-P-2.0](../examples/battery-balancer/LICENSE.txt) | 7 | 99 × 61 | 8 | 198 | 1316 | 368 |
| [LLC Converter](../examples/llc-converter/llc-converter.kicad_pro) | [DCDC by Rootthecause / Liv](https://github.com/Rootthecause/DCDC/tree/2b2fd045f3d05059474f465867d82ad3e41d8c9d) | [CERN-OHL-W-2.0](../examples/llc-converter/LICENSE.txt) | 7 | 85.6 × 54 | 4 | 209 | 748 | 1129 |
| [DC Electronic Load](../examples/dc-electronic-load/dc-electronic-load.kicad_pro) | [Double electronic load by virtual-machinist](https://github.com/virtual-machinist/double-electronic-load/tree/3d73745bd5e6a259c34c84fb12e0f8aa04ee212f) | [CC BY-SA 4.0](../examples/dc-electronic-load/LICENSE.txt) | 1 | 49.0728 × 51.1048 | 2 | 37 | 105 | 0 |

Use the [sheet guide](EXAMPLES.md#original-project-directories-and-portable-assets)
to locate each power stage and the simulation sources. The [parts guides](EXAMPLES.md#catalog-parts-and-project-guides)
record fitted order codes and exceptions. The [SPICE experiments](SIMULATION.md#power-hardware-transients)
use those same drawings. Open **SPICE** on any sheet to see the model
list and any matching saved waveform. **Run** computes a missing result.
Use **Add waveform** for the voltage pairs specified in each project's `SPICE.md`.

## USB-C Buck-Boost

Start at J1 and follow **PD input** through U1 (STUSB4500) and R4 to
the gate of Q1. In **Four-switch bridge**, compare the input leg
Q2/Q3 and C24–C27 with the output leg Q5/Q4 and C29–C32. L2 joins the
switch nodes, R25 carries the shared low-side return and U5 (LM5176)
drives both legs. **Output monitor** shows the two sense paths from R27
through R22 and R23 to U7 (INA228), the bus sense through R28 and the
output through Q6 to J2. U4 is the ESP32-S3 module. Its antenna keepout
is retained on all four copper layers.

The enclosure has side access for USB-C and a top opening for the inward-facing
J2 block. A 23 × 9 mm rear window clears the 6 mm overhang of U4.
Separate openings expose J3, BOOT, RESET and the encoder. The dial and
sleeve share the SW3 shaft axis, 7.5 mm right and 2.5 mm down from the
footprint origin. The fitted encoder remains visible below the cover.
The [modification notice](../examples/usb-c-buck-boost/NOTICE.txt)
identifies the original USB-C and encoder model sources.

## BLDC Inverter

Compare **Phase U**, **Phase V** and **Phase W**. Each tag groups the
corresponding IR2104 driver, MOSFET half bridge, current shunt and local
DC bus capacitors. Compare C19/C20 and R3 on U, C24/C25 and R6 on V,
and C29/C30 and R9 on W. The three
adjacent frames use the same positions for the gate network, bootstrap supply,
bridge and shunt so that the phase paths can be compared directly.
The virtual DC source and star load share a frame below the two supplies.
J1 supplies the DC bus. J3 carries the three motor phases. The STM32G431
controller connects to J2 for debug and to the CAN transceiver. J4 and J5
share a side opening. A second opening exposes SW1 for CAN termination.
The [modification notice](../examples/bldc-inverter/NOTICE.txt) identifies
the original terminal block models.

The authors of PD Brick and Spinner describe both as unbuilt, unpowered
designs. Neither includes firmware. Model fit and electrical function remain
unverified on physical hardware.

## Battery Balancer

On **Battery monitor**, follow the eight GPIO lines around the right edge
of the divider bank to J201. Each filter capacitor taps its own signal at
a junction dot. The other crossings are electrically separate.

Follow **Cell inputs** from J401 through F401 and F402 to the top cell.
Compare its VC16/VC15 measurement inputs (R307, R316, C306) with its
CB16/CB15 balance connections (R313, R320, C305) on U201. F417 and R357
show the reference at VC0. The board monitors a 16-cell string and supports passive balancing.
It requires external supervision. J402 and J403 are off-board alternatives.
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
The [four Harwin headers](../examples/battery-balancer/SOURCING.md)
use 0.70 mm signal holes in the board and local package library.

Each plated mount H1–H4 has nine touching lands numbered 1. The conversion
keeps one isolated node per mount and uses 1.02 mm satellite lands around
the original 0.5 mm drills. It preserves the custom rule file and refills
the board. See the [modification notice](../examples/battery-balancer/NOTICE.txt),
[upstream notices](../examples/battery-balancer/UPSTREAM-NOTICE.md) and
[component library information](../examples/battery-balancer/LIBRARY-NOTICE.md).

## LLC Converter

Start at J1 on the [DC/DC overview](../examples/llc-converter/llc-converter.kicad_sch).
**Input and precharge** highlights F1 and C1. Compare the Q4 branch
through R6 and parallel D13 with the Q3 bypass.
Follow **Resonant half bridge** from the UCC25600 controller U12 through
U11 and R56/R58 to Q10 and Q11. Trace the switch node to the ETD39
transformer T1 and the split resonant capacitor banks C34–C37.
Open [Synchronous Rectification](../examples/llc-converter/Synchronous%20Rectification.kicad_sch)
for the two secondary channels. T1 pin 3 feeds the U8/Q9 channel and pin 5
feeds U5/Q8. Compare TP4 and TP2 on the gate traces. NT2 and NT1 connect
the two Kelvin returns to the ground plane. **Synchronous rectifier** links
the two channels to T1. Follow the center tap to C20–C24, then through
L2 to C11/C13 and the fused output at J5.

The [component guide](../examples/llc-converter/SOURCING.md) documents the
14-pin 2EDR8259X driver U11, larger Y1 disc C4, 40 F storage capacitor
and the external 12 V fan. The new driver numbering omits two vacant
positions. The C4 change moves nearby components and modifies their routing.
Check the storage capacitor charge time and pulse current separately.
The [T1 winding sheet](../examples/llc-converter/T1-WINDING.md) gives the
29:2:2 winding sequence, lead assignment and upstream measurements alongside
the reduced model. The two ETD39 core halves have separate catalog codes.
The wire stock, two custom formers, insulating base and finished transformer
require separate sourcing or fabrication. Unmodified STEP and STL pairs in
`transformer/` come from the pinned DCDC source. The upstream video shows
an earlier 28-turn primary. Use the v9-4 build notes for the correction.
Record actual measurements in a copy of the
[inspection sheet](../examples/llc-converter/T1-INSPECTION.csv).

The 24 V design target comes from the
[upstream description](../examples/llc-converter/UPSTREAM-README.md).
**High voltage. Use this example for unpowered inspection only.** Read the
[resonant capacitor failure report](../examples/llc-converter/UPSTREAM-BUILD-NOTES.md)
and [modification notice](../examples/llc-converter/NOTICE.txt). The case
does not establish safe isolation, cooling or a power rating.

| Connector | Connection on the board |
| --- | --- |
| J1 HV IN | From left to right in top view, pin 3 HV+, pin 2 NC, pin 1 HV−. J7 and J6 are unpopulated rear alternatives. |
| J2 FAN | Pin 1 supply selected by JP1, pin 2 switched return. |
| J3 ENABLE | Pin 2 auxiliary 3.7 V rail, pin 1 start node. |
| J8 PTC | Pin 1 switched 12 V, pin 2 temperature sense. |
| J4 TAP | Pin 1 `24V_TP` ahead of F3, pin 2 ground. |
| J5 OUT | Pin 1 output after F3, pin 2 ground. |

The board retains the release's four-layer stack, rule file, routed copper
and vias with the changes listed in the notice. Five mounting stacks are
linked to H1–H5. The 176 fitted package instances use the upstream transformer,
pinned KiCad models and editable [fit studies](../scripts/llc-converter-models.ts).
Each [bare package](LAYOUT.md#model-resolution-and-alignment) represents
one of 12 DNP positions, six test pads, two net ties, one solder jumper
or seven markings. The original BOM and winding notes accompany the project.

The [source manifest](../resources/example-catalog/sources/llc-converter/manifest.json)
records release tag `v9-4r00` by commit and pins both hashes for the child
sheet. Three external datasheet extracts are omitted. To reproduce that one
input from an exact, byte-preserving release checkout, run
`node scripts/prepare-llc-rectifier.mjs <checkout>`. The offline intake verifies
the original SHA-256, removes only those image records and checks the result.
The generator adds editable channel notes and retains both rectifier channels.

## DC Electronic Load

**Control supply** starts at J1. The LM358 sections and TL431 references
control two MOSFET current sinks. **Load 1** uses J2 and R4 and **Load 2**
uses J3 and R14. The channels share a return. I1 and I2 on the cover identify
the trimmer access slots. The example specifies no validated dissipation
rating, heatsink or cooling solution.

The KiCad 6 upgrade reads unit numbers from the original symbol instance
paths. It restores the LM358 sections and sheet links, retains the custom
package variants and reconciles pad net names with pin identities. The
[modification notice](../examples/dc-electronic-load/NOTICE.txt) describes
the pad, drawing and model changes. The terminal fit model uses the original
fabrication outline and pitch with illustrative height and screw details.

## Enclosures

Open **Assembly** and select a solid to inspect its dimensions. All six
projects have a 3 mm transparent, unprinted PMMA cover. In **Top view**,
select the cover and choose **Sketch** to edit the [cut profiles](LAYOUT.md#model-cad).

| Project | Solids | Housing and mounting | Cover |
| --- | ---: | --- | --- |
| [EMC Flyback](EMC-FLYBACK.md#enclosure-cad) | 33 | Blue aluminium U-channel with open ends and five jack slots | Five parallel vents |
| [Boost PFC](PFC-BOOST-STM32.md) | 32 | Clipped corners, split edge supports, amber inlet skirt and slotted mounting flange | Eight radial vents over L1 |
| USB-C Buck-Boost | 26 | Rounded two-piece shell with a recessed waist and a fluted encoder dial | Six slots at −55° |
| BLDC Inverter | 24 | Beveled case with two aluminium fin rails and a recessed motor-side wall | Three pairs of slots at ±26° |
| Battery Balancer | 24 | Open ends for the cell harnesses, two windowed bridges and four strap slots | Nineteen hexagons in five staggered rows |
| LLC Converter | 29 | Tall perforated sleeve with a 52 × 25 mm transformer window between the pan and top collar | Six vertical slots, 14 to 28 mm long |

The [drawings for the last four projects and DC Electronic Load](../scripts/power-enclosures.ts)
check board dimensions and connector poses during generation. Each mounting
footprint links its spacer, post, through bolt, head and foot. LLC has five
stacks. The others have four. The 22-solid DC Electronic Load reference keeps
its rounded tray and [panel labels](LAYOUT.md#panel-labels).

These are editable fit studies. Check cable clearance, fastener tolerances,
insulation, thermal performance and protection against contact separately.

## Regeneration

Use KiCad CLI 10.0.1 and the prepared KiCad libraries. Run
`npm run examples:power` from the repository root. The [generator](../scripts/build-power-examples.ts)
verifies SHA-256 inventories in `resources/example-catalog/sources/<stem>/manifest.json`.
The first process prepares the [portable model catalog](../resources/example-catalog/power-assets.json).
The second loads that catalog, applies the reviewed instance fields, component
groups, local library links and enclosure drawings, then checks the design
before publishing each folder and the browser native bundles. Scratch files
and native check reports stay under `test-results/<stem>/build/`.

[Fit models](../scripts/power-fit-models.ts) reconstruct the four upstream
VRML envelopes from their actual geometry and colors at the original 2.54 mm
scale. The projects retain the original VRML, editable geometry and generated
STEP. The load terminal uses its own geometry source. Preserve each project's
license, notices, credits, model headers and sources with redistributions.
The links above identify upstream versions. They do not host the OpenPE changes.

## Verification

The converter compares the complete KiCad netlist partitions by physical
reference and pin before and after conversion. The five projects in table order retain
104, 62, 133, 105 and 22 groups, including singleton pins, after the explicit
U11 pin mapping in the LLC design. Generation requires
empty KiCad ERC, DRC, unconnected and schematic parity reports under the
enabled project checks. LLC Converter clears the release's 68 DRC exclusions.
The conversion enables the dangling-via check and keeps all 1,129 vias.
Solid connections on T1 pin 1 and J5 pin 2 join the eight vias inside the
original thermal gaps. The +HV and secondary pour boundaries near R72, NT1
and F2 allow the larger saved zone clearances. OpenPE ERC
must also complete without findings. The OpenPE layout checks have narrower
[rule coverage](DESIGN-RULES.md#layout-drc).

| Project | Expected OpenPE layout report |
| --- | --- |
| USB-C Buck-Boost | Partial. Four footprint-keepout findings for the module antenna region, one per copper layer. |
| BLDC Inverter | Complete under the implemented rules with no findings. |
| Battery Balancer | Partial. Custom annular and silkscreen constraints and eight copper knockout markings are outside the implemented checks. |
| LLC Converter | Partial. Its layer-specific custom clearance rules are outside the implemented checks. |
| DC Electronic Load | Complete under the implemented rules with no findings. |

Run `npm test -- tests/power-examples.test.ts tests/panel-labels.test.ts tests/power-sourcing.test.ts`
to check native round trips, renamed projects, linked hardware, unprinted
covers, physical pin groups and coverage limits. See
[Examples](EXAMPLES.md#regeneration-and-resource-preparation) for the offline
assembly and drawing checks. These checks do not qualify a design for production.
