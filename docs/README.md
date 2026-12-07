# OpenPE documentation

Choose a workflow below. Each feature contract owns its detailed behaviour and limits. See [Contributing](../CONTRIBUTING.md) for issues and pull requests.

<!-- prettier-ignore -->
| Work | Read |
| --- | --- |
| Install, develop, check or package | [Setup and development](DEVELOPMENT.md) |
| Use the workspace and its controls | [Design](../DESIGN.md) |
| Edit PCB layout or CAD in Assembly | [Layout and Assembly](LAYOUT.md) · [ERC, DRC and ARC](DESIGN-RULES.md) |
| Save, export or inspect native files | [KiCad 10 native format](FORMAT.md) · [Version history](VERSION-HISTORY.md) |
| Run electrical, thermal or EMC analysis | [SPICE](SIMULATION.md) · [Layout Thermal](THERMAL.md) · [PCB parasitics](LAYOUT.md#layout-parasitics) · [Power Integrity](LAYOUT.md#power-integrity) · [EMC Analysis](EMC.md) |
| Explore reference designs and resources | [Examples](EXAMPLES.md) · [EMC Flyback](EMC-FLYBACK.md) · [Datasheets](DATASHEETS.md) · [Libraries and licenses](LIBRARIES.md) |
| Configure bundled features or provider plugins | [Plugins](PLUGINS.md) |
| Understand or extend the implementation | [Architecture](ARCHITECTURE.md) · [Diagram](../assets/architecture.drawio) · [Core](CORE.md) · [API](API.md) |

## Coverage and limits

OpenPE uses the native KiCad 10 format for local projects, including manual PCB placement and routing. [Native format](FORMAT.md) owns supported records, PCB admission and Save behavior. Model CAD has its own [documented operation bounds](LAYOUT.md#model-cad). General CAD/model import, complete KiCad ERC/DRC parity, autorouting and production qualification are outside its scope.

Review CAM and assembly files before manufacturing. [Manufacturing export](FORMAT.md#manufacturing-export)
