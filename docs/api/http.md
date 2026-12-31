# Local HTTP service

[Documentation](../README.md) · [API reference](../API.md)

Use [Uniform API discovery](contract.md) for command and query IDs. This page lists transport routes, request budgets and links to the detailed payload contracts.

[HTTP routes](#http-routes) · [Request limits and errors](#request-limits-and-errors) · [Appearance settings](#appearance-settings) · [Workspace recovery](#workspace-recovery) · [Library searches](#library-searches) · [Library preview progress](#library-preview-progress) · [Catalog PDF viewer requests](#catalog-pdf-viewer-requests) · [CAD preview](#cad-preview)

The service listens on `127.0.0.1` with a dynamic port. `window.openpe.connection()` supplies the base address and per-process token to the renderer; [`lib/bridge.ts`](../../lib/bridge.ts) adds `Content-Type: application/json` and `X-OpenPE-Token`. The separate per-turn Agent bridge uses `X-OpenPE-Agent-Token` instead of the service token.

Hosts are restricted to `127.0.0.1`/`localhost`. A supplied Origin must match the service base or configured development Origin. Preflight `OPTIONS` returns 204 before authentication. Except for the scoped Agent tool and question bridges noted below, `/api/*` rejects an invalid/missing service token with 401. Unmatched authenticated API requests return a JSON 404 before the static renderer fallback. Native file access still requires its own live grant after HTTP authentication.

## HTTP routes

[Settings and recovery](#settings-and-workspace-recovery) · [Agent](#agents-and-conversations) · [Plugins](#plugins-and-guidance) · [Libraries and CAD](#libraries-datasheets-and-cad) · [Analysis](#simulation-and-board-analysis) · [Browser preview](preview.md)

The registered method/path pairs are listed below. Inputs listed in braces are JSON bodies unless the row specifies URL/query parameters.

### Settings and workspace recovery

| Method and path | Input | Success response and conditions |
| --- | --- | --- |
| `GET /api/appearance` | None | Validated `Appearance`; defaults when absent. Malformed stored settings are preserved and reported. |
| `POST /api/appearance` | `Appearance` | Validated/persisted `Appearance`; serial atomic settings write. |
| `GET /api/state` | None | Stored recovery JSON or `null`; ordered with HTTP and Electron recovery writes. The workspace consumer validates current-format content. |
| `POST /api/state` | Validated `WorkspaceState` v2 | `{ok:true}` after the shared recovery queue atomically writes the validated JSON. Not a design-file Save API. |
| `DELETE /api/state` | None | `{ok:true}` after the shared recovery queue atomically writes JSON `null` to the current recovery file. |

`GET /api/layout-preferences` reads the application-wide Layout preferences,
defaulting to `{placementSuggestions:false}` when the file is absent. It reports
and preserves malformed stored data. `POST /api/layout-preferences` accepts
exactly `{placementSuggestions:boolean}` and returns the validated record after
a serial atomic write. These authenticated routes are independent of project
and appearance records.

### Agents and conversations

Agent detection and model discovery send `Cache-Control: no-store`. Disconnect, mode changes and shutdown cancel outstanding reads. A saved CLI change interrupts the running scan and model reads for the affected Agent. A failed desktop connection can be established on the next request without replaying the failed operation.

For ACP, `model` requires the exact advertised model and its native effort metadata. `preferredModel` reads a saved selection during the initial catalog exchange. Both preserve the original default and include [newly advertised choices](../agent/sessions.md#acp-model-options) after a successful selection. If a preference is absent from the list the service returns the original choices. A failed attempt to select an advertised preference returns those choices with `reasoningUnavailable` set to that ID, so the client can retry with `model`. No discovery request sends a prompt.

| Method and path | Input | Success response and conditions |
| --- | --- | --- |
| `GET /api/agents` | No query parameters. Optional `Accept: application/x-ndjson`. | JSON array of `{id,installed,available,version?,path?,custom,error?,auth:'unknown',supportsEffort?,supportsCapabilities?}` in provider order. NDJSON sends one complete object per line as each probe finishes. A complete stream contains every Agent exactly once, including unavailable Agents. |
| `GET /api/models` | Query `provider=codex/claude/deepseek/pi/antigravity`. Only DeepSeek and Antigravity accept an optional `model` or `preferredModel`, mutually exclusive. | `{models:[{id,label,description?,textInput?,efforts?,deepseekReasoning?}],defaultModel?,reasoningUnavailable?}`. Codex and Pi mark non-text models with `textInput:false`. See [model and effort limits](../agent/sessions.md#models-and-reasoning-effort). |
| `POST /api/chat/pdf-text` | Raw `application/pdf` bytes, up to 12 MiB. No query parameters or compression. | `{text:string}` with page numbers. See [Chat attachments](../agent/chat.md#chat-attachments). |
| `POST /api/chat` | `ChatRequest` | Chat SSE stream. One request/session, at most four active sessions. |
| `POST /api/chat/continuation/close` | `{sessionId,nativeSessionOwner,continuation}` | `{ok:true}`. Releases a matching idle native session for the authenticated originating Origin. |
| `POST /api/chat/steer` | `{runId,sessionId,requestId,token,prompt}` | `{ok:true}` after native same-turn acknowledgment. Requires process authentication and the active input bridge's originating Origin/session/token; invalid, expired or unsupported input returns 409. |
| `GET /api/agent-settings` / `POST /api/agent-settings` | No body / `{followUpMode,turnNotifications?:true,conversationListPinned?:true}` with mode `queue` or `steer` | Read or atomically save shared Agent behavior and the pinned conversation list in `agent-settings-v1.json`, outside recovery/design/provider configuration. Omit a flag to turn alerts off or unpin the list. Missing files default to Queue with both off. Malformed files are preserved with an error. After a failed load, pinning the list lasts for the session and leaves the file alone. |
| `POST /api/chat/answer` | `{runId,sessionId,requestId,token,answers:Record<string,string[]>}` | `{ok:true}`; process authentication, originating Origin/session and a single-use question token. Invalid, duplicate or expired answers return 409. |
| `POST /api/agent-questions/:bridgeId` | `{questions}` | `{answers:Record<string,string[]>}`; only the originating per-turn `X-OpenPE-Agent-Token`, never the process token. Normalizes against the originating provider, waits for explicit input and returns 422 on rejection/cancellation. |
| `POST /api/chat/tool-result` | `{runId,sessionId,requestId,token,result}` or the same identity fields with `error` instead of `result` | `{ok:true}`; exactly one result/error, correct originating session/Origin and a single-use response token required. |
| `POST /api/agent-tools/:bridgeId` | `{tool,arguments}` | `{result}`. Requires the active bridge's `X-OpenPE-Agent-Token`; the process token does not replace it. |

See [chat requests, attachments and stream events](../agent/chat.md), [sessions and steering](../agent/sessions.md), [tool callbacks](../agent/tools.md) and [`POST /api/raw-kicad/chat`](../agent/README.md#direct-mode-transport).

### Plugins and guidance

| Method and path | Input | Success response and conditions |
| --- | --- | --- |
| `GET /api/plugins` | Query `provider=codex/claude/deepseek/pi`, optional `refresh=true` | Provider plugin catalog and supported controls. Only these query keys are accepted. |
| `POST /api/plugins` | `{provider:'codex'/'claude',action:PluginAction,id}` | `{ok:true}`; qualified `plugin@marketplace` ID and CLI-supported operation required. One active plugin operation per provider. |
| `GET /api/workbench-plugins` | No query parameters | Built-in and installed local workbench catalog. Malformed lifecycle/package state fails closed. |
| `POST /api/workbench-plugins` | `{id:WorkbenchPluginId,action:PluginAction}` | `{ok:true}` for confirmed catalog identities. Local installation requires native approval. The capability wrapper subsequently reloads the catalog. |
| `GET /api/pcb-design/guide` | Optional `document` query from the fixed guidance enum | Verified [PCB guidance result](../plugins/API.md#pcb-design-guidance); authenticated, origin-checked and plugin-gated. Rejects unknown selectors or extra parameters before file access. |

[Plugin registration](../plugins/API.md) also covers `POST /api/runtime-plugins/run`.

### Libraries, datasheets and CAD

| Method and path | Input | Success response and conditions |
| --- | --- | --- |
| `POST /api/datasheets/page` | `{exampleId:string,page:integer,image?:boolean}` | Authenticated, origin-checked fixed reference catalog lookup. Returns the [PDF-page result](../projects/API.md#datasheet-pages) without renderer-added `projectId`/`bindings`. Rejects unknown IDs, extra fields and out-of-range pages before I/O; accepts no URL/path. |
| `GET /api/libraries/:kind` | Path `kind=symbols/footprints`, query `q?`, `library?`, `category?`, `id?`, `offset?`, `categories?`, `includeAssetStatus?`, `terminalCount?`, `matchFootprintPads?`, `requireFootprint?`, `requireModel?`, `requireDatasheet?`, `requirePrice?`, `requireStock?` | `categories=KiCad/NextPCB/JLCPCB` returns `{categories}` and cannot combine with nondefault search/detail inputs. A nonempty `id` returns resolved detail. Searches support [library search filters](../components/API.md#library-search-filters) with `1` for enabled flags. Omit disabled flags. Symbol searches also accept `includeAssetStatus=1`. Request progress with `Accept: application/x-ndjson`. A nonempty `category` is a NextPCB or JLCPCB category ID. |
| `GET /api/library-model` | Query `id`, `index?`, `local?` | `{meshes,model}` for a bundled official, pinned example or validated NextPCB or JLCPCB footprint. Index defaults to 0. Desktop `local=1` can return 204. |
| `GET /api/library-price` | Query `id` (1–500 characters), `kind=symbols/footprints`, `source=jlcpcb/lcsc/huaqiu` (JLCPCB assembly or LCSC distributor, NextPCB only `huaqiu`) | `{source, currency:'USD', checkedAt:number, inStock?:boolean\|null, offers:{sku:string, manufacturer:string\|null, stock?:number, tiers:{quantity:number, unitPrice:number}[]}[]}`. `checkedAt` is Unix time in milliseconds. HQ Online and JLCPCB assembly also return `inStock` independently of price. An empty `offers` array means there is no matched USD offer in the bounded lookup. Authenticated development `POST /api/browser-preview/price` accepts the same fields as JSON (2 KiB maximum). Both routes are cancellable, return no-store responses and resolve the identity in the host. [Component pricing](../components/catalog-data.md#component-pricing) owns source details. |
| `POST /api/library-datasheet` | `{id,kind,source,page}` (2 KiB). Catalog ID is 1–500 characters, kind is `symbols` or `footprints`, source is `huaqiu`, `jlcpcb` or `kicad` (bundled symbols only), and page is an integer from 1 to 10,000. | `{page,pageCount,image:{mimeType:'image/png',data,width,height}}` with base64 image data, or `null` when the selected source has no supported PDF. The route is cancellable and returns no-store responses. [Component datasheets](../components/catalog-data.md#component-datasheet-preview) defines source and worker limits. |
| `POST /api/library-package` | `{id:string}` | Prepared NextPCB or JLCPCB footprint detail with `projectAssets:true` and verified portable model references. At most eight pending requests, serialized STEP imports; disconnect cancels. No project filesystem write or document edit. |
| `POST /api/model-cad/preview` | `{object:ModelCadObject}` | `{shapeKey:string,meshes}`; validates one local shape, constructs analytical STEP with fixed bundled Gmsh/OpenCASCADE operations and tessellates it with the bundled STEP parser. Disconnect cancels; independent of simulation plugins. |
| `POST /api/model-cad/prepare` | `{objects:ModelCadObject[]}` with 1–16 objects, up to 512,000 serialized array characters | Desktop only. Validates the whole list and prepares distinct shapes in the bounded [CAD preview cache](../assembly/implementation.md). Returns 204 without meshes or a Core receipt. Disconnect cancels all groups in this request. Each visible preview still requires the exact individual geometry key. |

See [component STEP models](../assembly/API.md#component-step-models) for `POST /api/component-model`, `POST /api/component-model/draw` and `POST /api/component-model/library`.

### Simulation and board analysis

| Method and path | Input | Success response and conditions |
| --- | --- | --- |
| `GET /api/thermal/status` | No parameters | Verified bundled Gmsh/Elmer availability and versions; service-owned thermal plugin gate precedes detection. |
| `POST /api/thermal/run` | `{source,config:ThermalConfig,fileId?:string}` | `{result:ThermalResult}`; one active run, disconnect cancels. Desktop requires a saved grant and publishes complete artifacts before success. |
| `POST /api/thermal/spice-sources` | `{source,fileId:string}` | `{heatSources,spiceSource,losses,assumptions}` from the latest matching saved SPICE settings and verified full-resolution native power summary over the final 20%. Requires both plugins; load-only, no solve/download. Watt sources use stable footprint IDs; `losses` supplies reference, W and compiler method. |
| `POST /api/power-integrity/spice-inputs` | `{source,fileId:string,selection?}` | Catalog or requested values from the matching saved waveform. Requires the accepted PCB, both plugins and a live saved-project grant. [Query contract](../plugins/ANALYSIS-API.md#power-integrity-capabilities) |
| `POST /api/thermal/result` | `{source,fileId:string,config?:ThermalConfig}` | `{result:ThermalResult,config:ThermalConfig}` or `{result:null}`; load-only latest lookup matching complete PCB input, artifact hashes and verified runtime. |
| `GET /api/power-simulation/status` | None | `{available:boolean,version?:string,diagnostic?:string}` for the bundled Pulsim runtime. |
| `POST /api/power-simulation/run` | `{source,config:PowerConfig,fileId?:string}` | `{config,result:PowerResult}` after [verified execution](../plugins/SIMULATION-API.md#pulsim-capabilities) and desktop publication. |
| `POST /api/power-simulation/result` | `{source,fileId:string,config?:PowerConfig}` | `{config,result:PowerResult}` or `{result:null}`. Omit config to discover the latest matching settings. No solve. |
| `GET /api/simulation/status` | None | `{available:true,version}` or `{available:false,error}`; plugin installed/enabled gate precedes detection. |
| `POST /api/simulation/<source>-model-search` | `{fileId:string,partNumber:string}` | `{partNumber,models}` for the selected manufacturer. Requires enabled SPICE and a live desktop grant. |
| `POST /api/simulation/<source>-model` | `{fileId:string,archive:string}` | `{libraries:SpiceModelCatalog[]}` from a currently selected package, added to the local library. Requires the same grant, destination and source as the search. |
| `POST /api/simulation/result` | `{source,config?:TransientConfig,fileId?:string}` | `{result:SimulationResult,config:TransientConfig,keepFullWaveforms:boolean}` or `{result:null}`; omitted config discovers the latest saved configuration; explicit config requires an exact match. Load-only. |
| `POST /api/simulation/transient` | `{source,config:TransientConfig,fileId?:string,keepFullWaveforms?:boolean}`; optional `Accept: text/event-stream` | JSON `SimulationResult` or simulation SSE; successful response can include `simulationModels` references. |

SPICE model routes are registered for the exact keys `ti`, `adi`, `infineon`, `wurth`, `st`, `vishay`, `toshiba`, `onsemi`, `coilcraft`, `nexperia` and `microchip`. The TI routes remain `/api/simulation/ti-model-search` and `/api/simulation/ti-model`. Each accepts only the indicated two body keys and no query parameters. Part numbers use 2–40 ASCII characters, start with a letter or digit and permit letters, digits, periods, underscores and hyphens. Consecutive periods are rejected. TI requires an initial letter and excludes underscores. Only Würth and Coilcraft accept an empty query to list libraries.

Search returns the uppercased part number and up to 48 `{archive,title,filename?,encryption,modelId?,website?}` entries. `archive` is the uppercase TI archive code or an opaque 16-character key. `encryption` is `encrypted`, `unencrypted` or `unknown`. Only a pinned TI archive carries `modelId`. A `website:true` result requires [native browser handoff](electron.md#simulation-model-selection) and cannot be downloaded by the API. Downloads return declaration metadata only. An encrypted package without usable libraries returns 422 with `OPENPE_TI_MODEL_ENCRYPTED` for TI or `OPENPE_SPICE_MODEL_ENCRYPTED` otherwise. Invalid JSON returns 400 and a model request larger than 2 KiB returns 413. See [model service limits and lifetime](../plugins/SERVICE.md#spice-model-downloads-and-inspection).

Compiled transients can reference [reviewed manufacturer models](../plugins/spice-simulation.md#reviewed-manufacturer-models) by their pinned IDs, hashes and component filenames. For each featured project, the transient result can reference the single local library in the [shared model lock](../examples/MAINTENANCE.md#spice-libraries). EMC Flyback uses `openpe-emc` and `models/OpenPE_EMC.lib`.

See [analysis requests and streams](../plugins/SERVICE.md) for solver inputs, model packages, saved results and thermal sources.

## Request limits and errors

JSON requests default to 8 MiB. SPICE, Pulsim run and result, thermal run,
result and SPICE heat import, and the assigned component model endpoint allow
twice the 48,000,000-byte native snapshot ceiling plus 2 MiB for settings and
identity. The factor of two covers escaping an already serialized JSON source
string. The state route allows 96 MiB. SPICE model requests and
component-model library attachment allow 2 KiB. Chat allows 32 MiB,
chat/tool-result 40 MiB, chat/steer and agent-settings 128 KiB, agent-tools
32 MiB, agent-questions 256 KiB and both model-cad routes 512 KiB. Domain and tool
validation apply after JSON parsing.

The [Direct Mode route](../agent/README.md#direct-mode-transport) accepts at most 256 KiB. Runtime plugin execution accepts up to 12 MiB. The [drawing endpoint](../assembly/API.md#component-step-models) uses the component STEP request budget.

Confirmed unavailable library previews return HTTP 422 with `{error:string,code:"OPENPE_LIBRARY_ASSET_UNAVAILABLE"}` from desktop library detail/model reads or browser library previews. Errors generally return `{error:string}`; some SPICE errors also include `code`, including `OPENPE_SPICE_CONVERGENCE`. Common statuses are 400 for rejected input, 401 for expired authentication, 403 for Origin/plugin restrictions, 409 for conflicts/stale tool replies, 429 for chat concurrency, 422 for library/simulation/Agent-tool failures, 502 for provider/model-discovery failures and 503 for unavailable plugin state/shutdown. Stored-data and unhandled errors can return 500. After SSE starts, failures use events rather than a new HTTP error body.

## Appearance settings

`Appearance.leftButtonDrag` is `drag-any`, `drag-selected` or `select`, shared by
Schematic and Layout. Saved appearance settings require all base fields; incomplete records and retired values are rejected. It controls pointer selection only and grants no design mutation.

`Appearance.showSubsheetPreviews` and `Appearance.showLayoutScaleBar` are optional booleans. Each view shows the corresponding element by default. These preferences affect the editing canvas only and stay outside project recovery.

`Appearance.homeColumns` is an optional integer from 1 to 6. Home defaults to three columns. This setting does not limit saved history or change File menus.

Optional `Appearance.partsLists` retains the 64 most recently customized [List](../design/panels.md#list) layouts. Desktop keys use the opaque saved project identity (`recent:` and 64 lowercase hexadecimal digits). Browser development uses `drawing:` and a root schematic ID of 1–128 ASCII letters, digits, dots, underscores, colons or hyphens. Keys provide no file access. Each entry contains exactly `order`, `columns` and `widths`. The order is a permutation of `ref`, `sheet`, `value`, `footprint`, `model`, `price`, `source`, `manufacturer`, `mpn`, `library`, `side` and `datasheet`. The visible choices are a unique subset excluding `ref` and `sheet`. Widths map any subset of the column IDs to integer pixels from 72 to 4096. Reset removes the project entry.

`Appearance.modelGridSpacing` accepts 0.5, 1, 2, 5 or 10 mm, independently of
`gridSpacing` and `layoutGridSpacing`; saved settings must include it. All three drawing views share `schematicLayers.grid` visibility.
Assembly spacing defaults to 5 mm and controls ground and sketch workplane lines,
independently of CAD snapping.
Workspace UI observations include `modelGridSpacing` alongside the other grid settings.

## Workspace recovery

Workspace recovery accepts the current workspace and per-project envelopes,
bundled Home identities and syntactically valid opaque local example identities.
It retains stable project IDs, complete project Source, required dirty state and
native Source drafts, filenames, conversations, active project/conversation IDs
and shared Agent preferences. A dirty project may include a validated canonical
`saveBaseline` snapshot from its last accepted open or Save. Clean projects
use their existing Source as the baseline. If adding baselines would exceed the
workspace envelope, DesktopWorkspace omits them and retains the project edits
and drafts. A project with a saved location can include `projectKey`, the opaque
[project identity](../projects/desktop.md#project-identity-and-conversations) `recent:<64 lowercase hex>`, and
`savedDigest`, 64 lowercase hex characters for the files it last opened or saved.
Any other value fails validation, and a file without these fields stays valid.
The model preference map requires Codex, Claude Code, DeepSeek and Pi keys.
The `antigravity` key is optional. Recovery preserves its absence. The required `effort` value stores the active Agent's
generic preference. Optional `agentEfforts` stores supported effort values for
inactive Codex, Claude Code, Pi and Antigravity entries. Optional `deepseekReasoning:{model,value}`
retains one explicit native choice for that exact model. Each non-null Source
draft is limited to 48,000,000 UTF-8 bytes, separately from the 96 MiB workspace
envelope. A draft made with the native file editor stores
`{edits:[{name,source}]}` against the accepted native file set.

Validation requires every mandatory field and rejects unknown workspace or
per-project fields before writes. Grants, destinations, ordinary-file drafts,
appearance and simulation results stay outside recovery. Example identities
must be explicit and supported. Conversations must use the current record
format. Existing malformed recovery remains on disk and fails validation.

## Library searches

Library query lengths are `q/library ≤ 200`, `id ≤ 500`; offset is 1–6 decimal digits, default 0. Model index is 1–2 decimal digits. Model resolution accepts a catalog ID/index, never a URL; fixed official package/model resources can be downloaded according to [Libraries](../components/README.md). Workspace and appearance structures are defined by [`lib/workspace-state.ts`](../../lib/workspace-state.ts) and [`lib/appearance.ts`](../../lib/appearance.ts).

For asset checks and count or model filters, `Accept: application/x-ndjson`
selects a request-scoped stream. A nonempty scan can send
`{type:'progress',completed,total}` frames. For NextPCB and JLCPCB symbol
status searches without pin or pad filters, `{type:'entry',entry}` frames
deliver provisional catalog rows and subsequent status updates for up to
32 distinct IDs. An entry can arrive before the first progress count. The
chooser can request detail immediately. When only optional drawing checks
remain, one `{type:'catalog',ids,nextOffset}` frame can fix the ordered
membership and advancing cursor early. This requires the exact set of
previously streamed IDs. Later entries may only update those IDs. A successful
final result must preserve the order and cursor. This frame is unavailable
for count, footprint, model or NextPCB datasheet filters. Agent queries
receive the final result without intermediate frames. Online scans and ordinary symbol
asset checks report progress within the [eligible page](../components/search.md).
An uncached KiCad filter reports progress across the ranked candidates. The final
line is `{type:'result',result}`, or
`{type:'error',error,code?}` after a stream starts. Disconnect cancels the
request. Other clients receive the ordinary JSON response.

## Library preview progress

Opening a project uses `local=1` on the desktop model route. This request
can read bundled, pinned and already cached official assets. A vendor ID
or an official STEP that would require a download returns HTTP 204 with no
body or progress stream. Invalid references and conversion failures retain
their ordinary errors. Unknown query keys, repeated fields and other values
of `local` are rejected. The [browser preview](preview.md) remains read-only.

The desktop `GET /api/library-model` and `POST /api/library-datasheet`
routes and the browser catalog PDF route accept
`Accept: application/x-ndjson, application/json`. A full, unencoded provider
file with a positive bounded Content-Length can start a newline-delimited
stream. Each `{type:'progress',completed,total}` reports actual bytes for
that transfer. `{type:'pending'}` clears the byte count for processing or a
retry. Each attempt emits at most 101 positions and one reset. A stream ends
with `{type:'result',result}` containing the ordinary JSON value or
`{type:'error',error,code?}`. A disconnect cancels only this caller.

Cache hits and reads without a usable length keep ordinary JSON. The HTTP
error status still applies before streaming starts. The original PDF download
always returns its normal media type on success. A stream carries no provider
URL, signed parameters or partial file contents.

## Catalog PDF viewer requests

The authenticated `POST /api/library-datasheet` route and its browser-preview
counterpart accept the same `{id,kind,source}` catalog identity for the chooser
operations below. Each input accepts only its listed additional fields.

| Additional fields | Result |
| --- | --- |
| `operation:'thumbnail', page` | Raster-page result with a 144 px longest side |
| `operation:'outline'` | `{entries:[{title,page,depth}]}` with up to 256 internal destinations |
| `operation:'search', page, query` | `{matches:[{page,text,boxes}],nextPage,truncated}` |
| `operation:'download'` | Original `application/pdf` bytes, up to 32 MiB |

Search accepts a nonblank literal query of up to 160 characters and a one-based
starting page. It returns up to 128 matches per batch. A box is
`[left,top,width,height]` in normalized page coordinates. `nextPage:null`
ends the search. Unavailable references return JSON `null`. These operations
remain chooser-only. The Agent's `library.datasheet.page` contract stays on
the raster-page result.

## CAD preview

CAD preview accepts only the `object` field, never script, path or executable
input. It returns a canonical ordered geometry JSON key excluding top-level
identity/pose/material and local meshes; it has no document mutation authority.
Geometry preparation uses a 60-second bound and verifies a complete regular STEP
artifact at most 30,000,000 bytes. The service permits two active preparations,
checks at most 64 returned meshes/six million numeric values and retains a
retryable 16-entry/64 MiB cache. Core host adapters admit a matching key only for
the exact validated candidate and recheck revision before publication.
