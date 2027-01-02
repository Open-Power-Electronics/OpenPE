# Active-Clamp Forward

[All examples](README.md#catalog) · [Project](../../examples/active-clamp-forward/active-clamp-forward.kicad_pro) · [Schematic](../../examples/active-clamp-forward/active-clamp-forward.kicad_sch) · [Layout](../../examples/active-clamp-forward/active-clamp-forward.kicad_pcb) · [Assembly](../../examples/active-clamp-forward/active-clamp-forward.FCStd) · [SPICE](../../examples/active-clamp-forward/docs/README.md#transient-simulation) · [Parts](../../examples/active-clamp-forward/docs/README.md#component-selection)

The [ADP1074](https://www.analog.com/en/products/adp1074.html) controls an active-clamp forward stage. Select **Primary clamp** to locate Q2, Q3 and C10. In **Forward rectifier**, follow Q1 and Q4 through L2 to J2. The primary and secondary returns are distinct. Local symbol definitions correct the original ground contacts marked as driving outputs.

## SPICE experiment

V1 applies 48 V. The testbench connects 2.5 Ω to the floating output and adds 0.5 A from 2 to 2.5 ms. Plot V(Primary), V(Clamp), I(L2) and V(Output). Compare the secondary FB voltage with the output during the pulse.

The 250 kHz model assumes a parallel primary, 94.5 µH magnetizing inductance and a 5:1 effective ratio. A 100 MΩ reference defines the common mode of the isolated secondary. Timing, isolator dynamics and core saturation require independent verification.

The ground and inner power planes have 5 µm of extra fill clearance to accommodate polygon rounding around copper features. The 0.2032 mm rule is unchanged. Regenerate the planes and teardrops together using the [converter build](MAINTENANCE.md#standalone-converters).

## Assembly and source

T1 uses a [local mechanical fit model](../../examples/active-clamp-forward/sources/ACF_T1.geo).
Its 23.37 × 20.83 × 9.14 mm envelope follows the [Coilcraft PL160 drawing, page 2](https://www.coilcraft.com/getmedia/2a17d20e-ce43-41cf-8df1-58b60bcf2330/pl160.pdf).
The carrier layers meet the ferrite at its sides. The internal construction is illustrative.
The courtyard adds 0.25 mm on every side, leaving about 0.064 mm to the Q1 courtyard.
The original pad centres and 150 regenerated teardrop zones remain. Each of the 48 original copper arcs now uses two straight segments meeting at a 45° bend. The curved edges of the connector tabs remain on Edge.Cuts.
[Fill all zones](../layout/zones.md#manual-and-automatic-refill) preserves the
150 saved teardrops. [Replace existing](../layout/zones.md#teardrops) explicitly
regenerates the selected scope and can change shapes and counts. Use Source
for routing changes that need native connection-dependent via layers.

The black tray supports a 55.88 × 44.196 mm board at its edges. Each
side flange has two 4.5 × 11 mm mounting slots outside the saddles. The tray
and lid step out by 8.128 mm at J1. The right front post follows the
shorter edge. Opposite cutouts expose the short vertical headers at the
front left (J1) and rear right (J2). Six graded 64° vents cross the opaque
white lid. The [editable enclosure](README.md#enclosures) is a fit study. Layout Thermal cannot prepare this board because its vias use connection-dependent copper layers.

OpenPE adapts [ionutms/Minimal_ADP1074](https://github.com/ionutms/Minimal_ADP1074/tree/5491be79ae34b4d19a204c9a6721662f44306977) under the [MIT license](../../examples/active-clamp-forward/LICENSES/LICENSE.txt). Keep the [notice](../../examples/active-clamp-forward/LICENSES/NOTICE.txt), [source manifest](../../resources/example-catalog/sources/adp1074-forward/manifest.json) and editable package sources with the design. The default [OpenPE_ACF.lib](../../examples/active-clamp-forward/models/OpenPE_ACF.lib) uses OpenPE behavioural models. See [SPICE checks](TESTBENCHES.md#power-hardware-transients) for the acceptance windows.
