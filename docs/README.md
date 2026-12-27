# OpenPE documentation

## Using OpenPE

Read the [v0.3.0 upgrade notes](releases/v0.3.0.md#before-upgrading) before opening older projects with Assembly data.

<!-- prettier-ignore -->
| Work | Read |
| --- | --- |
| Get started | [Install](DEVELOPMENT.md#install-the-app) · [Workspace controls](../DESIGN.md) · [Examples](EXAMPLES.md#catalog) · [Component selection](EXAMPLES.md#catalog-parts-and-project-guides) · [Six SPICE experiments](SIMULATION.md#power-hardware-transients) · [EMC Flyback](EMC-FLYBACK.md) · [Boost PFC](PFC-BOOST-STM32.md) · [Power hardware](POWER-EXAMPLES.md) |
| Work with an Agent | [Conversation](../DESIGN.md#agent-conversation) · [Attachments](API.md#chat-attachments) · [Tools and providers](API.md#agent-tools) |
| Edit circuits and components | [Schematic](../DESIGN.md#schematic-canvas) · [Sheet hierarchy](FORMAT.md#schematic-hierarchy) · [Libraries](LIBRARIES.md) · [Datasheets](DATASHEETS.md) |
| Inspect and edit a board | [Layout](LAYOUT.md#layout-tools-and-navigation) · [Tags and nets](../DESIGN.md#properties-visualization-and-selection) · [Assembly](LAYOUT.md#assembly-rendering-and-lifetime) · [Model CAD](LAYOUT.md#model-cad) |
| Check and analyze a design | [ERC, DRC and ARC](DESIGN-RULES.md) · [SPICE](SIMULATION.md) · [Pulsim](PULSIM.md) · [Layout Thermal](THERMAL.md) · [PCB parasitics](LAYOUT.md#layout-parasitics) · [Power Integrity](LAYOUT.md#power-integrity) · [EMC Analysis](EMC.md) |
| Save, compare and export | [KiCad 10 files and Source](FORMAT.md) · [Version history](VERSION-HISTORY.md) · [Manufacturing files](FORMAT.md#manufacturing-export) |

## Developing OpenPE

<!-- prettier-ignore -->
| Task | Start here |
| --- | --- |
| Set up a checkout | [Desktop](DEVELOPMENT.md#run-from-source) · [Browser](DEVELOPMENT.md#browser-development) · [Local artifacts](DEVELOPMENT.md#workspace-artifacts) |
| Extend the workbench | [Architecture](ARCHITECTURE.md) · [Core](CORE.md) · [API](API.md) · [Plugins](PLUGINS.md) |
| Work on rendering and geometry | [2D WebGPU and SVG](ARCHITECTURE.md#shared-2d-drawing) · [Airwires](LAYOUT.md#airwires-and-copper-display) · [Assembly](LAYOUT.md#assembly-rendering-and-lifetime) · [Rust module and workers](ARCHITECTURE.md#process-and-trust-boundaries) |
| Measure performance and size | [Build and compare](DEVELOPMENT.md#performance-and-size-checks) · [Interaction latency](LAYOUT.md#interaction-latency-measurements) · [Generated files](ARCHITECTURE.md#storage-and-build-boundaries) |
| Maintain examples | [Home thumbnails](EXAMPLES.md#thumbnail-and-project-data) · [Native projects](EXAMPLES.md#original-project-directories-and-portable-assets) · [Regeneration](EXAMPLES.md#regeneration-and-resource-preparation) |
| Verify changes | [Commands](DEVELOPMENT.md#checks-and-generation) · [Focused checks](ARCHITECTURE.md#verification) · [Fixtures](../tests/fixtures/README.md) · [Contributing](../CONTRIBUTING.md) |
| Build and release | [Package contents](ARCHITECTURE.md#storage-and-build-boundaries) · [Host installers](DEVELOPMENT.md#packaging) · [Release candidates](DEVELOPMENT.md#release-candidates) |

## Coverage and limits

OpenPE uses the native KiCad 10 format for local projects, including manual PCB placement and routing. [Native format](FORMAT.md) owns supported records, PCB admission and Save behavior. Model CAD has its own [documented operation bounds](LAYOUT.md#model-cad). General CAD/model import, complete KiCad ERC/DRC parity, autorouting and production qualification are outside its scope.

Review CAM and assembly files before manufacturing.
