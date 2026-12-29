# T1 · ETD39 transformer for the 24 V LLC Converter

**Custom part · 29:2:2 turns · unpowered study only**

OpenPE contributors, 2026-12-23. Based on DCDC v9-4r0 by Rootthecause / Liv.
Keep [the hardware license](../LICENSES/LICENSE.txt), [notice](../LICENSES/NOTICE.txt) and [upstream source](https://github.com/Rootthecause/DCDC/tree/2b2fd045f3d05059474f465867d82ad3e41d8c9d) with these files.

Use **Harness and winding** for the material references and **Resonant stage** for the five electrical terminals.
Print one [inspection record](T1-INSPECTION.csv) per assembly. The catalog numbers identify two core halves.
There is no order code for the finished transformer. The circuit has hazardous voltages.
Keep the board disconnected. Read the [v9-4 failure report](upstream/UPSTREAM-BUILD-NOTES.md) for the fitted resonant capacitors C34–C37.
Neither this sheet nor a successful transient establishes insulation or a safe power rating.

## Materials for one T1

| Ref | Quantity | Specification | Role |
| --- | --- | --- | --- |
| T1.1 | 1 | C20788488 · TDK B66363G0000X197 | N97, ungapped, primary side |
| T1.2 | 1 | C22131783 · TDK B66363G1000X127 | N27, 1.00 mm centre gap, secondary side |
| T1.3 | 1,800 mm | 120 × 0.10 mm insulated HF litz | W1, 29 turns |
| T1.4 | 165 mm | 600 × 0.071 mm insulated HF litz | Inner secondary W3, 2 turns |
| T1.5 | 185 mm | 600 × 0.071 mm insulated HF litz | Outer secondary W2, 2 turns |
| TH1 | 1 | C1527207 · Vishay TFPTL15L3901FL2B | Separate surface temperature sensor wired to J8 |

The wire counts refer to individually insulated strands. Keep the two secondary cuts separate.
The mixed-material pair follows the [original parts list and drawing, p. 45](https://github.com/Rootthecause/DCDC/blob/2b2fd045f3d05059474f465867d82ad3e41d8c9d/documentation/Documentation_DCDCv9-3r_EN.pdf#page=45).
The [TDK core data, p. 2](https://www.tdk-electronics.tdk.com/inf/80/db/fer/etd_39_20_13.pdf#page=2) identify the two order codes.
Use the factory gap. No extra shim or grinding is specified.
The core table alone does not characterize the mixed pair. Record actual inductance.

## Custom printed pieces

The links below open the local files from the original project folder. Use the neutral STEP solids
for dimensional review and the matching STL meshes in millimetres. Keep all three at the same revision.
The assembled model in `models/` serves only as an envelope in Assembly.

| Piece | Quantity | STEP | STL | Nominal STL extents in file axes (mm) |
| --- | --- | --- | --- | --- |
| Primary former with divider | 1 | [Solid](../transformer/ETD39_prim.step) | [Mesh](../transformer/ETD39_prim.stl) | 30.81 × 26.00 × 21.70 |
| Dual secondary former | 1 | [Solid](../transformer/ETD39_sek.step) | [Mesh](../transformer/ETD39_sek.stl) | 30.81 × 26.00 × 7.00 |
| Insulating base | 1 | [Solid](../transformer/ETD39_transformer_isolator.step) | [Mesh](../transformer/ETD39_transformer_isolator.stl) | 6.00 × 21.00 × 41.00 |

The [printing notes](upstream/UPSTREAM-TRANSFORMER.md) identify Liqcreate Flame Retardant HDT resin.
The meshes contain no shrinkage correction. Calibrate for the printer, orientation, resin and cure.
The older isolator measurements in those notes apply to a different revision. Follow the resin supplier’s
handling and cure specifications. Keep supports off the winding barrels. After curing, inspect for voids,
cracks, sharp edges and layer separation. Reject damaged parts. Check both nominal 12.90 mm bores and
the 28.70 mm combined former length. The parts should slide onto the cores without force or interference
at the outer mating faces. A dimensional fit gives no dielectric assurance.

## Winding sequence

1. **Mark the starts.** Keep a common viewing direction along the core axis. Identify both ends of each cut
   before winding. Reserve roughly 30 mm at the primary start, as shown in the [build guide, pp. 14–21](https://github.com/Rootthecause/DCDC/blob/2b2fd045f3d05059474f465867d82ad3e41d8c9d/documentation/Build_Guide_DCDCv9-3r_EN.pdf#page=14).
2. **Wind W1 continuously.** Keep one rotational sense through both chambers. Traverse back on layer 2.
   Cross the divider after turn 14. Finish at 29. The entry marked 0 is the lead in the section below.
   Count complete turns. The [older primary video](https://github.com/Rootthecause/DCDC/blob/2b2fd045f3d05059474f465867d82ad3e41d8c9d/transformer/winding_the_primary.mp4) shows only 28. Follow the 260310 correction in [the build notes](upstream/UPSTREAM-BUILD-NOTES.md).

   | Section looking along the layers | First chamber, left to right | Second chamber, left to right |
   | --- | --- | --- |
   | Layer 3 · outside | 11 · 12 · 13 · 14 | 26 · 27 · 28 · 29 |
   | Layer 2 · return | 10 · 9 · 8 · 7 · 6 | 25 · 24 · 23 · 22 · 21 |
   | Layer 1 · barrel | 0 · 1 · 2 · 3 · 4 · 5 | 15 · 16 · 17 · 18 · 19 · 20 |

3. **Wind two secondary sections.** Place the short cut on the barrel first, then the longer cut over it.
   Use two turns each in the same sense. For the lead assignment below, join the finish of W3 to the start
   of W2 at pad 4. Keep both ends accessible for the individual shorted-winding measurements.
   See the [secondary winding video](https://github.com/Rootthecause/DCDC/blob/2b2fd045f3d05059474f465867d82ad3e41d8c9d/transformer/secondary_winding.mp4).
4. **Fit and inspect.** Use a disconnected bare board or template to check the exits. Sleeve the primary leads.
   Keep the bundles intact, check for residual enamel at each termination and inspect the strands.
   Mount the primary on N97 and the secondary on N27. The guide calls for a thin adhesive film on the
   outer legs, gentle spring retention and a temperature rating of at least 100 °C for the bond.
   Keep the centre gap clear. Avoid compressing the brittle cores with a screw clamp.
   Review the base, barrier tape, lead insulation, adhesive and TH1 placement against the original guide
   before final assembly. Any insulation or powered validation requires a qualified independent review.

## Lead assignment and polarity

Top view, component side. Coordinates in millimetres are relative to the T1 footprint anchor.
Right is +X and down is +Y. The pad numbers below are electrical terminals.
Dotted material references such as T1.3 are separate inventory lines.

| Pad and pin | X | Y | Nominal drill (mm) | OpenPE lead convention | Board connection |
| --- | ---: | ---: | --- | --- | --- |
| 1 · AA | −12.90 | +13.70 | Ø2.20 | W1 start • | HB_out, Q10 / Q11 |
| 2 · AB | −12.90 | −17.30 | Ø2.20 | W1 finish | C34–C37 midpoint |
| 3 · SB | +8.20 | +8.50 | Vertical slot 2.50 × 6.50 | W3 start • | SEC_3, Q9 / TP5 |
| 4 · SC | +10.80 | +16.20 | Horizontal slot 7.70 × 3.50 | W3 finish + W2 start • | Centre tap, L2 input |
| 5 · SA | +13.40 | +8.50 | Vertical slot 2.50 × 6.50 | W2 finish | SEC_5, Q8 / TP3 |

The dot marks the positive reference of each winding in `PE_ETD39`.
The original guide permits exchanging the two outside leads. OpenPE uses the convention above to keep
probe signs reproducible. Relative to pad 4 the voltages on 3 and 5 must be opposite in phase.
A join of two starts or two finishes is incorrect. Verify the relative phase with an isolated
low-energy winding tester before installation. The nominal turns ratio is 29:2 per half and 29:4 end to end.

## Inspection and model limits

Use the transformer off the board. See [measurements, pp. 22–23](https://github.com/Rootthecause/DCDC/blob/2b2fd045f3d05059474f465867d82ad3e41d8c9d/documentation/Build_Guide_DCDCv9-3r_EN.pdf#page=22).
Use open and short compensation, short leads and a direct short across **one** secondary at a time.
Remove all temporary shorts afterwards. The source reference uses 100 kHz, 4 Vpp sine.
Record instrument, drive, temperature, winding resistance and all measured values.
These are upstream observations on a v9-3 sample. This project has no new hardware measurements.

| Quantity | Condition | Guide reference | Comparison |
| --- | --- | ---: | --- |
| Primary inductance | Both secondary sections open | 166.3 µH | Guide ±5% |
| Primary leakage | W2 only shorted | 56.32 µH | Guide ±5% |
| Primary leakage | W3 only shorted | 56.11 µH | Guide ±5% |
| W2 inductance | Other windings open | 1.057 µH | Record only |
| W3 inductance | Other windings open | 1.014 µH | Record only |

The [transient](README.md#transient-simulation) uses [OpenPE_LLC.lib](../models/OpenPE_LLC.lib). Its series leakage of
56 µH and magnetizing branch of 110 µH give about 166 µH with the secondaries open.
Each idealized secondary has 523.19 nH, with the primary leakage referred to the input.
This symmetric reduction does not fit every measured secondary self-inductance. Coupling is 0.9998.
The series resistances are 110 mΩ on the primary and 3 mΩ per secondary. The initial tank current
is −5.7 A in the warm operating case. These are simulation assumptions. The model omits saturation,
winding capacitance, insulation breakdown, detailed core and skin losses and winding temperature.
