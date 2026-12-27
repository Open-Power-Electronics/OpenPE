<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="public/brand/openpe-lockup-dark.png">
    <source media="(prefers-color-scheme: light)" srcset="public/brand/openpe-lockup.png">
    <img src="public/brand/openpe-lockup.png" alt="OpenPE" width="260">
  </picture>
</p>

<p align="center">
  <a href="https://github.com/Open-Power-Electronics/OpenPE/actions/workflows/ci.yml"><picture><source media="(prefers-color-scheme: dark)" srcset="https://img.shields.io/github/actions/workflow/status/Open-Power-Electronics/OpenPE/ci.yml?branch=main&amp;style=flat-square&amp;label=CI&amp;labelColor=30363d"><img src="https://img.shields.io/github/actions/workflow/status/Open-Power-Electronics/OpenPE/ci.yml?branch=main&amp;style=flat-square&amp;label=CI" alt="CI status"></picture></a>
  <a href="https://github.com/Open-Power-Electronics/OpenPE/releases"><picture><source media="(prefers-color-scheme: dark)" srcset="https://img.shields.io/github/v/release/Open-Power-Electronics/OpenPE?include_prereleases&amp;style=flat-square&amp;label=release&amp;labelColor=30363d"><img src="https://img.shields.io/github/v/release/Open-Power-Electronics/OpenPE?include_prereleases&amp;style=flat-square&amp;label=release" alt="Latest release"></picture></a>
  <a href="LICENSE"><picture><source media="(prefers-color-scheme: dark)" srcset="https://img.shields.io/badge/license-Apache--2.0-blue?style=flat-square&amp;labelColor=30363d"><img src="https://img.shields.io/badge/license-Apache--2.0-blue?style=flat-square" alt="Apache-2.0 license"></picture></a>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://img.shields.io/badge/platform-Windows%20x64%20%7C%20macOS%20arm64%20%7C%20Linux%20x64-465363?style=flat-square&amp;labelColor=30363d">
    <img src="https://img.shields.io/badge/platform-Windows%20x64%20%7C%20macOS%20arm64%20%7C%20Linux%20x64-lightgrey?style=flat-square" alt="Windows x64, macOS arm64 and Linux x64 installers">
  </picture>
</p>

<p align="center">
  <a href="https://open-power-electronics.github.io/">Website</a> ·
  <a href="https://github.com/Open-Power-Electronics/OpenPE/releases">Download</a> ·
  <a href="docs/README.md">Documentation</a> ·
  <a href="CONTRIBUTING.md">Contributing</a>
</p>

<p align="center">
  <b>English</b> · <a href="README.zh-CN.md">简体中文</a>
</p>

OpenPE is an open-source, AI-native desktop workbench for power electronics. Schematic, Layout, Assembly and Source share a local [native KiCad 10 project](docs/FORMAT.md) and a single undo history.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/readme/workspace-dark.webp">
  <img src="assets/readme/workspace.webp" alt="OpenPE with the Agent sidebar open on the left and transformer T1 selected in the EMC Flyback layout">
</picture>

## Work with an Agent

OpenPE detects local CLIs for Codex, Claude Code, DeepSeek Harness, Pi and Antigravity. Use **Settings → Agents** to check paths, select a trusted CLI or restore automatic detection. Sign in through your provider.

