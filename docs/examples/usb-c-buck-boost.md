# USB-C Buck-Boost

[All examples](README.md#catalog) · [Project](../../examples/usb-c-buck-boost/usb-c-buck-boost.kicad_pro) · [Schematic](../../examples/usb-c-buck-boost/usb-c-buck-boost.kicad_sch) · [Layout](../../examples/usb-c-buck-boost/usb-c-buck-boost.kicad_pcb) · [Assembly](../../examples/usb-c-buck-boost/usb-c-buck-boost.FCStd) · [SPICE](../../examples/usb-c-buck-boost/docs/README.md#transient-simulation) · [Parts](../../examples/usb-c-buck-boost/docs/README.md#component-selection)

Trace the LM5176 supply from USB-C negotiation to the output switch. Compare the buck and boost operating cases on the same board.

The upstream author reports no fabrication or power-on tests. The project includes no firmware. Physical fit and electrical function remain unverified.

## Design review

The overview links to six hardware sheets. Use **Visualization → Tags** to inspect the three editable component groups.

Open [USB input](../../examples/usb-c-buck-boost/sheets/usb-input.kicad_sch) and [Power bridge](../../examples/usb-c-buck-boost/sheets/power-bridge.kicad_sch) from the overview.

Start at J1 and follow **PD input** through U1 (STUSB4500) and R4 to
the gate of Q1. In **Four-switch bridge**, compare the input leg
Q2/Q3 and C24–C27 with the output leg Q5/Q4 and C29–C32. L2 joins the
switch nodes, R25 carries the shared low-side return and U5 (LM5176)
drives both legs. **Output monitor** shows the two sense paths from R27
through R22 and R23 to U7 (INA228), the bus sense through R28 and the
output through Q6 to J2. U4 is the ESP32-S3 module. Its antenna keepout
is retained on all four copper layers.

## Enclosure

The 27-solid assembly uses a chamfered white shell with a black waist,
five finger grooves along each side and a fluted encoder dial. The dial
seat is recessed 0.8 mm into the white cover. The **Power bridge window**
sits flush over L2 and Q2–Q5. Two banks of seven straight slots flank
the center rib of the 60 × 42 mm PMMA panel.

J1 projects about 0.6 mm past the PCB. The left wall drops below the USB-C
mouth and RESET, leaving room for the plug body. The right cutout reaches
past the inward-facing wire entry of J2. J3 and BOOT share the rear cutout.
A separate 23 × 9 mm rear window clears the 6 mm overhang of U4. The dial and
sleeve share the SW3 shaft axis, 7.5 mm right and 2.5 mm down from the
footprint origin. The fitted encoder remains visible below the cover.
The [modification notice](../../examples/usb-c-buck-boost/LICENSES/NOTICE.txt)
identifies the original USB-C and encoder model sources.

## Source and verification

The 100 × 80 mm board uses 4 copper layers with 120 footprints, 922 track segments and 208 vias. See the [conversion checks and DRC limits](MAINTENANCE.md#shared-converter-checks) and [enclosure comparison](README.md#enclosures).

OpenPE adapts [PD Brick by enkhbold470](https://github.com/enkhbold470/kicad-projects/tree/ed46643a839d66541489124677bd557a8f830163/pd-brick) under [CERN-OHL-S-2.0](../../examples/usb-c-buck-boost/LICENSES/LICENSE.txt). Keep the license, credits, notices and corresponding source with the hardware.
