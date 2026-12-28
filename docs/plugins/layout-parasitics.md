# Layout Parasitics

[All plugins](README.md#catalog) · [Manifest](../../plugins/layout-parasitics/manifest.json) · [API](ANALYSIS-API.md#layout-parasitics-capabilities) · [Capabilities](#capabilities) · [Verification](#verification)

Layout Parasitics (`layout-parasitics@openpe`) estimates resistance and partial inductance for copper on the current accepted board. Inspect a net, compare routes or bring a reduced circuit into Schematic. Analysis and copying leave the design unchanged. **Import as Child Sheet** commits one undoable edit.

[Quick start](#quick-start) · [Networks](#copper-rl-networks) · [Two terminals](#two-terminal-measurement) · [Tags](#measuring-tagged-routes) · [Schematic import](#importing-a-copper-network-into-schematic) · [Troubleshooting](#if-an-analysis-fails)

## Quick start

1. Open a board with routed copper, such as [EMC Flyback](../examples/emc-flyback.md#loop-tags). In **Layout → Layout Parasitics**, select **Net** and choose an assigned **PCB net**. The panel calculates when it has a valid selection and parameters.
2. Check the connected pads and islands. For a route, choose **Terminal** and pick two distinct pads or through vias on the same connected net. For an existing [component tag](../layout/display.md#tag-connections), use **Tag** and select a measured pair.
3. Enter the frequency and the board's copper and plating thicknesses. Leave **Mesh pitch** empty for automatic sizing. Check the reported pitch and re-evaluate narrow features before using the estimate.
4. Choose **Copy SPICE subcircuits** to keep a text model. Use **Import as Child Sheet** only if you want an editable [schematic block](#importing-a-copper-network-into-schematic).

| Mode | What to read | What copy or import uses |
| --- | --- | --- |
| [Net](#copper-rl-networks) | Copper islands, pad ports, junctions and reduced connections | SPICE retains the resistor graph and coupled ports. Schematic import uses reduced R/L connections. |
| [Terminal](#two-terminal-measurement) | Equivalent R and partial L include parallel paths. Route length, R and partial L describe the shortest modeled path. | One two-port model for the shortest route |
| [Tag](#measuring-tagged-routes) | Independent measurements for the resolved pairs in a project tag | The selected successful pair, using Terminal behavior |

### Parameters and assumptions

| Parameter | Range | Default |
| --- | --- | --- |
| Frequency | 0–1,000,000,000 Hz | 0 Hz (DC) |
| Copper thickness | 0.001–1 mm | 0.035 mm |
| Via plating thickness | 0.001–1 mm, within each annulus | 0.025 mm |
| [Mesh pitch](#mesh-pitch-and-refinement) | 0.01–10 mm or blank | Automatic |

The [copper model](../../plugins/layout-parasitics/domain/network.ts) assumes uniform copper thickness, resistivity `ρ = 1.724 × 10⁻⁸ Ω·m` at 20 °C and evenly spaced layers across the board thickness. The analysis reads existing tracks, vias, pads and saved fills. Use [Power Integrity](power-integrity.md) to solve supply and return voltage drops under load.

## Copper R/L networks

Net, Terminal, tagged measurements and schematic import use one planar
network for every selected net. Each copper layer combines saved enabled
fill, straight trace footprints and conductive pad and via lands before
subtracting physical drills and slots. Unfilled or disabled zones and
keepouts supply no fill. Duplicate strokes and metal under a pour count
once. A short bend, a crossing or a change in native segment count cannot
switch a layer to a different impedance model.

A bounded rectilinear mesh clips that surface into connected fragments.
Pad and via electrodes follow the native copper polygons at PCB clipping
resolution. Cut drilled trace and fill copper at those boundaries before
subdividing. This leaves even a sub-cell bridge outside the electrodes.
Trace coverage and electrode contact clips omit only holes outside the
probe's vertical span plus eight clipping units on each side. Distant holes
on the same scanlines can affect rounding. Work limits still charge the
original geometry.
Measured contacts require a common edge of positive length. Point contacts
alone do not conduct. Plated through-hole pads share one port across layers.
Distinct overlapping lands, including a via inside a pad, retain both
terminal IDs. Model their contact as one copper thickness through the actual
shared area after drilling, or across the common edge width for flush lands.
This finite contact is an approximation and has no preferred direction.

Each base cell can split into four near an electrode. The target side length
is 40% of the smaller pad bounding dimension or one via diameter. A cell
touching multiple electrodes also triggers subdivision. On one exposed
copper region a gap of at most 0.35 mm and below three base pitches targets
one third of the gap if the shorter exposed contact totals at most six gap
lengths. This concentrates refinement on short bridges. The search extends
0.6 local pitches from those contacts. Automatic sizing permits one split
level. Explicit sizing permits two levels and up to three at short bridges.
Children need at least two clipping units per side. These are geometry
criteria and do not estimate the solution error.

Each face branch uses `R = ρL/(wt)` at DC with thickness `t`. Between cells,
`L` is the distance between area centroids projected onto the face normal.
The width `w` is the positive common span on that face. A coarse face can
serve several finer neighbours with disjoint spans. At an electrode, use
the contact midpoint weighted by arc length and project its integrated
normal and centroid separation onto the dominant axis for the rectilinear
filament. Treat cancelling contacts as individual spans. Slanted and curved
interfaces still have discretization error.

### Mesh pitch and refinement

**Mesh pitch** accepts 0.01–10 mm. Leave the field blank for automatic
sizing. An explicit Layout Parasitics pitch allows up to 24,576 base
cells per net, counted across the bounding grids of all copper regions.
This cap applies before clipping and local refinement. The graph and work limits below still apply.
Exceeding the limit rejects the request. The chosen pitch applies to Net,
Tag, Terminal and schematic import. Changing it invalidates stale results.
The automatic target pitch is at most 1 mm and starts at
half the narrowest trace width exposed outside saved fill. The grid coarsens
to fit 1,536 candidate cells per net, doubling up to 1 mm and then in powers
of two. Each region uses a centered grid and can use half its longest
dimension as its pitch. Polygon clipping uses a 0.0001 mm grid. API results
report nominal pitch, zone IDs and track IDs by layer. Narrow conductors and
closely spaced terminals can be under-resolved at the budget limit.
Through-via barrels connect their layer nodes with
`R = ρL/[πp(d+p)]` for span length `L`, drill diameter `d` and plating
thickness `p`. These formulas use dimensions in meters.

### Resistance and partial inductance

Each modeled branch contains series resistance and inductance. Its isolated
DC-limit self term uses an equivalent conductor segment in a regularized
Neumann integral. The effective radii are `exp(-1.5) × (width + thickness)` for
tracks and sheet branches and half the sum of drill diameter and plating
thickness for via barrels. The network retains modeled junctions, parallel
paths, stubs and disconnected copper islands. Mesh pitch, the contact
approximation and branch segmentation affect the estimates.
[Ruehli, 1972](https://doi.org/10.1147/rd.165.0470)

At positive frequency `f`, a one-dimensional skin-effect approximation
adjusts branch R and self L. The skin depth is `δ = √(ρ/(π μ₀ f))`. The slab
depth `g` is half the smaller of branch width and copper thickness for tracks
and sheet branches. A via barrel uses its plating thickness as the depth of
a one-sided, unwrapped slab. With `q = (1 + j)g/δ` and `F = q coth(q)`, the
series resistance is `Rdc Re(F)`. The internal inductance fraction is
`Im(F)/[(2/3)(g/δ)²]`. Its DC estimate `L₀ = μ₀ g²ℓ/(3A)` uses branch length
`ℓ` and conducting cross-sectional area `A`. The model reduces `Ldc` by
`L₀ Ldc/(L₀ + Ldc)` times the lost internal fraction. This preserves the
DC-limit self term and bounds the adjustment for short or wide branches.
[Thin-foil skin-effect model, equation 3](https://www.mdpi.com/1996-1073/15/2/503)
[One-sided conductor diffusion](https://www.mit.edu/course/6/6.013_book/www/chapter14/14.9.html)

For a series path, mesh face intervals and via barrels have oriented
3D centerlines. Contiguous, forward collinear segments with matching
cross-sections are evaluated together, so a drawing split alone does not
change the path inductance. Other oriented pairs contribute signed mutual
partial inductance through the regularized Neumann kernel. Its pair radius
is the root mean square of the two self radii. At positive frequency each
mutual term is scaled by the geometric mean of the two AC-to-DC self ratios.
The path result adds twice the signed sum of the mutual terms to its self
terms. Unoriented contact branches retain their local self estimates. Parallel
pairs use a closed-form integral when well-conditioned. Other pairs use
bounded line quadrature. Each route calculation allows 2,000,000 work units.
[Partial inductances and macromodels](https://research.ibm.com/publications/inductance-calculations-using-partial-inductances-and-macromodels)

### Coupling and model limits

The magnetoquasistatic filament partial element equivalent circuit (PEEC)
uses a symmetric partial-inductance matrix per connected copper island.
Its diagonal contains the isolated self terms. Every pair of oriented
branches contributes its signed mutual term, including branches on different
layers and branches separated by pads or forks. Orthogonal axes have zero
coupling. A finite land contact without a preferred direction has only a
self term. Mutual terms change impedance without creating copper links.
Parallel filaments of equal length and radius on a regular lattice share
translated kernel values. A zero-padded FFT convolution applies the same
mutual terms, including between offset layers. Each lattice may have holes.
The self diagonal is applied once. Other pairs use direct integration.
For parallel axis-aligned pairs whose combined half lengths are at most
6% of the regularized midpoint distance, use even moments of the Neumann
kernel through degree eight. Symmetry cancels odd terms. The remaining
geometric tail is below 6.1 × 10⁻¹³ of the midpoint term.
The calculation allows up to six lattices and 2,000,000 complex storage
slots per planar axis for convolution, 40,000,000 directly stored pairs,
256 retained nodes and 6,000,000,000 work units per island. Islands with
more than 8,192 branches and active lattice convolution allow 144,000,000
direct pairs and 18,000,000,000 work units to accommodate cut boundaries.
Each stored direct pair uses ten bytes. Sparse
factorization allows 64,000,000 squared-degree units. Exceeding a
numerical or work limit reports an error without changing the pitch.

The model is lumped and single-frequency. It excludes other islands and nets,
external return conductors, fine-scale current redistribution within a filament,
pad inductance, copper roughness, capacitance and propagation. A measured
partial inductance alone cannot establish the inductance of a complete loop.
Mesh sensitivity can be large on wide pours and at close electrode boundaries.
Check the same endpoints at progressively smaller pitch before using a value.
The grid recenters when the row or column count changes. Compare several
successive refinements and grid offsets at a fixed pitch. The offline
phase check shifts each region's grid origin toward negative X and Y by
fractions of its pitch and includes any extra border cells needed for
coverage. It leaves board coordinates and electrodes fixed.

Extraction rejects unsupported copper geometry, including copper artwork,
imported arc tracks and native non-through vias. A mesh fragment that cannot
form a modeled branch also rejects extraction.
Automatic sizing allows 4,096 nodes and 8,192 branches per net. An
explicit pitch allows 24,576 nodes and 49,152 branches. Both allow 512 native
tracks, 256 pad and via anchors, 60,000 selected saved-fill contour vertices,
120,000 geometry input vertices per meshed layer and 120,000 board drill
polygon vertices. The mesh work limits are 8,000,000 units for automatic
sizing and 64,000,000 for explicit sizing. Via branch verification allows
2,000,000 and 24,000,000 operations respectively.

### Ports and branch reduction

Each connected pad exposes a port, identified by the linked schematic reference
or board footprint identity and pad number. Isolated pads appear as nodes
without branches. An assigned net with no modeled branch returns empty branches,
islands and SPICE text. Copy emits one SPICE subcircuit per modeled island.
Its declaration lists pad ports in
argument order, and comments identify the pads. A padless island exposes one
copper node as a port. Results live in the analysis session or the scoped Agent
response.

Net Connections shares its branches with schematic import. Series
resistances sum, and open tails without pads are removed. A retained physical
trace junction has an actual PCB position and copper layer. The connection view
numbers retained junctions within the net as `n1`, `n2` and so on. A junction can
be shared by several branches, with the connected pads remaining the external ports.
At a same-layer T or crossing, at least three distinct centerline directions
identify a possible junction outside lands and fill. Its contact includes
the central disk of the widest incident trace and the copper shared by
different trace directions at that point. Collinear pieces are combined
first. A drill intersecting the contact excludes the candidate. A fragment
overlapping exactly one such contact and no land shares its node. At least
three distinct neighbors are required.
A via can also identify a fork where barrel and routed exits meet and
removing that contact separates at least three groups containing pads.
After internal reduction, junctions with fewer than three neighbors
collapse with the other series segments and open tails. Each remaining
connection has a path through copper without traversing another retained
terminal. Shared sheets may yield several equivalent branches between
ports even where there is no individual routed trace for each pair.

The reduction combines parallel conductances and eliminates internal
resistive nodes by adding `gᵢgⱼ/Σg` between each neighbor pair. The limits
are 12,000,000 pair updates per net and 200,000 staged edges per island.
For each independent retained node, a unit current returns through the
first pad. The resistive mesh current patterns form the columns of T.
The first-order port matrix `Tᵀ L T` includes signed mutual inductance.
A displayed L is the partial inductance for a unit injection between
the row endpoints. It includes other paths between those endpoints.
A displayed R is the resistance of that reduced branch.

Net Copy SPICE retains the full resistor graph with one series inductor
per independent pad port and signed K couplings from the projected port
matrix. The first pad is the reference. The frequency sets the branch
skin corrections. The resulting fixed RL circuit is a low-frequency
projection that neglects induced circulating currents. Its AC response
can differ from the full Terminal solve. Native editable R/L pairs do
not encode K couplings.

## Two-terminal measurement

Terminal uses the same extracted copper graph with the chosen same-net pads or
through vias as endpoints. The measurement attaches a through via at its first
enabled copper layer and uses the ideal node for a pad. Disconnected endpoints
return an error. The shortest modeled path is selected by branch length.
Equal-length routes prefer lower series resistance. Route resistance sums
the branch resistance along that path. Its partial
inductance includes the signed mutual terms among oriented segments on the
whole selected path, including across junctions where a run ends in Net mode.
Mesh distances use the same branch lengths as the extracted R/L network.
Equivalent resistance and partial inductance use a 1 A drive with
all other pads floating. The full coupled mesh solves `R + jωL`, including
circulating currents. A grounded conductance factorization enforces current
conservation in resistance-scaled coordinates. A real Lanczos basis
(up to 256 vectors) solves the shifted loop-current system. The solver
checks the current mismatch norm below 10⁻⁶ A and the projected voltage
residual below 10⁻⁶ relative to the resistance-weighted current norm.
Equivalent R and L are the real and magnetic quadratic forms of the
complex branch currents. The same expressions apply at DC.
Copy SPICE subcircuits emits one two-port subcircuit for the shortest route.
Its two series elements use the calculated route resistance and partial
inductance at the selected frequency. Comments identify the endpoint pads or
vias and record the evaluation frequency when it is positive.

## Measuring tagged routes

In Layout Parasitics → Tag, select a project tag. The dock uses the same [connection pairs](../layout/display.md#tag-connections) as Visualization. Each
resolved copper pair becomes a [two-terminal measurement](#two-terminal-measurement)
at the current frequency, mesh pitch, copper thickness and via plating. The dock runs
one pair at a time and shows the route resistance and partial inductance for each.
Selecting a row isolates the corresponding routed intervals and sheets and
shows the nominal mesh pitch, route length, equivalent resistance and equivalent partial inductance. Airwires have no
conductive path to measure. A failed measurement reports its error separately.

The highlight follows the routed copper between the selected pads. The
electrical model uses the complete accepted net, including parallel copper,
drills and sheet meshes. The two paths can differ. These independent pair measurements
do not establish a combined loop inductance. Copy and schematic import apply
to the selected, successfully measured pair using the Terminal commands.

## Importing a copper network into Schematic

The dock and scoped Agent command import from the same accepted PCB and
analysis settings. Net import adds one editable series resistor and inductor
per reduced connection. Terminal
import adds one series R/L pair for the shortest modeled path. Both imports
store the native R/L Values rounded to two significant digits with engineering
prefixes. The analysis and SPICE copy retain their calculated precision.

Import creates a native child sheet and places an **Inherited R/L** block beside
the drawing on its parent. The title identifies the PCB-derived values by net,
with **Terminal** for a measured route or **Equiv.** for reduced copper
networks, and includes any positive evaluation frequency. Whole multiples use
compact frequency units. The child contains the editable R/L network. Local labels
identify pads, junctions or selected terminals. Suffixes distinguish duplicate
names and repeated labels join shared nodes within the child. Sheet scope keeps
the network independent of the parent circuit. Imported parts are Virtual,
start excluded from simulation and receive the
[Default tag](../schematic/nets.md#component-tags) in the same edit.

Each branch uses two symbols and three wires. The available capacity is the
minimum of 1,000 branches, the remaining project-wide symbol capacity under 2,000,
and the remaining wire capacity under 10,000, converted to whole branches.
Import also requires space for another native sheet. The parent block and
child file share one undo entry. Completed results remain available for SPICE copy.

## Capabilities

The [per-project registrations](../../plugins/layout-parasitics/renderer/capabilities.ts) share the [Layout Parasitics API](ANALYSIS-API.md#layout-parasitics-capabilities) with the panel. Query results belong to the analysis session or requesting Agent. They create no result directory.

| Operation | Effect |
| --- | --- |
| `parasitics.extractNetwork` | Read one board and net. Return the checked revision, [nodes, branches, islands](../../plugins/layout-parasitics/domain/analysis.ts) and SPICE text. |
| `parasitics.measure` | Read two terminals and return [equivalent and route values](../../plugins/layout-parasitics/domain/measurement.ts), endpoints and a two-port subcircuit. |
| `parasitics.importSchematic` | Validate the board and settings again and [create the parent block and child](../../plugins/layout-parasitics/domain/schematic-import.ts) in one transaction. The panel targets the current sheet. Omitting the parent in the API targets the root. |

## If an analysis fails

Check the assignment, saved fill and physical connectivity of both endpoints. An airwire cannot carry current. A tag can contain both successful and failed pairs. For a mesh budget error, try automatic sizing or a larger pitch. Choose **Retry analysis** when the current request can run again. Resolve pending Source edits and check sheet and component capacity before importing.

Changing the board, selection or parameters invalidates an outdated calculation. Disable or uninstall closes the dock and cancels pending requests, including tag measurements. Previously imported sheets remain in the design.

## Verification

Follow the [verification and opt-in requirements](../../AGENTS.md#verification-and-delivery) for native, graphical and performance checks.

| Check | Scope |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `tests/layout/parasitics.test.ts` | Copper R/L topology, filled-zone mesh, skin-effect estimates for tracks, sheets and via spans, two-terminal measurements and SPICE subcircuits |
| `tests/layout/parasitics-diagram.test.ts`, `tests/layout/parasitics-path-inductance.test.ts` | Connection diagrams and route inductance |
| `tests/layout/parasitics-peec.test.ts` | Analytical parallel and opposing conductors, signed coupling, orientation invariance, AC current division and bounds |
| `node --import tsx scripts/check-parasitics-peec.mts --refine` | Refine the LM25017 GND2, LM2598 GND and EMC Flyback SGND reference terminal pairs at 100 kHz. Require all scheduled pitches and compare all pad partitions with PCB connectivity. |
| `node --import tsx scripts/check-parasitics-peec.mts --phase` | On the same three pairs, compare six grid origins at the second pitch and four at the finest pitch. Recheck pad partitions and native bytes. |
| `node --import tsx scripts/check-parasitics-peec.mts` | Offline refinement on EMC Flyback and the nine controller references at 100 kHz. Emits one JSON record per net. Checks connectivity for all pad pairs and measures the farthest connected pair at 1.5, 1, 0.75, 0.6, 0.5, 0.375 and 0.25 times automatic pitch. Records over-budget levels separately and requires at least three solutions per measurable net. |
| `node scripts/ui/layout/parasitics-panel.mjs` | Isolated panel with mocked responses, automatic and manual mesh pitch, invalid drafts, stale results and request cancellation |
| `tests/layout/parasitics-connectivity.test.ts` | EMC Flyback and the nine controller references, physical pad partitions, reduced edges, re-segmentation, SW star and AC sheet endpoints |
| `tests/layout/parasitics-pad-reduction.test.ts`, `tests/examples/emc-flyback-parasitics.test.ts` | Pad-only branch equivalents and raw graph preservation, plus DC and 100 kHz measurements, SPICE, native imports and undo on the saved EMC Flyback project |
| `tests/layout/parasitics-schematic-import.test.ts` | Native sheet topology, frequency-specific values, retained project bytes, import limits and whole-project undo |
| `node scripts/ui/simulation/thermal-workbench.mjs --parasitics-dock` | Layout Net, Output tag and Terminal selection, pad connectivity, measurements and dock switching with mocked host services |
| `node scripts/ui/simulation/thermal-workbench.mjs --parasitics-import` / `--parasitics-import-mixed` | Direct Layout picking, named pad connections, schematic creation, native Source and undo with mocked host services |
