# Power Integrity

[All plugins](README.md#catalog) · [Manifest](../../plugins/power-integrity/manifest.json) · [API](ANALYSIS-API.md#power-integrity-capabilities) · [Capabilities](#capabilities) · [Verification](#verification)

Power Integrity (`power-integrity@openpe`) estimates how much DC voltage reaches each load through the PCB. The calculation includes both the supply and return copper. It runs locally on the accepted board and leaves the project files and undo history unchanged.

[Quick start](#quick-start) · [SPICE import](#import-from-spice) · [DC model](#dc-model-and-limits) · [Field map](#reading-the-field-map) · [Troubleshooting](#if-a-solve-or-import-stops)

## Quick start

1. Open **Layout → Power Integrity**. Under **DC source**, select the **Supply pad** and **Return pad** on different assigned nets. Enter the ideal source voltage.
2. Under **Loads**, set one to sixteen constant-current loads. For each load, choose a pad on each of the same two nets, enter its current and optionally specify **Minimum voltage**. Use **Add load** for more rows.
3. Check **Copper thickness**, **Via plating** and [mesh pitch](#mesh-pitch). Confirm that enabled zones on both nets have accepted fills. Choose **Run**.
4. Read **DC results** for each load. Compare the delivered voltage with its minimum, then inspect [the map](#reading-the-field-map) and loss breakdown. **Stop** cancels an active solve.

### Input ranges

| Setting | Accepted value |
| --- | --- |
| Source voltage | 0.000001–10,000 V |
| Current per load | 0.000001–10,000 A |
| Optional minimum voltage | 0–10,000 V |
| Copper thickness and via plating | 0.001–1 mm each. Defaults are 0.035 mm and 0.025 mm respectively. |

These are [input bounds](../../plugins/power-integrity/resources/dc-limits.json). Choose physical values from the board construction and the operating point. For example, with a 5 V source, a supply pad at 4.93 V and a return pad at 0.02 V, the load receives 4.91 V and loses 90 mV across the two paths.

## Import from SPICE

With SPICE enabled, **Import from SPICE** reads the latest matching
completed transient from the saved project. Choose the positive voltage trace
and its reference trace or SPICE ground. Choose a current trace and direction
for each load to update. The editable time interval starts at the final 20%
of the saved run. Loading values fills the editable source voltage and selected
load currents. Confirm the source and load pads separately in the dock.

For a compact SPICE result, enable **Keep full waveforms** in SPICE and click
**Run** before importing. The import uses a time-weighted average of the full-resolution saved samples
with linear interpolation at interval boundaries. It checks four equal
subintervals. Each selected signal's subinterval means must span at most 1% of
the magnitude of its overall mean, with a floor of 1 mV for voltage or 1 µA
for current. Samples must cover the interval without a gap larger than one
subinterval. The source voltage is the difference of the chosen traces. Load
currents keep their recorded sign unless reversed. The averages must fit the
DC input bounds. This check compares average drift across the interval and allows
switching ripple.

## DC model and limits

The DC solver shares the [copper graph](layout-parasitics.md#copper-rl-networks) material
constants, via barrels, layer elevations and polygon clipping. Its separate
field preparation retains native track IDs and centerline distances for
loss attribution. It splits traces at proven positive-area land contacts.
Saved fill, ambiguous contacts and overlapping copper outside a common
land use shared sheets. A sheet fragment keeps finite contacts to each
land for field sampling. This DC field policy is independent of Layout
Parasitics mesh settings and its estimates can differ. It solves
the source-connected part of each net with a sparse conductance matrix,
Jacobi-preconditioned conjugate gradients and a recomputed Kirchhoff current
residual. Enabled zones on the selected nets require accepted saved fills.
Unsupported copper, disconnected load pads and exceeded numerical or geometry
bounds stop the solve with an error. The model covers copper resistance at
20 °C and includes both rail drops. It does not model regulator dynamics, package
resistance, decoupling, AC impedance, or thermal feedback.

### Mesh pitch

Set **Mesh pitch** in the Copper model group to choose the nominal size of the
copper sheet mesh used by the solve. **Auto** starts at 1.00 mm and coarsens when
needed within the shared mesh budget. An explicit pitch accepts 0.10–10.00 mm,
rounded to the 0.0001 mm clipping grid. Small regions can use a finer local
pitch. An explicit pitch is subject to the DC graph and work limits and a
preflight limit of 3,072 candidate tiles per net. An exceeded mesh budget
prompts for a larger pitch. The panel reports the largest
nominal mesh pitch used. Changing the setting requires a new Run. Analytic
track-only results have no sheet pitch.

## Reading the field map

After Run, the Layout field control shows a copper map for one visible layer.
**Voltage drop / rise** measures the supply drop from its source pad and the
return rise from its return pad. The values share the displayed voltage scale.
**Current density** shows the in-plane current in A/mm². The sheet map colors
the clipped copper fragments of the solver mesh, preserving gaps and drill
holes. A fragment's voltage deviation comes from its solved node. Its current
density is the largest current magnitude through a connected physical sheet
face divided by that face's copper cross section. This planar quantity covers
sheet faces between cells. Analytic trace segments use their
solved end voltages and their current divided by trace width and copper
thickness. The color map represents this 2D DC sheet and trace model at its
solved resolution. **Conductor current** shows track and via current markers.
If the field geometry exceeds its display limit, the panel still shows the
DC results and conductor markers.

Use **Field** and **Layer** to select a map and move the pointer over visible copper. The field probe shows a solved cell value or an interpolated trace voltage. Drills and empty areas have no reading.

Each mapped track or via reports its greatest modeled branch current magnitude
and the sum of its branch losses. Tracks absorbed into a sheet mesh contribute
to that layer's loss and have no individual current marker. Loss shares rank up
to 12 layer or via groups against the total modeled copper loss. That ranking
adapts the Apache-2.0 calculation in [Firedance kicad-irdrop](https://github.com/firedanceio/kicad-irdrop/blob/f1dc4b63ee128876d9d0b257dada8aa996031322/src/kicad_irdrop/solver.py),
using only OpenPE's own PCB graph and TypeScript runtime. See the [third-party notice](../../public/licenses/power-integrity.txt).

## Capabilities

- `powerIntegrity.solveDc` runs a read-only [DC solve](../../plugins/power-integrity/domain/dc.ts) for one board and returns the checked revision, loads in input order, conductor currents, copper losses and optional field geometry.
- `powerIntegrity.spiceInputs` lists matching traces or reads values for a selected interval. It requires enabled [SPICE](spice-simulation.md), a live saved-project grant and a completed result. It leaves the board and undo unchanged.

See the [query schemas](ANALYSIS-API.md#power-integrity-capabilities) for IDs, units, selection direction and field limits. The [renderer](../../plugins/power-integrity/renderer/capabilities.ts) permits one worker per project. Settings and GUI results stay in the editor session. Board or revision changes invalidate the result. Hiding the dock cancels the GUI request. Disable or uninstall cancels the worker and any SPICE import and discards the session result.

## If a solve or import stops

- Check both pads of every load for continuity to the corresponding source pad. Refill missing copper in Layout and retry with a current board.
- Increase an explicit pitch or use Auto when the mesh exceeds its budget. If only the map is unavailable, inspect the DC values and conductor markers.
- Refresh the trace list after a new SPICE run. Confirm the current direction and select an interval that meets the [stability check](#import-from-spice). A compact waveform needs a new full run.

## Verification

`tests/analysis/power-integrity.test.ts` checks analytical voltage drops, parallel paths,
via and sheet losses, disconnected loads, loss ranking and scoped request
cancellation. `tests/analysis/power-integrity-field.test.ts` checks the analytical trace
field, sheet face cross sections and drilled or disconnected geometry.
`tests/analysis/power-integrity-spice-steady.test.ts` checks the native waveform averages,
input bounds and stability gates.
`tests/analysis/power-integrity-probe.test.ts` covers drilled regions, trace width and voltage interpolation.

Run `npm test -- tests/analysis/power-integrity.test.ts tests/analysis/power-integrity-field.test.ts tests/analysis/power-integrity-probe.test.ts tests/analysis/power-integrity-spice-steady.test.ts`.
