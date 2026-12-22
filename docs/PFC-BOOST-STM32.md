# PFC Boost STM32

Open **Home → Recent → PFC Boost STM32** in the desktop app or open
[pfc-boost-stm32.kicad_pro](../examples/pfc-boost-stm32/pfc-boost-stm32.kicad_pro).
The desktop opens the editable original under `examples/`. Browser development uses a generated copy of the project and its editable solids.
This hardware example has no simulation bench or firmware.

## Design review

The five sheets cover the system, low-frequency rectifier, boost stage,
controller interface and peripherals. Open **MCU → Peripherals** to inspect
the fan driver, encoder and I²C connector. Seven named ports connect the
subsheet to the MCU. Each sheet title is centred above its frame. The board measures 100 × 100 mm and has two copper
layers. Use **Visualization → Tags** to locate the boost commutation path,
gate drive or rectifier and inrush components in Schematic, Layout and Assembly.

Treat the design as an unverified, non-isolated high-voltage study. The
controller return connects to the rectifier return. K1 and K2 are described
as 5 V relays upstream but their coil circuit uses +12 V. The example flags
the discrepancy and specifies no replacement. Confirm isolation, component
ratings, protection, control behaviour and thermal performance independently.
Passing the project rules cannot establish safe operating limits.

## Conversion and verification

[Upstream hardware](https://github.com/gabrielfbdiniz/PFC-Boost-STM32/tree/3b108535f5bfb8243756effb59b99d3d25480fca/hardware)
is pinned with its original licence and [SHA-256 inventory](../resources/example-catalog/sources/pfc-boost-stm32/manifest.json).
The [converter](../scripts/build-pfc-boost-stm32.ts) makes the following changes.

- Remove J15 and the schematic-only 80 V sensing branch. Keep `ENABLE` and
  `RESET_OC` local to PFC. The MCU map uses the original routed GPIO names.
  Twenty-one unused socket pins retain their legends as text with explicit
  no-connect markers. L, N and the driver supply after R23 have power flags.
  Pages are numbered 1–5 and use the OpenPE infinite canvas.
- Preserve the eight upstream do-not-populate selections C3, C20, C21,
  C22, C27, R2, R22 and R37. Ratings separated from nominal values remain
  in `Specifications`. Local libraries retain three upstream symbol variants
  and the two custom packages. The Q3 and D15 silkscreen clears the tab
  holes and C12 pad.
- Preserve package placement, pad geometry, model transforms, project rules,
  573 track segments, 15 vias and the original saved fills on both copper
  layers. No refill is part of conversion. The regression compares parsed
  native records against the pinned board. All 57 multi-pin connections
  match between the OpenPE schematic hierarchy and PCB.
- Retain the 89 original package models. A second model on J5 spans both
  sockets without adding an electrical component or changing J7.
  The C11/C12 model has a 28 × 11 mm body and 25 mm lead pitch despite an
  older part identifier in its header. L1 has 20 mm lead spacing.

Run `npm run examples:pfc-boost-stm32` with KiCad CLI 10.0.1 and the
prepared KiCad 10 symbol and footprint libraries. The converter compares KiCad's physical
pin partitions before and after conversion, excluding J15 and power flags.
The converter requires clean ERC, DRC, board parity and connectivity reports.
It also queries ProjectCore using the project settings without threshold
overrides. The original copper-to-edge minimum is 0 mm and the Default net
class clearance is 0.2 mm. See [design rules](DESIGN-RULES.md#layout-drc)
for coverage and precision limits.

Regular build preparation verifies and installs 24 unchanged STEP files from
[KiCad 10](https://gitlab.com/kicad/libraries/kicad-packages3D/-/tree/bc82151111e9edddf4295228e6ceb5e0584c9c3e)
plus two upstream models and the original OpenPE module model in the project-local `models/` directory. A conflicting
file stops preparation. The local name `SOT-23-dd5d1711.step` distinguishes
the KiCad 10 model from the older EMC Flyback model during Save as. Opening an example requires no model download.
Run `npm test -- tests/pfc-boost-stm32.test.ts` for native discovery, import,
renaming, rule checks, source comparisons and offline tessellation.

## Module and enclosure

The upstream controller sheet identifies a Blue Pill. The
[header pin table](https://stm32-base.org/boards/STM32F103C8T6-Blue-Pill)
and [top view](https://stm32-base.org/assets/img/boards/STM32F103C8T6_Blue_Pill-2.jpg)
place GND and PB12 on opposite rows at the USB end. On this carrier J5.1
is GND on the left and J7.1 is PB12 on the right, with USB toward L1.
The [OpenPE fit model](../scripts/blue-pill-step.ts) therefore assumes
component-side headers and a **component-face-down** installation. A conventional
presoldered board with pins on the underside is incompatible with that assumption.
Confirm all 40 pins and the actual variant before assembly. Do not connect
grounded USB or SWD equipment to this non-isolated circuit.

The model uses a nominal 22.5 × 53 mm board, 1.6 mm thick, with 15.24 mm
between rows and 2.54 mm pitch. Its origin lies midway between the sockets
at their 7.4 mm seating height above the carrier. The chip, jumpers, connectors,
crystals and passives are mechanical approximations. The model supplies no
firmware or verified module revision.

The [enclosure recipe](../scripts/pfc-boost-stm32-model-cad.ts) makes
26 editable solids in [pfc-boost-stm32.FCStd](../examples/pfc-boost-stm32/pfc-boost-stm32.FCStd).
Open **Assembly** to inspect them. The 122 × 112 mm insulating tray uses
four split edge supports because the original board has no mounting drills.
The floor sits 18 mm below the PCB underside to clear the long D16 leads.
A 3 mm transparent cover has six vents and separate J14, J2 and J11 cable ports.
Side openings align with J1 and J10. The cover must come off for terminal access.
The model shows simplified hardware. Verify all real clearances, retention,
strain relief, insulation, thermal performance and touch protection separately.
ARC checks missing models and rendering issues. It cannot certify fit or safety.

Use the same [FreeCAD editing workflow](EMC-FLYBACK.md#edit-in-freecad-and-return-to-assembly)
as EMC Flyback. Exporting an enclosure STEP includes the CAD solids only.

## Distribution

Keep the complete hardware directory, including its [modification notice](../examples/pfc-boost-stm32/NOTICE.txt),
original attribution and [CERN-OHL-S-2.0 terms](../examples/pfc-boost-stm32/CERN-OHL-S-2.0.txt),
together when redistributing the hardware. Further modifications require
their own dated notices. The KiCad library exception and the individual
StepUp GPL exceptions are preserved with the files. A Save as copy is an
editing operation. Include the notices and corresponding source explicitly
when preparing a separate distribution.
