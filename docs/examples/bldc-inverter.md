# BLDC Inverter

[All examples](README.md#catalog) · [Project](../../examples/bldc-inverter/bldc-inverter.kicad_pro) · [Schematic](../../examples/bldc-inverter/bldc-inverter.kicad_sch) · [Layout](../../examples/bldc-inverter/bldc-inverter.kicad_pcb) · [Assembly](../../examples/bldc-inverter/bldc-inverter.FCStd) · [SPICE](../../examples/bldc-inverter/docs/README.md#transient-simulation) · [Parts](../../examples/bldc-inverter/docs/README.md#component-selection)

Compare three repeated half bridges driven by an STM32G431. In the SPICE bench, the three phases drive a floating star load with prescribed back EMF.

The upstream author reports no fabrication or power-on tests. The project includes no firmware. Physical fit and electrical function remain unverified.

## Design review

The circuit and testbench share one sheet. Use **Visualization → Tags** to inspect the three editable component groups.

The custom pads limit [copper path previews](../layout/display.md#tag-connections). Use the component highlights to compare the phases.

Compare **Phase U**, **Phase V** and **Phase W**. Each tag groups the
corresponding IR2104 driver, MOSFET half bridge, current shunt and local
DC bus capacitors. Compare C19/C20 and R3 on U, C24/C25 and R6 on V,
and C29/C30 and R9 on W. The three
adjacent frames use the same positions for the gate network, bootstrap supply,
bridge and shunt so that the phase paths can be compared directly.
The virtual DC source and star load share a frame across the top of the sheet.
J1 supplies the DC bus. J3 carries the three motor phases. The STM32G431
controller connects to J2 for debug and to the CAN transceiver.

## Enclosure

The 24-solid assembly has a beveled black case and two silver aluminium fin rails. The graphite-colored aluminium cover has three pairs of slots at ±26°, increasing in length from 16 to 26 mm.

The fins step down at the J1 supply and J2 debug connector. The front and
right cutouts extend past the inward-facing wire entries on J1 and J3.
Both CAN receptacles (J4 and J5) and termination switch SW1 share the open left edge.
The [modification notice](../../examples/bldc-inverter/LICENSES/NOTICE.txt) identifies
the original terminal block models.

## Source and verification

The 84 × 66 mm board uses 4 copper layers with 87 footprints, 745 track segments and 167 vias. See the [conversion checks and DRC limits](MAINTENANCE.md#shared-converter-checks) and [enclosure comparison](README.md#enclosures).

OpenPE adapts [Spinner by enkhbold470](https://github.com/enkhbold470/kicad-projects/tree/ed46643a839d66541489124677bd557a8f830163/spinner) under [CERN-OHL-S-2.0](../../examples/bldc-inverter/LICENSES/LICENSE.txt). Keep the license, credits, notices and corresponding source with the hardware.
