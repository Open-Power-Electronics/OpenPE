<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="public/brand/openpe-lockup-dark.png">
    <img src="public/brand/openpe-lockup.png" alt="OpenPE" width="350">
  </picture>
</p>

<p align="center">
  <a href="https://github.com/Open-Power-Electronics/OpenPE/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/Open-Power-Electronics/OpenPE/ci.yml?branch=main&style=flat-square&label=CI" alt="CI status"></a>
  <a href="https://github.com/Open-Power-Electronics/OpenPE/releases"><img src="https://img.shields.io/github/v/release/Open-Power-Electronics/OpenPE?include_prereleases&style=flat-square&label=release" alt="Latest release"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-Apache--2.0-blue?style=flat-square" alt="Apache-2.0 license"></a>
  <img src="https://img.shields.io/badge/platform-Windows%20x64%20%7C%20macOS%20arm64%20%7C%20Linux%20x64-lightgrey?style=flat-square" alt="Windows x64, macOS arm64 and Linux x64 installers">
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

OpenPE · Electrical Engineering Studio is an open-source desktop app for power-electronics design built on [native KiCad 10 project files](docs/FORMAT.md). The Agent conversation sits on the left. The right side shows Schematic, Layout, Assembly and Source for the same local project.

![OpenPE with the EMC Flyback layout open and transformer T1 selected](assets/readme/workspace.webp)

