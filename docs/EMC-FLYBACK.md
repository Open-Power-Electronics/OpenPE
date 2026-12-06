# EMC Flyback verification

EMC Flyback is converted from [AI-PCB-layout's EMC Flyback demo](https://github.com/ChengminLi/AI-PCB-layout/tree/e1b9a64ac9ac306647fa30094932fb792d17e373/examples/emc-flyback-demo), pinned at commit `e1b9a64ac9ac306647fa30094932fb792d17e373`. Original design, simulation bench, notices and SHA-256 identities remain under `resources/example-catalog/sources/emc-flyback/`. The editable project is [emc-flyback.kicad_pro](../examples/project/emc-flyback/emc-flyback.kicad_pro). Source attribution is CC BY 4.0.

## Native conversion

The official KiCad 10 upgrader converts the schematic and board. The build adapter preserves original UUIDs and deterministically identifies newly explicit fields. Its single custom rectangular pad is represented by two same-number rectangles with the identical copper union. Multi-layer keepouts become individual layer records. Native polylines, bold text, inert datasheet links and lock metadata survive import and Save. The native schematic adds five virtual testbench components while retaining the original circuit.

The test-point panel declares VBUS, PGND, VOUT, SGND and CHASSIS with official `PWR_FLAG` symbols. The project-local `EMC_Demo` library supplies the embedded LED, TL431DBZ and LTV-817S drawings. Generation requires a complete, issue-free OpenPE ERC report. The native verification script also requires a zero-issue KiCad 10 ERC report and checks the original pin network partitions.

Passive R/C/L Values contain only their nominal value and unit, such as L2 = `10uH` and C4 = `100u`. The original current/voltage/power ratings, dielectric, package and series text are retained in ordinary `Specifications` fields on schematic instances and PCB footprints. Pinned originals and reference notes retain their source text. Simulation signatures use the cleaned native Values.

The Home annotation layout changes only instance Reference/Value placement and alignment. Rendered glyph checks cover the 228 original visible fields; five new virtual testbench components add their own references, Values and named rails in a separate framed area above the original circuit. Panel borders use a common 2.54 mm gap in both directions; the five virtual components use equal horizontal centre spacing. Section 7, the datasheet-link note panel, is removed from the generated schematic; component Datasheet/Product page fields and pinned upstream notes remain available. Regression checks retain embedded libraries, part poses, wires, labels, PCB bytes and the complete compiled SPICE deck.

## PCB design rules

The layout data in `scripts/emc-flyback-layout.json` records the courtyard-safe placements, adjusted paths and removed redundant segments. Both copper layers use horizontal, vertical and 45° segments. The edited paths chamfer sharp elbows, join branch endpoints and remove short steps where a pad or a continuous path already provides the connection. C16 aligns with R11 and SNUB for straight SNB and SNA connections. R4 connects to the straight PGND bus, and its CSRAW pad joins a wide vertical lead and a separate 0.5 mm sense branch. Split tracks retain the original net, width, layer and lock state, and the first segment retains the original UUID.

The converter refills the copper zones together using KiCad 10 and the native project rules. The refill adds 1 µm of margin to the Q1 screw keepout on both copper layers to account for boundary clipping. The published board retains the original keepout outlines.

`scripts/check-emc-flyback-kicad.py` uses KiCad 10's Python and CLI to verify original schematic connectivity, pad copper at the accepted placements, track/via geometry and lock metadata against the pinned source and the layout data. It runs error-level DRC on the saved board and requires zero violations and zero unconnected items. The saved native project also has a regression test requiring a complete, issue-free report under OpenPE's [default DRC rules](DESIGN-RULES.md#layout-drc). KiCad can also report silkscreen and footprint-library warnings.

## PCB parasitics

`npm test -- tests/emc-flyback-parasitics.test.ts` exercises Layout Parasitics
against the saved EMC Flyback schematic and PCB. It checks Net extraction,
Terminal measurement and SPICE at DC and 100 kHz on every assigned net with
connected pads. It checks physical branch endpoints, compares the reduced
network's DC resistance against Terminal, and verifies both native schematic
imports and single-step undo. VIN_N exercises the three routed legs meeting at
the front-copper junction at (86.469, 71.6) mm. PGND also exercises both imports at
100 kHz. AUX_A and AUX_B each have a single isolated pad and produce no
branches. The test compares the saved input files before and after the run.
[Copper R/L networks](LAYOUT.md#copper-rl-networks)

## Electrical comparison

`npm run simulation:check-emc-flyback` runs the bundled ngspice 47 transient for 10 ms with a 5 ns maximum step. The visible native bench uses V1 = 24 V, R21 = 10 mΩ source resistance, V2 = 12 V ideal controller supply, R22 = **100 Ω external load** and I1 = 0.5 A pulse load, with the original 4.7 Ω gate resistor and CTR = 1. These source/load parameters are read from the schematic; missing devices are not synthesized. At 12 V, the resistor draws 0.12 A; the current source adds 0.5 A before 2 ms and after 4 ms. The 2–4 ms interval removes that additional current. These load definitions do not establish the measured operating voltage.

The behavioural controller, fitted MOSFET and generic diodes follow the pinned approximate upstream bench. Its 24.4 Ω external resistor defines a different operating point, so upstream current, loss, ripple and efficiency tolerances do not qualify the 100 Ω Home bench. The original upstream measurements remain in the pinned source files.

The check validates the completed duration, bounded output-voltage windows and final mean rectifier-current balance against the 100 Ω resistor plus current source. It records input/output power, ripple, diode currents, drain-to-ground and internal drain-to-source peaks, all supported signed device losses, and exact source/deck hashes under `test-results/emc-flyback-simulation/`. The upstream measure named `Vds_max` means drain voltage relative to ground; the internal model-pin differential and startup maxima are separate measurements.

Thermal inputs use the final 20% of the original accepted native SPICE samples. The 17 supported paths exclude transformer, controller, gate-drive, input protection and other omitted losses. [Simulation](SIMULATION.md#full-resolution-dissipative-power) defines the sampling and model boundaries. Numerical results apply only to their recorded load, timing, model and source identities.

## Thermal comparison

Run `npm run simulation:check-emc-flyback` to prepare the matching 100 Ω SPICE heat inputs, then `npm run thermal:check-emc-flyback` to solve with bundled Gmsh and Elmer. The default 2 mm run records the mesh, temperature field, energy balance and area-weighted pad temperatures in `test-results/emc-flyback-thermal/`. Add `-- --mesh-size-mm=3` for a coarser run. Use additional refinement to assess convergence.

OpenPE uses constant isotropic FR4 at 0.3 W/(m·K), copper at 400 W/(m·K), 35 µm copper layers, 25 µm plating and prescribed front/back/edge convection of 10/10/5 W/(m²·K). Supported losses enter the PCB through their actual pads. The [upstream design report](https://github.com/ChengminLi/AI-PCB-layout/blob/e1b9a64ac9ac306647fa30094932fb792d17e373/examples/emc-flyback-demo/report/EMC_flyback_design_report.pdf), pages 18–19, includes an aluminium case, Q1 thermal contact, radiation, anisotropic FR4, temperature-dependent cooling/losses and additional prescribed device losses. Its load and thermal assumptions differ from the Home bench.

PCB pad temperatures cannot stand for component junction/case temperatures or establish agreement with that enclosure-coupled model. The editable CAD enclosure adds no thermal coupling to this solver. [Layout Thermal](THERMAL.md) defines the supported board-only analysis. The reference PDF SHA-256 is `d67a002e928b233f77dcb4d43a48ebd78a6bd54956720b65b271e794f894ced3`.

## Enclosure CAD

Assembly contains four CAD bodies forming an aluminium base, two side walls and a PMMA cover at 30% opacity. These bodies replace the upstream MECH1 and MECH2 enclosure placeholders, whose original footprint records and STEP files remain in the pinned source archive. The base and cover use immutable Boolean recipes generated from rectangle and circle sketch contours; the side walls are boxes. The base is 112 × 94 × 3 mm, the side walls are 30 mm tall and 3 mm thick, and the cover is 3 mm thick. Board-to-floor clearance is 8 mm. Four base cutouts follow MH1–MH4; four 3.2 mm cover cutouts are fixed in its saved recipe. Body placement, material and opacity remain editable; existing Boolean topology has no separate hole controls. Source, native Save, history and whole-project Undo retain the assembly in the native project settings. The example ships without a SCAD file. File > Export can write the current assembly as OpenSCAD.

STEP export uses the bundled Gmsh/OpenCASCADE solid operations. `tests/model-cad-emc.test.ts` covers reconstruction through general Core commands, native Save/reopen, opacity edits, unchanged PCB data, exact undo/redo and the generated geometry's two boxes and eight circular cutouts. It does not execute the CAD kernel or verify the exported STEP. The opt-in `npm run cad:check-model` reads the actual native EMC project, checks agreement with its generated CAD fixture, exports and independently reimports STEP, and verifies four separate solids, eight analytical through cuts, fixed panel bounds and per-panel volumes. It also checks rotated overlapping primitive bodies and verifies that the native files remain unchanged. Successful runs retain both STEP files and a summary under a fresh `test-results/model-cad/run-*/` directory; failed reruns do not replace earlier evidence. This is enclosure CAD; whole-assembly 3D simulation has no registered capability or plugin.
