# Kernel and editor performance measurements

[Documentation](../README.md) · [Development](../DEVELOPMENT.md)

[Agent discovery](#agent-discovery) · [Offline kernel benchmarks](#offline-kernel-benchmarks) · [Interaction latency measurements](#interaction-latency-measurements)

Use the [development guide](checks.md#performance-and-size-checks) for build and size comparisons. The [offline kernel benchmarks](#offline-kernel-benchmarks) measure Schematic, Layout and Assembly computations in Node. The [interaction checks](#interaction-latency-measurements) measure editor behavior on a specified renderer and host.

Follow the [verification and opt-in requirements](../../AGENTS.md#verification-and-delivery) for native, graphical and performance checks.

## Agent discovery

Only with explicit permission for real provider measurements, run
`node --import tsx scripts/benchmarks/agent-discovery.mjs --run`. The
[probe](../../scripts/benchmarks/agent-discovery.mjs) starts the authenticated
local service with a fresh temporary profile and automatic CLI discovery. It
times detection and then queries available catalogs one at a time. Installed
CLIs may use the network and their own sign-in state. The probe sends no
prompt or project content and prints only status, versions, timings and
aggregate catalog information. It does not verify authentication or chat.

Append a single Agent ID to measure one selected catalog as soon as its
probe completes. `detectedMs` measures availability of that row,
`scanMs` measures the entire scan, and `catalogMs` measures one model
request. On a successful targeted run, `readyMs` measures from the start
of detection through the catalog response. These times exclude renderer
startup and workspace recovery. Compare repeated runs of the same kind
on the same idle host, alternating builds. Report CLI prerelease versions
alongside the timings. The catalog count includes all distinct service IDs
before the [chat picker exclusions](../agent/composer.md#provider-catalogs-and-defaults).

## Offline kernel benchmarks

With [approval](../../AGENTS.md#verification-and-delivery), run the commands below
separately from the repository root using the [source toolchain](../DEVELOPMENT.md#run-from-source).
Each command tests and builds the locked [kernel](../architecture/repository.md#rust-and-webassembly)
offline and checks that the module has no imports. The [benchmark runner](../../scripts/benchmarks/support/kernel.mjs)
loads the same [operations](../../scripts/benchmarks/support/kernel-operations.mjs)
in two independent module graphs. Only one graph installs WebAssembly. Both
remain available throughout a run, so paired measurements alternate which
path runs first. The four track-contact variants rotate in the same way.

When measuring Home projects, all three commands use the same
[example reader](../../scripts/read-example-project.ts). It checks each native file
against the [catalog pins](../examples/MAINTENANCE.md#thumbnail-and-project-data)
and leaves unlisted files out.

Each median covers 12 timed samples after three warm-ups. The checks compare
results outside the timed interval. File loading, compilation, worker startup,
input events and GPU drawing are outside these CPU measurements.

### Schematic

`node --import tsx scripts/benchmarks/schematic.mjs` measures complete project
connectivity, physical grouping per sheet and a project-wide [ERC](../rules/README.md#schematic-erc).
It uses all Home projects and a single sheet with 10,000 mixed-length wires and
30,000 anchors. It compares ordered points, roots, pins, names, anchor maps,
wire groups and entire rule reports, including issue order, completion and
truncation. Each accelerated sample must complete Rust contact calls. The
TypeScript sample must make none. The script also checks that the copied
sheets stay unchanged. The issue count includes only retained findings.
Incomplete checks cannot establish a clean result.

### Layout

`node --import tsx scripts/benchmarks/layout.mjs` compares
track and endpoint contact decisions and work counts with
`trackTouchesPolygon` on native example pad contours. The benchmark checks
malformed input, work exhaustion and a separate sweep of 512 rotations near
tangency on outer edges and holes. It measures the scalar TypeScript test,
the drag path with precomputed anchor bounds, and WebAssembly batches with
and without input packing. WebAssembly computes bounds once per group in
both timings and includes the memory copies. A distant miss still charges
the two outer-ring scans and all edges. These batch timings exclude event
delivery, routing and painting.

The same command reports **airwires** for synthetic networks with 256 or
1,500 single-pad islands, 16 islands of 80 pads and 128 islands of eight
pads. Both measurements include input packing and edge creation. Every run
must preserve the ordered edges and exact comparison count. A separate check
verifies that the compiled path charges the full work in one call.

The **savedCopper** measurements decode each Home board's saved zones with
the TypeScript Clipper adapter and with the
[Layout kernel](../layout/zones.md#clipping-and-ring-reconstruction).
Both paths skip ordered rows. On an inverted row the first uses Clipper's
crossing search and the second uses Rust within its scratch limits.
Both medians include integer conversion, clipping and polygon materialization. The
benchmark compares ordered zones, outer contours and holes on every run
and checks that inputs remain unchanged. The `indexed` field identifies boards
where Rust prepared at least one ring index. The sweep must exercise the index
on at least one board. No refill, display or DRC work contributes to these timings.

Add `--fill` to the same command to compare complete serial **copperFill**
calculations with the native clearance rules of each Home project.
Both paths use the same unowned board copy. The benchmark checks ordered
board results outside each timing and compares native PCB text across
implementations. Boards with [teardrops](../layout/zones.md#teardrops)
retain their saved teardrop contours during refill. Before timing, the
benchmark checks for excluded copper geometry. For excluded boards,
both paths must refuse the fill for the same reason and leave the input intact.
The report lists the refusal without a timing. A calculation failure on an
eligible board stops the sweep. The `filtered` field identifies boards where
a timed or warm-up run used the Rust copper filter. At least one board must
exercise it. The script retains only the summary when moving to the next project.

With `node --expose-gc --import tsx scripts/benchmarks/layout.mjs --fill`,
each successful refill also reports `heapUsedBytes` for both paths. After
timing, each path processes eight fresh, internally owned board copies in one
synchronous batch. The benchmark checks the input and result of every fill,
drops that request and samples the JavaScript heap after explicit collection.
Compare growth from the first to the last sample within each series. The
process also holds both module graphs and the reference result. These samples
exclude WebAssembly linear memory and do not measure peak application memory.

### Assembly

`node --import tsx scripts/benchmarks/assembly.mjs` reads the twelve largest
[prepared STEP previews](../components/models.md#assembly-lifetime-and-caches) by decoded
byte count. Each module graph creates its own [scene](../../scripts/benchmarks/support/assembly-scene.mjs)
from those mesh arrays so that Three.js objects belong to the classes used by
that graph. It places each model twice, with one mirrored instance. The Render
scene partitions materials before timing. The script checks the initial poses,
positions and indices, then compares the acceleration tree alone and the
complete triangle, vertex and tree buffers byte for byte.
It also creates a fresh exploded view on each pass and checks displaced poses
and restoration. Each accelerated sample must complete the corresponding
Rust operation. The TypeScript path must make no such calls.

Add `--boards` to time CPU preparation of each Home board with the default
surface budget. Each run gets a fresh copy. The script checks the original
inputs, frame, warnings, labels, mesh attributes, indices, draw groups and
checkpoint count. Expected mesh buffers are local to one board. The
`triangulations` field counts completed Rust triangulations per board preparation.
Every accelerated pass for the same board must have the same count. At least one
board must use the shared triangulator. TypeScript passes must record zero.
The instrumentation leaves individual point probes untouched. These checks
use local data and leave native projects unchanged.

## Interaction latency measurements

### Project opening and first visits

With [desktop permission](../../AGENTS.md#verification-and-delivery) and a
current production build, run
`node scripts/benchmarks/project-open.mjs emc-flyback 5 0`. The arguments
select `emc-flyback` or `boost-pfc`, one to nine independent Electron launches
and a pause in milliseconds after Schematic is usable. Compare zero with
4000 to distinguish an immediate switch from one after local preparation.
An optional fourth argument chooses the first destination (`Assembly` by
default, `Layout` or `Source`). Run each as the first switch to measure
it without the preparation time spent visiting other editors.
Each run uses a private native project copy and a sibling profile. The check
compares design bytes after closing and records a JSON report in
`test-results/benchmarks/project-open/`.

The renderer measures trusted clicks through two animation frames after the
requested surface is present, active and free of its loading screen. Assembly
requires the WebGPU canvas and records detailed model completion separately.
The report includes the first and second visits in the same order, actual
Assembly click time and elapsed time from Open through editor and model
readiness. Compare medians on the same host. These observations exclude time
spent choosing a path and cannot establish physical display latency.

### Editor interactions

Desktop measurements require [explicit authorization](../../AGENTS.md#verification-and-delivery)
and isolated profiles. [benchmarks/editor-experience.mjs](../../scripts/benchmarks/editor-experience.mjs)
owns the executable input plans, clock pairing, budgets and report fields. Measured
inputs wait for acknowledgement one at a time, with a 200 ms overload threshold,
750 ms acknowledgement timeout and owned-process shutdown on failure. Latency
samples wait 250 ms after each acknowledgement, outside the measured interval.
The report records the drawing backend and submitted instance counts after
the timing window. Frame intervals measure animation callbacks. Actual
display scanout is outside the measurement.

### Desktop input and acceptance

The optional `node scripts/e2e/drawing.mjs --window-input` check
delivers eight paced wheel events and a closed middle-button pan to each
editor through the focused isolated Electron window. It verifies camera
changes by the second frame, the requested scale and the return to origin.
It also sends the R1 selection, motion, track and Properties acceptance keys
through that window, recording trusted event latency and the full round trip
to Node. Both D and held-button track drags verify each snapped coordinate by
the second frame, then compare the complete committed track positions and undo.
The check also exercises cancellation during Properties acceptance, including
IME protection and draft retention.
The commit measurements keep pending pose and native publication separate.
Calibrated CDP acceptance measurements remain separate.
For comparisons using one build, set `OPENPE_EXPERIENCE_DRAWING=svg` to
withhold WebGPU in the isolated window. The default `auto` leaves WebGPU
available. Confirm the reported active backend for each sample.

Use the built renderer and EMC Flyback for full Layout acceptance.

```powershell
$env:OPENPE_EXPERIENCE_OPERATIONS = 'layout-navigation,track-paced'
$env:OPENPE_EXPERIENCE_TARGET_MS = '50'
node scripts/benchmarks/editor-experience.mjs layout-50ms
```

The target defaults to 100 ms and accepts positive finite values. Acceptance
requires the complete navigation and paced-track plans, cold pickups, both pinned
track cases, exact preview/commit geometry, native-file equality and undo. Each
paired event and calibrated API-invocation upper bound through the second animation
frame must be strictly below the target. Missing or unpaired evidence cannot pass
`layoutInteractionTarget.goalWithinTarget`; D/Enter keydown and keyup use separate
API clocks.

### Navigation and frame timing

`OPENPE_EXPERIENCE_OPERATIONS=layout-navigation-latency` compares eight captured-pan
moves with eight wheel zooms at the same pacing. Fit, positioning and capture
pickup/release stay outside the samples. Ordered original inputs and expected
camera poses must match. The report retains raw events and calibrated API timings,
separating input queue, observed-event-to-camera-DOM and second-animation-frame
intervals. Each expected pose must appear by the first RAF checkpoint registered
at window bubble after the application handles that same event. Ordinary wheel
idle rebasing and captured-pan lifetimes remain active.

`OPENPE_EXPERIENCE_OPERATIONS=layout-zoom-frames` instead sends 24 wheel inputs
(12 in, 12 out) with 16 ms idle after each acknowledgement. `zoomFrameCadence`
retains bounded RAF timestamps and complete intervals between the first and last
delivered wheel events, excluding setup and the idle tail. It reports average
callback frequency, P95/maximum frame interval and counts above 33.3/50 ms.
Camera restoration, unchanged dirty state and native-file equality are checked.

### Continuous zoom and pan

With authorization and a prepared desktop build, run
`node scripts/e2e/layout-zoom.mjs` to check continuous zoom on EMC
Flyback. An isolated, focused Electron window receives 12 steps in and 12 out
at the board centre and again after approaching the densest visible pad area.
Each location uses four bursts with minimum waits of 16, 1, 1 and 16 ms after
acknowledgement. Use `--reversals` for five direction changes per burst with
minimum waits of 1, 54, 108, 155, 80, 140, 210 and 240 ms. This exercises
input arriving around a native rebase independently of the continuous test.
Use `--long-zoom` for 22 steps in and 22 out from Fit at each anchor, crossing
the four-viewport limit in a single burst.

For a matched comparison, run `--compare-emc` and `--compare-lm2596` separately.
Both start from Fit at each anchor, with four ramps (1, 16, 16, 1 ms) and
four reversal bursts (1, 80, 155, 210 ms). Add `--pan` to a comparison
to measure closed middle-button drags instead. At the board centre, the
densest pad and that same pad after 12 inward steps, each of four drags
traces 24 points with horizontal and vertical amplitudes of 92 and 52 CSS
pixels. Each move must retain pointer capture and an active pan. Blur, cancellation
or capture loss before the final point invalidates the drag, even if the window
regains focus between inputs. The test verifies each observed pose and allows
a pan entirely inside the reserve to finish without new submissions.

Use `--presentation` after a comparison board to measure Chromium presentation
feedback separately. At each anchor the test drives 12 steps in and out,
then 16 steps in and out across the native camera change. Each distance
uses minimum waits of 1 and 16 ms. It pairs each original wheel timestamp
with its trusted receipt and the animation frame containing the observed
camera change. The frame's string ID must identify one presentation with a
nonzero sequence. A missing match, lost trace events or a timestamp mismatch
of 0.25 ms or more fails the diagnostic. The report keeps the paired
timestamps and separate elapsed times. Tracing adds work. These results
stay separate from the callback budget and do not measure display scanout.

To check a live development renderer, set `OPENPE_DEV_URL=http://127.0.0.1:3000` with the development
server running. It still uses a separate desktop profile. This mode checks
the page origin and reload markers and excludes fixed renderer snapshots.
Append `--maximized` to any mode to measure the full work area. Each run
checks the desktop window bounds and maximization state before and after
the gestures. Run comparisons with the same window and display scale.
The report records actual intervals, trusted wheel or pointer events,
both viewport size readings, camera updates, native viewBox writes,
animation callbacks, WebGPU submissions, front pad draws and
backing-store sizes and resizes. On interruption the report includes the
available send and receipt timestamps for the interrupted burst. It checks
all wheel increments or pointer positions, camera restoration, clean state
and native files. The 50 ms count requires both the original event
and calibrated invocation upper bound to reach the second callback below the
target. Callback timing does not measure display scanout.

### Footprint drag and placement

For offline connected drag geometry, run
`node --import tsx scripts/benchmarks/footprint-drag.mjs` with
`--geometry-ts` (default) or `--geometry-rust`. The latter loads the local
WebAssembly build. Both exercise EMC Flyback R2 and LMR12010 J3. After two
warmups, nine fresh gestures measure the first preview, 20 subsequent
previews per gesture and a constrained boundary. The report gives medians
and the maximum subsequent preview time. These measurements exclude painted
frames and desktop input.

With desktop authorization and a prepared build, run
`node scripts/benchmarks/footprint-drag-frames.mjs` to exercise D and M through
focused window inputs on the same two boards. Use `--move-first` to check the
first Move after selection before any connected drags. The script records keyboard and
pointer events, second animation callbacks, calibrated round trips, React
commits, pending feedback and dirty publication independently. It checks the
displayed and committed positions in board millimetres. Each SVG matrix
must also project its own translations correctly under the same camera.
It verifies fixed tracks on Move and compares the original native files
after Undo. Callback and commit times
do not establish physical display latency.

For a paired desktop comparison, run the footprint script with
`--geometry-ts` and `--geometry-rust` separately against the same production
snapshot. The control withholds only the compiler worker. Both runs use a
maximized isolated EMC Flyback window. The benchmark joins trusted key and
pointer timestamps and changed footprint poses to Chromium presentation
feedback. It separates keyboard pickup and subsequent motion, reports GPU
plane submissions for each and identifies unmatched inputs. These times
exclude physical screen scanout. It also checks the renderer kernel,
worker module handoff, packed contour hashes, the parsed native PCB, and all
original files after Undo. Worker reply time and click-to-dirty time are
separate. Observer setup is included in the latter. The
[production worker check](checks.md#performance-and-size-checks)
counts calls into the installed module and compares airwire results for
saved display, DRC and tag inspection with TypeScript on the same board.

### Interpreting timing results

DOM markers, second RAF and callback cadence are separate renderer measurements,
not physical-device latency or GPU/display presentation. The bundled Chromium's
[CDP input route](https://github.com/chromium/chromium/blob/156.0.8078.48/content/browser/devtools/protocol/input_handler.cc)
waits for compositor synchronization before forwarding each wheel event; pointer
moves skip that barrier. Synthetic queue differences cannot establish physical
mouse latency. Neither optional sample replaces the complete acceptance plan,
and acknowledgement pacing does not measure a fixed-rate continuous input stream.

| Mode | Setting | Evidence and limits |
| --- | --- | --- |
| Current built renderer | Default | Copies and hashes `out` into a private profile; unchanged source/copy manifests and original Electron main identity are required. Host resources remain current. |
| Retained renderer A/B | `OPENPE_EXPERIENCE_RENDERER_SNAPSHOT` | Accepts only unlinked workspace `test-results/editor-experience-*/renderer/1` or `/2` snapshots with a matching prior artifact record and manifest. Reports retain source/record hashes. |
| Development renderer | `OPENPE_DEV_URL` | Uses an already-running `npm run dev:web` server; cannot accompany a retained snapshot and makes no fixed-build claim. |
| Node diagnostics | `OPENPE_PROFILE_NODE=1` | Bounded CPU/thread/event-loop observations of the benchmark process; excludes Electron CPU and changes no acceptance clock or threshold. Compare diagnostic runs separately. |
| Input trace | `OPENPE_PROFILE_TRACE=input` with Node diagnostics | Probes a fixed category allowlist once and records explicit renderer/trace clock anchors. Missing critical categories, anchors or threads yield `inconclusive`; trace coverage cannot establish a latency pass. |
| Native wheel diagnostic | `OPENPE_EXPERIENCE_OPERATIONS=layout-native-wheel` | Injects one guarded Windows pointer move and four alternating wheel ticks through an owned worker. Requires verified process/window/profile identity, foreground focus, unchanged viewport/DPI and released buttons/modifiers before every input. Interference aborts; no activation or cursor restoration is attempted. |

Formal accessibility runs additionally set `OPENPE_EXPERIENCE_NATIVE_AX=1`;
otherwise the natural accessibility environment remains unchanged. Native wheel
QPC timestamps and exact ordered DOM wheel events use the same second-RAF endpoint,
but remain separate from CDP acceptance and goal status. Profiles retain bounded
partial evidence on failure. Diagnostics preserve the existing failure/overload
guards and input budgets. Unset diagnostic/snapshot variables before an ordinary run.

### Browser-free checks

These checks verify the measurement mechanisms without launching Electron.

| Browser-free check | Responsibility |
| --- | --- |
| `node scripts/benchmarks/support/clock.mjs --test` | Clock calibration, paired event/API intervals and acceptance completeness. |
| `node scripts/benchmarks/support/artifact.mjs --test` | Bounded renderer copying, manifests, retry and native-module identity. |
| `node scripts/benchmarks/support/node-diagnostics.mjs --test` | Bounded process diagnostics, lifecycle and unavailable counters. |
| `node scripts/benchmarks/support/trace.mjs --test` | Trace modes, category selection, clock anchors and metadata. |
| `node scripts/benchmarks/support/native-input.mjs --test` | Native-input parser and compiled C# guards; no Win32 observation or input calls. |
