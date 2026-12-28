# Repository map and naming

[Documentation](../README.md) · [Architecture](../ARCHITECTURE.md)

Find the owning module before changing a contract. The [architecture overview](../ARCHITECTURE.md) maps layers to runtime responsibilities.

[File names and test locations](#file-names-and-test-locations) · [Domain modules](#domain-modules) · [Rust and WebAssembly](#rust-and-webassembly) · [Renderer modules](#renderer-modules) · [Host modules](#host-modules) · [Tests and scripts](#tests-and-scripts)

| Location | Responsibility | Main contract |
| --- | --- | --- |
| `api/` | Framework-independent Uniform API | [API](../API.md), [Core](../CORE.md) |
| `context/` | Agent observations and presentation capture | [Core](../CORE.md) |
| `core/` | Immutable document owner/commands | [Core](../CORE.md) |
| `app/`, `components/`, `public/` | Renderer, shared controls and product assets | [Design](../../DESIGN.md) |
| `lib/` | Domain/geometry/format and explicitly named host adapters | [Project files and Source](../projects/README.md), [Layout](../layout/README.md) |
| `plugins/` | Independent feature packages, shared manifest/scopes and local JS runtime | [Catalog](../plugins/README.md), [Maintenance](../plugins/MAINTENANCE.md) |
| `server/`, `electron/` | Service/native/providers/plugins/solvers/persistence | [API](../API.md) and feature contracts |
| `examples/` | Nine featured projects at the root and nine controller circuits in `references/` | [Catalog](../examples/README.md), [Maintenance](../examples/MAINTENANCE.md) |
| `resources/` | Shared catalog, pinned sources/assets and host resources | [Examples](../examples/README.md), [Libraries](../components/README.md) |
| `tests/`, `scripts/` | Regressions, generators and opt-in integrations | [Engineering](../../AGENTS.md#verification-and-delivery) |
| [rust/](../../rust/) | Shared WebAssembly for Schematic, Layout, Assembly and KiCad syntax | [Kernel ownership](#rust-and-webassembly), [build](../development/checks.md#commands) |
| `assets/`, `docs/`, root Markdown | Architecture source, subsystem/design/setup contracts | This map |
| `references/` | Research snapshots; never imported runtime styling | [Reference boundaries](../../references/README.md) |

`npm run check:architecture` checks imports/re-exports and transitive runtime dependencies, including generated modules. It rejects Node and Electron imports throughout `lib/`, Node/service/native imports in the renderer, UI/I/O reachable from Core, reverse implementation dependencies from API, Context mutations and host imports of live renderer/engine code. Plugin `domain/`, `renderer/`, `host/` and `electron/` sources retain the corresponding domain, GUI, service and native import rules. Hosts may import the shared pure manifest/catalog modules; plugin code never grants host authority. Explicit exceptions document concrete ownership reasons. It runs before typecheck/tests/build.

Changes identify their layer, update the owning contract and regenerate formats from TypeScript. Update the diagram when ownership, execution or artifacts change. Import checks establish module boundaries, not electrical correctness or runtime security.

## File names and test locations

Use lowercase words separated by hyphens for new directories, helper modules,
scripts and resource locks. Renderer components use `PascalCase.tsx`, their
styles use `PascalCase.module.css` and dedicated React hooks use `useName.ts`
or `useName.tsx`. Preserve framework filenames, native project paths, vendor
names and generated formats.

[Architecture checks](../../scripts/check-architecture.mjs) compare resolved
source paths with the case on disk and reject source files that differ only
by case. The filesystem scan includes untracked source files. In `scripts/`
and `tests/` it also checks local imports in JSX fixtures, scoped
`tsImport` calls, inline `createRequire` calls and literal script URLs
relative to `import.meta.url`. It skips hidden entries, dependencies and
links in those two directories.

The script running a check can use Node and any application layer. The
browser code it bundles must keep Node and host modules out of its runtime
imports, including imports through test helpers. The checker follows JSX
entries and parses literal sources in `buildRendererFixture` and browser
`build` calls with an explicit `process.cwd()` input directory. It resolves
their imports relative to the repository root without evaluating template
expressions. Check computed paths, custom build wrappers and code generated
at runtime separately.

Bundled renderer worker entries end in `.worker.ts`. Give each
`new Worker` a literal file path relative to `import.meta.url`, a filename
joined to `__dirname` in CommonJS, or a root URL for a public script such as
the [kernel compiler](../../public/openpe-kernel-worker.js). The checker
verifies the file, its extension and the caller's layer before bundling.

Use the [documentation index](../README.md) for topic names. Feature directories use `README.md` for navigation, `API.md` for capability contracts and lowercase hyphenated filenames for individual topics. Shared references use uppercase filenames. Reserve lowercase filenames in `docs/examples/` and `docs/plugins/` for catalog entries. Release notes use `docs/releases/v<version>.md`. Match editor labels and plugin names in prose and preserve exact identifiers in code spans.

| Collection | Catalog | Individual guides | Maintainer reference |
| --- | --- | --- | --- |
| Examples | [Project catalog](../examples/README.md) | `docs/examples/<file-stem>.md` | [Home manifest and original projects](../examples/MAINTENANCE.md#catalog-identity-and-discovery) |
| Plugins | [Plugin catalog](../plugins/README.md) | `docs/plugins/<directory>.md` | [Built-in manifests](../plugins/MAINTENANCE.md#built-in-plugin-structure) · [Local plugin SDK](../plugins/SDK.md) |

## Domain modules

| Domain directory | Contents |
| --- | --- |
| [lib/project/](../../lib/project/) | [Project model and validation](../../lib/project/model.ts), [document projection](../../lib/project/document.ts), ownership, file and folder ports, drafts and history |
| [lib/kernel/](../../lib/kernel/) | WebAssembly installation and adapters for Schematic, Layout, Assembly and KiCad syntax |
| [lib/kicad/](../../lib/kicad/) | Native [project](../../lib/kicad/project.ts) and [board](../../lib/kicad/pcb.ts) codecs, S-expressions, native identities and starter symbols |
| [lib/schematic/](../../lib/schematic/) | Sheets, symbols, wires, connectivity, editing and electrical checks |
| [lib/pcb/](../../lib/pcb/) | [Board model and native codec](../../lib/pcb/board.ts), geometry, connectivity, [routing and drag](../../lib/pcb/routing/), [fill](../../lib/pcb/fill/) and [read-only checks](../../lib/pcb/checks/) |
| [lib/assembly/](../../lib/assembly/) | Component solids, panel labels, [CAD recipes](../../lib/assembly/cad/) and [FreeCAD projection](../../lib/assembly/freecad/) |
| [lib/agent/](../../lib/agent/) | Chat sessions and events, providers, proposals, file policy and references |
| [lib/library/](../../lib/library/) | Catalog, search, package checks and project assets |
| [lib/simulation/](../../lib/simulation/) | Model bindings, participation, source parameters and waveform samples |
| [lib/export/](../../lib/export/) | Export formats, Gerber, manufacturing outputs and ZIP assembly |

## Rust and WebAssembly

The [OpenPE kernel](../../rust/lib.rs) builds as one import-free module from
[rust/Cargo.toml](../../rust/Cargo.toml). Each directory owns its algorithms
in `mod.rs` and related modules, its buffers in `wasm.rs` and its own export
prefix. Each adapter declares the parameters of its numeric functions once.
The [bindings](../../lib/kernel/bindings.ts) use those lists to type calls and
check the memory, export names and parameter counts at installation. The
[runtime](../../lib/kernel/runtime.ts) checks all four interfaces before making
a new instance available in a renderer or calculation worker.

| Rust directory | Responsibility | TypeScript adapter |
| --- | --- | --- |
| [schematic/](../../rust/schematic/) | Ordered wire contacts and coincident anchors on one sheet | [schematic.ts](../../lib/kernel/schematic.ts) |
| [layout/](../../rust/layout/) | PCB contacts, airwires, drag, routing clearance, pour contours, [scanline crossings](../../rust/layout/sweep.rs), [saved fills](../../rust/layout/grid.rs) and [display triangulation](../../rust/layout/triangulation/) | [layout.ts](../../lib/kernel/layout.ts) |
| [assembly/](../../rust/assembly/) | [Render acceleration tree](../../rust/assembly/tree.rs) and [exploded-view surface areas](../../rust/assembly/surface.rs) | [assembly.ts](../../lib/kernel/assembly.ts) |
| [kicad/](../../rust/kicad/) | Native S-expression syntax shared by schematics and boards | [kicad.ts](../../lib/kernel/kicad.ts) |

## Renderer modules

The architecture check rejects direct UI framework imports in domain code,
including type imports. It distinguishes named presentation adapters from
domain modules. Keep [CodeMirror extensions](../../components/project/source-extensions.ts)
with the Source viewer and Three.js code, the
[mesh worker](../../components/assembly/model-mesh.worker.ts) and the
[preview cache](../../components/assembly/model-preview-cache.ts) with Assembly.

[Workbench](../../components/Workbench.tsx), [DesktopWorkspace](../../components/DesktopWorkspace.tsx)
and shared shell controls live at the root of `components/`. Keep feature
components, local styles, hooks and worker entries with the views that use them.

| Renderer directory | Contents |
| --- | --- |
| [home/](../../components/home/) | Recent projects, examples, thumbnails and update notices |
| [project/](../../components/project/) | Opening, navigation, project files, Source and history comparisons |
| [agent/](../../components/agent/) | Chat, composer, questions, review and the deferred [Markdown view](../../components/agent/markdown/) |
| [schematic/](../../components/schematic/) | Canvas, sheets, symbols, field editing and comparison |
| [layout/](../../components/layout/) | Board editor, layers, selection, copper display, fill and rule workers |
| [assembly/](../../components/assembly/) | 3D views, board geometry and preview controls. `cad/` holds sketch and feature editing, `gpu/` the interactive viewport and `render/` the studio and its workers |
| [drawing/](../../components/drawing/) | Shared schematic and board drawing passes, camera transforms and GPU batches |
| [parts/](../../components/parts/) | Component properties and Symbol, Footprint and Model drawing editors |
| [library/](../../components/library/) | Choosers, previews, datasheets, catalog sources and licenses |
| [tags/](../../components/tags/) | Net visibility, tag colors, routes and shared controls |
| [rules/](../../components/rules/) | Check panels, markers, limits, status and settings |
| [analysis/](../../components/analysis/) | Shared analysis controls, result loading and waveform viewing |

## Host modules

[server/index.mjs](../../server/index.mjs) connects the loopback service.
Native paths, atomic writes, project history, shared resources and STEP remain
at the root of `server/`. Model provenance refers directly to the
[CAD kernel](../../server/model-cad-kernel.mjs).

| Service directory | Contents |
| --- | --- |
| [agent/](../../server/agent/) | Provider discovery, sessions, chat, questions and scoped tool adapters |
| [library/](../../server/library/) | Catalog worker, supplier data, packages, prices and download checks |
| [assembly/](../../server/assembly/) | Component models, enclosure STEP output and [FreeCAD imports](../../server/assembly/freecad/) |
| [project/](../../server/project/) | Project model files and isolated analysis results |
| [plugins/](../../server/plugins/) | Installed plugin metadata and the provider and workbench catalogs |
| [generated/](../../server/generated/) | Service bundles, type declarations and model lock data written by [the format build](../../scripts/build-format.mjs) |

Keep the filenames of the transport modules copied into private Agent
workspaces. Their relative imports must resolve both there and in the host.
Regenerate the contents of `server/generated/` with `npm run build:format`.
Domain sources and handwritten service modules belong outside that directory.

## Tests and scripts

Group Node suites by area as `tests/<area>/<subject>.test.ts`. Keep repository,
build and CI checks at the root of `tests/`. Put shared inputs and builders in
[tests/fixtures](../../tests/fixtures/README.md). Use the full path in CI selectors
and commands, since areas may share a filename.

For example, [PCB geometry](../../tests/pcb/) and [Layout controls](../../tests/layout/)
have separate suites. [Assembly](../../tests/assembly/) covers models and rendering.
[CAD](../../tests/cad/) covers feature geometry, sketches and machining.
Group SPICE plugin tests under [spice](../../tests/spice/) and shared simulation
logic and the [Pulsim compiler](../../tests/simulation/pulsim.test.ts) under
[simulation](../../tests/simulation/). Place saved-result tests with the other
[project file tests](../../tests/project/).

| Location | Purpose |
| --- | --- |
| [scripts/ui](../../scripts/ui/) | Browser checks grouped by feature, with shared fixtures in `support/` |
| [scripts/e2e](../../scripts/e2e/) | Electron end-to-end workflows, with project creation and recovery helpers in `support/` |
| [scripts/benchmarks](../../scripts/benchmarks/) | Opt-in measurements, with instrumentation in `support/` |
| [scripts/examples](../../scripts/examples/) | [Example conversion](../examples/MAINTENANCE.md#regeneration-and-resource-preparation) helpers and drawing data |
| [scripts/test-support](../../scripts/test-support/) | Shared test actions, input drivers, native fixtures, [renderer fixtures](../../scripts/test-support/renderer.mjs) and [output directories](../../scripts/test-support/output.mjs) |
| [scripts](../../scripts/) | Build and verification entry points, [Source editing](../../scripts/source-editor-test-helpers.mjs) and [asynchronous browser checks](../../scripts/async-browser-test-helpers.mjs) |

See [verification](../development/verification.md) for test selection and
[workspace artifacts](../DEVELOPMENT.md#workspace-artifacts) for local output.
