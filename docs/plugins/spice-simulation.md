# SPICE

[All plugins](README.md#catalog) · [Manifest](../../plugins/spice-simulation/manifest.json) · [API](SIMULATION-API.md#spice-capabilities) · [Capabilities](#capabilities) · [Verification](#verification)

SPICE (`spice-simulation@openpe`) runs supported transient circuits with bundled ngspice 47. Inspect voltage and current waveforms, compare cursor readings and use supported component losses in [Layout Thermal](layout-thermal.md#spice-heat-inputs). For sampled controls and explicit PWM blocks see [Pulsim](power-simulation.md).

[Quick start](#quick-start) · [Sources](#voltage-and-current-sources) · [Models](#choose-a-model) · [Runs](#execution-streaming-and-completed-results) · [Waveforms](#probes-and-waveforms) · [Losses](#full-resolution-dissipative-power) · [Examples](../examples/TESTBENCHES.md#power-hardware-transients) · [Troubleshooting](#if-a-run-fails)

## Quick start

1. Open a [featured project](../examples/README.md#examples) such as [USB-C Buck-Boost](../examples/usb-c-buck-boost.md). Desktop opens the original project files. Choose **Save as** to keep a separate experiment. Desktop **Run** requires a saved project.
2. Select **SPICE** in Schematic. Review **Project models**, **Duration** and **Max. time step**. Opening the panel can [restore a matching result](#restoring-and-reusing-a-result) without solving.
3. Click a wire or pin to probe voltage or a supported component body to probe current. For a featured project, click V1 for source current. Select **Keep full waveforms** before running if you need a [Power Integrity import](power-integrity.md#import-from-spice) or a full-grid audit.
4. Choose **Run**. Use **Add waveform** to compare signals and the cursors to inspect time and amplitude. Without a selected trace or a restored result, the waveform dock stays hidden until you probe.
5. Compare the output with the [experiment guide](../examples/TESTBENCHES.md#power-hardware-transients) or [controller profile](../examples/TESTBENCHES.md#home-profiles-and-verification-scope). A successful transient covers the supplied models and conditions. It cannot qualify a board, prove regulation over other loads or predict junction temperature.

For a new circuit, check [participation](#participation-and-the-schematic), [model support](#portable-models-and-bundled-solver), [execution](#execution-streaming-and-completed-results) and the [ideal high-side Buck path](#ideal-high-side-buck-path). The supported examples include eighteen [Home projects with benches](../examples/README.md#sheets-and-testbenches). Unsupported circuits, pin mappings, custom models and executable directives fail validation. The solver runs locally on Windows x64, macOS arm64 and Linux x64.

See the [API](SIMULATION-API.md#spice-capabilities) for schemas, [Plugins](README.md) for lifecycle, [Project files](../projects/electrical.md#simulation-fields) for native attributes and [Core](../CORE.md) for validation and review.

## Plugin lifecycle and design inputs

Enabled plugins remain available on hierarchical projects. SPICE compiles the full
accepted sheet tree with the [shared hierarchy connectivity](../layout/sync.md#project-integrity-and-schematic-synchronization).
Voltage and current targets retain their native object IDs. Existing model,
profile, timing and saved-destination requirements still apply.

For one internally owned immutable sheet, a successful physical contact search
can serve both support checks and deck generation. Each call starts with a
private copy of the contact groups before applying labels and model grounds.
Node names and probes belong to that call. Hierarchical contacts also require
the same ordered sheet identities, names, parents and block IDs. Page wrappers
are checked on every call. Mutable or changed sheets repeat the bounded search.
Open terminal lists come from the same immutable sheet and are copied before
sorting across sheets. All compiler paths still check the applicable model
bindings and circuit profile.

Run uses the complete accepted circuit and its explicit `exclude_from_sim`
settings. [Board inclusion](../schematic/README.md#real-and-virtual-sections) and
Footprint assignment do not determine SPICE participation or model support.
Viewing retains existing example source flags.

SPICE starts installed and enabled.
Disable/uninstall cancels owned work, removes resident controls/probes and gates
service routes, while retaining portable models, saved results and runtime files.
The service independently checks lifecycle before detection, model resolution,
lookup or execution; malformed settings fail closed. See [Plugins](README.md).

### Participation and the schematic

In Schematic, **Properties → Setup → Tags → #SPICE** controls participation. When SPICE is installed and enabled, tagged components show a **SPICE** tab for model selection and parameters. Removing membership or disabling the plugin hides the tab and retains native attributes. The **SPICE** toolbar action opens transient settings and waveform probes. The chooser only places components. New `Connector`/`Connector_*` symbols default to excluded; other placements honour upstream defaults, and existing instance flags are preserved. Canonical components store `simulation.excluded`; private editor models use `excludeFromSimulation`, and KiCad exports use the native `exclude_from_sim` attribute. The edit shares whole-project undo/save and leaves physical connectivity and existing PCB bytes unchanged, including copper and package aliases.

Excluded components contribute no stamps, models or probe targets. Their physical pins remain wire anchors without internally joining terminals. Curated profiles check simulation connectivity through their mapped model terminals. An unmapped physical pin, such as an unused LM2735 NC pin, does not form a simulated island. Only unwired no-connect markers on excluded terminals may be ignored; wired or participating no-connects fail. Floating wire-only nets are omitted from results. Excluding a required chip/source cannot substitute another model. Inclusion never grants model support. Internal source/probe-terminal fixtures opt those terminals in explicitly.

Home uses visible, grid-aligned sources and loads connected through named rails. These components appear in Virtual. The [example layout](../../lib/example-layout.ts) preserves connectivity and pinned source geometry.

### Primitive models and initial conditions

Without a library file, supported two-terminal passive symbols offer **ngspice R**, **ngspice C** and **ngspice L**. The two-pin `Connector_Generic:Conn_01x02` also offers **Unassigned**. Model selection leaves participation and physical pins intact. The component Value supplies the value for the chosen model, in its corresponding units. An incompatible value or a required stage probe that no longer has the expected device blocks Run. Fixed profile components retain their documented restrictions.

#### Voltage and current sources

Use the **SPICE** tab to choose a waveform for an intrinsic voltage source or the EMC Flyback IPULSE current source. Voltage levels use volts. Current levels use amperes. The [source definitions](../../lib/simulation/source-parameters.ts) specify each field and unit.

| Waveform | Required fields | Optional fields |
| --- | --- | --- |
| DC | Voltage or Current | None |
| PULSE | Initial and pulsed levels, delay, rise time, fall time, pulse width and period | None |
| SIN | Amplitude and frequency | Offset, delay, damping, phase and AC magnitude |

**Value** shows a read-only summary while these controls are available. Disabling SPICE restores the ordinary Value editor. Enter or leaving the field submits a valid edit. Escape restores accepted values. Invalid or stale drafts stay available for correction. IME composition cannot submit a draft. Source and Agent changes use the same validated solver input.

Changing waveforms keeps the electrical family. Review the [converted parameters](../../lib/simulation/source-conversion.ts) before running.

- A DC source converts to a pulse or sinusoid spanning zero and its DC level with an initial period of 1 ms.
- Switching between PULSE and SIN preserves the level range, delay and period or equivalent frequency. A new pulse uses 1 ns edges and a width of half the period.
- Switching to DC takes the sinusoid's offset or the pulse's second level.

The choice and converted `Sim.Params` form one undoable edit. OpenPE records `simulation.sourceType` as `OpenPE.SourceType` and preserves symbol identity, pins, geometry, connections, PCB and inactive external model metadata. Inspection preserves the existing Value or parameter template, pin mappings and omitted optional values. Invalid drafts and unsupported families block the change. Reference profiles retain input voltage limits. The nine featured projects use their native testbench sources.

#### Passive values and initial conditions

Edit a value-linked passive once in **Value**. The stored `simulation.valueFormat` contains one literal `${VALUE}` binding. The private model and native export reconstruct `Sim.Params`. Properties hides the duplicate row and retains the other parameters and pin mappings. Both source and component fields use the compiler's finite numeric grammar and limits, including engineering notation such as `50m`.

| Component | Field in Properties | Stored setting |
| --- | --- | --- |
| Two-terminal capacitor | Initial voltage (V) | `simulation.initialVoltage` |
| Two-terminal inductor | Initial current (A) | `simulation.initialCurrent` stored as `OpenPE.InitialCurrent` |

Both fields are available before a value has been set. Displaying an implicit value leaves the project unchanged. Clearing an explicit value removes it in one undoable edit. Series resistance (`simulation.seriesResistance`) and coupling (`simulation.coupling`) remain editable through Source and the Agent. All four settings use validated strings in the component's Simulation group.

Explicit capacitor voltages and inductor currents compile as device `IC` values, positive from the first compiled terminal toward the second. Explicit settings enable `uic` so ngspice applies those states; unset circuits retain their existing startup path. Resistor voltages are determined by the connected circuit rather than an independent stored state; coupled/multi-terminal models retain their documented model-specific rules. EMC Flyback accepts initial voltages on active modelled capacitors and an initial current on L2. Unsupported storage elements reject overrides. Profile-specific voltage limits still apply.

## Portable models and bundled solver

Original model bytes live in separate `.lib` files under `models/` beside the project. Pinned portable filenames use `models/<component>.lib`, with the component or variant name selected from pinned model metadata. Optional canonical `simulationModels` records retain pinned IDs and file SHA-256 hashes independently of that readable filename. Portable model records accept only the pinned component filename; identity/hash-named project files are rejected. Unknown IDs/hashes, arbitrary filenames/paths/URLs, duplicate references and embedded bytes in those records are rejected before state changes or writes. `lib/simulation/models.ts` and `lib/reference-models.ts` generate the service allowlists through `npm run build:format`.

### Choose a model

1. Open a participating component's **SPICE** tab in Schematic Properties. Choose a supported default in **Model**, or use the folder button on the **File** row to [choose a local file](../components/properties.md#choose-a-spice-model-file). The sparkle button beside **File** drafts a request for a `.lib` file containing the component model. Hover over a filename for the saved path.
2. For a file already added to the [local library](#download-spice-models), select a compatible declaration and choose **Apply**. For **Browse**, pick the file in the [native picker](../api/electron.md#simulation-model-selection) and then select its declaration in **Model**.
3. Review the pin mapping. OpenPE checks device family, polarity and symbol terminals. A `.SUBCKT` uses numeric mappings in header order. Intrinsic `.MODEL` pins retain their electrical roles. Confirm ambiguous mappings explicitly.
4. Check the component's parameters. Matching capacitor and inductor `.MODEL` definitions retain initial voltage and current controls. External subcircuits omit them. Device, Type and Pins stay in the native fields. Other model metadata remains read-only in Properties.

#### Binding and reopening a library

| Choice | Saved behavior |
| --- | --- |
| Intrinsic | Compiles a reviewed primitive using Device, Type and Pins. Keeps inactive external Library, Name, Device, Type and Pins fields. ICs without an intrinsic model cannot use this choice. |
| External | Requires a library and model name. An unsupported or incomplete binding blocks Run. Save, recovery and history retain the external reference. **Browse** prepares a project-relative copy for Save without following includes. |
| No explicit override | A nonblank `Sim.Library` selects an external model. Otherwise the native binding is intrinsic. |

Selecting a model stores `simulation.modelSource` (`basic` or `external`) in `OpenPE.ModelSource`. Cancelling the picker leaves the binding unchanged. A different file clears a stale name. Selecting the same file preserves reviewed identities, including the [LM2596 adjustable derivative](../examples/lm2596-to220-5-buck.md#adjustable-model-and-stress-checks) verified against the pinned 5 V declaration.

When a project reopens, active Properties uses the live grant to refresh project-relative declaration lists without adding an undo step. Saved names persist. Catalogs remain temporary. Absolute references require native selection. Inactive projects and disabled SPICE perform no inspection. If inspection fails, retry with the file button. If a saved name is missing, the dropdown reports it and omits the unavailable choice while retaining the accepted binding. Reselecting a name rechecks membership and compatibility.

For pinned TI and power libraries, the file SHA-256 selects reviewed public entries. For other files, the [declaration scanner](../api/electron.md#simulation-model-selection) hides referenced subcircuit and primitive dependencies within their scopes. Unreferenced vendor helpers may still appear. A listed declaration alone cannot establish compatibility. Run also checks the circuit, compiler support and approved model hashes.

### Download SPICE models

In a desktop project with SPICE enabled, choose **Download SPICE models** beside **Add component** on the Schematic toolbar. No component needs to be selected. A selected part can prefill the query from its MPN or displayed value. Opening the dialog sends nothing. Select a manufacturer and use **Search** or Enter. For Würth and Coilcraft, clear the query and choose **List** to see series libraries. **Refresh** repeats the current search or series listing. It keeps a selection when exactly one available package still matches.

Each result shows one package name. Select a package and choose **Download** to inspect and add its supported files to the local library. **Encrypted** entries are disabled. The first reviewed unencrypted TI package is preselected when available. Other packages require an explicit choice. Known TI controller packages reuse verified project or cached bytes when available.

**Website** opens the official product or model page in the system browser. **Review** opens a manufacturer-controlled download or license page. Complete any sign-in and license review there. **Import** lets you add a downloaded ZIP or standalone text library. Some sites publish links only in an interactive browser. An empty search or blocked request does not establish that the manufacturer has no model.

| Manufacturer | Search coverage |
| --- | --- |
| [Texas Instruments](https://www.ti.com/en-us/design-development/design-simulation-tools) | Exact TI product number and SPICE or PSpice ZIPs on its English product page. |
| [Analog Devices](https://www.analog.com/en/resources/design-tools-and-calculators/ltspice-simulator.html) | Product-page SPICE macromodels. Review the [manufacturer license](https://www.analog.com/en/license/spice-models.html?mediaPath=/media/en/simulation-models/spice-models/AD8605.cir&modelType=spice-models) in the browser. |
| [Infineon](https://www.infineon.com/design-resources/simulation-modeling/power-mosfet-simulation-models) | Public SPICE ZIP links on part pages and selected MOSFET catalog packages. The BSC040N08NS5 search uses the OptiMOS 5 generation in the 80 V archive. |
| [Würth Elektronik](https://www.we-online.com/en/components/products/WE-PD) | PSpice and LTspice archives for WE-PD, WE-PD2, WE-HCI, WE-MAPI, WE-LHMI, WE-XHMI, WE-TPC, WE-DD, WE-CMB, WE-CMBNC, WE-OLLT and WE-FB. WE-FLEX has an LTspice archive. A numeric prefix finds candidate series. Confirm the full order code in the local library. |
| [STMicroelectronics](https://www.st.com/en/diodes-and-rectifiers/stps30100st.html) | SPICE ZIP links from supported diode, protection and power transistor product pages. |
| [Vishay](https://www.vishay.com/en/how/design-support-tools/?category=74) | Part number or filename in the public SPICE design tools catalog. |
| [Toshiba](https://toshiba.semicon-storage.com/us/semiconductor/product/motor-driver-ics/pspice-model-download.html) | Exact part lookup and SPICE, PSpice or LTspice model links. Complete download approval in the browser. |
| [onsemi](https://www.onsemi.com/design/technical-documentation/simulation-spice-models) | Public model files and SPICE ZIPs in the part’s technical documentation. |
| [Coilcraft](https://www.coilcraft.com/en-us/models/spice/) | Download the PSpice inductor library. The LTspice package relies on shared templates and opens on the manufacturer site. |
| [Nexperia](https://www.nexperia.com/documentation-center?searchSubcategory=model) | Selected public [text models](https://assets.nexperia.com/documents/spice-model/1N4148.txt) and model links exposed on product pages. |
| [Microchip](https://www.microchip.com/en-us/mindi-sw-library) | Product-page SPICE or Mindi links and the shared MCP6001/1R/1U/2/4 SPICE package. Only supported text declarations can be added. |

Downloads are reusable across projects on this installation. They do not assign a model or change native files, undo, the simulation tag or Run availability. To bind a file, [choose a model](#choose-a-model) in Properties. A supported declaration is not evidence that a circuit can run. OpenPE does not execute arbitrary vendor code or add support for LTspice, SIMPLIS, Mindi project formats or S-parameters through this dialog. See [inspection limits](SERVICE.md#spice-model-downloads-and-inspection).

### Reviewed manufacturer models

The [reviewed library list](../../plugins/spice-simulation/resources/reviewed-libraries.json) records the exact SHA-256, filename, device, symbol, declaration and terminal order for each of the following models. A different file version, pin map or declaration is outside these compiler paths. The original library and its notices stay intact. For an example using a reviewed TI controller, see the [LM5001 Boost](../examples/lm5001-soic8-boost.md).

| Search | Choose this declaration | Required symbol | Symbol pins in model order |
| --- | --- | --- | --- |
| Infineon BSC040N08NS5 | `BSC040N08NS5_L0` | `Transistor_FET:Q_NMOS_GDS` | 2, 1, 3 (D, G, S) |
| Vishay Si2302CDS | `Si2302CDS` | `Transistor_FET:Q_NMOS_GDS` | 2, 1, 3 (D, G, S) |
| onsemi 2N7000 | `2n7000` in `2n7000.rev0.lib` | `Transistor_FET:Q_NMOS_GDS` | 2, 1, 3 (D, G, S) |
| STMicroelectronics STPS5L60 | `STPS5L60` | `Device:D_Schottky` | 2, 1 (A, K) |
| Nexperia 1N4148 | `1N4148` | `Device:D_Schottky` | 2, 1 (A, K) |
| Würth Elektronik 7447713015 | `PD_1030_7447713015_1u5` in the WE-PD PSpice library | `Device:L` | 1, 2 |
| Coilcraft XAL4030-332 | `XAL4030-332_imp` in the PSpice library | `Device:L` | 1, 2 |
| Microchip MCP6001 | `MCP6001` | `Amplifier_Operational:MCP6001-OT` | 3, 4, 5, 2, 1 (+, −, V+, V−, output) |

The first seven entries can replace the corresponding switch, diode or inductor in the [high-side Buck](#ideal-high-side-buck-path), individually or together. The library determines the external device behavior, including the inductance. Use a valid schematic value if you switch back to an intrinsic passive. The external gate drive is 0–10 V relative to the source, or 0–4.5 V for Si2302CDS. Zero-volt sensors measure total terminal current. These models provide no SPICE heat estimate. A matching symbol establishes the pin arrangement. The 1N4148 uses the diode symbol without adopting its Schottky characteristics. Check operating conditions and model assumptions separately.

The MCP6001 path supports a unity-gain follower. Connect output pin 1 to pin 4 and a grounded `Device:R` load. Drive pin 3 with a grounded `Simulation_SPICE:VPULSE`, pin 5 with a grounded `Simulation_SPICE:VDC` from 1.8 to 5.5 V, and pin 2 to `power:GND`. Both pulse levels must lie within the supply rails. Rise time, width and fall time together must fit the period. Only these devices and grounds participate. Edit supply, pulse and load in Properties. Settings exposes duration and maximum time step. The output probe measures net amplifier output current.

The [host adapter](../../plugins/spice-simulation/host/spice-model-adapters.mjs) verifies original bytes before preparing a private solver file. For Infineon, Würth, ST and Coilcraft it isolates the reviewed definition and, for Coilcraft, its fixed `Model1D` dependency. Result identity covers both the original and the prepared input. This avoids unrelated definitions in series libraries. No other declaration becomes executable by association.

### Project files and model identity

Electron resolves model files beside a native destination through a live opaque grant. Linked model directories, nonregular/oversized files and changed hashes fail. Referenced runs read these files or an existing verified private cache and never download missing models. Unreferenced allowlisted models can be prepared by the bounded model store. The solver accepts only exact pinned sources. The nine [hardware experiments](../examples/TESTBENCHES.md#power-hardware-transients) use local libraries. Downloaded TI sources use verified archives, bounded transport, atomic cache writes and original notices. Electron uses its native network stack and system proxy; transport failures identify model downloads and offer retry guidance.

Production builds verify Home model bindings and shared resources without writing to example directories. Home opens the native example in place. [Example preparation](../examples/MAINTENANCE.md#regeneration-and-resource-preparation) covers the project-local sidecars. Downloaded-model shared build copies live in `resources/example-catalog/simulation/models/` and retain identity/hash filenames, as do private cache files. Desktop packages omit TI libraries. In a packaged TI example, use [Download SPICE models](#download-spice-models) to obtain the pinned library. Check its binding in Properties before running. Preserve original notices and attribution in About OpenPE > Third-party licenses.

Only finite completed runs may add model references, as one whole-project undo edit without invalidating unchanged circuit results. Save/Save as prepares verified sidecars before writing the native file set through the [native writer](../projects/save.md), copying prior-destination files where available.

Save and Save as carry the selected library from the project or private cache without a network request, even before a declaration is chosen. Reviewed TI and [manufacturer model](#reviewed-manufacturer-models) bindings retain their canonical filenames and model identities. Other added files use `models/<source>/<SHA-256>/<filename>.lib`, where `source` is the manufacturer key or `local` for **Import** and **Browse**. Browse uses a safe ASCII filename with a `.lib` extension and retains the original bytes. It preserves files already in the project’s `models/` directory and managed subdirectories. This native `Sim.Library` path adds no solver reference. Changed or invalid files cause Save to fail without replacing their contents.

References and immutable files remain available through undo/history. Move the original project files and their referenced `.lib` sidecars together for offline simulation; see [Libraries](../components/README.md) for separate footprint/STEP assets.

### Solver distribution

The solver is pinned **ngspice 47**, under `resources/ngspice/47/Spice64` in a checkout and the corresponding Electron resource root when packaged. `resources/ngspice-lock.json` has explicit `win32-x64`, `darwin-arm64` and `linux-x64` sections. Any other host, or a missing section, is an error. Detection/execution never discover a system solver or honour executable/environment overrides such as `OPENPE_NGSPICE`. Missing/damaged resources show repair guidance.

`npm run simulation:prepare` stages the locked host console; `npm run simulation:verify` checks it offline. Windows uses the official `ngspice-47_64.7z`. macOS and Linux use pinned release archives built by `scripts/build-ngspice-macos.sh` and `scripts/build-ngspice-linux.sh`. Shared archive access, rebuild toolchains and publication rules are in [solver bundle maintenance](../development/packaging.md#solver-release-access).

Both POSIX builds enable XSPICE, OSDI, OpenMP, CIDER, KLU, libsndfile 1.2.2 and libsamplerate 0.2.2, without X11, readline or the separate fftw archive. macOS uses LLVM OpenMP 14.0.6. Both reuse Windows `visualc/spinit_all`; pinned patches resolve code models relative to the executable. Mach-O dependencies use bundle-relative loader paths; Linux ELF dependencies use `$ORIGIN`, with glibc supplied by the host.

See [installed solver sources](../development/packaging.md#installed-solver-sources) for archive names, locations and verification. Downloads and built bundles stay ignored. Retain notices, replaceable components and LGPL modification/debugging rights. Dev/build/package preparation verifies the solver. Restart Electron and the service after changes.

Windows reference waveforms are not stored in this repository, so a numeric diff against a Windows run is deferred. After the compared platforms have run the same opt-in checks, compare saved traces at matching times. The reference profiles already use `reltol=0.005`; a platform comparison also accepts a sample when the absolute voltage or current difference is at most the larger of 1 mV / 1 µA and `1e-6` times the larger magnitude. The opt-in checks themselves remain the pass/fail record until a Windows reference archive exists.

## Execution, streaming and completed results

In browser development, Run streams through the authenticated development
host and accepts supported built-in and prepared allowlisted models. Results
remain in the current renderer session. Browser runs do not publish native
artifacts or add portable model references to the design.

### Request validation and execution

The authenticated Run request contains canonical source, validated settings and an optional opaque file ID. The load-only result request can omit settings to discover the latest saved configuration. Neither accepts a renderer deck, executable, native path or adapter flag. The service parses through shared `server/generated/project-format.mjs`, compiles current source through generated `plugins/spice-simulation/host/spice-format.mjs`, resolves/verifies models and applies allowlisted service-only derivatives before execution/cache identity validation.

One solver runs at a time. Net compilation indexes physical anchors and wire segments and allows two million candidate and index visits. The ideal path bounds input voltage to 0.01–1,000 V and duty to 1–99%. Frequency must produce a positive finite PWM period, pulse width and edge time. Curated models retain their specific electrical limits. Duration and maximum step accept any finite positive value. Native execution has no fixed timing range, interval-count budget, estimated-output cutoff or solver runtime timeout.

Execution uses argument arrays, no shell, private temporary files and `-n` to suppress user `.spiceinit`. Stop, settings close, switching from Schematic to Source/Layout/Assembly, navigating to Home/Plugins, project deactivation/close, circuit/sheet/pending Source invalidation, plugin removal, client disconnect and shutdown cancel the active run. Cancelling an Agent turn also cancels a run owned by that turn. Interaction/Annotation switches within the active Schematic keep the run alive. Successful desktop runs copy their artifacts into the project's `schematic-spice/` directory before temporary-file cleanup; failed/cancelled runs leave no completed record. Logs are truncated without stopping the solver; native/completed file size and sample count do not abort a valid run.

### Live samples and Stop

The service reads complete native binary rows serially every 200 ms. Authenticated SSE carries bounded packets with contiguous offsets, backpressure and cancellation. Live previews contain validated finite native samples, are labelled **Live**, and remain provisional. Explicit **Stop** (`simulation.cancel`) retains received validated samples, traces, cursors, zoom and view history as **Stopped · Partial results**. Incomplete streams, failure, automatic cancellation or invalidation discard live previews. Live display is bounded to 200,000 samples / 1.1 million values using actual per-trace extrema/endpoints; appending can stop at that budget while the solver continues.

Completed files are read incrementally and validated through the requested end time, with finite values, expected columns and strictly increasing time. Large completed results are reduced to the same display budget using actual extrema/endpoints. Existing ngspice linearization for curated/vendor paths remains unchanged; display reduction does not change timing, tolerances, saved-current vectors or numerical analysis. Only completed finite results can enter cache or persist model references.

### Desktop storage

Desktop Run requires a saved project and a live opaque file grant. The host writes one flat set of prefixed files in `schematic-spice/` next to the native project. Both storage modes include `<stem>.circuit.cir`, `<stem>.solver.log`, `<stem>.manifest.json` and any `<stem>.ti-model.lib` or `<stem>.example-model-N.lib`. Save as changes the destination for future lookups and runs. Records stay at the original destination.

| Storage | Manifest format | Additional files for each native stem |
| --- | --- | --- |
| Compact, the default in a fresh desktop panel | `openpe-spice-compact-v1` | `<stem>.result.json.gz` contains the validated display result compressed with gzip. |
| **Keep full waveforms** | `openpe-spice-v2` | `<stem>.result.json` contains the same display result. `<stem>.waveforms.raw` and `<stem>.waveforms.txt` retain the solver files. |

The display result includes every trace, the retained time grid and any native-grid dissipation summary. Compact storage applies no second reduction. Both modes produce and validate the same full temporary outputs. A large run can still require several GiB of temporary space. [Power Integrity](power-integrity.md#import-from-spice) and full-grid audits require **Keep full waveforms**. Enable it and click **Run** to generate native samples from a compact record. Clearing it and clicking **Run** on a matching full record keeps the validated display data and replaces the full files without a new solve. Opening the panel or toggling the setting alone never rewrites a result.

The manifest binds `project` to the native basename, maps artifacts through `files:[{name,file}]` and retains the execution `key`, configuration, solver version, compatibility, `identityVersion:2` and `solverSha256`. Storage does not change the execution key. The host requires the exact declared format and corresponding files, verifies `resultSha256` over the stored bytes before decoding and validates the display result against the current deck. Display JSON is bounded to 32 MiB after decoding, with a 33 MiB bound on the gzip container. These limits apply only to the bounded display result.

Native discovery and file-set validation exclude generated `schematic-spice/` records and the retired `spice-simulation/` location. Source lists result artifacts as ordinary project files. Fully loaded text follows the [ordinary-file rules](../projects/source.md#source-transactions). The result files stay outside native design, Core undo and recovery. Changing an artifact's bytes invalidates its saved-result identity. Shared model libraries in the project root's `models/` directory follow the [portable model contract](#portable-models-and-bundled-solver).

### Restoring and reusing a result

Opening SPICE without a resident result first looks for the latest saved result through [authenticated result lookup](SERVICE.md#spice-saved-results) at `POST /api/simulation/result`, independently of the preliminary solver-status request. Run waits for this lookup, and a pending probe shows the saved-result loading state. Before the user edits setup, the request omits config so saved nondefault Duration/Max. time step can be restored after restart. The service reads the validated saved configuration, recompiles the current source and verifies the bundled solver, existing offline models and complete execution/cache identity. A hit returns `{result,config,keepFullWaveforms}`. The renderer validates the result against the regenerated deck and restores its setup and storage choice. A storage choice edited in this session takes precedence. After setup edits, lookups send the explicit current configuration and require an exact match instead of replacing those edits with saved settings.

A verified restore opens the waveform dock immediately and retains valid selected vectors. If none remain, it selects an output voltage, then the first voltage trace if needed, then the first available trace. Additional probes and **Add waveform** remain available.

A miss returns `{result:null}` and leaves the panel idle. An absent record requires no solver detection. Unsaved projects have no stored result. Lookup never downloads models, writes project files or alters native design, undo, recovery or dirty state. Plugin disable/uninstall and shutdown cancel pending lookups. Settings edits, explicit Run, Source changes, closing settings and leaving the active Schematic cancel or supersede renderer lookup requests. Late replies cannot replace newer setup or results.

Run also reuses matching saved results across application/service restarts. Identity includes the cache format, generated and derived execution decks, timing, ordered waveform vectors/units, bundled executable bytes/version and verified model bytes. Trace labels and clickable probe targets come from the current compiled circuit; adding a wire target on an unchanged electrical net does not invalidate its samples. Every request rechecks solver availability and resolves/verifies referenced files before lookup. Loaded results pass checksum, finite sample, trace and requested-end-time validation before use. Missing/changed models cannot be hidden by a hit; failures and stopped partial results are never persisted as completed runs.

Only current flat records with complete transient settings, `identityVersion:2` and a verified solver checksum can be loaded. Retired nested records are ignored; unsupported manifests fail explicitly. Lookup does not reconstruct other identity versions, try installation paths or recover settings from an execution deck.

### Publication and failure handling

SPICE follows the [shared publication and rollback procedure](SERVICE.md#publishing-desktop-results). A failed or cancelled run cannot replace a completed record.

The result store preserves and ignores retired `spice-simulation/` and `spice/` directories, along with nested `<stem>/<run-hash>/` records and their `latest.json` pointers. Settings/probes/cursors/view history remain transient; disk records stay outside native design, recovery, dirty state and circuit undo. Standalone service runs without the Electron adapter retain the process-local completed-result LRU of at most two entries / 16 MiB.

### Recorded vectors and current direction

All connected non-ground voltages and supported branch currents are recorded. Numeric R/C/diode currents and generic VDMOS drain currents use native saved vectors. Fixed-output TI fixtures retain their validated series-measurement topology; behavioural resistors, BJTs, the dedicated IRF540N and ideal switch retain their measurement branches. Inductors and voltage sources use native branches. Current directions follow the compiled pins: R/C/L 1 → 2, diode anode 2 → cathode 1, ideal switch 2 → 3; input/PWM currents point into the source. Multi-pin TI regulators have no body-current trace. Internal measurement nodes are not probe targets, and currents are never estimated from reduced voltage curves.

## Full-resolution dissipative power

Compiler-owned current traces mark only supported resistors, diodes, ideal switches and MOSFET drain-source paths with their terminal-voltage vectors. The service integrates signed instantaneous V·I from **every original accepted binary `waveforms.raw` row**, over the final 20% of the requested duration. The bounded streaming reader verifies the complete header/payload, finite increasing samples and requested endpoint before accepting the summary. Curated/vendor `linearize` and display reduction remain presentation paths; multiplying separately interpolated voltage/current curves cannot supply heat inputs. The bounded optional `SimulationResult.dissipation` summary records the exact interval, original native sample count and mean watts by current vector. The thermal importer rejects negative dissipative averages, missing summaries and stale/mismatched source results.

Heat-summary version and dissipative vector/node metadata participate in completed-run cache identity. A record without a matching full-resolution heat summary stays on disk, and only a new completed Run produces one. Reactive elements, supplies, transformer/core losses, capacitor ESR, controller supply/gate-drive losses and unsupported devices are not inferred as board heat. EMC Q1 uses its fitted drain-source current and internal source voltage, excluding its series 10 nH parasitic; it does not establish accurate vendor losses. Layout Thermal import explicitly assumes all selected supported device power enters its linked footprint pads. See [Layout Thermal](layout-thermal.md) for the separate board-temperature assumptions and limits.

## Resident state, probing and Agent context

During restoration, the [shared loading status](CONTROLS.md#saved-result-feedback) distinguishes reading the record from preparing the waveform view.

### Probes and waveforms

Use the [SPICE settings](CONTROLS.md#spice-settings-and-probes) in the Schematic sidebar. You can select probes before Run. Without a probe or [a trace from a saved result](#restoring-and-reusing-a-result), Run leaves the waveform dock hidden.

Click a wire, label, junction or pin to probe voltage. Ground reports 0 V. Click a supported component body to probe current. For an unsupported body current, the panel points to connected pins. Dragging, wiring, placing components and cancelled gestures do not add probes.

Settings, probes, waveforms, cursors, viewport history and diagnostics stay out of design files and recovery. They never mark a project as modified. Switching between Interaction and Annotation in the active Schematic preserves settings, results and runs. Settings edits retain completed or explicitly stopped traces, cursors and view history under the previous run parameters.

**Run** clears that result before starting again. Explicit inspection, including Sim.Params, opens Properties in the sidebar.

**Toggle right sidebar** pauses canvas probing while an active run and any open waveform dock continue. Closing settings, switching editor views, navigating to Home/Plugins or deactivating the project hides the panels and automatically cancels active work.

Completed or explicitly stopped state survives those visibility changes. Automatically cancelled live previews are discarded. Circuit or sheet changes and pending Source invalidate results and probe intent. Pending Source must validate before setup opens.

With a probe selected, each batch of native samples extends the **Live · Running…** waveform on the requested-duration axis. Live updates and final resampling preserve [manually chosen cursor times and view history](CONTROLS.md#waveforms-and-result-lifetime).

Native convergence failures identify startup or simulated failure time in ms. A curated profile that fails with nondefault timing offers **Reset**. Hover to see the default duration and maximum time step. Reset changes only those settings and leaves the next run to the user. Duration inputs/errors use ms; step inputs/errors use µs with rounded numeric formatting.

### Agent observations

The initial context for turns with scoped tools includes simulation status.
Live `simulation.status` and `workbench.state` reads can return bounded resident
settings, run identity, probes, trace extrema and endpoints, reduced curves and
exact cursor observations. Turns without scoped tools capture waveform
observations at Send. Units are seconds and V/A.
Hidden completed or stopped state stays queryable while enabled. Logs, model
bytes and full native waveforms stay outside context.

## Ideal high-side Buck path

The open-loop high-side stage requires unchanged embedded KiCad pins. It supports the following defaults and [reviewed component substitutions](#reviewed-manufacturer-models).

| Symbol | Model |
| --- | --- |
| `Device:R`, `Device:C`, `Device:L` | Ideal element using its schematic value |
| `Device:D_Schottky` | Generic diode: Is 1 µA, N 1.05, Rs 20 mΩ, no charge storage/capacitance |
| `Transistor_FET:Q_NMOS_GDS` | Controlled switch: Ron 20 mΩ, Roff 1 GΩ |
| `Connector_Generic:Conn_01x01` | Included input, PWM or probe terminal |
| `power:GND` | Node zero |

Setup selects input/PWM terminals, switch and output inductor and exposes input voltage, frequency and duty. Pin 2 is the drain/input, pin 1 the gate, and pin 3 the switching source. The 0–10 V PWM is referenced to that source, with 0.1%-period edges, 10%-period initial delay and a 5 V threshold. A DC operating point precedes the transient. The ideal defaults omit MOSFET body diode, switching losses, ESR, winding resistance, saturation, temperature and control-loop behavior.

Ideal values accept SI prefixes (`m` milli, `M`/`meg` mega), optional units and ratings after `/`, such as `22uH` or `47µF`. Curated SPICE parameters use SPICE suffix rules (`M` milli, `meg` mega). Arbitrary expressions/custom SPICE fields and executable directives are rejected. Geometry determines nets: endpoints, pins, explicit junctions and matching local labels connect; incidental crossings do not. Unsupported/disconnected islands fail before execution.

## Capabilities

SPICE registers its queries and commands in the project's capability host through the [resident handlers](../../plugins/spice-simulation/renderer/simulation-capabilities.ts). Human settings, Run/Stop, probes and waveform controls invoke the same handlers as Agent commands. The Agent uses `openpe_query`, `openpe_execute` and `openpe_observe`. Query `capabilities.list` for current schemas and availability before using a capability. Opening SPICE lazily registers its resident runtime capabilities.

| Capability | Contract |
| --- | --- |
| `simulation.show` / `simulation.hide` | Open settings in the active project and wait for registration, or hide settings and cancel active work while retaining completed or stopped state |
| `simulation.status` | Read resident settings, support/errors, probes, waveform summaries and cursor readings |
| `simulation.configure` | Update exposed transient settings or text drafts; the same circuit-specific controls and validation apply to both clients |
| `simulation.probes` | Set or clear a voltage/current probe by stable object ID, or select current result vectors |
| `simulation.run` | Run current supported settings to completion; a finite completed result may add verified model references through one Core transaction |
| `simulation.cancel` | Stop the active transient. Keep validated partial samples from a waveform Run |
| `simulation.presentation` | Set Auto or supported grid layout, cursor linking/visibility/times, per-trace time/value axes, zoom mode or Previous/Next view history |

For a saved project, `simulation.configure.keepFullWaveforms` sets the next Run storage choice independently of circuit settings. Numeric `simulation.configure.config` values use V, Hz, percent and seconds. `stop` and `step` are seconds. Text `drafts` use the visible settings units, including ms for duration and µs for maximum step, and can retain incomplete input without running it. Curated profiles expose only their supported controls. Waveform times use seconds and values use each trace's V/A unit. Unknown targets/vectors, invalid axes and electrical overrides fail; no command accepts a deck, model bytes, native path, executable or arbitrary solver option.

Commands share [Core](../CORE.md) Source, cancellation and close gates.
Settings, probes, presentation and Stop run directly in
Agent Review. Run requires confirmation because it can add native model
references and write result files. Solves wait without a runtime deadline.
Status and Stop remain available. Re-query status after observation events or
truncation to read the bounded result.

## If a run fails

- **Unsupported circuit or missing model.** Check the participating components and their pin mappings. Review [Download SPICE models](#download-spice-models) and the [verified library requirements](#choose-a-model). A board footprint does not establish simulation support.
- **No saved waveform.** Check the active destination, the circuit and timing, the solver identity and the result files. After **Save as**, existing records remain at the old destination. A compact result needs a new full run for raw sample access.
- **No trace or unexpected sign.** Select an eligible voltage or current probe. Compare the [recorded direction](#recorded-vectors-and-current-direction) with the intended measurement. A multi-pin controller may have no body-current vector.
- **Partial or cancelled run.** Only explicit **Stop** can retain validated partial samples. Do not use partial traces as a completed result or as heat input. Inspect the reported error before retrying.

## Verification

Follow the [opt-in requirements](../../AGENTS.md#verification-and-delivery) for solver, graphical and benchmark checks. See [Development checks](../development/checks.md) for the full suite
and [Architecture verification](../development/verification.md) for Agent transport checks.

For native projects, solver sweeps, controller references and saved-result checks, use the [example testbenches and verification guide](../examples/TESTBENCHES.md#checking-native-examples).

| Check | Scope |
| --- | --- |
| `npm test -- tests/core/capabilities.test.ts tests/spice/capabilities.test.ts tests/agent/capabilities.test.ts` | Capability schemas/availability, revision and cancellation boundaries, concurrent status/run/cancel and scoped Agent transport using controlled adapters and CLI fixtures |
| `npm test -- tests/spice/power-examples.test.ts tests/spice/emc-flyback.test.ts` | Native example decks, model integrity, supported edits and rejection of changed topology |
| `npm test -- tests/spice/reviewed-components.test.ts` | Manufacturer terminal order, external and default selection, native round trip, undo, follower connectivity and rejected inputs |
| `node scripts/e2e/spice-model-downloads.mjs --live` | Explicit opt-in for real Electron, manufacturer access and bundled ngspice. Run after building. Optional manufacturer keys after `--live` restrict the check. ADI and Toshiba stop at **Review**. Other cases verify the download, local selection, native bytes, solver output and offline reopening with a fresh profile. Only native file dialogs are answered by the test. |
| `npm test -- tests/spice/model-downloads.test.ts` | Mock manufacturer catalogs and authorization, cache integrity, native import, Save as and Agent draft references |
| `npm test -- tests/spice/stream.test.ts` | Native raw rows, live sample validation and stream completion |
| `node scripts/ui/simulation/workbench.mjs` | Isolated mocked renderer: probing/cursors, settings retention, footer errors and Source invalidation |
| `node scripts/ui/simulation/stream.mjs` | Isolated streaming fixture: live plots, cursor intent, Stop/errors/EOF and finalization |
| `node scripts/ui/simulation/waveform-layout.mjs` | Isolated human controls and Agent presentation commands: layouts, axes, cursors, view history, removal and atomic invalid-axis rejection |
| `node scripts/ui/workspace/quantity-input.mjs` | Isolated shared engineering controls: compatible units, display-only conversion, exact untouched values, compact component power fields, invalid drafts, keyboard and IME |
| `node scripts/ui/simulation/participation.mjs` | Independent downloads, Agent draft and focus, simulation tags, conditional tabs and native SPICE flags |
| `node scripts/ui/simulation/fields.mjs` | Schematic visibility and selection of simulation fields, pin probing, drag, nudge, undo and reopening |
| `node scripts/ui/simulation/value.mjs` | Isolated Value binding, editable DC/PULSE sources, hidden model metadata preservation, no-op blur, undo, invalid drafts, IME and reopening |
| `node scripts/ui/simulation/spice-model-chooser.mjs` | Standalone downloads, local library selection, themed model dropdown, source waveform conversion, hidden library path, current-file browse hint, declaration discovery, retained native identities, atomic edit/undo, cancellation/retry, invalid drafts, IME and stale-result guards |
| `node scripts/ui/simulation/properties.mjs` | Isolated editable simulation parameters, shared numeric limits, invalid retry, IME/Escape, engineering units, compact themes, Core refresh/reopen and field edit/undo |
| `node scripts/ui/examples/simulation.mjs` | Isolated setup for eighteen projects, six source probes across root and child sheets, output trace selection and voltage-source marks with a controlled renderer fixture |
| `node scripts/ui/examples/text.mjs` | Read-only SVG checks for glyph, symbol, pin-text and wire overlaps on all 36 sheets in the nine Examples and nine Reference circuits |

`OPENPE_TEST_NGSPICE=1` enables the ideal Buck duty response test in
`tests/spice/deck.test.ts`. Enable
`OPENPE_TEST_THERMAL=1` as well to include the three
[real thermal regressions](layout-thermal.md#verification).

`node --import tsx scripts/benchmarks/simulation.ts [optional-id-filter]` measures offline first/repeated Home runs and verifies reuse, cancellation and model-read failures without Electron/downloads. Reports go to `test-results/simulation-performance/`; compare timings without competing solver/build workloads. `scripts/e2e/simulation.mjs` exercises the desktop and requires an explicit user request. Mocked UI, real solver and desktop results are distinct verification types. Capability transport tests use Codex/Claude CLI fixtures and mocked renderer services; they do not establish compatibility with installed provider releases, authentication or provider-plugin combinations, or add new solver evidence to the [recorded example cases](../examples/TESTBENCHES.md).

Compiler commands follow the [ngspice manual](https://ngspice.sourceforge.io/docs.html) and [control-language documentation](https://ngspice.sourceforge.io/ngspice-control-language-tutorial.html).