OpenPE bundles OpenCASCADE, ngspice, Gmsh and Elmer. Manual editing and supported simulation work without an Agent. General KiCad import, complete ERC/DRC parity, autorouting and production qualification are outside the [supported scope](docs/README.md#coverage-and-limits).

## Highlights

<table>
  <tr>
    <td width="33%" valign="top">
      <img src="assets/readme/schematic-simulation.jpg" alt="OpenPE schematic of an optocoupler and TL431 feedback loop beside a VOUT transient waveform">
      <p><b>Schematic and simulation.</b> Edit the circuit, draw custom symbols and run a supported ngspice transient.</p>
    </td>
    <td width="33%" valign="top">
      <img src="assets/readme/pcb-layout.jpg" alt="OpenPE PCB layout comparison of copper around D3, D7, C18 and C19">
      <p><b>PCB layout.</b> Place and route the board manually. Draw custom footprints and their 3D STEP models in the editor or with an Agent.</p>
    </td>
    <td width="33%" valign="top">
      <img src="assets/readme/model-cad.jpg" alt="OpenPE Assembly view of an enclosure with its lid raised over a populated board">
      <p><b>Assembly.</b> Inspect the populated board in 3D, draw CAD solids around it and export the enclosure as STEP.</p>
    </td>
  </tr>
</table>

## Features

- **Native KiCad 10 files.** Edit `.kicad_pro`, `.kicad_sch` and `.kicad_pcb` in Source and save a portable project with its supporting assets. Save retains the bytes of unchanged native files.
- **Local checks and fabrication files.** Run read-only ERC, DRC and Assembly Rule Check (ARC) and export supported Gerber X2, Excellon and board-outline DXF files without installing KiCad. See the [design rules](docs/DESIGN-RULES.md) and [export coverage](docs/FORMAT.md#manufacturing-export).
- **One project, four views.** Schematic, Layout, Assembly and Source share one native project. Applied design edits share one undo history.
- **Hierarchical schematics.** Connect pages with sheet pins, navigate using the sheet path or tree, and synchronize packages and nets across sheets into Layout. [Native hierarchy limits](docs/FORMAT.md#schematic-hierarchy)
- **Draw component.** Use Symbol for the schematic symbol, Footprint for pads and artwork, and Model for the component’s STEP geometry. Inspect the populated board in Assembly.
- **Local Agents.** Discuss the open project and request edits from an Agent you already run.
- **Built-in analysis.** Simulation, board temperature, parasitics, DC power integrity and EMC review run as plugins on the same project.
- **Local by default.** Manage independent projects and conversations, recover design drafts and compare local Git history.

## Agents

OpenPE connects to Agent runtimes you install separately. Supported runtimes share the same scoped workbench access.

| Agent | Access |
| --- | --- |
| Codex | Scoped tools on the open schematic, PCB layout, CAD in Assembly and supported simulation |
| Claude Code | Scoped tools on the open schematic, PCB layout, CAD in Assembly and supported simulation |
| DeepSeek Harness | Scoped tools on the open schematic, PCB layout, CAD in Assembly and supported simulation |
| Pi | Scoped tools on the open schematic, PCB layout, CAD in Assembly and supported simulation |

[Raw KiCad mode](DESIGN.md#settings-and-appearance) pauses the workbench and sends selected native files from a chat-only view. Projects stay on disk as native KiCad files. The provider you choose receives the prompts and context you send. See [Agent tools](docs/API.md#agent-tools).

## Built-in plugins

| Plugin | What it does | Limits |
| --- | --- | --- |
| [SPICE Simulation](docs/SIMULATION.md) | Runs supported transients and shows waveforms | Bundled ngspice 47; not production validation |
| [Layout Thermal](docs/THERMAL.md) | Estimates steady PCB temperature with Gmsh and Elmer | Board temperature, not junction temperature; no airflow model |
| [Layout Parasitics](docs/LAYOUT.md#layout-parasitics) | Inspects copper networks, measures between terminals and produces SPICE subcircuits or adds an editable R/L block to the project schematic | Ideal pads and branch self partial inductance |
| [EMC Analysis](docs/EMC.md) | Reviews PCB geometry for EMC risks and records reports | A design review, not an emission or compliance verdict |
| [Power Integrity](docs/LAYOUT.md#power-integrity) | Solves DC voltage drop on the supply and return paths and shows load voltages, copper loss and per-layer voltage and current density maps | One ideal source and up to 16 constant-current loads |
| PE Layout Skill | Gives Agents power-electronics PCB design guidance | Guidance only; not an autorouter |

You can also install a local JavaScript plugin with declared inputs and optional project read access. See the [plugin SDK](docs/PLUGINS.md#plugin-packages-and-sdk).

## Install

| Platform | Installer | Status |
| --- | --- | --- |
| Windows x64 | `OpenPE-0.2.2-x64.exe` | v0.2.2 Beta, unsigned |
| macOS arm64 | `OpenPE-0.2.2-arm64.dmg` | v0.2.2 Beta, ad hoc signed, not notarized |
| Linux x64 | `OpenPE-0.2.2.AppImage` or `openpe_0.2.2_amd64.deb` | v0.2.2 Beta, Debian 13 or equivalent with glibc 2.41+ |

Download the installer for your platform from [Releases](https://github.com/Open-Power-Electronics/OpenPE/releases). All installers include ngspice, Gmsh and Elmer. See the [installation guide](docs/DEVELOPMENT.md#install-the-app) for first launch and host requirements, and [Desktop updates](docs/DEVELOPMENT.md#desktop-updates) for eligible installations.

### Run from source

Requires Node.js 24 and Git. On Linux x64, follow the [solver build steps](docs/DEVELOPMENT.md#maintainer-solver-builds) after `npm ci` and before `npm run dev`.

```sh
git clone https://github.com/Open-Power-Electronics/OpenPE.git
cd OpenPE
npm ci
npm run libraries:download
npm run dev
```

The [development guide](docs/DEVELOPMENT.md#run-from-source) also covers browser mode, offline solver preparation, checks and packaging.

## Documentation

| I want to | Read |
| --- | --- |
| Install or run OpenPE | [Setup and development](docs/DEVELOPMENT.md) |
| Know what is supported | [Coverage and limits](docs/README.md#coverage-and-limits) |
| Start from an example | [Examples](docs/EXAMPLES.md) |
| Edit the PCB and its 3D assembly | [Layout and Assembly](docs/LAYOUT.md) |
| Run simulation or thermal analysis | [SPICE Simulation](docs/SIMULATION.md), [Layout Thermal](docs/THERMAL.md) |
| Review EMC | [EMC Analysis](docs/EMC.md) |
| Write a plugin | [Plugins](docs/PLUGINS.md) |
| Understand the system | [Architecture](docs/ARCHITECTURE.md) |
| Browse everything | [Documentation index](docs/README.md) |

## Contributing

Bug reports are welcome through [GitHub issues](https://github.com/Open-Power-Electronics/OpenPE/issues). Code changes currently come from the OpenPE core team. See [Contributing](CONTRIBUTING.md).

## Team

OpenPE is developed by contributors from leading universities around the world.

**Authors:** Xiao Yang · Yukang Zhu · Wenhao Deng · Tian Xia · Chengmin Li · Dongsheng Yang · Tailin Wu

**Universities:** University of California, Berkeley · University of California, Los Angeles · Massachusetts Institute of Technology · University of Glasgow · Eindhoven University of Technology · Westlake University

## Acknowledgements

OpenPE builds on KiCad file formats, ngspice, Open CASCADE, Gmsh and Elmer. Their notices are in [`public/licenses/`](public/licenses/).

## License

[Apache-2.0](LICENSE). Third-party assets retain their licenses and attribution.
