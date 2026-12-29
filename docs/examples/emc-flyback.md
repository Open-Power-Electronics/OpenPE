# EMC Flyback

[All examples](README.md#catalog) · [Project](../../examples/emc-flyback/emc-flyback.kicad_pro) · [Schematic](../../examples/emc-flyback/emc-flyback.kicad_sch) · [Layout](../../examples/emc-flyback/emc-flyback.kicad_pcb) · [Assembly](../../examples/emc-flyback/emc-flyback.FCStd) · [SPICE](../../examples/emc-flyback/docs/README.md#transient-simulation) · [Parts](../../examples/emc-flyback/docs/README.md#component-selection)

Trace the primary and secondary current paths of a UC3845B flyback, compare the clamp and gate-drive routes, then inspect the enclosure around the connectors.

Start with the [loop tags](#loop-tags). In Assembly, [edit the cover in FreeCAD](#edit-in-freecad-and-return-to-assembly) or [rebuild the enclosure](#rebuild-in-assembly). For simulation, check the [behavioural model](#behavioural-model) and compare the [electrical](#electrical-comparison) and [thermal](#thermal-comparison) assumptions before interpreting results.

## Design review

The circuit and testbench share one sheet. The tags identify three power loops and one gate charge path.

The single schematic places five virtual components above six circuit frames. The 24 V bench uses a 100 Ω load and a switched current source. Follow Q1 and T1 on the board, then compare the VOUT and SGND pours on the secondary side.

## Loop tags

Open **Visualization → Tags** in Schematic, Layout or Assembly. Select a
row to highlight its members. Select another row to switch groups or the
same row to clear the highlight. Hover over a name for the component list.

The [example generator](../../scripts/examples/emc-flyback/tags.ts) assigns four editable
tags. T1 belongs to all three power loops. Follow the highlighted nets to
identify which winding participates. **Gate charge** shares Q1 and R4 with
**Primary loop** but traces the drive into the gate instead of the drain.

| Tag | Interval | Current path |
|---|---|---|
| Primary loop (orange) | Q1 on | C5 ∥ C6 → VBUS → T1 primary → SW → Q1 → CSRAW → R4 → PGND → C5 ∥ C6 |
| Secondary loop (green) | Q1 off, rectifiers conducting | T1 secondary → /SEC → D3 ∥ D7 → VOUT → C20 ∥ C21 → SGND → T1 secondary |
| RCD clamp (purple) | Turn-off transient while D2 conducts | T1 primary → SW → D2 → /CLAMP → C15 → VBUS → T1 primary |
| Gate charge (blue) | Q1 gate charging through the R5 option | C8 ∥ C9 → U1 → DRV → RG → R5 → Q1 gate → gate-source capacitance → R4 → PGND → C8 ∥ C9 |

The first two tags use the nearby ceramic capacitors. Bulk capacitors C4,
C18 and C19 remain connected. The clamp tag follows the short charging path
into C15. To inspect its parallel discharge resistors R9, R10 and R20,
select **/CLAMP** in Layout → Visualization → Nets.

The [route display](../layout/display.md#tag-connections) highlights static copper.
It does not calculate current sharing, switching times or direction.
The saved board has six primary links, seven secondary links and three
clamp links, all without tag airwires. The secondary routes share the VOUT
and SGND pours. The clamp path stays on F.Cu without vias.

In Schematic, **Gate charge** highlights the R5 path and leaves R6 and R7
dimmed. Open **Visualization → Nets** and select **GATE** to see all three
branches and the test point. This clears the shared tag. Select **GATE**
again to clear the net or select **Gate charge** in Tags to highlight the loop.

The R5 option follows the [example testbench](#behavioural-model). The selector
jumper is external. Layout can reach a different common DRV pad on RG
because it chooses the shortest connection to a footprint on each net.
**Gate charge** has nine connections across VCC, PGND, DRV, /RG1, GATE and
CSRAW. Three PGND connections share one continuous F.Cu pour. The whole
sheet is shaded once. Routed PGND segments remain visible on F.Cu.
The GATE highlight follows the elbow from Q1.1 into R5.2.

## Enclosure CAD

The 33-solid assembly uses a graphite aluminium U-channel with open ends and five jack slots. The clear cover has five parallel vents in two groups near L1 and T1.

**Home → Examples → EMC Flyback** stores 33 editable solids in `emc-flyback.FCStd` alongside
`emc-flyback.kicad_pro`. The [Assembly document](../projects/assembly.md)
contains the graphite aluminium U-channel, clear cover and hardware.
The graphite finish changes the display color only. The channel keeps the
reference bends, open ends and mounting geometry.
The cover is unprinted. The side slots align with J1 VIN+, J2 VIN−,
J3 VOUT+, J4 SGND and J5 chassis.
See the [project license](../../examples/emc-flyback/LICENSES/LICENSE.txt) and
[modification notice](../../examples/emc-flyback/LICENSES/NOTICE.txt). The two original
MECH footprints remain only in the pinned source archive. The
[workshop drawing](https://github.com/ChengminLi/AI-PCB-layout/blob/e1b9a64ac9ac306647fa30094932fb792d17e373/examples/emc-flyback-demo/outputs/case/EMC_flyback_case_revD_drawing.pdf)
and assembly STEP files retain Rev D filenames. Their Q1 hole C at
(22.74, 49.68) mm matches the Rev E board. The drawing measures X from
the left wall's inside face and Y from the upper floor edge.

Each mounting footprint MH1–MH5 references the portable
[`M3_8mm_StandOff_Assembly.step`](../../resources/example-catalog/footprints/emc-flyback/MOUNTING-HARDWARE.md).
The 15 editable hardware solids link to these five footprints. The original
board therefore has 88 assigned footprints. Assembly draws 83 component
models and all 33 CAD solids, with one representation per mounting position.

| Part | Geometry |
| --- | --- |
| Aluminium U-channel | 112 × 94 × 33 mm, 3 mm sheet, inside R3 and outside R6 bends along Y. The long sides are open. Five 12 mm wide, open-top socket slots have R6 roots 15.1 mm above the floor. |
| Floor | Nine Ø3.4 mm through bores with 90° underside countersinks to Ø6.5 mm for MH1–MH5 and four cover pillars. Q1 has a Ø2.5 mm tap drill aligned to the PCB access hole. |
| Transparent PMMA cover | 112 × 94 × 3 mm at 28% opacity. Four Ø3.4 mm bores align with the pillars. Two 20 mm vents lead to a 22, 32 and 22 mm bank over T1. All five are 3 mm wide with semicircular ends. |
| Hardware | Five bored 8 mm hex stand-offs, four bored 30 mm hex pillars, nine pan heads, nine countersunk heads and four Ø10 × 3 mm feet. MH5 uses a metal stand-off. |

The OpenPE layout moved J1 and J3. Their 11 mm barrels would interfere
with the Rev E wall slots. The Home channel centers both at 22.55 mm
from the upper floor edge, shifting J1 by +0.85 mm and J3 by +0.95 mm.
For the Rev E drawing use 21.70 mm and 21.60 mm respectively.
J2, J4 and J5 retain 40.75, 38.60 and 64.80 mm. Generation checks all five
jack anchors, all five mounting drills and the Q1 access drill against
the converted PCB. The floor is 8 mm below the PCB underside.

### Edit in FreeCAD and return to Assembly

1. Open EMC Flyback. Use **File → Save as** for a separate experiment.
   Choose **File → Close project** in OpenPE to release the files.
   Open the matching `.FCStd` from that destination in FreeCAD.
2. Expand **Transparent cover**. Select **Transparent cover stock** and
   change **Height** from 3 to 3.5 mm. This raises the top while keeping
   the bottom at Z = 21.2 mm. Expand **Transparent cover cuts** and change
   **Transparent cover cut 1 → Radius** from 1.7 to 2.1 mm to enlarge one hole.
   The channel's two outer bends share the radius on **Aluminium U-channel stock**.
3. Recompute and save the same file in FreeCAD. If FreeCAD warns that
   saving will upgrade the file format, choose **Save** on your working
   copy. **Save As** to another name leaves the original companion unchanged.
   Close the FreeCAD document. In OpenPE, open the same `.kicad_pro`
   again and select **Assembly**. In the browser, reopen the saved KiCad
   files and updated `.FCStd` together.
4. Select the cover in Assembly. Under **Properties → Geometry** verify
   the 3.5 mm stock and the 4.2 mm diameter on **Circle 1**. Change a vent
   with **Round-ended slot 1 → Length**, press Enter and save. Close
   the project again before returning to FreeCAD or KiCad. Switching
   tabs or minimizing OpenPE keeps the files open.

For a new through hole, place a Part cylinder with radius 2.1 mm and height
8 mm at (127, 104, 19) mm in the unrotated example. Select the cover first,
then the cylinder, and use **Part → Cut**. Assembly keeps the cover identity
and reads the result's label and appearance. If FreeCAD names it **Cut**,
select **Cut** in Assembly. The fifth hole is **Circle 5**. All dimensions in this exercise describe
a test variant. The [file contract](../projects/assembly.md) lists
which features can travel between editors.

### Rebuild in Assembly

The Home project already contains the enclosure. Select the channel or
cover and choose **Properties → General → Sketch**. Hover over the
two 20 mm slot rows to locate each one on the cover. Click a row or its
outline to edit the profile. Each round-ended slot has a single length
and width. Reopened parts use the stock center as their origin.
Choose **Finish** to return to the 3D assembly. Inspect the highlighted
outline, select **Extrude** to adjust the depth, then **Update** to
commit the change. To edit dimensions directly, choose **Geometry → Feature**.
Select **Round-ended slot 1**. The first vent is highlighted in 3D.
Edit its 20 mm length or 3 mm width.
Press Enter to update both ends, then Undo to restore the example.
The cover has four circular cuts and five round-ended slots. The channel
includes nine countersinks and five open slots. **Parameters**
opens individual cutters. Use **Appearance** for material, opacity and color.

On the XY plane choose **Measure sketch → Points**. With the PCB
visible and drill snapping on, click the centers of MH1 and MH2. The
distance is 92.4 mm. Choose **Profile** and pick a vent edge to inspect
the length and width. **Done** clears the drawing labels.

To reproduce the dimensions below, start with an empty CAD assembly on
the same 1.6 mm board. For each part open **Create sketch** in Assembly.
Choose **Extrude and cut** under **Profile**. Set the drawing origin to
(47, 41, −8.8) mm with the two in-plane coordinates and the plane offset.
The centers below are relative to that origin. Dimensions are in mm and
rotations are zero unless specified.

Choose **Start**, select the section and place the center or drag a rectangle.
Enter exact dimensions. **Finish** leaves a planar outline in the 3D assembly.
Use **Extrude** to set depth and center on the remaining axis. Choose **+ Cut**
to keep the feature and continue. Repeated features retain the previous
dimensions. Choose **Set** for the last one. Check the preview and the
**General**, **Geometry** and **Appearance** tabs, then choose **Create** once.

#### Aluminium channel

1. On XZ, sketch a 112 × 33 rectangle centered at (53, 13.5). Choose
   **Fillet lower pair** with R6 and extrude 94 at Y = 47. Sketch a
   second XZ rectangle, 106 × 32 at (53, 16), with R3 on the same corners.
   Extrude the cut 96 at Y = 47. This opens both ends and leaves a 3 mm floor.
2. Select **Countersink** on XY. Click the five PCB mounting drills to
   snap to their centers. Use the same profile at the four pillar centers.
   Each feature combines a Ø3.4 bore of depth 5 at Z = −1.5 and a taper
   with base Ø8.5, end Ø3 and depth 2.75 at Z = −2.625.
   The taper meets the underside at Z = −3 with a diameter of 6.5.

   | Group | XY centers |
   | --- | --- |
   | MH1–MH5 | (6.8, 12.8), (99.2, 12.8), (6.8, 81.2), (99.2, 81.2), (27.5, 62.3) |
   | Cover pillars | (8, 4.5), (98, 4.5), (8, 89.5), (98, 89.5) |

3. Use **Open slot** on YZ for each socket. Set width 12, root Z = 15.1
   and opening 16.9. The root is a Ø12 cylinder rotated 90° about Y.
   The opening is a box centered at Z = 23.55. Cut 5 deep at X = −1.5
   for J1, J2 and J5 and X = 107.5 for J3 and J4. Use the Y values
   [above](#enclosure-cad). Dragging the slot moves both cutters together.
4. Choose **Circle** on XY and snap to the Q1 access drill at (22.74, 49.68).
   Set Ø2.5 and cut 5 deep at Z = −1.5. The channel has 30 cutters.

#### Cover

Use PMMA at 28% opacity. Sketch a 112 × 94 XY rectangle centered at
(53, 47) and extrude 3 at Z = 31.5. All 19 cuts have depth 5 at Z = 31.5.
Use Ø3.4 circles at the four cover pillar centers. Use **Round-ended slot**
with overall lengths of 20, 20, 22, 32 and 22,
all of width 3. Each vent uses a box spanning the centers of two Ø3 ends.

| Y values | Box length | Box center X | Cylinder X values |
| --- | --- | --- | --- |
| 11.5 | 17 | 28 | 19.5, 36.5 |
| 20 | 17 | 41 | 32.5, 49.5 |
| 32, 44 | 19 | 62 | 52.5, 71.5 |
| 38 | 29 | 62 | 47.5, 76.5 |

#### Hardware

At each of the nine mounting centers, make three separate solids.
For each PCB support, set **Footprint** in **General** to the same
MH1–MH5 footprint for the stand-off and both screw heads. On an existing
solid, change the link in **Properties → General → Footprint**.
Leave the four cover pillars and their screw heads unlinked.

- Use a hexagonal prism 5.5 across flats. For board supports set height
  8 and Z = 4. For cover pillars set height 30 and Z = 15. Cut a concentric
  Ø2.5 cylinder at the same Z, 2 mm taller than the prism.
- Place a Ø6.2 cylinder with top Ø3 and height 1.5 at Z = −2.25.
- Place a Ø5.5 cylinder of height 1.8 at Z = 10.5 for the board or 33.9
  for the cover. Fillet the top circular edge with radius 0.6.

Add four Ø10 cylinders of height 3 at Z = −4.5 using the four combinations
of X = 16 or 90 and Y = 25 or 69. The feet complete the 33 solids.

#### Agent workflow

Use `modelCad.get` to check existing solids, then submit one
[`modelCad.machine`](../assembly/API.md#model-cad-capabilities) command per part with
`mode: "add"`, a fresh UUID, the stock and the individual cuts listed
above. For the two lower Y edges use `profile:bottom:1` and
`profile:bottom:3`. The top circular edge is `profile:top:0`.
Use `modelCad.machining` to inspect and edit a saved part, then
`modelCad.machine` with `mode: "update"`. Each part has its own undo step.
Changing the board later does not reposition these bodies.

As in the source STEP, screw heads are simplified and holes have no helical
threads. Q1's pad, washer and screw belong to its component model. Plastic
and aluminium with color overrides represent the hardware for display.
Check physical fit, insulation and material selection independently.
The [board-only thermal analysis](../plugins/layout-thermal.md) excludes this geometry.

## Behavioural model

EMC Flyback uses the board and schematic from the pinned `AI-PCB-layout` project. The [EMC compiler](../../plugins/spice-simulation/domain/spice-emc-flyback.ts) checks the circuit against the reviewed closed-loop testbench. The project uses [OpenPE_EMC.lib](../../examples/emc-flyback/models/OpenPE_EMC.lib) for all 11 externally modelled components. The file begins with the byte-for-byte [upstream control library](../../resources/example-catalog/sources/emc-flyback/simulation/EMC_flyback_control.lib). The [EMC bench source](../../resources/example-catalog/simulation/benches/emc.lib) adds the fitted power devices and the OpenPE bias regulator and indicators. The [project notice](../../examples/emc-flyback/LICENSES/NOTICE.txt) identifies the CC BY 4.0 and Apache-2.0 sections.

The model selector exposes UC3845B, TL431B, LTV817, EMC_IRF520N, EMC_ES2D, EMC_SS510C, EMC_RED, EMC_GREEN and EMC_BIAS. LEDIR stays local to the optocoupler.

Official footprint-free `PWR_FLAG` symbols excluded from simulation declare power for ERC. The EMC compiler checks the same reviewed device and pin connectivity profile and stamps no flag components.

`npm run simulation:build-emc-flyback` prepares the [shared model lock](MAINTENANCE.md#spice-libraries), regenerates the reviewed pin and connectivity signatures, rebuilds service formats and publishes the native example. The schematic symbols and linked PCB footprints name the same library. The host resolves `openpe-emc` from the verified project file or installed example and stages it as `example-model-0.lib`. Save as carries the library with the project. Changed bytes, arbitrary paths and schematic notes cannot supply executable SPICE.

The default transient is **10 ms / 5 ns**. It uses the upstream fitted IRF520N, generic ES2D/SS510C diodes and behavioural UC3845B/TL431/LTV817 models. These are approximate models rather than vendor-issued transistor/controller models. The complete bundled symbol set, electrical pin definitions and physical topology are checked before compilation. Supported R/C values and the visible source waveforms follow the current schematic; changes to unsupported assembly/device values, participation, pin definitions, topology or custom simulation fields fail visibly. Only Duration and Max. time step are exposed as run settings.

Q1, D1, D2, D3, D5, D6, D7 and U1–U4 retain explicit native `Sim.Library`, `Sim.Name`, device and pin mappings to the project library. Properties therefore displays their assigned declaration and the file picker starts at the actual library. Selecting the same declaration preserves its reviewed terminal mapping, including numeric native SUBCKT mappings for named library ports. Q1 retains the upstream IRF540N symbol identity while explicitly binding the fitted `EMC_IRF520N` model with physical gate pin 1 and drain pin 2.

The upper testbench frame connects V1 (24 V) and R21 (10 mΩ) to J1/J2.
Current passes through F1, D1, the common-mode choke and L2. U2 models the
bias supply with an average controller load. V2 defines the chassis at 0 V
relative to PGND. R22 (100 Ω) and I1 (0.5 A, off around 2–4 ms) connect
VOUT to SGND. Only PGND is the simulator reference. The first V(VOUT)
probe measures VOUT relative to SGND. Incomplete or rewired benches fail.
Properties, Source, Save and whole-project undo share the same source and
load settings without modifying the PCB. R21 and R22 are external to PCB heat.

`node scripts/ui/examples/emc-flyback-testbench.mjs` covers the native testbench
drawing and voltage and current edits in Properties.

RG selects R5. SNUB, YCAP, CASE pins 5–6 and YPS pins 1–2 are closed.
CM1, CM2, DM and SGCH are open. Tab-to-case capacitance is 30 pF.
The PTC and jumper impedances are fixed. The auxiliary terminals are open.
R12 and C17 are unpopulated. T1 uses an 8 µH primary, 1.5 turns ratio, coupling 0.9747 and fixed winding and ESR
parasitics from the upstream simulation. Initial voltages approximate steady
state, including internal ESR nodes.

## Electrical comparison

`npm run simulation:check-emc-flyback` runs bundled ngspice against the original
native project and its project-local model files. The [behavioural model contract](#behavioural-model)
defines the default timing, schematic inputs and compiler limits. The benchmark
uses the native 100 Ω load and retains the 4.7 Ω gate resistor and CTR = 1.

The behavioural controller, fitted MOSFET and generic diodes follow the pinned approximate upstream bench. Its 24.4 Ω external resistor defines a different operating point, so upstream current, loss, ripple and efficiency tolerances do not qualify the 100 Ω Home bench. The original upstream measurements remain in the pinned source files.

The check validates the completed duration, bounded output-voltage windows and final mean rectifier-current balance against the 100 Ω resistor plus current source. It records input/output power, ripple, diode currents, drain-to-ground and internal drain-to-source peaks, all supported signed device losses, and exact source/deck hashes under `test-results/emc-flyback-simulation/`. The upstream measure named `Vds_max` means drain voltage relative to ground; the internal model-pin differential and startup maxima are separate measurements.

Thermal inputs use the final 20% of the original accepted native SPICE samples. The 26 measured paths cover 19 resistors, six diodes and the MOSFET
channel. Transformer, controller, gate-drive, PTC and other unmeasured
losses remain outside the power summary. [SPICE](../plugins/spice-simulation.md#full-resolution-dissipative-power) defines the sampling and model boundaries. Numerical results apply only to their recorded load, timing, model and source identities.

## Thermal comparison

Run `npm run simulation:check-emc-flyback` to prepare the matching 100 Ω SPICE heat inputs, then `npm run thermal:check-emc-flyback` to solve with bundled Gmsh and Elmer. The default 2 mm run records the mesh, temperature field, energy balance and area-weighted pad temperatures in `test-results/emc-flyback-thermal/`. Add `-- --mesh-size-mm=3` for a coarser run. Use additional refinement to assess convergence.

OpenPE uses constant isotropic FR4 at 0.3 W/(m·K), copper at 400 W/(m·K), 35 µm copper layers, 25 µm plating and prescribed front/back/edge convection of 10/10/5 W/(m²·K). Supported losses enter the PCB through their actual pads. The [upstream design report](https://github.com/ChengminLi/AI-PCB-layout/blob/e1b9a64ac9ac306647fa30094932fb792d17e373/examples/emc-flyback-demo/report/EMC_flyback_design_report.pdf), pages 18–19, includes an aluminium case, Q1 thermal contact, radiation, anisotropic FR4, temperature-dependent cooling/losses and additional prescribed device losses. Its load and thermal assumptions differ from the Home bench.

PCB pad temperatures cannot stand for component junction/case temperatures or establish agreement with that enclosure-coupled model. The editable CAD enclosure adds no thermal coupling to this solver. [Layout Thermal](../plugins/layout-thermal.md) defines the supported board-only analysis. The reference PDF SHA-256 is `d67a002e928b233f77dcb4d43a48ebd78a6bd54956720b65b271e794f894ced3`.

## Conversion and verification

EMC Flyback is converted from [AI-PCB-layout's EMC Flyback demo](https://github.com/ChengminLi/AI-PCB-layout/tree/e1b9a64ac9ac306647fa30094932fb792d17e373/examples/emc-flyback-demo), pinned at commit `e1b9a64ac9ac306647fa30094932fb792d17e373`. Original design, simulation bench, notices and SHA-256 identities remain under `resources/example-catalog/sources/emc-flyback/`. Source attribution is CC BY 4.0.

### Native conversion

The official KiCad 10 upgrader converts the schematic and board. The [project settings](../../scripts/examples/emc-flyback/settings.mjs) retain the published KiCad 10 rule severities, net classes and top-level sheet while adding the Home display name. The build adapter preserves original UUIDs and deterministically identifies newly explicit fields. Its single custom rectangular pad is represented by two same-number rectangles with the identical copper union. Multi-layer keepouts become individual layer records. Native polylines, bold text, inert datasheet links and lock metadata survive import and Save.

The testbench declares VBUS, PGND, VOUT, SGND and CHASSIS with official `PWR_FLAG` symbols. The project-local `EMC_Demo` library supplies the embedded LED, TL431DBZ and LTV-817S drawings. Generation requires a complete, issue-free OpenPE ERC report. The native verification script also requires a zero-issue KiCad 10 ERC report and checks the original pin network partitions.

Passive R/C/L Values contain only their nominal value and unit, such as L2 = `10uH` and C4 = `100u`. The original current/voltage/power ratings, dielectric, package and series text are retained in ordinary `Specifications` fields on schematic instances and PCB footprints. Pinned originals and reference notes retain their source text. Simulation signatures use the cleaned native Values.

The frames keep references and values beside their symbols. The
[component list](../../examples/emc-flyback/docs/README.md#component-selection) documents the selected
parts and pin conventions. Eighteen [local footprint variants](../../resources/example-catalog/emc-flyback-packages.json)
carry the installed geometry and model placements. Their silkscreen clears
pads and adjacent outlines. The routed copper at the pads is unchanged.

### PCB design rules

The layout data in `scripts/examples/emc-flyback/layout-data.json` records the courtyard-safe placements, adjusted paths and removed redundant segments. Both copper layers use horizontal, vertical and 45° segments. The edited paths chamfer sharp elbows, join branch endpoints and remove short steps where a pad or a continuous path already provides the connection. C16 aligns with R11 and SNUB for straight SNB and SNA connections. R4 connects to the straight PGND bus, and its CSRAW pad joins a wide vertical lead and a separate 0.5 mm sense branch. Split tracks retain the original net, width, layer and lock state, and the first segment retains the original UUID.

The converter refills the copper zones together using KiCad 10 and the native project rules. The refill adds 1 µm of margin to the Q1 screw keepout on both copper layers to account for boundary clipping. The published board retains the original keepout outlines.

`scripts/check-emc-flyback-kicad.py` uses KiCad 10's Python and CLI to verify original schematic connectivity, pad copper at the accepted placements, track/via geometry and lock metadata against the pinned source and the layout data. Sheet-local names are checked against the exported KiCad netlist.
Two open auxiliary terminals use the explicit KiCad no-connect names.
The script checks error-level DRC, unconnected items and schematic parity
on the saved board. The saved native project also has a regression test requiring a complete, issue-free report under OpenPE's [default DRC rules](../rules/drc.md). KiCad can also report silkscreen and footprint-library warnings.

### Tag checks

The headless check `node scripts/ui/layout/tag-paths.mjs` captures the
schematic and board side by side, the board alone, a close-up of PGND and
two in-memory comparisons under
`test-results/flyback-tags/`. It checks all four saved tags, including
the R5 elbow and hidden GATE branches.
Interrupting SW produces one dashed link.
Removing traces, vias and zones produces eight tag airwires. The check also
exercises [tag measurements](../plugins/layout-parasitics.md#measuring-tagged-routes) on all three
boards and imports the SW route at 100 kHz in memory. A temporary C15 and R9
tag checks the native layers, widths and endpoints of 16 trace intervals,
including the VBUS entry into R9.2. Isolating /CLAMP keeps seven intervals and
two vias. Close-ups cover R5 and the traces between R9 and R10 inside the
two pours. The check changes one tag color across both native layers, brings
layers forward in the Parasitics dock and verifies static
highlighting. It checks that measurements stay intact,
clears the highlight and compares the original native files with their initial
bytes.

`node scripts/ui/assembly/tags.mjs` loads the same board with its pinned
component meshes in WebGPU, without enclosure solids. It switches among
the four tags and checks membership, static copper, whole pours and airwires.
The SW gap produces one airwire.
Its eye in Nets hides the dashed link in both Nets and Tags while preserving
the count and the highlighted copper. The check verifies native copper colors
on /CLAMP, SW and the PGND fill when inspecting a net, then checks that
clearing net focus leaves no tag selected. It also covers whole-net search,
T1 transparency, visibility and both camera projections. For the temporary
C15 and R9 tag, it checks projected walls and pin guides during vertical
separation. It checks that revisiting a net and its tag uses
the previous routes and changing the board starts fresh analysis. Close-ups
cover the Q1 plated pads in Tags and a /CLAMP via in Nets.

With benchmark approval, run
`node scripts/ui/assembly/tags.mjs --interaction-frames` for the
Flyback motion check. Add `--hidpi` for a device pixel ratio of 2. It rotates
the board, zooms with wheel events and drags the Explosion slider for
Primary loop, /CLAMP, PGND and Dense routing. The timing fixture adds a
temporary Dense routing tag in memory, excluding C5, C6, T1, Q1, R4, C15
and R9 to keep the workload stable (65 barrels and 156 displaced pins).
The ordinary UI check loads all saved tags.
The motion check observes changes to the
copper projection, walls and pin guides and waits for full resolution
after each gesture. The JSON files in `test-results/flyback-tags/` record
intervals between changed projections at the browser's render counter.
These intervals include missed frames and do not measure display latency
or GPU completion.

### Layout Parasitics

`npm test -- tests/examples/emc-flyback-parasitics.test.ts` exercises Layout Parasitics
against the saved EMC Flyback schematic and PCB. It checks Net extraction,
Terminal measurement and SPICE at DC and 100 kHz on every assigned net with
connected pads. It checks physical branch endpoints, compares the reduced
network's DC resistance against Terminal, and verifies both native schematic
imports and single-step undo. VIN_N exercises the three routed legs meeting at
the front-copper junction at (86.469, 71.6) mm. PGND also exercises both imports at
100 kHz. AUX_A and AUX_B each have a single isolated pad and produce no
branches. The test compares the saved input files before and after the run.
[Copper R/L networks](../plugins/layout-parasitics.md#copper-rl-networks)

### Enclosure checks

`tests/cad/emc.test.ts` checks prepared commands, human and Agent
native-byte parity, reopen and undo.
`node scripts/ui/assembly/cad.mjs --flyback` opens the native example
with the bundled component models and clears CAD only in its test project.
It uses the real CAD kernel to check a sketch extrusion and cut, then draws
the channel and cover through GUI profiles, measures the MH1–MH2 spacing,
enters the hardware, edits the Q1 drill and checks all solids and footprint
links against the original. It fits the enclosure after editing a vent
and checks that all 33 solids fit in the isometric and top views.
It prepares the referenced component models beside the new native project.
On reopen it verifies the 30 STEP files for all 88 footprints against the
pinned sources, reimports the enclosure, undoes the construction and compares
native bytes after an Agent capability rebuild. The project, STEP and
screenshots stay in a fresh
`test-results/model-cad/emc-redraw-*/` directory.
`node scripts/ui/assembly/cad.mjs --flyback-edges` checks the 27 mm upright,
vent rims and trimmed faces. It applies and edits a chamfer, then applies
a 0.5 mm fillet and a chamfer to the socket wall in separate edits. It also
chamfers the four outer edges of the cover without selecting the vent or screw holes.
`node scripts/e2e/flyback-assembly.mjs emc-redraw-<id>` copies a completed run
into an isolated desktop project, edits the cover, channel and hardware, and
checks native Save and reopen. Keep desktop checks separate from browser checks.

To check the return path, run
`node scripts/e2e/flyback-assembly.mjs --from-freecad <file.FCStd>`
with a recomputed copy of this example. Preserve the part IDs, the first
20 mm vent and the 12 mm socket width. For a GUI redraw, edit a copy of
its own saved companion and append `emc-redraw-<id>` after the file argument
so the check uses the matching part IDs. The hole exercise above also checks
that a new 4.2 mm bore can be resized to 4.6 mm and saved again. The test
checks access before and after closing the project, introduces the external
document while closed, verifies byte-exact clean Save, tests edits with
Undo and Redo and reopens the result in a fresh profile.

To verify the [desktop handoff](../projects/save.md#editing-in-one-application-at-a-time)
on Windows, use an isolated copy with independent application profiles.
While OpenPE holds the project, try the matching file in FreeCAD and each
KiCad 10 editor. Check that the originals cannot be modified or replaced. Close
the OpenPE project and compare the file hashes with the starting set.
Then open the schematic and board separately in KiCad. For each one, confirm
that OpenPE reports the occupied file. Edit **Page Settings → Comment 9**,
save and close the editor. Reopen the project in OpenPE, check both comments
in **Source** and edit a vent in **Assembly**. Only the companion should
change on disk. Close the project before recomputing the result in FreeCAD.

The isolated browser check `node scripts/ui/schematic/component-drawing.mjs --model-cad`
loads MH1 in Draw component → Model. It uses the original STEP and footprint
as references for a separate hexagonal pillar with a 5.5 mm flat-to-flat
dimension, 2.5 mm bore and 8 mm length. It checks that an oversized array
blocks a pending footprint save. After undoing the array it exercises the
local CAD service, rereads the STEP and checks undo against the original
native files.
The fixture supplies the desktop bridge. Its output stays under
`test-results/model-cad/component-MH1-*/`.

`npm run cad:check-model` exports the saved assembly and the
Rev E variant and reimports them with an independent OpenCASCADE reader.
It also reads the 33 visible parts directly from the saved `.FCStd` and checks their native feature dependencies.
It matches all 33 bounds and volumes to the archived STEP assembly, checks
bend radii, countersink profiles, socket openings, vents and hole locations,
and verifies input preservation. Each successful run writes both assembly
STEP files in PCB coordinates, both channel variants and the common cover
in workshop drawing coordinates, and measurements under a fresh
`test-results/model-cad/run-*/`.
[Model CAD](../assembly/cad.md) describes editing and export limits.
