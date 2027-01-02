<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="public/brand/openpe-lockup-dark.png">
    <source media="(prefers-color-scheme: light)" srcset="public/brand/openpe-lockup.png">
    <img src="public/brand/openpe-lockup.png" alt="OpenPE" width="260">
  </picture>
</p>

<p align="center">
  <a href="https://github.com/Open-Power-Electronics/OpenPE/actions/workflows/ci.yml"><picture><source media="(prefers-color-scheme: dark)" srcset="https://img.shields.io/github/actions/workflow/status/Open-Power-Electronics/OpenPE/ci.yml?branch=main&amp;style=flat-square&amp;label=CI&amp;labelColor=30363d"><img src="https://img.shields.io/github/actions/workflow/status/Open-Power-Electronics/OpenPE/ci.yml?branch=main&amp;style=flat-square&amp;label=CI" alt="CI status"></picture></a>
  <a href="https://github.com/Open-Power-Electronics/OpenPE/releases"><picture><source media="(prefers-color-scheme: dark)" srcset="https://img.shields.io/github/v/release/Open-Power-Electronics/OpenPE?style=flat-square&amp;label=release&amp;labelColor=30363d"><img src="https://img.shields.io/github/v/release/Open-Power-Electronics/OpenPE?style=flat-square&amp;label=release" alt="Latest release"></picture></a>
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

