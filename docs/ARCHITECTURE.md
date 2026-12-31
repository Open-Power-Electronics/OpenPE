# OpenPE architecture

[Documentation](README.md)

OpenPE is an Electron desktop application with a Next.js/React renderer and authenticated loopback Express service. Packaged Express runs in Electron's main process. SPICE, Pulsim, Layout Thermal, PE Layout Skill, Layout Parasitics, EMC Analysis and Power Integrity are bundled in the application with independent lifecycle gates. Each feature owns its directory under `plugins/`; installed local JavaScript packages extend the shared catalog through the bounded QuickJS runtime.

## Find an owner

| Question | Start here |
| --- | --- |
| Where does a module belong? | [Layers](#architecture-layers) · [Repository map and naming](architecture/repository.md) |
| Which state can it change? | [Ownership](#ownership) · [Core transactions](CORE.md) · [Original project files](projects/README.md) |
| What may cross the process boundary? | [Host services, workers and trust](architecture/host.md) · [API reference](API.md) |
| How does a request reach the document? | [Startup, commands and project lifecycle](architecture/lifecycle.md) · [Agent turns](agent/tools.md) · [Analysis runs](plugins/SERVICE.md) |
| How do editors draw the same data? | [Shared 2D rendering](architecture/rendering.md) · [Layout preview](layout/rendering.md) · [Assembly scene](assembly/scene.md) |
| Which data survives a restart? | [Storage and recovery](architecture/storage.md) · [Project writes](projects/save.md) |
| What ships with the app? | [Generated code and resources](architecture/resources.md) · [Packaging](development/packaging.md) |
| How do I verify a change? | [Checks and generation](development/checks.md) · [Focused verification](development/verification.md) |

[assets/architecture.drawio](../assets/architecture.drawio) is the architecture source. This document maps its implemented modules to ownership, trust, storage and execution paths.

The separate [architecture vision](../assets/vision.drawio) retains the original Page-2 concept and an adapted future direction. Its dashed goals do not define current capabilities; [assets/README.md](../assets/README.md) explains the two sheets.

## Architecture layers

```mermaid
flowchart TB
    Human[Human] <--> GUI[GUI: app / components]
    GUI --> Context[Context Management: context]
    GUI -->|Explicit attachments| Agent
    GUI <-->|Selected PDF bytes and extracted text| AttachmentWorker[Local PDF text worker]
    GUI --> Drawing["Schematic and Layout · SVG and deferred WebGPU batches"]
    GUI -->|Bundled Home thumbnails| Preview[Deferred vector drawings]
    GUI -->|Browser example open| ExampleData[One compressed native file pack by catalog ID]
    ExampleData -->|Fresh identifiers and native parse| Domain
    GUI --> Assembly["Project-open Assembly · WebGPU and local STEP previews"]
    Assembly <-->|Private geometry and material data| StudioWorkers["Board, component mesh and Render workers"]
    Context --> Agent[Agent: restricted provider adapters]
    Agent <--> API[Uniform API: api]
    GUI <--> API
    API --> Core[Core: ProjectCore]
    Core --> Domain[Pure domain models / geometry: lib]
    Domain --> Validation[Editor and snapshot validators · shared PCB records and diagnostics]
    GUI <-->|Display and inspection data| CopperWorker[Saved copper, preview and tag Workers]
    CopperWorker --> Domain
    GUI -->|Calculation ports| Core
    Core <-->|Checked fill and read-only DRC inputs| PCBWorkers[Dedicated renderer Workers]
    PCBWorkers <-->|One independent numeric clip| ZoneWorker[Optional copper zone Worker]
    ZoneWorker --> Domain
    PCBWorkers --> Domain
    GUI -->|Fixed local asset| Compiler[OpenPE kernel compiler worker]
    Compiler -->|Compiled module| Kernel[Rust WebAssembly · private instance per realm]
    Domain -->|KiCad syntax, Schematic contacts and Layout geometry| Kernel
    CopperWorker -->|Saved contour reconstruction and triangulation| Kernel
    Assembly -->|Transformed surface areas| Kernel
    StudioWorkers -->|Board contours and Render BVH| Kernel
    API --> Plugin[Plugin: SPICE / Pulsim / Layout Thermal / PCB guidance]
    API --> Parasitics[Plugin: Layout Parasitics]
    API --> EMC[Plugin: EMC Analysis · intent / geometric review / reports]
    API --> PI[Plugin: Power Integrity · DC solve Worker]
    PI -->|Accepted PCB read| Core
    PI -->|Read-only copper graph| Parasitics
    API --> Ports[Host adapters: files / Git / libraries / CAD preparation]
    Core -->|Accepted edit and actor| Playback[Workbench · Review mode, in-memory playback and split view]
    Playback -->|Confirmed session point| Core
    Playback -->|Commit one current snapshot| Ports
    Plugin --> Ports
    PI -->|Read completed SPICE inputs| Ports
    Parasitics -->|Read PCB / append R/L block| Core
    Ports --> Host[Electron / authenticated service]
    Host <-->|Granted project files| Files[Sheets, board, assembly, rules and libraries]
    Host -->|Reviewed Altium import| Copy[Separate project and source archive]
    GUI -->|CAD preview HTTP| Host
    GUI -->|Recovery IPC / HTTP| Host
```

Arrows describe calls/responsibility, not processes. Core events and validated reads return through the shared host. Local GUI previews commit through the same transaction owner; the catalog advertises supported automation, not every pointer or camera movement.

| Layer | Implementation | Boundary |
| --- | --- | --- |
| GUI | `app/`, `components/`; DesktopWorkspace/Workbench | Presentation, gestures, Source text history, retained editors and per-project [playback and comparison](projects/version-history.md#review-mode) |
| Context Management | `context/agent-*-context.ts`, `context/agent-presentation.ts` | Bounded observed data/capture; no document mutations |
| Agent | Chat, `lib/agent/discovery.ts`, `components/agent/model-catalog.ts`, `server/agent/service.mjs` and restricted adapters | Streamed detection, window model catalogs, origin-bound processes, tools and reviews |
| Uniform API | `api/capabilities.ts`, `api/capability-schema.ts`, `api/utf8-byte-limit.ts` | Schemas, UTF-8 byte accounting, discovery, dispatch, cancellation and events |
| Core | `core/project-core.ts`, command registrations, pure `lib/` domain code | Immutable accepted document, drafts, revisions and whole-project undo |
| Plugin | `plugins/<name>/` manifests, pure domains, renderer contributions and bounded host adapters | Built-in features, isolated local JS extensions, lifecycle and analysis |
| Host infrastructure | `electron/`, `server/` and named `lib/*-capabilities.ts` ports | Grants, persistence, native dialogs, verified resources and process I/O |

### Core abstraction levels

Capability `owner` distinguishes Core, host, plugin and API; `level` classifies Core design command abstraction independently of review/mutation policy.

| Level | Implemented use |
| --- | --- |
| Object | Direct component, field, track, zone and CAD-object edits |
| Operation | Composed connectivity, routing, transforms and project editing |
| Task | No registered task-level design automation |

Queries/infrastructure/view controls need no Core level. Metadata grants no permissions. [API](API.md) defines the exact catalog.

### Supported artifacts

The desktop host reads and saves the [original project files](projects/README.md#project-files) under a live grant. The file set can include electrical drawings, a matching FreeCAD assembly, rules and project libraries. It also resolves verified STEP and simulation assets. Source uses the same accepted texts. Private recovery and Git snapshots stay outside the design.

Electron owns [Altium import](projects/README.md#altium-designer-import). The picker grants
read access to selected documents or contained project members. A time-limited
worker receives bytes and base names. It reuses native polygon and fill operations
from the project service bundle. The host validates the resulting native files
before confirmation. Only the new import directory receives the design, verified
model sidecars and source archive. The ordinary native grant and lock path
governs the opened copy.

`lib/kicad/pcb.ts` projects [supported PCB records](projects/electrical.md#electrical-file-compatibility) for Core admission
and host Save. Both paths share the native parser and preserve unchanged files.
Layout renders the validated layer geometry, saved contours and retained
artwork without changing native project data.
[Project files and Source](projects/README.md) owns the accepted records and Save behavior.

Core protects imported copper whose native generators or curved connectivity
the editor cannot recompute. Native Source can update the validated records
explicitly. Layout and export use the accepted native arcs and saved contours.
[Imported routing](layout/objects.md#imported-routing) owns the operation bounds.

## Ownership

| State/data | Owner |
| --- | --- |
| Accepted native model, Source drafts, revisions, undo and validated simulation design attributes | ProjectCore |
| Viewports, selection, CodeMirror history, ordinary-file drafts, local inspector/tool drafts and dirty baseline | Workbench/editor presentation |
| Open-project selection, admission and queued recovery | DesktopWorkspace |
| Capability discovery/schemas/availability/events | Per-project capability host |
| Native destinations, grants, Save/export and Git storage | Electron/service host ports |
| Project identity, recovered read-only locations and conversations of closed projects | Electron host |
| Installed/enabled workbench lifecycle and provider installation receipts | Separate host stores/adapters |
| Solver compilation, private execution derivatives, settings/results/probes | Respective bundled simulation feature |
| Reviewed controller datasheets | Host reference adapter; internal resource catalog, outside document state |
| PE Layout Skill workflow/reference loading and turn injection | Bundled plugin plus host infrastructure |
| Layout Parasitics copper R/L extraction and schematic import | Pure domain prepares the result; the dock and Agent own transient reads and ProjectCore owns accepted imports |
| EMC geometric checks, intent, manual review and reports | Pure bundled domain; GUI owns session decisions, downloads and camera/selection, no Core mutation or native I/O |
| Power Integrity inputs, DC solution and field overlays | Plugin session and worker. The host reads only matching, completed SPICE inputs. |

### Design data and simulation settings

Simulation participation, model mappings and portable model references remain native data editable through Source/Core commands, undoable and exportable while SPICE is unavailable. Core owns the [simulation tags](schematic/nets.md#component-tags). In Schematic, each enabled plugin exposes a toolbar action and a tab for its tagged components. Pulsim mounts its component settings in Properties and shares a single analysis form with the panel. Plugin removal cannot remove document attributes or portable files. Model selection/execution belongs to SPICE; hash-checked copying/Save portability belongs to host persistence. The native model picker inspects only its explicitly selected bounded file and returns declarations/issues without bodies or include access; pure binding checks validate symbols and model ports. Active model source is Core data, while declaration catalogs remain renderer presentation.
