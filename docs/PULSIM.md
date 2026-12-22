# Pulsim switching simulation

[Pulsim](https://github.com/lgili/Pulsim/tree/e292ab0cc8460c5c8c651b5f77416ffc38fb8f8a)
is OpenPE's built-in power electronics plugin, `power-simulation@openpe`.
The schematic determines the circuit. The analysis panel adds sources,
control blocks, load steps and probes. Component Properties owns gate
assignments and initial conditions.
One compiler and one solver handle passive networks, open-loop switching
and sampled feedback. SPICE and Pulsim have independent settings, model
support, runs and result folders.

## Run a circuit

1. In **Schematic → Properties → Setup**, assign **#Pulsim** to each participating
   symbol, including ground. Save the project. Open **Pulsim** from the Plugins
   group. Enable it in **Plugins** if necessary. Check **Circuit** for
   the branch references and terminals derived from the current sheets.
2. Use **Add source** to connect voltage or current between any two analog
   nodes, including ground. Choose DC, Step, Sine or Rectified sine.
   **Properties → Pulsim → Initial state** can also excite a passive discharge with no sources.
   To read a floating load, use **Differential voltages** to define a
   positive and negative terminal. The difference is available as an
   analog input or probe without adding a branch to the circuit.
3. For an open-loop test set fixed duty for each gate net. For feedback,
   choose **Add control block**, select an ADC input, then add a PI controller
   that reads that ADC. Set the target, gains and limits. In each switch’s **Properties → Pulsim → PWM outputs**
   select the PI block as the gate's **Drive**. Use **Complement** and
   **Dead time** for a pair. A second pair can use another drive and phase.
4. Choose **Recorded signals** and the **Transient** time grid. Optionally add
   a parallel resistance between two nodes under **Load steps**. Each load
   connects at its specified cycle and stays connected.
5. Select **Run**. Choose a measured signal, inspect the traces and compare
   controller commands with the latched duty and actual gate states. Check ADC
   clipping and repeat with finer steps before relying on peaks or ripple.

A new form has no sources, zero fixed duty on each gate and a first node
voltage probe. Recheck connections when editing a design. A missing signal
or gate stays visible as unavailable until reassigned or removed.
Controls belong to the analysis session. Change component values and wiring
in Schematic. See [capabilities](API.md#pulsim-capabilities) for the settings
schema and Agent operations.

## Schematic models

The compiler uses participating pins and actual sheet connectivity, including
labels and hierarchical ports. Only members of the [#Pulsim tag](FORMAT.md#component-tags) participate. Switches on one gate share the PWM channel. Initial current belongs to an inductor. Initial voltage belongs to a capacitor node and is shared by branches on that node. Unavailable bindings remain in the analysis panel for repair. Participating symbols must be annotated, unambiguous and free of
no-connect markers on simulated pins. Use a single ground net. An analog
node ID is its first participating branch `ref.pin` in lexical order.
Ground is `0`. Gate nets use their first switch reference. Display names
help identify nets. The IDs determine bindings.

| Supported KiCad symbols | Electrical interpretation |
| --- | --- |
| `Device:R`, `R_Small`, `L`, `L_Small`, `C`, `C_Small`, `C_Polarized` in Device | Linear elements, positive current from pin 1 to 2. Read R, L or C from the schematic value. |
| `Device:D`, `D_Small`, `D_Schottky`, `D_Schottky_Small` in Device | Piecewise-linear diode from anode (2) to cathode (1) with a shared drop and on resistance. |
| `Transistor_FET:Q_NMOS_` with any permutation of `GDS` | Bidirectional resistive switch from drain to source with an isolated logic gate. Add any required freewheel or body diode explicitly. |
| `power:GND`, `Simulation_SPICE:0` | Common reference. |
| Single-pin `power:` power-input labels and `power:PWR_FLAG` | Native net names and ERC declarations. These supply no electrical excitation. |
| `Connector_Generic:Conn_01x01` through `Conn_01x16` | Terminals only. A source must bind to actual branch nodes. |

Parallel switches can share a gate net. A gate cannot also be an analog
node or ground. Every gate group needs exactly one PWM assignment.
The compiler rejects unsupported participating parts, shorted branches,
loops of ideal voltage sources and analog nodes without a structural path
to ground. The structural check cannot guarantee a well-conditioned solve
under every switching state.

Resistance spans 1 µΩ to 1 GΩ, inductance 1 pH to 1 kH and capacitance
1 fF to 1 kF. The off conductance is 1 nS for switches and diodes and
1 pS for disconnected step loads. The model omits semiconductor charge,
reverse recovery, magnetics saturation, parasitic extraction, temperature
and device losses beyond the stated conduction model. SPICE library models
and SPICE heat or DC import paths remain separate. A successful transient
does not qualify hardware or verify a particular MCU or board.

## Signals and timing

The native adapter builds a Pulsim 3.1.0 topology and lazy PWL state-space
cache from the typed network. The solver receives the carrier edges, source
jumps and switched loads. A voltage source sets positive minus negative
terminal voltage. Positive current is delivered into the positive node and
returns through the negative node. A sine uses offset plus peak amplitude
times `sin(2π(ft + phase))`. Rectification applies absolute value to the sine
before amplitude and offset. A source step at cycle `k` occurs at
`k / frequency`. The row exactly at the jump records the left limit.
The next integration step uses the new level.
Initial node voltages on capacitor terminals and inductor currents seed the
stored energy. Other initial state entries default to zero. The initial
algebraic solution may be constrained by ideal sources.

One controller invocation occurs per period of the common carrier, at
`(cycle + sampleStep / stepsPerCycle) / frequency` from cycle zero. Blocks
execute in their displayed order. A block can use an analog value or an
earlier output where indicated. This permits cascaded loops and independent
control channels in the same circuit.

- **ADC** samples one analog input, clips it to the selected interval and
  rounds to the nearest of `2^bits` levels. It returns the reconstructed
  physical value with an optional moving mean. The initial mean fills the
  history before real samples replace it.
- **PI controller** uses a constant setpoint or scales an input reference.
  A nonzero ramp multiplies it by `min(1, (cycle + 1) / ramp)`. Pulsim's PI
  integrates the error by the trapezoidal rule with conditional anti-windup,
  an integral preload and output limits.
- **Arithmetic** passes through, takes the absolute value of, adds,
  subtracts, multiplies or divides inputs. Gain and offset apply before
  clamping. Division by zero fails the run.
- **Sine generator** samples the sine at the controller clock. Its frequency
  must be less than half that clock rate.

The sawtooth PWM compares a duty fraction from 0 to 1. A fixed channel holds
its configured duty. A driven channel starts at that duty and latches each
new command at its first carrier start strictly after sampling. Phase is a
fraction of a turn. Complementary outputs share the command and use a dead
time in seconds. Very narrow pulses may fall between recorded grid points.

## Results

The available probes include node and differential voltages, resistor and inductor currents,
source delivery currents, latched PWM duties and individual gate states.
Record 1–16 probes. The viewer shows duty and logic in percent. It holds
every control block output from its sample time, showing zero before the
first update. ADC outputs use their input unit. Other block outputs use
the configured numeric scale.

For each recorded probe the summary computes time-weighted mean and RMS
by trapezoidal integration on the recorded grid, minimum, maximum and
peak-to-peak over the selected final cycles. A window of zero starts at
the first grid point at or after 80% of the duration. Absolute peak covers
the full interval. The summary also gives the final value and out-of-range
sample counts per ADC. Clipping is counted before quantization.

The desktop host verifies a saved-project grant, the current schematic
fingerprint, settings, network and solver identity. It atomically publishes
one checksummed `openpe-pulsim-v1` record in
`power-simulation/<native-stem>.manifest.json` (maximum 28 MiB). A completed
run replaces the previous valid record for that stem. Damaged records, links
and unrelated files stay protected. Reopening checks the record without
solving or downloading. Edited drafts take priority. Mismatching results
stay hidden. Browser previews retain results only in memory. Settings and
runs stay outside the design, dirty state, recovery and undo.

Stop, closing the panel, leaving the active schematic, disabling the plugin
or disconnecting cancels active work. Only completed results are retained.
The host owns a separate single-run lock, verifies the packaged binary,
executes a private copy with a versioned numeric input protocol and removes the
temporary files. No user-supplied program, path, netlist or script is accepted.

## MCU adapter boundary

[controller.hpp](../plugins/power-simulation/native/controller.hpp) defines the
in-process C++ `openpe::Controller::exchange` contract. A fresh controller owns
its state for one run. Each `Sample` carries the cycle, simulation time, period,
ordered analog values, ADC codes and scales, and PWM port descriptors with
the gate indices, latch deadlines, phase, dead time, enabled state and applied
duty. A trusted device adapter could advance through the sample trigger in
simulated time and return one enable and compare value per port, plus the
declared telemetry values. The boundary checks dimensions, finite values
and duty bounds. A disabled port drives both gates off when latched.

The shipped implementation is the [control block graph](../plugins/power-simulation/native/control-graph.hpp).
MCU execution requires a device adapter, firmware loader, peripheral mapping,
timing model and separate validation. The plugin currently has no CPU emulator
or runtime code extension.

See [development](DEVELOPMENT.md#pulsim-build) for preparation and opt-in
numerical checks. [Test circuits](../tests/fixtures/pulsim.ts) exercise a
damped LC filter, different step-up and step-down networks, a two-leg inverter
and cascaded current and voltage regulation through the same interface.
