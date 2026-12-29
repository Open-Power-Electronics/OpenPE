# Host services, workers and trust boundaries

[Documentation](../README.md) · [Architecture](../ARCHITECTURE.md)

The renderer uses bounded ports. Trace calls through the [Electron bridge](../api/electron.md) or [local HTTP service](../api/http.md) and see [Agent discovery](../agent/README.md#provider-discovery) for provider selection.

[Renderer and WebAssembly](#renderer-and-webassembly) · [Host services and workers](#host-services-and-workers) · [STEP conversion](#step-conversion) · [Browser development previews](#browser-development-previews) · [Shared UTF-8 limits](#shared-utf-8-limits)

## Renderer and WebAssembly

The Workbench starts a fixed compiler worker once per renderer. In production
the service permits WebAssembly compilation only for a worker request to
`/openpe-kernel-worker.js`. It keeps the document CSP unchanged. The worker
fetches only `/openpe-kernel.wasm` from the same origin, rejects redirects and
host imports and receives no project input.

The renderer sends the compiled module by structured clone before the first
calculation message. Copper preview and commit wait for preparation.
[Saved copper display](../layout/rendering.md#saved-copper-and-display-workers),
DRC, tag, Assembly board and Render geometry workers use the module if
ready. Each realm instantiates its own copy with separate, bounded
scratch buffers and at most one
prepared [routing outline](../layout/routing.md#bounded-walk-around-routing). The kernel
uses numeric geometry buffers and bounded UTF-16 windows for KiCad
S-expressions. It has no access to grants, I/O, project objects or undo.
The [saved fill](../layout/zones.md) reader can index one integer
ring in scratch memory. A new Layout reservation invalidates the index.
Schematic traces, airwire edges and scanbeam crossings keep their original
order. Pending results leave scratch memory before a callback can run
another query. The [Assembly](../assembly/README.md#board-meshes-and-preview-limits)
worker transfers only the completed arrays to its owning view.
TypeScript handles requests that start without the module.
In Electron, `server/generated/sexpr-format.mjs` shares a parser across the main
process services. The first eligible read loads the bundled module from
`out/` in a package or `public/` during development. A parse error rejects
the input without a retry through another parser.

`lib/kernel/kicad.ts` copies at most 32,768 UTF-16 code units per window for
sources from 4,096 through 20,000,000 units. The Rust parser checks nesting,
node counts, quotes, escapes and the single root across windows. It clears
each input window and returns atom ranges and list boundaries. Complete
lists carry their lengths. Common two-coordinate `xy`, `size`, `start`, `end`
and `at` records carry both original numeric spans in one event. The caller
materializes lists and owns immutable identities. For small inputs and realms
without a module, `lib/kicad/sexpr.ts` scans one atom at a time with the same
grammar. Long quoted values require no regex backtracking or separate token
array. Native bytes, units, file admission and semantic checks stay with the
[native reader](../projects/README.md).

## Host services and workers

- Electron starts the service and owns native dialogs, resource roots and live opaque project grants. It establishes application data under `OpenPE`, or the explicit `OPENPE_DATA_DIR` override, before applying the native OpenPE name. Former-brand directories and contracts have no migration or fallback.
- The renderer is static-exported in packaged builds, or uses the local Next.js dev server. It imports no Node APIs; Electron keeps context isolation/sandboxing. Layout calculates gesture copper paths in a renderer Worker using pure shared fill geometry; this worker has no host, native file or document authority.
- `window.openpe` is a narrow preload bridge. Native calls verify the originating main frame and resolve grants. Host filesystem destinations and grant IDs never enter projects or recovery; native model paths and portable relative references remain valid design metadata. The library chooser opens its two fixed attribution homepages in the system browser through a trusted main-frame action. [Electron bridge](../api/electron.md) owns the selectors.
- Express binds loopback and validates hosts/origins/request bounds. Renderer APIs/SSE/tool results require process authentication. The separate Agent bridge uses a scoped turn token; one-time result tokens also bind request/run/session/origin.
- Provider CLIs and solvers use restricted child-process adapters. Library indexing and STEP conversion use bounded workers. These are implementation mechanisms, not independent plugin processes.

### Agent tools and project access

- Workbench Chat reads user-selected browser File objects through `components/agent/read-agent-files.ts`. The renderer decodes images and text. `server/agent/pdf.mjs` isolates PDF text extraction from catalog and reviewed document selection, using the existing PDF worker with cancellation on disconnect and shutdown. [Chat attachments](../agent/chat.md#chat-attachments) defines the payloads and limits. No file grants or automatic context reads are involved.
- `electron/project-folder.cjs` owns the [project folder](../projects/API.md#project-folder): its private index, the native dialog, the system file browser and read-only queries. The renderer receives the folder's name and state, never its path. Each query runs in `electron/project-folder-worker.cjs`, which opens files for reading only. It can start the system Git with fixed arguments and without a shell, hooks or file monitor. The user's Git configuration applies, since it can name further ignore rules. The worker returns a file from a repository only after Git has answered for it with every rule file read. While a folder is chosen, it also tells `project.files.*` which files around the board Git ignores. `server/document-text.mjs` extracts PDF text through the PDF worker and Office text through `server/office-worker.mjs`. `components/project/useProjectFolder.ts` registers the queries with the capability host of that project while a folder is chosen.
- All Workbench Agent adapters route scoped tools into the same per-project capability host. The service owns the separate origin-bound user-question bridge in `server/agent/questions.mjs`. Its credentials grant access only to that turn's questions. `server/agent/native-sessions.mjs` owns idle native continuation handles for the service, with adapter-specific runtime proof and fresh per-turn bridges. UI Review and Auto enforce the same provider restrictions and native grants. [Agent tools](../agent/tools.md) owns the transport and isolation contracts.
- `components/schematic/schematic-agent-actions.ts` defines the Schematic canvas menu actions, their bounded inputs and permitted queries. Workbench scopes each request to its sheet and dispatches the chosen command through [the shared execution path](../agent/tools.md#review-and-execution).
- `server/plugins/providers.mjs` serves the provider catalogs separately from conversation execution. `server/plugins/configured.mjs` normalizes the read-only Pi list and DeepSeek Harness profile declarations. [Provider discovery and management](../plugins/MAINTENANCE.md#provider-discovery-and-management) owns the sources and supported operations.

### Simulation model selection

- The Schematic toolbar opens `SpiceModelDownloads` independently of component Properties. The [SPICE model service](../plugins/SERVICE.md#spice-model-downloads-and-inspection) resolves official metadata and selected packages under a live project grant. Its private local library stores immutable bytes and an index for reuse. `SpiceModelChooser` reads only local entries. Workbench can prepare a component-bound Agent draft. Only the normal Properties transaction binds a model, and the native Save writer carries its sidecars.
- `plugins/spice-simulation/electron/spice-model-picker.cjs` opens a single native SPICE file picker for a live project grant, including an unsaved project. The current library may supply a bounded display-only dialog location. Explicit local selection prepares verified private bytes for native Save and returns a project-relative path with bounded declaration metadata after frame, grant and regular-file checks. The picker creates no general renderer file-read or solver authority. The same module automatically inspects project-relative libraries through a private bounded directory observation and the shared declaration scanner. The scanner hides helper dependencies and uses generated exact-hash public-entry metadata from canonical TI/reference records for pinned vendor libraries; absolute external references require native selection. This read returns metadata only and leaves Core, undo and native bytes unchanged. Properties applies the selected binding through Core. Save, recovery and history retain the selected relative reference.

### Component models and datasheets

- `server/assembly/component-models.mjs` owns approved immutable local STEP bytes, bounded online package adoption, project-grant model reads and Save/Save as sidecars. Electron component-model selection grants file access only through its native picker. The preview route resolves a validated PCB instance or downloaded project footprint and model index through a project location or the approved STEP cache. PCB instances also support exact portable assets from `server/example-footprints.mjs`. All share the bounded STEP worker pool. `lib/library/package.ts` shares preparation across GUI/Agent placement. Pure `lib/library/project-assets.ts` prepares the native package files and library table for the same Core transaction as the placement. Shared component Properties commits native PCB model records through Core.
- The shared STEP worker retains original tessellated geometry and recovers surface colours for four hash-pinned Würth assemblies through `server/step-appearance.mjs`. Library previews, imported component models and the Assembly view consume the same mesh format. [Libraries](../components/models.md) owns the recovery bounds.
- `server/datasheets.mjs` owns read-only pinned PDF page access through `/api/datasheets/page`. It verifies original bundled PDFs or fixed vendor downloads and retains two verified buffers in memory. `server/datasheet-worker.mjs` parses or rasterizes the requested page. Workbench binds live reads to the validated controller and rejects stale results. `context/agent-prompt-context.ts` derives the reference identity or reviewed parameter excerpt from the validated submission. [Datasheets](../components/datasheets.md#submission-and-on-demand-context) owns access and bounds.
- Chooser and scoped Agent catalog reads use `lib/library/references.ts`. The datasheet reader resolves the bundled KiCad symbol for manufacturer literature and shares the pricing identity resolver for HQ Online and JLCPCB. `server/library/catalog-pdf-url.mjs` validates PDF references for both search indicators and previews. `server/library/datasheets.mjs` bounds downloads. A shared PDF worker returns raster pages, thumbnails, outline entries and search matches. The chooser also supports explicit original PDF downloads from the same resolver. Agent capability discovery retains the raster-page query. [Libraries](../components/catalog-data.md#component-datasheet-preview) owns matching and reader limits.

### Library search and pricing

- `server/library/catalog-worker.mjs` ranks one KiCad catalog using official entries and pinned example footprints. It derives and retains native count and model metadata for filtering before pagination. Electron selects the [packaged library reader](../components/README.md#resources-and-preparation) at service startup. `server/example-footprints.mjs` supplies pinned search metadata and verified model bytes on demand.

[Online catalog searches](../components/search.md) use the same authenticated routes, bounded response reader and desktop network adapter. Electron schedules fixed storefront and asset connections after window load. Checked searches prepare the selected PDF host. Provider pages never run in the renderer. Shared validators and generated PCB preparation keep Core in control of document changes.

| Adapter | Responsibility |
| --- | --- |
| [NextPCB](../../server/library/nextpcb.mjs) | Read-only access to the HQ Online storefront through `server/library/hq-catalog.mjs`. Overlap part-number searches with metadata lookups and use spare capacity for [bounded index read-ahead](../components/nextpcb.md#nextpcb-catalog-and-service-limits). Match manufacturer and order numbers to the CAD index before reading allowlisted native assets. Share pending reads with previews and cache symbol and footprint details separately. |
| [JLCPCB](../../server/library/jlcpcb.mjs) | Read search metadata and resolve the exact EasyEDA CAD identity over fixed HTTPS. Rank exact codes before drawing checks. Keep storefront searches available during CAD interruptions. Limit optional CAD checks, prioritize selected parts and overlap STEP header checks with serialized CAD reads. Reuse [encoded previews](../components/models.md#sources-and-lookup-order) for the same verified drawing. |
| [EasyEDA conversion](../../server/library/jlcpcb-cad.mjs) | Convert supported records and validate symbols and footprints independently with generated project and PCB validators. |
| [Library service](../../server/library/service.mjs) | Combine checked CAD, PDF metadata and requested supplier evidence. Track each provider's cursor independently of the number of matches. Share [online drawing and STEP preview caches](../../server/library/drawing-cache.mjs) across searches within the service. |

The authenticated stream can release provisional symbol rows once all active filters pass. The host can fix membership and order before optional drawing checks finish. The chooser can receive updates for one preceding page during the current search. Scoped Agent results wait for completion. Model previews parse meshes on demand. The KiCad worker resolves linked packages and filters ranked native facts.

The authenticated library service rejects KiCad price requests. `lib/library/catalog.ts` defines the permitted sources for online catalogs. The chooser uses JLCPCB assembly prices from `server/library/jlcpcb.mjs` and HQ Online prices for NextPCB. The host resolves bundled symbol identities for explicit datasheet queries. `server/library/prices.mjs` owns LCSC Electronics transport and cross-catalog identity matching. `server/library/hq-catalog.mjs` checks storefront SKU and tier identities and shares the manufacturer checks in `server/library/hq-product.mjs` with the separate supply audit. `server/library/nextpcb.mjs` shares the in-memory availability index between checked symbol searches and individual HQ price checks. Desktop requests use the host network adapter. [Libraries](../components/catalog-data.md#component-pricing) owns quote matching and retention.

The [preview response writer](../../server/library/preview-response.mjs)
streams measured transfer positions and the final verified STEP or PDF
preview over the [authenticated routes](../api/http.md#library-preview-progress).
The [renderer reader](../../lib/library/frames.ts) bounds each frame and
cancels abandoned reads. Native project and PDF reads report positions over
the [opening bridge](../projects/desktop.md#recent-projects-and-progress).
Both paths feed the same [Signal E](../design/foundation.md#brand-signal-e).

## STEP conversion

STEP conversion uses bounded reusable OCCT worker threads with fixed tessellation; [STEP access](../components/models.md) owns their reuse, timeout and memory limits. Mesh results are bounded and carry no document authority.

## Browser development previews

In development, `next.config.mjs` rewrites the fixed `/api/browser-preview/*`
routes to one process-local loopback host in `server/browser-previews.mjs`.
The host checks the exact renderer origin and same-origin headers before
issuing a preview token. Token-gated routes provide CAD previews, read-only
library previews and fixed plugin operations. CAD and library previews share
the desktop geometry and STEP parser code through one serial parse queue and
one bounded parser pool. Library IDs and model indices resolve prepared
resources without downloads or cache/project writes. Chooser price checks use
the same host library service and supplier adapters as desktop. Native project grants,
Agent chat and workspace recovery are desktop-only. Packaged builds use the
Electron bridge. [Preview transport](../api/preview.md)
· [Plugin lifecycle](../plugins/MAINTENANCE.md#bundled-workbench-lifecycle)

## Shared UTF-8 limits

The API, domain and GUI share UTF-8 sizing. ASCII uses its code-unit count.
Other text uses a reusable 64 KiB buffer and encodes complete code points.
Limit checks can stop as soon as the result is certain. Each caller retains
its own budget and encoding rules, including byte-preserving Latin-1 files.
