# OpenPE API reference

[Documentation](README.md)

Start with [`capabilities.list`](api/contract.md#selective-discovery) on the mounted project. The Uniform API exposes the commands and queries currently available to the GUI and Agent. Plugin lifecycle and lazy views affect registration. The authenticated HTTP service and Electron bridge have separate interfaces for transport, persistence and host operations.

## Find an interface

| Task | Reference |
| --- | --- |
| Discover a command, validate input or handle a result | [Host methods](api/contract.md#host-methods) · [Validation](api/contract.md#validation-and-lifecycle) · [Notation](api/contract.md#common-notation-and-data) · [Worked examples](api/contract.md#examples) |
| Open or edit a project | [Project and Source](projects/API.md) · [Workbench, history and files](projects/API.md#workbench-and-history-capabilities) |
| Edit a sheet | [Schematic commands and queries](schematic/API.md) · [Tags](schematic/API.md#component-tags) · [Net deletion](schematic/API.md#net-deletion) |
| Find and edit parts | [Libraries, placement and models](components/API.md) · [Symbol and footprint drawing](components/drawing-api.md) |
| Edit a board or assembly | [Layout](layout/API.md) · [Component STEP models](assembly/API.md#component-step-models) · [Model CAD](assembly/API.md#model-cad-capabilities) |
| Set constraints and inspect reports | [Pad placement](rules/API.md#pad-placement-capabilities) · [Component rules](rules/API.md#component-rules) · [Rule checks](rules/API.md#rule-check-queries) |
| Enable a plugin or run a study | [Lifecycle](plugins/API.md) · [PE Layout Skill](plugins/API.md#pcb-design-guidance) · [SPICE](plugins/SIMULATION-API.md#spice-capabilities) · [Pulsim](plugins/SIMULATION-API.md#pulsim-capabilities) · [Layout analyses](plugins/ANALYSIS-API.md) |
| Connect an Agent | [Providers](agent/README.md) · [Discovery routes](api/http.md#agents-and-conversations) · [Tools and review](agent/tools.md) · [Requests and events](agent/chat.md) · [Sessions and models](agent/sessions.md) |
| Call the local service | [HTTP routes](api/http.md) · [Analysis requests and streams](plugins/SERVICE.md) · [Browser preview](api/preview.md) |
| Use the desktop host | [Electron methods and events](api/electron.md) · [Native project operations](projects/desktop.md) |
| Find the implementation | [Source files and maintenance](api/contract.md#sources-and-maintenance) |

## GUI and Agent coverage

Registrations cover Core, host, built-in features and installed runtime plugins. A capability ID is distinct from an HTTP route or a method on `window.openpe`. Task-level automatic layout, arbitrary FEM inputs, analytical-model execution, OpenSCAD import or execution and runtime Skill loading have no registered API.

Both clients share preparation and transactions for the operations below.

| GUI work | Agent route | Shared boundary |
| --- | --- | --- |
| Schematic symbol drawing, placement, Properties, wiring, connected pickup, copy/paste and removal | `schematic.*`, `part.*`, `library.*` | Validated Core edit; original identities/connections retained, copies receive fresh identities |
| PCB footprint drawing, placement, routing, pickup, Properties, zones and board drawings | `layout.*` | Shared geometry and undo, with [footprint positioning rules](layout/drag.md#connected-footprint-drag) |
| Model CAD and component model selection | `modelCad.*`, `enclosure.exportStep`, `layout.model.*` | Exact host-prepared geometry/resource identities, then Core validation |
| Electrical, PCB and Assembly preview checks, severities and native board minima | `schematic.erc`, `layout.drc`, `workbench.rules.*`, `layout.drc.settings` | Same applied settings and checks, with native minima edits in Core |
| Component tags | `part.tags.get`, `part.tags`, `schematic.tags.assign`, `project.tags.delete` | Shared validation and one undoable edit per component, sheet assignment batch or whole tag deletion |
| Net deletion | `project.net.delete.preview`, `project.net.delete` | Review and remove linked schematic and PCB connections in one edit |
| Project component clearance and component placement rules | `part.rules.get`, `part.rules`, `layout.drc.settings` | Shared component rule preparation, native settings and whole-project undo |
| Pad placement rules | `pad.rules.get`, `pad.rules.list`, `pad.rules` | Shared rule validation, native PCB object IDs and whole-project undo |
| SPICE, Pulsim and Layout Thermal settings, probes, Run/Stop and results | `simulation.*`, `powerSimulation.*`, `thermal.*`, `part.spiceModel.*`, `part.sourceType` | Same mounted plugin handlers, saved-destination gates and automatic verified result restoration |
| Layout Parasitics, Power Integrity and EMC Analysis | `parasitics.*`, `powerIntegrity.*`, `emc.*` | Evidence from accepted board data and shared plugin validation |
| Native Source, Save/Save as, export and local history | `workbench.sourceFile`, `source.*`, `project.save`, `project.export`, `workbench.export*Image`, `versions.*` | Same Source/revision gates, native grants and history restoration |
| New/open/example/close/Explorer and ordinary project text | `project.new/open/openExample/close/reveal`, `project.examples`, `project.files.*` | Origin-bound workspace actions and existing file drafts/native pickers |
| Search and reading in the chosen project folder | `project.folder.*` | Read-only host queries over the folder from the project context menu |

Model contents and logs remain unavailable to Agents, including explicit project-file reads/writes. Ordinary files are never added automatically to Agent context. Credentials, unrelated projects and arbitrary host paths remain outside these interfaces. Display settings and provider/plugin management are separate from this parity scope. Compatible runtimes for all Workbench Agents use the same scoped tools. See [Agent tools](agent/tools.md) for provider transport limits.
