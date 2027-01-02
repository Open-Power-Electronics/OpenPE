# OpenPE documentation

[Install OpenPE](DEVELOPMENT.md#install-the-app) · [Open a project](projects/README.md#project-files) · [Browse example projects](examples/README.md#catalog) · [Run from source](DEVELOPMENT.md#run-from-source)

[Using OpenPE](#using-openpe) · [Analysis](#analysis) · [Development](#developing-openpe) · [API reference](API.md) · [Architecture](ARCHITECTURE.md) · [Design](../DESIGN.md)

## Using OpenPE

OpenPE works directly with the original project files. **Save** writes to the current project. **Save as** creates a separate working copy. [Altium Designer import](projects/README.md#altium-designer-import) creates a new project and leaves the selected files unchanged.

For Assembly projects from versions earlier than 0.3.0, read the [Assembly upgrade guidance](projects/assembly.md#upgrading-older-assembly-projects).

| Feature | Tasks and controls | Interfaces |
| --- | --- | --- |
| [Projects and files](projects/README.md) | [Home](projects/home.md) · [Source](projects/source.md) · [Save](projects/save.md) · [History](projects/version-history.md) · [Export](projects/export.md) | [Project and Workbench](projects/API.md) · [Desktop](projects/desktop.md) |
| [Example projects](examples/README.md) | [Featured projects](examples/README.md#examples) · [Reference circuits](examples/README.md#reference-circuits) · [Testbenches](examples/TESTBENCHES.md) | [Catalog and discovery](examples/MAINTENANCE.md#catalog-identity-and-discovery) |
| [Agent](agent/README.md) | [Conversation](agent/conversations.md) · [Composer](agent/composer.md) · [Review cards](agent/reviews.md) | [Tools](agent/tools.md) · [Chat](agent/chat.md) · [Sessions](agent/sessions.md) |
| [Schematic](schematic/README.md) | [Hierarchy and connectivity](schematic/connectivity.md) · [Tags and nets](schematic/nets.md) | [Schematic API](schematic/API.md) |
| [Components](components/README.md) | [Chooser](components/chooser.md) · [Properties](components/properties.md) · [Drawing](components/drawing.md) · [Datasheets](components/datasheets.md) | [Library API](components/API.md) · [Drawing API](components/drawing-api.md) |
| [Layout](layout/README.md) | [Sync](layout/sync.md) · [Placement](layout/placement.md) · [Routing](layout/routing.md) · [Teardrops](layout/zones.md#teardrops) · [Fills](layout/zones.md) · [Measurement](layout/measurement.md) | [Layout API](layout/API.md) |
| [Assembly](assembly/README.md) | [Model CAD](assembly/cad.md) · [FreeCAD files](projects/assembly.md) · [Rendering](assembly/rendering.md) | [Assembly API](assembly/API.md) |
| [Design rules](rules/README.md) | [Project Rules and reports](rules/controls.md) · [Layout DRC](rules/drc.md) | [Rule queries and commands](rules/API.md) |
| [Plugins](plugins/README.md) | [Catalog](plugins/README.md#catalog) · [Controls](plugins/CONTROLS.md) · [Provider integrations](plugins/MAINTENANCE.md#provider-discovery-and-management) | [Plugin API](plugins/API.md) · [Local SDK](plugins/SDK.md) |

## Analysis

| Question | Tool and scope |
| --- | --- |
| Which checks apply to this design? | [ERC, DRC and ARC](rules/README.md) report supported electrical, geometric and model checks. Inspect incomplete coverage before interpreting the findings. |
| How does a circuit respond over time? | [SPICE](plugins/spice-simulation.md) runs supported ngspice transients. Try a [featured experiment](examples/TESTBENCHES.md#power-hardware-transients) or a [controller profile](examples/TESTBENCHES.md#home-profiles-and-verification-scope). |
| How do sampled controls drive switches? | [Pulsim](plugins/power-simulation.md) models control signals and switching with supported circuit elements. |
| What is the steady PCB temperature? | [Layout Thermal](plugins/layout-thermal.md) uses board geometry and prescribed or supported SPICE losses. Junction temperature is outside the model. |
| What resistance and inductance does a copper path contribute? | [Layout Parasitics](plugins/layout-parasitics.md) extracts copper networks and measures terminal pairs and tagged routes. |
| How much voltage reaches each load? | [Power Integrity](plugins/power-integrity.md) calculates DC supply and return drops, current density and copper losses. |
| Which layout features need an EMC review? | [EMC Analysis](plugins/emc-analysis.md) screens geometry and records manual findings. It cannot predict emissions or establish compliance. |

## Developing OpenPE

| Task | Start here |
| --- | --- |
| Set up a checkout | [Desktop](DEVELOPMENT.md#run-from-source) · [Browser](DEVELOPMENT.md#browser-development) · [Local artifacts](DEVELOPMENT.md#workspace-artifacts) |
| Locate code and contracts | [Architecture](ARCHITECTURE.md) · [Naming and directories](architecture/repository.md#file-names-and-test-locations) · [Ownership](ARCHITECTURE.md#ownership) · [UI design](../DESIGN.md) |
| Extend the workbench | [Core transactions](CORE.md) · [Uniform API](API.md) · [Built-in plugins](plugins/MAINTENANCE.md#built-in-plugin-structure) · [Local plugin SDK](plugins/SDK.md) |
| Work on rendering and geometry | [2D drawing](architecture/rendering.md) · [Airwires](layout/display.md#airwires-and-copper-display) · [3D rendering](assembly/rendering.md) · [Rust and WebAssembly](architecture/repository.md#rust-and-webassembly) |
| Maintain examples | [Naming and discovery](examples/MAINTENANCE.md#catalog-identity-and-discovery) · [Home previews](examples/MAINTENANCE.md#thumbnail-and-project-data) · [Regeneration](examples/MAINTENANCE.md#regeneration-and-resource-preparation) · [Verification](examples/MAINTENANCE.md#verification-and-simulation-scope) |
| Verify changes | [Engineering contract](../AGENTS.md) · [Commands](development/checks.md) · [Focused checks](development/verification.md) · [Fixtures](../tests/fixtures/README.md) · [Contributing](../CONTRIBUTING.md) |
| Measure performance and size | [Build and compare](development/checks.md#performance-and-size-checks) · [Kernel and editor benchmarks](development/performance.md) · [Generated code](architecture/resources.md#generated-schemas-and-services) |
| Build and release | [Package contents](architecture/resources.md#desktop-packages-and-resources) · [Host installers](development/packaging.md#packaging) · [Release candidates](development/packaging.md#release-candidates) |

## Coverage and limits

Check [electrical file compatibility](projects/electrical.md#electrical-file-compatibility) and [Assembly support](projects/assembly.md) before editing. Layout supports manual placement and routing. General CAD or model import, full KiCad ERC/DRC parity, autorouting and production qualification are outside the supported scope. Review CAM and assembly outputs before manufacturing.
