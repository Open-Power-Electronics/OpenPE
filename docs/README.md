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

- [Run from source](DEVELOPMENT.md#run-from-source), [run checks](DEVELOPMENT.md#checks-and-generation), [build locally](DEVELOPMENT.md#packaging) or [prepare a release on GitHub](DEVELOPMENT.md#release-candidates).
- Find [focused tests](ARCHITECTURE.md#verification) and [regression fixtures](../tests/fixtures/README.md).
- Read [Architecture](ARCHITECTURE.md), [Core](CORE.md), [API](API.md) and [Plugins](PLUGINS.md) before extending the workbench.
- See [Contributing](../CONTRIBUTING.md) to report issues or submit changes.

## Coverage and limits

OpenPE uses the native KiCad 10 format for local projects, including manual PCB placement and routing. [Native format](FORMAT.md) owns supported records, PCB admission and Save behavior. Model CAD has its own [documented operation bounds](LAYOUT.md#model-cad). General CAD/model import, complete KiCad ERC/DRC parity, autorouting and production qualification are outside its scope.

Review CAM and assembly files before manufacturing.