OpenPE is an open-source, AI-native desktop workbench for power electronics. Schematic, Layout, Assembly and Source work directly with your [original project files](docs/projects/README.md#project-files) and share one undo history.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/readme/workspace-dark.webp">
  <img src="assets/readme/workspace.webp" alt="EMC Flyback in OpenPE with the Agent sidebar on the left, the PCB in the center and properties for transformer T1 on the right">
</picture>

## Get started

Download OpenPE for Windows x64, macOS arm64 or Linux x64 from [GitHub Releases](https://github.com/Open-Power-Electronics/OpenPE/releases). See the [installation guide](docs/DEVELOPMENT.md#install-the-app) for requirements and first launch. You can also [run from source](docs/DEVELOPMENT.md#run-from-source).

### Open a project

- **Edit in place.** In **Open project**, choose a KiCad project (`.kicad_pro`) or board (`.kicad_pcb`). OpenPE loads the associated sheets, board, libraries and matching FreeCAD assembly (`.FCStd`) when present. A standalone board prompts for a project location on first Save.
- **Import a copy.** Use **File → Import Altium Designer…** or **Open project** for a `.PrjPcb`, `.SchDoc` or `.PcbDoc`. You can select multiple sheets and one board together. Review the [import details and limits](docs/projects/README.md#altium-designer-import) and choose a parent folder for a new editable KiCad project. The Altium originals stay unchanged.
- **Compare two views.** Choose [Split editor](docs/design/shell.md#split-editor) on the view tab row. Each side has Schematic, Layout, Assembly and Source tabs. Close either pane to return the other to full width.
- **Save your work.** Edit the project text directly in Source. **Save** writes to the current project and preserves unchanged design files byte for byte. **Save as** creates a separate working copy. See [file support and saving](docs/projects/README.md).

### Open an example

Choose an [example project](docs/examples/README.md#catalog) in **Home → Examples**. Click the star at the top left of any project card to show it first in Examples. Click again to remove the star. Home shows three Recent cards and six Examples cards by default. Swipe horizontally or use the arrows to see more. Choose a column preview in **Settings → Appearance → Home** to set the number of cards per row. Desktop opens the original files. Use **Save as** first to keep the example intact. With Git installed, OpenPE prepares [local history](docs/projects/version-history.md#per-project-opening-and-concurrency) when you open an example. Browser development opens an editable copy.

Start with the [primary loop in EMC Flyback](docs/examples/emc-flyback.md#loop-tags). Trace the same components in Schematic and Layout, then [inspect the enclosure](docs/examples/emc-flyback.md#enclosure-cad) in Assembly. The nine featured projects include the LM5116 buck, ADP1074 forward converter and LT8710 SEPIC. All nine include editable enclosures and models for [transient experiments](docs/examples/TESTBENCHES.md#power-hardware-transients). The catalog also includes nine [controller references](docs/examples/README.md#reference-circuits).

Read the [verification limits](docs/examples/README.md#verification-limits) for each design before building hardware.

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
      <p><b>Assembly.</b> Inspect the board in 3D, link solids to footprints and <a href="docs/examples/emc-flyback.md#rebuild-in-assembly">design an enclosure</a>.</p>
    </td>
  </tr>
</table>

## Work with an Agent

OpenPE detects local CLIs for Codex, Claude Code, DeepSeek Harness, Pi and Antigravity. Use **Settings → Agents** to check paths, select a trusted CLI or restore automatic detection. Sign in through your provider.

Compatible Agents use [scoped tools](docs/agent/tools.md) to inspect the current project, propose schematic, PCB and Assembly edits, and run supported simulations. In Review mode, you choose which edits to apply.

**Toggle sidebar** hides or shows the conversation and keeps your draft.

Type `@` to reference a component, net or sheet. Click a sent reference to locate it. Type `/` at the start of a line to start a session or stop generation.

Use **Attach files**, drag files into chat or paste a screenshot. Preview images, extracted PDF text and supported UTF-8 files before sending. See [attachment limits](docs/agent/chat.md#chat-attachments).

[Direct Mode](docs/agent/README.md#direct-mode) lets you share selected native files in chat only. Your provider receives the prompts and context you send.

Editing and [supported simulations](docs/README.md#analysis) work without an Agent. OpenPE bundles Open CASCADE, ngspice, Pulsim, Gmsh and Elmer.

## Features

- **Local checks and fabrication files.** Run read-only [ERC, DRC and Assembly Rule Check (ARC)](docs/rules/README.md) and [export Gerber X2, Excellon and board-outline DXF](docs/projects/export.md#manufacturing-export) without installing KiCad.
- **Hierarchical schematics.** Reuse child sheets with distinct references per instance. Navigate by path or tree, check pin and port mismatches with ERC, and sync footprints and nets to Layout. [Hierarchy limits](docs/projects/electrical.md#schematic-hierarchy)
- **Draw component.** Use Symbol for schematic symbols, Footprint for pads and artwork, and Model for STEP geometry. Model and Assembly share [sketch, extrusion, cut and edge tools](docs/assembly/cad.md).
- **Layout teardrops.** Add, replace or remove [teardrops](docs/layout/zones.md#teardrops) at pads, vias and track width changes. Choose one net or the whole board and undo the edit in one step.
- **Tags and nets.** Assign tags in **Properties → Setup**. Use **Visualization → Tags** to trace wires, [PCB tracks and pours](docs/layout/display.md#tag-connections) across editors, or **Visualization → Nets** to follow a net’s branches. [Highlight controls](docs/design/panels.md#properties-visualization-and-selection)
- **Assembly files.** Keep the matching `.FCStd` beside the KiCad project or export STEP. Save and close before switching between OpenPE, KiCad and [FreeCAD](docs/examples/emc-flyback.md#edit-in-freecad-and-return-to-assembly).
- **Assembly inspection.** Inspect [pads and connections](docs/assembly/README.md#assembly-tag-inspection), adjust highlight transparency or [explode the view](docs/assembly/README.md#exploded-presentation) without moving parts.
- **[Assembly rendering](docs/assembly/rendering.md#render-settings-and-output).** Use Views → Render for samples, resolution and light angle. Set colours and intensity in Settings → Workspace → Render, then export a PNG.
- **Local by default.** Keep projects and conversations separate and recover drafts. Open [**Review**](docs/projects/version-history.md#review-mode) at the bottom left of Schematic, Layout or Assembly to replay human and Agent edits or compare versions. **Restore this point** returns the whole project to a completed step and permanently discards later session edits after confirmation. Commit stores one local Git snapshot and clears the submitted steps from memory.

## Built-in plugins

<!-- prettier-ignore -->
| Plugin | What it does | Limits |
| --- | --- | --- |
| [SPICE](docs/plugins/spice-simulation.md) | Runs ngspice 47 transients for components tagged #SPICE in Properties → Setup | Design analysis only. No production qualification. |
| [Pulsim](docs/plugins/power-simulation.md) | Simulates #Pulsim components with programmable sources, sampled controls and phased or complementary PWM | Limited RLC, diode and ideal switch models. No MCU firmware. |
| [Layout Thermal](docs/plugins/layout-thermal.md) | Estimates steady PCB temperature with Gmsh and Elmer | Excludes junction temperature and airflow |
| [Layout Parasitics](docs/plugins/layout-parasitics.md) | Measures terminal pairs or [tagged routes](docs/plugins/layout-parasitics.md#measuring-tagged-routes) and generates SPICE subcircuits or editable R/L blocks | Ideal pads. A single path cannot determine loop inductance. |
| [Power Integrity](docs/plugins/power-integrity.md) | Maps DC voltage and current density by layer and reports supply and return drops, load voltages and copper loss | One ideal source and up to 16 constant-current loads |
| [EMC Analysis](docs/plugins/emc-analysis.md) | Reports EMC risks in PCB geometry | No emissions or compliance assessment |
| [PE Layout Skill](docs/plugins/pe-layout-skill.md) | Guides Agents on power electronics PCB design | No autorouting |

Open [Plugins](docs/plugins/README.md) to enable or disable features and manage supported provider extensions. The [local plugin SDK](docs/plugins/SDK.md) shows how to publish a read-only command with declared inputs and optional project access.

Use **Download SPICE models** beside **Add component** on the Schematic toolbar to add [manufacturer models](docs/plugins/spice-simulation.md#download-spice-models) to your local library. In component Properties, choose a local model or a supported default, or use the sparkle button beside **File** to ask the Agent for a `.lib` file containing the model. Run requires a supported circuit and [verified models](docs/plugins/spice-simulation.md#reviewed-manufacturer-models).

SPICE saves compact waveforms by default in a new project. To import SPICE results into Power Integrity, select **Keep full waveforms** before running. See [analysis workflows and limits](docs/README.md#analysis).

## Architecture

The GUI and Agent share a [uniform API](docs/API.md). Core validates manual and approved Agent edits and records them in one undo history. [Architecture details](docs/ARCHITECTURE.md#architecture-layers)

<p align="center">
  <img src="assets/readme/architecture.svg" width="600" alt="The GUI supplies context to the Agent. Both access Core and Plugins through the Uniform API.">
</p>

OpenPE includes [offline KiCad libraries](docs/components/README.md#resources-and-preparation). Its [Rust/WebAssembly kernel](docs/architecture/repository.md#rust-and-webassembly) parses larger KiCad files and finds wire contacts in Schematic. It also checks PCB contacts and clearances, computes copper contours and builds [airwires](docs/layout/display.md#airwires-and-copper-display) in Layout. Layout and Assembly share it to triangulate board surfaces. Assembly also uses it to choose the direction of parts in exploded views and build the triangle index for Render.

Schematic and Layout use [WebGPU or SVG](docs/architecture/rendering.md). On supported copper layers, WebGPU can change highlights without rebuilding the triangles. Assembly and STEP previews require WebGPU.

## Documentation

Find a workflow in the [documentation index](docs/README.md), open an [example project](docs/examples/README.md#catalog) or choose a [plugin](docs/plugins/README.md#catalog).

[API reference](docs/API.md) · [Architecture](docs/ARCHITECTURE.md) · [Interface design](DESIGN.md) · [Development](docs/DEVELOPMENT.md)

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
