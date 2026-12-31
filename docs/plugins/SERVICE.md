# Analysis service and results

[Documentation](../README.md) · [Plugins](README.md) · [API reference](../API.md)

Use the [HTTP route table](../api/http.md#simulation-and-board-analysis) for endpoints and [plugin API](API.md) for the capabilities exposed to GUI and Agent clients.

[Analysis plugins](#analysis-plugins) · [A transient run](#a-transient-run) · [Simulation requests and SSE](#simulation-requests-and-sse) · [SPICE model downloads and inspection](#spice-model-downloads-and-inspection) · [Publishing results](#publishing-desktop-results) · [SPICE saved results](#spice-saved-results) · [Thermal inputs and result lookup](#thermal-inputs-and-result-lookup)

## Analysis plugins

Workbench selects one Schematic analysis dock at a time. SPICE and Pulsim
keep separate lazy sessions. Both use the viewer in `components/analysis/SimulationWaveforms.tsx`
and pure waveform helpers in `lib/`. The owner supplies its manifest and
presentation command. Each plugin can be disabled or unloaded independently.

Layout Thermal settings and fields stay in the feature session. Workbench selects the active right analysis panel for Layout and supplies drawing and readout slots for Layout Thermal. Layout displays the selected-surface raster and real-node probes in its existing camera without storing fields as PCB data or introducing another execution path.

### Layout Parasitics

Layout Parasitics registers per-project net extraction, two-terminal
measurement and schematic import in
`plugins/layout-parasitics/renderer/capabilities.ts` behind plugin, revision,
Source and close gates. It reads accepted PCB geometry and linked component
references from `ProjectCore`. The pure plugin domain constructs the copper graph
from a bounded planar copper mesh for every layer. Net queries share decoded
saved contours with DRC only for the same internally owned immutable inputs.
`cut-sheet.ts` clips exposed
copper to pad and via boundaries and refines local contacts. The graph retains
routed forks and plated via barrels. Automatic and explicit pitches feed the same
mesh. The pure PEEC kernel uses FFT convolution for translated lattice pairs
and direct integrals for other pairs. It projects the inductance matrix onto port currents
for coupled Net SPICE and solves the full island for Terminal measurements
between two pad or via anchors. Both queries use the pure plugin domain to
prepare SPICE subcircuit text for the completed analysis. Workbench drives the
dock's Net and Terminal picking modes through shared canvas hit testing. The
Tag tab and the retained canvas share a temporary tag selection and worker
result. The dock submits connected pad pairs to the existing measurement
capability in sequence and cancels superseded batches. Query
results stay in the panel or scoped Agent response. A shared domain reduction
retains physical trace junctions and supplies the Net connection rows, Branches
count and native import.
The plugin prepares the
R/L block and its adjacent placement on the project schematic. Workbench passes
the prepared project into one ProjectCore transaction. Browser development uses the renderer capabilities and bundled catalog.
[Layout Parasitics](layout-parasitics.md#copper-rl-networks) owns the model and its limits.

### Power Integrity

Power Integrity registers read-only DC and SPICE input queries on the same
per-project host.
The renderer adapter validates the current PCB and sends only the board and
typed solve input to an owned Worker. The Worker uses the pure copper graph builder's DC field entry point
without depending on Layout Parasitics being enabled. This preserves
per-trace sampling and loss attribution in the DC overlay. The adapter
checks the originating revision, PCB identity and gates before returning the
result. The SPICE input host adapter uses the SPICE plugin's completed-run
lookup and verifies the saved waveform under the current project grant. Only
catalog labels, opaque identifiers and the requested averages reach the
renderer. Workbench owns the dock session and requests the optional field data
from the DC Worker. Layout colors the returned clipped copper mesh and analytic
trace segments with the current visibility filters.
[Power Integrity](power-integrity.md)
defines the model and [API](ANALYSIS-API.md#power-integrity-capabilities) defines the queries.

### EMC Analysis

EMC Analysis owns accepted-board measurements, intent-driven check geometry and
strict report/manual-review contracts under
`plugins/emc-analysis/domain/`, exposed through its scoped renderer capabilities.
Workbench owns the Layout dock and supplies the active-project gate. A bounded Layout presentation
port selects and centers exact current tracks, vias, footprints and transformed
pads through canonical visibility and selection eligibility. Session decisions
and justified exceptions remain separate from automatic findings and Core data.
The shared GUI/Agent export command serializes current evidence and explicit
manual decisions to a fixed-name renderer download outside project storage.
[EMC Analysis](emc-analysis.md) defines measurements, review contracts and incomplete coverage.

## A transient run

The SPICE handler validates source/settings, builds its supported execution model, resolves verified portable models through grants and uses the pinned solver. The host retries an explicit convergence failure once with a higher transient iteration ceiling, preserving circuit/timing/precision. The ordered plan participates in result identity and artifacts retain the successful deck. SSE delivers bounded native-sample previews and clears failed-attempt samples before retry. Explicit Stop retains validated partial results; failure/automatic cancellation discards previews. Only finite completed results persist and may add verified model references through Core. The [SPICE result store](spice-simulation.md#execution-streaming-and-completed-results) owns compact and full records, including explicit compaction of verified successes. Lookup stays read-only.

The [Pulsim](power-simulation.md) host recompiles the schematic network and ordered
control blocks from typed settings. A verified native PWL solver runs with
its own single-run lock. The sampled control graph implements the
[MCU adapter boundary](power-simulation.md#mcu-adapter-boundary) inside that private
process. The renderer and Agent supply no executable input. Only complete,
validated transients can replace a saved result.

Desktop runs require a saved destination. Restoration checks current inputs and solver identity without solving or downloading. Run can reuse a matching [SPICE result](#spice-saved-results). Layout Thermal performs a new solve on explicit Run. See [thermal lookup](#thermal-inputs-and-result-lookup) for restoration.

The optional heat-input path reads matching completed primary-sheet SPICE samples through a read-only host port and integrates compiler-declared dissipative terminal power over the final 20%. Layout Thermal records verified electrical configuration/interval/sample identity; it does not derive heat from reduced curves. Both plugin gates apply to coupling; Manual remains independent.

## Simulation requests and SSE

HTTP simulation `source` is a validated private project snapshot string. It is not a renderer-supplied SPICE deck, executable, filename or filesystem path. `fileId` is an opaque desktop grant; desktop runs require a saved native destination.

```ts
type TransientConfig = {
  inputId: string;
  pwmId: string;
  outputId: string;
  switchId: string;
  currentId: string;
  voltage: number;
  frequency: number;
  duty: number;
  stop: number;
  step: number; // Seconds, finite and positive.
};
type ModelReference = { id: string; sha256: string; file: string };
type SimulationResult = {
  version: string;
  time: number[];
  traces: {
    label: string;
    unit: 'V' | 'A';
    vector: string;
    targets?: ProbeTarget[];
    dissipation?: {
      positivePin: string;
      negativePin: string;
      positiveNode: string;
      negativeNode: string;
      method: 'resistor' | 'diode' | 'switch' | 'mosfet';
    }; // Compiler-owned dissipative path; never accepted as a request override.
    values: number[];
  }[];
  log: string;
  dissipation?: {
    startS: number;
    endS: number;
    sampleCount: number;
    powers: { vector: string; powerW: number }[];
  };
};
```

The optional completed-result `dissipation` summary integrates signed V·I over every full-resolution solver output row before display reduction, over the final 20% of the requested duration. Its exact interval, original row count and ordered current vectors must match the current deck. Layout Thermal import requires this verified summary and rejects negative dissipative averages; live, partial and display-only results without this summary cannot supply heat. Heat-summary version and vector/node metadata participate in completed-run cache identity. See [SPICE](spice-simulation.md#full-resolution-dissipative-power) for excluded losses and the distinct approximate EMC Flyback model.

With `Accept: text/event-stream`, transient events are:

| `type` | Payload |
| --- | --- |
| `started` | No additional fields. |
| `retry` | No additional fields. Discard the failed attempt preview; the next sample offset restarts at zero. |
| `samples` | `{offset:number,time:number[],values:number[][]}`; values are trace-major and offsets are contiguous. |
| `result` | `{result: SimulationResult & {simulationModels?: ModelReference[]}}`; references follow the allowlisted model contract. |
| `error` | `{message:string,code?:string}`. |

Native output is read every 200 ms. Display reduction retains actual trace extrema/endpoints within 200,000 samples and 1.1 million values. Frames are bounded to 64 MiB and backpressure waits for drain up to five seconds. These are transport/display limits, not solver runtime deadlines. No HTTP cancel route exists: disconnect aborts the request. Explicit user Stop uses the Uniform API's `simulation.cancel`, whose adapter retains the validated partial display state.

## SPICE model downloads and inspection

[Model service](../../plugins/spice-simulation/host/model-service.mjs) owns the [authenticated routes](../api/http.md#simulation-and-board-analysis) and the [native library actions](../api/electron.md#simulation-model-selection). All require enabled SPICE and a live desktop grant. Each project runs one search, download, website action or import at a time. Read-only list requests may overlap. The host checks the original grant and destination before and after each operation and before publishing the local index. Disconnect cancels the HTTP operation. Grant release, main-frame replacement, Direct Mode entry, plugin disable or uninstall and shutdown cancel affected work and invalidate searches.

[Manufacturer adapters](../../plugins/spice-simulation/host/vendor-models.mjs) resolve [supported catalogs](spice-simulation.md#download-spice-models) on fixed HTTPS origins without credentials. A search returns metadata only. Product-page reads have a 15-second deadline and a 4 MiB limit, reduced to 2 MiB for TI. Only Toshiba’s part lookup accepts a single validated same-origin product redirect. Series catalogs and selected published file names resolve locally. The service retains the latest search for each of up to 12 grants for ten minutes. An archive key must match its source, project and destination. Known encrypted packages fail before transfer. A package that yields only encrypted or unusable entries and contains encryption is disabled for subsequent searches using a bounded record of 64 affected identities.

Electron uses a [manual redirect adapter](../../plugins/spice-simulation/electron/model-fetch.cjs) for Toshiba lookup and TI archives. It stops before following a redirect and returns the location for validation by the corresponding manufacturer adapter. The reviewed TI store verifies pinned archives. Coilcraft series downloads have a 60-second deadline. If the first attempt receives no headers for ten seconds or no new bytes for twelve seconds, the [catalog transport](../../server/library/online-fetch.mjs) discards partial data and uses its single retry within that deadline. It never retries a denial or cancellation. Other selected downloads have a 30-second deadline. TI archive redirects stay on TI. Other downloads reject redirects. The [package reader](../../plugins/spice-simulation/host/model-import.mjs) accepts standalone text or ZIPs up to 8 MiB with at most 1,024 entries, 8 MiB of examined data, 2 MiB per library and 16 accepted libraries. It checks sizes and CRCs in memory, never extracts paths and skips encrypted, binary, dependent or control-bearing libraries. It recognizes TI’s trailing ZIP marker and tolerates stale optional TI `.ENDS` labels only in balanced TI imports. Managed TI libraries allow 256 declarations and other managed libraries allow 1,024 to accommodate series files. The exact [reviewed Coilcraft PSpice library](spice-simulation.md#reviewed-manufacturer-models) allows 5 MiB and 8,192 declarations after SHA-256 verification. A matching filename alone cannot enlarge the accepted library. The declaration limits also bound total model choices per package.

The [local library](../../plugins/spice-simulation/host/model-library.mjs) preserves accepted file bytes and notices under `<source>-model-imports/<SHA-256>.lib` in OpenPE data. The atomically published `spice-model-library.json` contains the most recent 512 distinct canonical references in a 128 KiB envelope. Dropping an index entry leaves its bytes intact. Malformed indexes, links and mismatched hashes fail without repair or replacement. Selection re-inspects the file. The index grants no file or execution authority. No model body, remote URL or private cache path is returned. An exact reviewed manufacturer file keeps its canonical name and source, including when added with **Import**. Only the [Save writer](spice-simulation.md#project-files-and-model-identity) adds bound files to a project.

## Publishing desktop results

[SPICE](../../server/project/spice-files.mjs), [Pulsim](../../server/project/power-files.mjs) and [Layout Thermal](../../server/project/thermal-files.mjs) share the same publication code in `server/project/flat-analysis-files.mjs`. Each plugin keeps one current successful record per native project stem in its [project data directory](MAINTENANCE.md#project-data-directories). A lookup reads completed records only. The [loading indicator](CONTROLS.md#saved-result-feedback) follows that request.

| Record | Manifest and artifacts |
| --- | --- |
| [SPICE](spice-simulation.md#desktop-storage) | `openpe-spice-compact-v1` or `openpe-spice-v2`. The `files` array maps logical names to `schematic-spice/<stem>.*` artifacts through `{name,file}` entries. |
| [Pulsim](power-simulation.md#results) | One checksummed `openpe-pulsim-v1` manifest contains the result. |
| [Layout Thermal](layout-thermal.md#completed-desktop-records) | `openpe-thermal-v2`. Each artifact entry also carries `size` and `sha256`. |

For SPICE and Layout Thermal, `project` identifies the native basename. Files use the project stem followed by the logical artifact’s basename. Execution keys use logical input identities. The host uses private `*-backups` folders while publishing.

1. Serialize reads and publications per result directory, including across store instances. Verify the previous manifest and file identities. Protect unrelated project prefixes, unknown sidecars, linked or damaged files and unexpected filename conflicts.
2. Stage new files in `.pending-<uuid>-backups` and keep replaced files in `.previous-<uuid>-backups` inside the plugin directory. Replace each file atomically and publish the manifest last. For `EPERM`, `EBUSY` and `EACCES`, [renameWithRetry](../../server/atomic-write.mjs) allows up to five attempts with 100 ms delays, rechecking cancellation, grants and protected targets.
3. Roll back written siblings on cancellation or failure. If outside changes block restoration, preserve remaining backups and report the failure. Atomic replacement applies per file. A crash can interrupt a multi-file publication.

## SPICE saved results

The [`/api/simulation/result` route](../api/http.md#simulation-and-board-analysis) accepts current private project Source and an opaque file ID, with an optional complete `TransientConfig`. Omitted config reads the latest record's validated settings, recompiles the current source and verifies the current bundled solver, offline model bytes and full execution/cache identity before returning `{result,config,keepFullWaveforms}`. An absent record or nonmatching identity returns `{result:null}` without a config; an absent record does not require solver detection. Explicit config uses the same exact matching path as Run and never adopts different saved settings. Without a granted saved destination, lookup has no desktop record.

Power profile validation compares current symbol flags using the same compact
project representation as Source. A single exact `on_board yes`, `in_bom yes`
or `dnp no` record has the same meaning as its omitted default on every sheet.
Duplicate or nondefault records remain part of the checked input.

Completed manifests require the complete run configuration separately from native design data. Missing or invalid settings fail validation. Lookup never executes the stored deck, downloads models, writes or migrates saved records, or edits a document. Cancellation returns 409 with `Simulation result lookup cancelled.` while the response remains open; a disconnected response receives no further body. UI settings edits, explicit Run, Source/project/visibility changes and plugin removal cancel or supersede pending restores.

SPICE manifests require complete transient settings, `identityVersion: 2` and the actual executable's `solverSha256`; installation paths and timestamps are excluded from that identity. Ordered vectors/units remain execution inputs, while returned labels and probe targets are rebound to the current compiled circuit. Both explicit Run and automatic lookup require the current complete identity. Other identity versions, installation-path identities and settings reconstructed from execution decks are unsupported.

`simulation.configure` changes waveform storage for the next Run on a saved project. The panel sends `keepFullWaveforms:false` by default and restores the saved choice. A transient request that omits this field retains full output. The result route rejects storage options and only reports the verified mode on a hit. Power Integrity returns 422 for a compact record and requests a full Run. Layout Thermal can use the completed native-grid heat summary in either mode.

## Thermal inputs and result lookup

Layout Thermal requests accept private validated project Source, settings and an opaque file ID, never meshes, scripts, paths, executables or URLs. Layout Thermal lookup revalidates saved configuration against the current PCB and compares the complete prepared model. SPICE-derived configurations also require matching verified electrical samples and watts through the shared read-only SPICE completed-result port. Only compiler-declared dissipative paths are averaged; reactive energy, sources and unmodelled losses are excluded.

An optional caller configuration must also match. A match returns `{result,config}`. An absent or mismatched record returns `{result:null}`. Lookup never solves, downloads or edits design data. Electron resolves the opaque file ID and rechecks it before publication/removal. Completed artifacts are direct `layout-thermal/<stem>.*` files; no records enter native Source, undo or recovery. Thermal lookup cancellation returns 409 with `Thermal result lookup cancelled.` while the response remains open. The thermal plugin gate applies before lookup, compilation or resource verification.

SPICE is independently gated; disabling it cancels coupled thermal work while manual thermal runs remain independent.
