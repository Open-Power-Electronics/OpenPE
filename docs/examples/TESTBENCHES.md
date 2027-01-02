# SPICE testbenches and verification

[Documentation](../README.md) · [Examples](README.md)

Use the [example catalog](README.md#catalog) to choose a project and the [SPICE guide](../plugins/spice-simulation.md) to run it. This reference compares the input assumptions, supported models and checks across projects.

[Featured projects](#power-hardware-transients) · [Profile generation](#profile-validation-and-generation) · [Reference circuits](#home-profiles-and-verification-scope) · [Acceptance criteria](#output-checks) · [Convergence](#convergence-and-retries) · [Checks](#checking-native-examples)

## Power hardware transients

All nine featured projects run offline with the verified bundled ngspice 47
and the libraries in each original project's `models/` directory. Open
the complete project and select **SPICE** on any sheet to see its active
libraries and restore any matching saved result. Use **+ (Add waveform)**
in the waveform header for the signals in the guide. To run a separate
experiment, use **Save as**. On the [sheet with the testbench](README.md#sheets-and-testbenches),
edit the sources, supported passives or initial states. Click the V1 body to
probe input current and select **Run**. The dialog sets duration and maximum
time step. Each project guide lists probes, assumptions and exact libraries.

| Experiment | Duration | Maximum step | Operating case and principal check |
| --- | ---: | ---: | --- |
| [EMC Flyback](emc-flyback.md) | 10 ms | 5 ns | 24 V, remove and restore 0.5 A across the isolated output, 11.8–12.7 V |
| [Boost PFC](boost-pfc.md) | 20 ms | 400 ns | 311 V peak at 50 Hz, precharged link, 365–395 V and line power factor above 0.88 |
| [USB-C Buck-Boost](usb-c-buck-boost.md) | 2 ms | 80 ns | 15 V buck and 9 V boost, 0.5 A load step, 11.7–12.3 V and L2 current response |
| [BLDC Inverter](bldc-inverter.md) | 10 ms | 400 ns | 24 V, floating star and prescribed back EMF, 2.1–3 A rms per phase and less than 0.08 A spread |
| [Battery Balancer](battery-balancer.md) | 6 ms | 1 µs | Sixteen cells, 80–105 mA bleed at cell 8 and less than 0.1 mA when idle |
| [LLC Converter](llc-converter.md) | 1 ms | 50 ns | Precharged 500 V link, 1 A load step, 23.4–24.8 V and complementary drive |
| [Synchronous Buck](synchronous-buck.md) | 3.5 ms | 50 ns | 24 V, 15 Ω and 0.2 A step, 10.8–13.2 V |
| [Active-Clamp Forward](active-clamp-forward.md) | 3.5 ms | 50 ns | 48 V, 2.5 Ω and 0.5 A step, 4.5–5.5 V |
| [Synchronous SEPIC](synchronous-sepic.md) | 6 ms | 50 ns | 9 V, 12 Ω and 0.25 A step, 10.8–13.2 V |

For the last three cases, startup peaks may reach 108% of nominal. Output voltage ranges above apply to the mean over the last 20% of each
run. The [acceptance suite](../../scripts/check-power-simulations.ts) integrates
time-weighted measurements at the original solver time points, including
the specified before, during and after windows. Its checked conditions cover
the stated operating cases. Controller, driver, logic and magnetics models
are behavioural or nominal equivalents. They do not execute firmware,
negotiate USB PD, model rotor dynamics or cell chemistry, or demonstrate
cold start, switching stress, insulation, emissions or protection performance.

The three standalone converters have no firmware dependency. They use switching models with editable sources and loads. Their checks also bound the initial voltage, startup peak, pre-step and loaded means, measure I1 during and after the step and require switching in the last tenth of the run. The [model sources](../../resources/example-catalog/simulation/benches/) expose the control laws and assumed losses. These operating points do not validate protection, isolation or rated power.

### Profile validation and generation

All [nine featured projects](#power-hardware-transients)
keep their testbenches in the Core-owned root or a child schematic. The SPICE plugin
validates connectivity across the complete drawing set and pin signatures, then stamps current
values, source waveforms and the reviewed model mappings. Virtual testbench
components have no PCB packages and contribute no PCB heat. Generators
derive the profile data and host model allowlist from the native projects
and pinned library definitions. The host resolves the nine project-local
libraries from a granted destination or the installed example root.
Renderer requests and native text cannot select a resource root.

The example generators apply [catalog selections](README.md#catalog-parts-and-project-guides)
to linked symbols and footprints before publishing native data. Provider
lookups are a separate development check. Opening, editing and running
the examples require no catalog calls.

The [EMC Flyback behavioural model](emc-flyback.md#behavioural-model) has a dedicated compiler and pin checks.

For the eight designs beyond EMC Flyback, [power-circuit.ts](../../plugins/spice-simulation/domain/power-circuit.ts)
matches the selected library, electrical units, pin definitions, participation,
model fields, no-connects and physical terminal groups against the generated
[profiles](../../plugins/spice-simulation/domain/power-spice-profiles.json).
The symbol signature pairs the power and simulation fields with an ordered
list of pin records. The compiler sorts the complete JSON pin records and
inserts them as arrays, preserving duplicate pins without a second layer of
string escaping. The generator stores each distinct symbol or device
signature once and verifies that every index expands to the original string.
The compiler expands a profile on first use and checks the full signatures
on every run.
[spice-power.ts](../../plugins/spice-simulation/domain/spice-power.ts) stamps one
device per participating reference across the complete schematic. The
profile comparison uses the [compact project representation](../plugins/SERVICE.md#spice-saved-results) for
`on_board`, `in_bom` and `dnp` on both root and child symbols.
Parallel package pins, unused pins, unpopulated options and external fixtures
follow the reviewed mapping. Changing a required binding or connection
blocks the run. The profiles carry no user-supplied SPICE statements.
These eight experiments use Gear integration with `reltol=0.003`, finite shunt
resistance and the checked initial conditions. The battery experiment starts
from a DC operating point by default. These transients are independent
of the paired SPICE and Layout Thermal checks.

`node scripts/prepare-power-models.mjs` combines the [bench sources](../../resources/example-catalog/simulation/benches)
with the pinned control library for EMC Flyback or `devices.lib` for the
other eight projects. It writes one [project library](MAINTENANCE.md#spice-libraries)
per design. After changing those sources,
run the script before [regenerating the native projects](MAINTENANCE.md#regeneration-and-resource-preparation).
`npm run simulation:build-power` rebuilds the shared model lock and the eight general profiles,
checks public declaration pin counts and regenerates the service formats.
The [host](../../server/example-models.mjs) verifies identity before staging
bundled files. The same hash and grant checks apply to project copies.

## Home profiles and verification scope

The [nine controller references](README.md#reference-circuits) use the models below. For a packaged project, use [Download SPICE models](../plugins/spice-simulation.md#download-spice-models) on the Schematic toolbar to obtain a required TI library. Simulation support follows embedded pin signatures, model identities and explicit mappings. A controller copied into a project-local symbol library retains support only with the same reviewed model library/name, electrical pin signature, controller value and simulation mapping. Values, sources, loads and initial conditions follow the current schematic. Embedded symbols and loaded PCB packages retain their [native authority](../projects/records.md).

The controller table links each project to its specific setup, modelling assumptions and comparison window. These checks cover operation at the selected load. They cannot establish regulation, component ratings or thermal qualification.

| Home project | Model path | Duration | Max. time step |
| --- | --- | --- | --- |
| [LM2596 Buck](lm2596-to220-5-buck.md#spice-experiment) | OpenPE-derived `OPENPE_DERIVED_LM2596_ADJ_TRANS` | 10 ms | 0.2 µs |
| [TPS61046 Boost](tps61046-bga6-boost.md#spice-experiment) | `TPS61046_TRANS`, `STEADY=1` | 2 ms | 0.2 µs |
| [LM2735 SEPIC](lm2735-msop8-sepic.md#spice-experiment) | `LM2735Y_TRANS` | 10 ms | 0.2 µs |
| [LM25017 Fly-Buck](lm25017-wson8-flybuck.md#spice-experiment) | `LM25017` | 10 ms | 0.2 µs |
| [LM5001 Boost](lm5001-soic8-boost.md#spice-experiment) | `LM5001_TRANS` | 10 ms | 0.01 µs |
| [LM27761 Charge Pump](lm27761-wson8-pump.md#spice-experiment) | `LM27761_TRANS` | 2 ms | 0.2 µs |
| [LMR12010 Buck](lmr12010-sot236-buck.md#spice-experiment) | `LMR12010X_TRANS` | 10 ms | 0.2 µs |
| [LMR70503 Buck-Boost](lmr70503-bga8-buckboost.md#spice-experiment) | `LMR70503_TRANS` with scoped event-state approximation | 10 ms | 0.2 µs |
| [LM2598 Buck](lm2598-to220-7-buck.md#spice-experiment) | `LM2598_ADJ_TRANS` | 10 ms | 0.2 µs |

### Output checks

The [example checks](../../scripts/check-example-simulations.ts) define the voltage windows in the project guides. Verification reports apply to the source, compiler, adapter, settings, models and solver identities they record.

The [waveform check](../../scripts/home-simulation-verification.ts) evaluates the final 20% of the requested
duration, the same interval used for SPICE heat input. The time-weighted output
mean must be in the declared range, peak-to-peak ripple at most 5% of its
absolute mean and drift between the two equal halves at most 1%. Both Fly-Buck
rails must pass. `npm run simulation:check-examples` records source, deck, model
and solver identities and rejects incomplete startup ramps. Startup samples remain in the full waveform. User-requested runs retain their requested duration.

### Convergence and retries

All nine reference model bindings share
`itl4=50 reltol=0.005 method=gear`: Gear integration
with an initial 50-iteration transient time-point limit and a 0.5% relative convergence
tolerance. Absolute voltage/current tolerances retain the bundled solver defaults.
Failed time-point iterations remain under ngspice's convergence control; the
limit never accepts unconverged points. On an explicit native convergence failure or collapsed accepted time steps,
`plugins/spice-simulation/host/spice-convergence.mjs` retries once with `itl4=1000`, provided the original
ceiling was lower (or implicit). It changes no duration, step, integration method,
tolerance, initial condition or model. This host policy applies to every compiled
circuit. Step collapse means 100,000 accepted native points advance less than one requested step; it measures numerical work, never wall time. Other failures, cancellation and stream errors are not retried. The
ordered execution plan enters the cache identity; saved circuit/log artifacts
record the successful attempt. Failed previews are cleared through a `retry`
stream event before new samples start at offset zero. Stop retains only samples
from the current attempt; failed attempts cannot supply heat or saved results.
Completed runs do not establish control-loop stability.
This policy follows the supported model binding through ordinary native import,
including renamed files and controller references. No filename, example-opening
route or LM27761-only option selects it. Existing numerical shunts, model bytes,
declared timing and initial conditions retain their documented owners. The
generated deck carries these options into the saved-result identity, invalidating
results computed with different numerical settings.

### Electrical assumptions

LM2596, LM2598, LM27761 and LMR70503 generated profiles initialize capacitors explicitly. LM2598 uses a DC input source; TPS61046 uses its official `STEADY` parameter and a DC operating point. The other controller references use visible ramped voltage sources. Editable component `simulation.initialVoltage` and `simulation.seriesResistance` settings control initial voltage and capacitor ESR/inductor DCR within compiled chip limits. Properties exposes Initial voltage (V) for capacitors; ESR/DCR settings remain retained native data editable through Source/Agent. Values retain electrical notation such as 50m.

The shared primitive initializer retains capacitor polarity and charge while solving
unspecified model bias. Ground-referenced capacitor constraints compile to `.ic`
node voltages, including compiler-owned grounded ESR/sense nodes; merely setting
a capacitor voltage does not skip the operating point for the entire circuit.
Conflicting grounded voltage constraints fail explicitly. Floating capacitor
constraints, explicit inductor currents and profiles that require skipped bias
retain device `IC` with `uic`; no floating common-mode voltage is invented.
Initialization uses compiled connectivity, independently of filenames and reference designators.

## Checking native examples

Follow the [verification and opt-in requirements](../../AGENTS.md#verification-and-delivery) for real solvers and desktop runs. See [SPICE verification](../plugins/spice-simulation.md#verification) for compiler and unit tests.

`node --import tsx scripts/check-native-default-simulations.ts [comma-separated file filters]`
checks the actual bundled native files through ordinary import, unchanged default
SPICE settings and default thermal geometry/material settings with the verified
full-resolution electrical losses. Each real solver has a 600-second acceptance
deadline in this opt-in check; this does not impose a runtime timeout on user
simulations. Input hashes, settings, measured durations and results are retained
under `test-results/native-default-simulations/`. Failed or cancelled runs never
count as completing within the deadline.

### Featured projects

With explicit solver approval, use `npm run simulation:check-power` for the
nine featured projects or append `-- <file-stem>` to select one. It verifies
native inputs and compiler agreement and writes the full-grid measurements,
input hashes and reduced display traces under `test-results/power-simulations/`.
The USB-C check applies the 9 V operating point to an in-memory copy
through Core, verifies unchanged PCB bytes and reopens those native files
for a second run under `usb-c-buck-boost/boost/`. The sweep never fetches
models or launches Electron. Use `npm run simulation:check-power -- --saved`
to remeasure the nine default transients from their verified native time
grids without solving. The separate 9 V case leaves the 15 V record intact.

### Controller references

Prepare the nine controller references before their separate offline sweep.

```sh
npm run simulation:download-examples
npm run simulation:check-examples
```

Preparation may download models and updates references; the sweep itself never fetches missing files or launches Electron. It checks actual canonical Home files, round trips, bundled-template/renderer/service deck equality, completed finite results, Home output acceptance, contiguous preview packets, unchanged source files and offline model reuse. An unmatched optional ID filter fails. Reports, hashes, executed derivative decks, solver version/log and summaries are written under ignored `test-results/example-simulations/`.

### Native example result persistence check

With explicit real-solver authorization, run `node --import tsx scripts/check-example-result-persistence.ts` (optional comma-separated project filters). It opens the nine controller references and EMC Flyback, publishes complete solver artifacts through the production stores beside each project, imports verified SPICE heat provenance and checks both authenticated result routes through a fresh service instance whose solve callbacks reject execution. Reports under `test-results/example-result-persistence/` cover persistence and restoration. Existing matching records are verified and reused. Add `--load-only` for a separate-process audit that fails on missing or mismatched records without running either solver. It writes `load-report.json` separately from publication reports. The separate native default-run check above enforces its own elapsed-time criterion.

For SPICE alone, use the same script with `--spice-only`. It selects all
simulation-enabled Home entries unless restricted by comma-separated
file stem filters. It requires local models. Add `--load-only` for the
read-only check. The following example publishes the default runs for the
nine featured projects with solver approval, then checks them in a new
process.

```sh
node --import tsx scripts/check-example-result-persistence.ts --spice-only emc-flyback,boost-pfc,usb-c-buck-boost,bldc-inverter,battery-balancer,llc-converter,synchronous-buck,active-clamp-forward,synchronous-sepic
node --import tsx scripts/check-example-result-persistence.ts --panel emc-flyback,boost-pfc,usb-c-buck-boost,bldc-inverter,battery-balancer,llc-converter,synchronous-buck,active-clamp-forward,synchronous-sepic
```

For previously verified, matching default runs, use `--compact` with exact
project stems to replace only those saved records with compact versions.
For example, `node --import tsx scripts/check-example-result-persistence.ts --compact emc-flyback,boost-pfc`
verifies and compacts those two projects, compares the reloaded results
and writes `spice-compact.json` in each verification folder. This mode
never runs a solver. Keep a separate copy of the full files if needed.
Use full records for `npm run simulation:check-power -- --saved`.

`--panel` implies `--spice-only --load-only`. The isolated browser fixture
opens each selected Home entry and clicks **SPICE**. It checks the real
authenticated lookup, active library list and selected waveform with
solving and downloads disabled. It saves a panel screenshot and a report
under the verification folder. This browser check uses a fixture for the
desktop bridge. SPICE-only publication and lookup write `spice-report.json`
and `spice-load-report.json` there. Results in the project's `schematic-spice/`
directory are local to the verified configuration and solver build. Git
and installer inputs exclude them.
