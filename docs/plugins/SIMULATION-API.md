# Simulation API

[Documentation](../README.md) · [Plugins](README.md) · [Plugin API](API.md) · [API reference](../API.md)

For model preparation, settings and limits, see [SPICE](spice-simulation.md) and [Pulsim](power-simulation.md).

[Panel visibility](#panel-visibility) · [SPICE capabilities](#spice-capabilities) · [Pulsim capabilities](#pulsim-capabilities)

## Panel visibility

These commands belong to the Workbench host and have no abstraction level. They take empty input and do not require command review. Use [discovery](../api/contract.md#selective-discovery) after opening a panel to find its mounted operations.

| ID | Kind / mutation | Input | Result and behaviour |
| --- | --- | --- | --- |
| `powerSimulation.show` / `powerSimulation.hide` | command / session | `{}` | `{visible:boolean}` after opening or hiding [Pulsim](#pulsim-capabilities). Opening requires active project and applied Source. Hiding stops active work. |
| `simulation.show` | command / document | `{}` | `{visible:true}` after enabled plugin settings/capabilities mount; review none; Agent navigation requires applied Source and the originating project to be active. |
| `simulation.hide` | command / session | `{}` | `{visible:false}`; cancels active work and retains completed/stopped state. |

## SPICE capabilities

The [SPICE manifest](../../plugins/spice-simulation/manifest.json) declares the operations below. Each has owner `plugin`, carries `plugin: 'spice-simulation@openpe'` and has no abstraction level. They register as settings/waveform views mount. Enabled lifecycle and current resident state gate use. Query the catalog again after `simulation.show`.

| ID | Kind / mutation | Input | Result and behaviour |
| --- | --- | --- | --- |
| `simulation.status` | query / false | `{}` | `SimulationContext`. |
| `simulation.configure` | command / session | `{config?:SimulationConfigChanges, drafts?:SimulationDrafts, keepFullWaveforms?:boolean}` | Updated `SimulationContext`. Configuration keys depend on the supported circuit. |
| `simulation.probes` | command / session | `{target?:ProbeTarget/null, selected?:string[]}` | Updated `SimulationContext`. `null` clears the probe. Selected vectors are unique, up to 256. |
| `simulation.run` | command / document | `{}` | `SimulationContext` after completion or explicit Stop. Newly verified model references can enter the project in one undo edit. |
| `simulation.cancel` | command / session | `{}` | `{cancelled:boolean}`. Requests Stop. A waveform Run retains validated received samples as a stopped partial result. |
| `simulation.presentation` | command / session | `SimulationPresentationChanges` | Current `WaveformPresentation`. Requires resident waveform controls and applicable traces/results. |

Live Agents await `simulation.run` and reuse its result. They query the
already-discovered `simulation.status` only when current progress, errors,
probes or waveform details are needed, including a human-started run. Instructions
discourage tight polling, duplicate pending runs and using `capabilities.list`
as a progress check, waiting loop or keepalive.

```ts
type SimulationConfigChanges = {
  voltage?: number;
  frequency?: number;
  duty?: number;
  stop?: number;
  step?: number;
  inputId?: string;
  pwmId?: string;
  outputId?: string;
  switchId?: string;
  currentId?: string;
};
type SimulationDrafts = {
  voltage?: string;
  frequency?: string;
  duty?: string;
  stop?: string;
  step?: string;
};
type ProbeTarget = { kind: 'voltage' | 'current'; id: string; pin?: number };
type Axis = { min: number; max: number; step?: number };
type SimulationPresentationChanges = {
  layout?: 'auto' | string; // String must match [1-3]x[1-4], e.g. 2x2.
  linked?: boolean;
  visibleCursors?: [boolean, boolean];
  cursor?: { vector: string; which: 0 | 1; time: number };
  view?: {
    vector: string;
    range?: 'full' | 'tail';
    time?: Axis | null;
    values?: Axis | null;
    zoomMode?: boolean;
  };
  navigate?: { vector: string; direction: 'back' | 'forward' };
};
type WaveformPresentation = {
  layout: string;
  linked: boolean;
  visibleCursors: [boolean, boolean];
  traces: Record<
    string,
    {
      time: Axis;
      values: Axis;
      cursors: [number, number | null];
    }
  >;
};
```

Numeric config uses V, Hz, percent and seconds; `stop` and `step` accept any finite positive value. Text drafts use the UI card's displayed units and may be incomplete. Configure requires at least one nonempty config/drafts object, disallows the same numeric key in both, and is blocked while running. It preserves existing completed/stopped waveforms and their `resultConfig` until Run. Schema acceptance does not make an unsupported circuit parameter editable.

Presentation requires at least one property. `view` must include `vector` and at least one setting. Axis bounds must be finite/increasing and meaningful for actual samples; optional axis step is positive. Cursor time uses seconds and must be valid for the current result. `view` and `navigate` cannot be combined in one command. Vector/target identities are validated against the active sheet and current result.

`SimulationContext` contains `circuitId`, `basis`, settings/waveform visibility, status, displayed settings, `config`, optional `resultConfig`, errors, probe/selected vectors, presentation and optional result. Status is `idle`, `detecting`, `unavailable`, `blocked`, `running`, `completed`, `stopped` or `failed`. A result has status `live`, `completed` or `partial`, sample count, seconds-based time range and traces with units, native extrema/endpoints, reduced curves and optional visible-window/cursor/delta observations. Exact types and reduction are in [`context/agent-simulation-context.ts`](../../context/agent-simulation-context.ts).

Run requires active visible Schematic settings, applied Source, supported inputs,
enabled SPICE, verified models/solver and a saved desktop destination. Stop
retains validated partial samples; automatic cancellation discards live previews.
There is no solver runtime timeout. Load-only restore/settings/waveform behavior
follows [SPICE](spice-simulation.md#execution-streaming-and-completed-results).

## Pulsim capabilities

Open the Schematic panel with `powerSimulation.show`. Refresh status after
loading and use its node, gate and vector IDs. The [Pulsim contract](power-simulation.md)
defines the supported symbols, source conventions, control laws, timing,
[measurements and persistence](power-simulation.md#results). These handlers are scoped
to one project and use the same validated inputs for the GUI and Agent.

| ID | Kind / mutation | Input | Result |
| --- | --- | --- | --- |
| `powerSimulation.status` | query | `{}` | `settingsVisible`, `loading`, `running`, `available`, `version`, `error`, `circuit`, `signals`, `initialSignals`, `config`, `summary`, `traces` and `selected`. Hidden or inactive panels expose no circuit, settings or results. |
| `powerSimulation.configure` | command / session | `{config?:Partial<PowerConfig>,draft?:PowerForm,selected?:string[]}` | Updated status. Supply at least one key. Numeric changes merge at the top level and replace each supplied array in full. An Agent update must leave a runnable model. Only humans can submit a complete form with numeric drafts up to 128 characters each. A draft and config are mutually exclusive. |
| `powerSimulation.run` | command / external | `{}` | `{circuit,config,summary,samples}` or `{status:'cancelled'}`. |
| `powerSimulation.cancel` | command / session | `{}` | `{cancelled:boolean}`. Independent of revision, affects only the originating session. |
| `powerSimulation.measure` | query | `{times:number[]}` | One row per requested time (1–32 positions in seconds in the completed interval), with the nearest grid time and every trace value. |
| `powerSimulation.presentation` | command / session | `SimulationPresentationChanges` | Current `WaveformPresentation` for the shared viewer. |

`circuit` contains `nodes` and `gates` as `{id,label}[]`, and branches as
`{ref,kind,a,b,value,gate}[]`. Branch kinds are `R`, `L`, `C`, `D` and `S`.
The terminal IDs are `a` and `b`. Ground is `0`. `signals` lists
`{vector,label,unit}` entries for `v:<node>`, `v:<pair ID>`, `i:<ref>` on resistors or
inductors, `source:<source ID>` for delivered current, `duty:<primary gate>`
and `gate:<gate>`. The first four forms are analog inputs.
`initialSignals` lists eligible capacitor nodes and inductors. The numeric
form can be incomplete before Run. Invalid text makes `config` null.
Use `selected` to display up to 32 distinct recorded probes or block IDs.

### PowerConfig

Every field is required in a complete configuration. Use finite SI values,
duty fractions in [0, 1] and phase in turns in [0, 1). Omitted sections
in a partial update keep their current values. Arrays can be empty except
`probes`. Supply at least one source or initial state.

| Field | Constraints |
| --- | --- |
| `frequency`, `cycles`, `stepsPerCycle`, `sampleStep`, `windowCycles` | Common carrier 1 Hz to 2 MHz, 1–40,000 cycles, 4–512 steps per cycle, a sample strictly inside a cycle, and 0–`cycles` measurement cycles. Counts and indices are integers. |
| `onResistance`, `diodeDrop` | 1 µΩ to 100 Ω and 0–20 V. |
| `sources` | Up to 8 rows `{id,kind,positive,negative,shape,value}`. IDs `S1` through `S8`. Kind `voltage` or `current`. Shape `dc` needs no extra fields. `step` also requires `atCycle,final`. `sine` and `rectified` require `frequency,offset,phase` and at least four grid steps per source period. |
| `pairs` | Up to 8 differential voltages `{id,positive,negative}` with distinct IDs `V1` through `V8`. The two terminal IDs must differ. |
| `loads`, `initial` | Up to 8 `{positive,negative,resistance,atCycle}` and 32 distinct `{signal,value}`. `atCycle` is an integer from 1 through `cycles - 1`. Terminals must be distinct. |
| `blocks` | Up to 16 ordered control blocks with distinct IDs `B1` through `B16`. Inputs reference analog signals or earlier blocks. ADC inputs are analog only. |
| `pwm` | Up to 8 `{gate,complement,drive,duty,phase,deadTime}`. Use an empty complement for a single gate. Dead time is zero for a single gate and less than half a period for a pair. Empty drive selects fixed duty. Otherwise bind a block with output bounds in [0, 1]. Duty sets the initial compare. |
| `probes` | 1–16 distinct signal IDs from `signals`. Block outputs are automatic. |

Each block has `id` and `kind` plus exactly the listed fields.

| Kind | Fields |
| --- | --- |
| `adc` | `input,low,high,bits,average,initial`. Resolution 2–24 bits and moving mean 1–40,000 samples. |
| `pi` | `input,reference,target,kp,ki,low,high,initial,ramp`. Empty reference selects a constant target. Otherwise target scales the reference. At least one gain is nonzero. Ramp is 0–`cycles`. |
| `math` | `input,operation,other,gain,offset,low,high`. Use empty `other` for `gain` and `abs`. Bind another input for `add`, `subtract`, `multiply` or `divide`. |
| `sine` | `value,frequency,offset,phase`. Value is peak amplitude. |

The [settings schema](../../plugins/power-simulation/domain/settings.ts) also
bounds levels and gains. The [compiler](../../plugins/power-simulation/domain/plan.ts)
accepts up to 160 participating symbols, 64 branches, 32 non-ground nodes,
8 gate nets, 12 switches including diodes and load steps, and 48 state rows.
A run has at most 200,000 intervals, 8,000,000 state samples and 1,000,000
recorded values including control outputs.

The HTTP-only `PowerResult` contains `values` in probe order with
`cycles * stepsPerCycle + 1` finite samples per probe, `outputs` with one
value per block per cycle and `clipped` with a count per block (zero for
non-ADCs). Raw gate values are 0 or 1. Raw duty is a fraction. The viewer,
measurements and summary report gates and duty in percent. Summary contains
`samples,start,end,traces,clipping`. Each probe row has
`vector,mean,rms,min,max,peak,peakToPeak,last` and each ADC reports `id,count`.

Desktop run and restore require a live saved-project `fileId`. The service
validates the project, rebuilds the network and compiles the ordered
bindings. Requests accept no query parameters, scripts, executable paths,
decks, solver plans or firmware. Disconnect, Stop and plugin shutdown
cancel work. A second concurrent Pulsim run receives HTTP 409.
