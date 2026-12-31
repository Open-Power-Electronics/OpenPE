# Boost PFC

[All examples](README.md#catalog) · [Project](../../examples/boost-pfc/boost-pfc.kicad_pro) · [Schematic](../../examples/boost-pfc/boost-pfc.kicad_sch) · [Layout](../../examples/boost-pfc/boost-pfc.kicad_pcb) · [Assembly](../../examples/boost-pfc/boost-pfc.FCStd) · [SPICE](../../examples/boost-pfc/docs/README.md#transient-simulation) · [Parts](../../examples/boost-pfc/docs/README.md#component-selection)

Follow the AC input through the rectifier and boost stage to the DC link. The SPICE bench drives the controller sockets with a behavioural current command and PWM. It starts with a charged link and needs no firmware.

## Design review

The circuit and testbench share one sheet. Use **Visualization → Tags** to inspect the three editable component groups.

The single sheet follows the AC input, low-frequency rectifier and boost
stage from left to right. The lower frames contain sensing, the controller
interface and peripherals, including the fan driver, encoder and I²C connector.
The simulation sources and load occupy the dashed frame above the AC input, rectifier and boost stage.
The board measures 100 × 100 mm and has two copper layers. Use **Visualization → Tags**
in Schematic, Layout or Assembly.

- **Rectifier and inrush** follows J1 through D16 and K1 to the R1 inrush
  resistor and its K2 bypass. C19 spans the rectified input rails.
- **Boost commutation** groups Q3, D15 and the local DC link capacitors
  C11, C12 and C17. L1 feeds the node shared by the two switching paths.
- **Gate drive** follows U3 through R26 and parallel C28 to Q3. R20 links
  the source return to the driver ground.

Treat the design as an unverified, non-isolated high-voltage study. The
controller return connects to the rectifier return. K1 and K2 use 12 V
SRD-12VDC-SL-C coils to match the +12 V driver. See the [package and
contact details](../../examples/boost-pfc/docs/README.md#component-selection). The relay
ratings do not establish safe DC interruption at the link voltage.
Confirm isolation, component
ratings, protection, control behaviour and thermal performance independently.
Passing the project rules cannot establish safe operating limits.

## Module and enclosure

The assembly has clipped corners, split edge supports, a dark gray inlet skirt, graded side vents and four slotted mounting ears.

The original controller socket accepts an inverted Blue Pill pinout. The
[DKX STM32F103C8T6](https://item.szlcsc.com/24005615.html) module A1 uses
the same two rows. The [kit](https://wiki.lckfb.com/zh-hans/dkx-stm32f103c8t6/beginner/)
has loose headers. This carrier requires **component-side headers** and
**component-face-down** installation. Its USB-C end faces L1.
The [pin map](../../examples/boost-pfc/docs/A1-PINOUT.csv) pairs J5.1–20 with
module pins 40–21 and J7.1–20 with pins 1–20. J5.1 is GND and J7.1 is PB12.
The converter checks all 40 carrier nets, the pitch and the socket locations.
A1 is an off-board BOM entry. J5 and J7 carry the actual circuit connections.
The SPICE control model connects at J5. U4 feeds 5 V to J7.18. The
module regulator shown on page 2 of the C22396880 product sheet is
modelled at J7.18/20/19. It drives the 3.3 V logic net at J7.20 and
J5.3. U7 must stay unpopulated to avoid parallel regulator outputs.
The transient checks both supplies within ±5% from 1 ms onwards.
No firmware is supplied.

The [fit model](../../scripts/pfc-module-step.ts) uses the C22396880 outline
of 22.86 × 53.34 mm and 15.24 mm between rows of 2.54 mm pitch. Its nominal
board thickness is 1.6 mm. Its origin lies midway between the sockets
at their 7.4 mm seating height above the carrier. Component heights are
mechanical approximations. Check physical fit, module revision,
output current, headroom and thermal margin independently. Keep
USB and SWD disconnected from the non-isolated circuit.

The [enclosure recipe](../../scripts/examples/pfc-boost-stm32/model-cad.ts) makes
41 editable solids in [boost-pfc.FCStd](../../examples/boost-pfc/boost-pfc.FCStd).
Open **Assembly** to inspect them. Four split edge supports hold the
undrilled board inside a 122 × 112 mm housing with 8 mm corner chamfers.
An inlet skirt raises the housing above a 146 × 112 mm mounting flange
with four 14 × 5 mm slots. Its top face sits 18 mm below the PCB underside
to clear the long D16 leads. The black cover has eight radial vents over
L1, spaced 45° apart. Four socket screws secure the vented 35 × 60 mm
PMMA **Controller hatch** above a 23 × 46 mm opening. Two cutouts run through the cover and down the side
walls to expose both the wire entries and screws of J1 (AC input) and
J10 (DC output). The low front ledge exposes the three upright JSTs for
I²C (J14), encoder (J2) and fan (J11). The two module sockets stay inside.

**High voltage. The controller return is connected to rectified mains.**
The model shows simplified hardware. Verify all real clearances, retention,
strain relief, insulation, thermal performance and touch protection separately.
ARC checks missing models and rendering issues. It cannot certify fit or safety.

Use the same [FreeCAD editing workflow](emc-flyback.md#edit-in-freecad-and-return-to-assembly)
as EMC Flyback. Exporting an enclosure STEP includes the CAD solids only.

## Conversion and verification

[Upstream hardware](https://github.com/gabrielfbdiniz/PFC-Boost-STM32/tree/3b108535f5bfb8243756effb59b99d3d25480fca/hardware)
is pinned with its original licence and [SHA-256 inventory](../../resources/example-catalog/sources/pfc-boost-stm32/manifest.json).
The [converter](../../scripts/build-pfc-boost-stm32.ts) makes the following changes.

- Remove J15 and the schematic-only 80 V sensing branch. Keep `ENABLE` and
  `RESET_OC` local to PFC. The MCU map uses the original routed GPIO names.
  Twenty-one unused socket pins retain their legends as text with explicit
  no-connect markers. L, N and the driver supply after R23 have power flags.
  Named nets link the frames on the OpenPE infinite canvas.
- Preserve the eight upstream do-not-populate selections C3, C20, C21,
  C22, C27, R2, R22 and R37. U7 is an additional valued DNP option when
  A1 is fitted. Ratings separated from nominal values remain
  in `Specifications`. See the project libraries for the fitted
  packages and the upstream symbol variants.
- Apply the [layout changes](../../scripts/examples/pfc-boost-stm32/layout.ts) to L1
  (28.7 mm), R1 (25.4 mm), C11/C12 (22.5 mm) and K1/K2 (five 1.3 mm holes).
  Reroute the terminations, add a return via and refill both copper layers.
  The finished layout has 577 track segments and 16 vias. The regression
  compares native records with the same edits applied to the pinned source.
  All 57 multi-pin connections match between the hierarchy and PCB.
- Provide package models for all 89 footprints, including the new
  [fit studies](../../scripts/examples/pfc-boost-stm32/package-models.ts). A second model on J5 spans
  both sockets without adding an electrical component or changing J7.

Run `npm run examples:pfc-boost-stm32` with KiCad CLI 10.0.1 and the
prepared KiCad 10 symbol and footprint libraries. The converter compares KiCad's physical
pin partitions before and after conversion, excluding J15 and power flags.
The converter requires clean ERC, DRC, board parity and connectivity reports.
It also queries ProjectCore using the project settings without threshold
overrides. The original copper-to-edge minimum is 0 mm and the Default net
class clearance is 0.2 mm. See [design rules](../rules/drc.md)
for coverage and precision limits.

[Example preparation](MAINTENANCE.md#prepare-resources) installs the pinned
[KiCad 10 models](https://gitlab.com/kicad/libraries/kicad-packages3D/-/tree/bc82151111e9edddf4295228e6ceb5e0584c9c3e)
and OpenPE fit models in the project-local `models/` directory. Production builds verify the assets without modifying this directory. A conflicting
file stops preparation. The local name `SOT-23-dd5d1711.step` distinguishes
the KiCad 10 model from the older EMC Flyback model during Save as. Opening an example requires no model download.
Run `npm test -- tests/examples/pfc-boost-stm32.test.ts` for native discovery, import,
renaming, rule checks, source comparisons and offline tessellation.

## Distribution

Keep the complete hardware directory, including its [modification notice](../../examples/boost-pfc/LICENSES/NOTICE.txt),
original attribution and [CERN-OHL-S-2.0 terms](../../examples/boost-pfc/LICENSES/CERN-OHL-S-2.0.txt),
together when redistributing the hardware. Further modifications require
their own dated notices. The KiCad library exception and the individual
StepUp GPL exceptions are preserved with the files. A Save as copy is an
editing operation. Include the notices and corresponding source explicitly
when preparing a separate distribution.