Compatible Agents use [scoped tools](docs/API.md#agent-tools) to inspect the current project, propose schematic, PCB and Assembly edits, and run supported simulations. In Review mode, you choose which edits to apply.

**Toggle sidebar** hides or shows the conversation and keeps your draft.

Type `@` to reference a component, net or sheet. Click a sent reference to locate it. Type `/` at the start of a line to start a session or stop generation.

Use **Attach files**, drag files into chat or paste a screenshot. Preview images, extracted PDF text and supported UTF-8 files before sending. See [attachment limits](docs/API.md#chat-attachments).

[Raw KiCad mode](DESIGN.md#settings-and-appearance) lets you share selected native files in chat only. Your provider receives the prompts and context you send.

Editing and [supported simulations](docs/README.md#coverage-and-limits) work without an Agent. OpenPE bundles Open CASCADE, ngspice, Pulsim, Gmsh and Elmer.

## Highlights

<table>
  <tr>
    <td width="33%" valign="top">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="assets/readme/primary-loop-schematic.webp">
        <img src="assets/readme/primary-loop-schematic-light.webp" alt="OpenPE schematic with C5, C6, T1, Q1 and R4 highlighted in the primary loop">
      </picture>
      <p><b>Schematic and simulation.</b> Edit circuits, draw symbols and simulate transients with ngspice or sampled control loops with Pulsim.</p>
    </td>
    <td width="33%" valign="top">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="assets/readme/primary-loop-layout.webp">
        <img src="assets/readme/primary-loop-layout-light.webp" alt="OpenPE PCB layout with the same five components, traces and copper pours highlighted">
      </picture>
      <p><b>PCB layout.</b> Place and route manually. Create footprints and STEP models yourself or with an Agent.</p>
    </td>
    <td width="33%" valign="top">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="assets/readme/model-cad.jpg">
        <img src="assets/readme/model-cad-light.jpg" alt="OpenPE Assembly render of the populated board and mounting hardware under a transparent vented cover">
      </picture>
      <p><b>Assembly.</b> Inspect the board in 3D, link solids to footprints and <a href="docs/EMC-FLYBACK.md#rebuild-in-assembly">design an enclosure</a>.</p>
    </td>
  </tr>
</table>

## Features

- **Native KiCad 10 files.** Edit `.kicad_pro`, `.kicad_sch` and `.kicad_pcb` in Source. Save keeps supporting assets and preserves unchanged files byte for byte.
- **[Altium Designer import](docs/FORMAT.md#altium-designer-import).** In desktop **File → Import Altium Designer…** or **Open project**, choose a `.PrjPcb`, a `.SchDoc` or a `.PcbDoc`. You can also select sheets and one board together. Choose a parent folder for the editable KiCad copy in a new directory.
- **Local checks and fabrication files.** Run read-only [ERC, DRC and Assembly Rule Check (ARC)](docs/DESIGN-RULES.md) and [export Gerber X2, Excellon and board-outline DXF](docs/FORMAT.md#manufacturing-export) without installing KiCad.
- **Hierarchical schematics.** Reuse child sheets with distinct references per instance. Navigate by path or tree, check pin and port mismatches with ERC, and sync footprints and nets to Layout. [Hierarchy limits](docs/FORMAT.md#schematic-hierarchy)
- **Draw component.** Use Symbol for schematic symbols, Footprint for pads and artwork, and Model for STEP geometry. Model and Assembly share [sketch, extrusion, cut and edge tools](docs/LAYOUT.md#model-cad).
- **Tags and nets.** Assign tags in **Properties → Setup**. Use **Visualization → Tags** to trace wires, [PCB tracks and pours](docs/LAYOUT.md#tag-connections) across editors, or **Visualization → Nets** to follow a net’s branches. [Highlight controls](DESIGN.md#properties-visualization-and-selection)
- **Assembly files.** Keep the matching `.FCStd` beside the KiCad project or export STEP. Save and close before switching between OpenPE, KiCad and [FreeCAD](docs/EMC-FLYBACK.md#edit-in-freecad-and-return-to-assembly).
- **Assembly inspection.** Inspect [pads and connections](docs/LAYOUT.md#assembly-tag-inspection), adjust highlight transparency or [explode the view](docs/LAYOUT.md#exploded-presentation) without moving parts.
- **[Assembly rendering](docs/LAYOUT.md#assembly-rendering-and-lifetime).** Use Views → Render for samples, resolution and light angle. Set colours and intensity in Settings → Render, then export a PNG.
- **Local by default.** Keep projects and conversations separate, recover drafts and compare local Git revisions.

## Architecture

The GUI and Agent share a [uniform API](docs/API.md). Core validates manual and approved Agent edits and records them in one undo history. [Architecture details](docs/ARCHITECTURE.md#architecture-layers)

<p align="center">
  <img src="assets/readme/architecture.svg" width="600" alt="The GUI supplies context to the Agent. Both access Core and Plugins through the Uniform API.">
</p>

## Built-in plugins

<!-- prettier-ignore -->
| Plugin | What it does | Limits |
| --- | --- | --- |
| [SPICE](docs/SIMULATION.md) | Runs ngspice 47 transients for components tagged #SPICE in Properties → Setup | Design analysis only. No production qualification. |
| [Pulsim](docs/PULSIM.md) | Simulates #Pulsim components with programmable sources, sampled controls and phased or complementary PWM | Limited RLC, diode and ideal switch models. No MCU firmware. |
| [Layout Thermal](docs/THERMAL.md) | Estimates steady PCB temperature with Gmsh and Elmer | Excludes junction temperature and airflow |
| [Layout Parasitics](docs/LAYOUT.md#layout-parasitics) | Measures terminal pairs or [tagged routes](docs/LAYOUT.md#measuring-tagged-routes) and generates SPICE subcircuits or editable R/L blocks | Ideal pads. A single path cannot determine loop inductance. |
| [EMC Analysis](docs/EMC.md) | Reports EMC risks in PCB geometry | No emissions or compliance assessment |
| [Power Integrity](docs/LAYOUT.md#power-integrity) | Maps DC voltage and current density by layer and reports supply and return drops, load voltages and copper loss | One ideal source and up to 16 constant-current loads |
| PE Layout Skill | Guides Agents on power electronics PCB design | No autorouting |

Local JavaScript plugins declare inputs and can request project read access. See the [plugin SDK](docs/PLUGINS.md#plugin-packages-and-sdk).

## Install

Download OpenPE for Windows x64, macOS arm64 or Linux x64 from [GitHub Releases](https://github.com/Open-Power-Electronics/OpenPE/releases). See the [installation guide](docs/DEVELOPMENT.md#install-the-app) for requirements and first launch.

OpenPE includes [offline KiCad libraries](docs/LIBRARIES.md#resources-and-preparation). Its Rust/WebAssembly module parses the nested structure of larger KiCad schematics and PCB files, checks PCB contacts and routing clearances, computes copper fill contours and connects separate copper islands with [airwires](docs/LAYOUT.md#airwires-and-copper-display).

Schematic and Layout use [WebGPU or SVG](docs/ARCHITECTURE.md#shared-2d-drawing). On supported copper layers, WebGPU can change highlights without rebuilding the triangles. Assembly and STEP previews require WebGPU.

### Run from source

The [source setup guide](docs/DEVELOPMENT.md#run-from-source) covers Node.js, Rust WebAssembly and platform resources.

## Documentation

The [documentation index](docs/README.md) covers editing workflows, [example projects](docs/EXAMPLES.md#catalog), analysis, native formats and architecture.

### Open an example

On the desktop, **Save** writes changes to the original example. Choose **Save as** to keep a separate copy. With Git installed, OpenPE prepares [local version history](docs/VERSION-HISTORY.md#per-project-opening-and-concurrency) when you open each example.

In the browser, opening an example loads the [selected native project](docs/EXAMPLES.md#thumbnail-and-project-data) as an editable copy.

**Home → Examples** features [EMC Flyback](docs/EMC-FLYBACK.md), [Boost PFC](docs/PFC-BOOST-STM32.md), [USB-C Buck-Boost, BLDC Inverter, Battery Balancer and LLC Converter](docs/POWER-EXAMPLES.md). Each [project](examples/) includes editable KiCad files, a routed PCB, a FreeCAD enclosure, a hardware license and credits. Select **Load more** for nine controller examples and again for [DC Electronic Load](docs/POWER-EXAMPLES.md#dc-electronic-load).

EMC Flyback, Boost PFC and BLDC Inverter use one sheet each. The other three featured projects have an overview and six child sheets.

Compare the [six enclosures](docs/POWER-EXAMPLES.md#enclosures) in **Assembly**. Select a cover to edit cuts in **Sketch** or add markings in **Properties → Appearance → Panel labels**.

The six projects include models. Open **SPICE** on any sheet to restore a matching [ngspice transient](docs/SIMULATION.md#power-hardware-transients) or select **Run** to generate results. New projects save compact curves by default. For Power Integrity, select **Keep full waveforms** before running. See `SPICE.md` for probes and assumptions, the [parts guide](docs/EXAMPLES.md#catalog-parts-and-project-guides) for `SOURCING.csv` order codes and the [LLC winding sheet](examples/llc-converter/T1-WINDING.md) for drawings and inspection records.

Review the [verification limits](docs/POWER-EXAMPLES.md#verification) before building hardware. The USB-C and motor-drive authors report no fabrication or power-on tests.

## Contributing

See [Contributing](CONTRIBUTING.md) to report issues or read about the core team’s workflow.

## Team

Contributors from universities worldwide develop OpenPE.

**Contributors:** [Xiao Yang](https://fleaxiao.github.io/) · [Yukang Zhu](https://kaynezhu.github.io/) · [Wenhao Deng](https://w3nhao.github.io/) · [Tian Xia](https://github.com/Lunar13737) · [Chengmin Li](https://www.tue.nl/en/research/researchers/chengmin-li) · [Dongsheng Yang](https://www.tue.nl/en/research/researchers/dongsheng-yang) · [Tailin Wu](https://tailin.org/)

**Universities:** Eindhoven University of Technology · Westlake University · University of California, Los Angeles · University of Glasgow · University of California, Berkeley · Massachusetts Institute of Technology

## Acknowledgements

OpenPE builds on KiCad file formats, ngspice, Pulsim, Eigen, Open CASCADE, Gmsh and Elmer. Their notices are in [`public/licenses/`](public/licenses/).

## License

[Apache-2.0](LICENSE). Third-party assets retain their licenses and attribution.
