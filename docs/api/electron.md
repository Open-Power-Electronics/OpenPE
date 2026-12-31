# Electron bridge

[Documentation](../README.md) · [API reference](../API.md)

For grant lifetimes and complete project operations, see [desktop project access](../projects/desktop.md). For service endpoints, see [HTTP routes](http.md#http-routes).

[Bridge methods](#bridge-methods) · [Agent notifications](#agent-notifications) · [Library links and app updates](#library-links-and-app-updates) · [Simulation model selection](#simulation-model-selection)

[`electron/preload.cjs`](../../electron/preload.cjs) exposes the required methods below on `window.openpe`, plus readonly `titleBarOverlay:boolean` and `titleBarInset:boolean`. Both are true or false from the desktop bridge: the overlay caption is shown on Windows and macOS, and `titleBarInset` is true only for the macOS traffic-light inset. Renderer and Electron use the same current bridge contract without host feature flags or method fallbacks. Browser presentation has no native bridge. The renderer-facing types are in [`lib/bridge.ts`](../../lib/bridge.ts). IPC handlers in [`electron/main.cjs`](../../electron/main.cjs) and its adapters validate the originating main frame. Calls return promises except event subscriptions.

## Bridge methods

[Agent](#connection-and-agent) · [Opening](#opening-and-recovery) · [Conversations](#conversations) · [Location](#project-location) · [Resources](#resources-and-plugins) · [Files and folder](#ordinary-files-and-the-selected-folder) · [Save and history](#close-save-and-version-history) · [Export](#export)

### Connection and Agent

For isolated chat, [`setRawKiCadMode` and `chooseRawKiCadFiles`](../projects/desktop.md#direct-mode-selection) use a separate selection.

| Method | Input | Result and behaviour |
| --- | --- | --- |
| `connection()` | None | `{base,token}`; authenticated service connection. |
| `configureAgentCli(provider, action)` | A supported Agent ID and `choose` or `automatic` | Desktop Workbench only. `openpe:configure-agent-cli` opens a native single-file picker or clears the override. Returns `false` on cancellation and `true` after a successful change. The host checks the main frame and document generation, validates the CLI and its version and capability probes before saving a choice, and rejects extra arguments. No path is accepted from the renderer. |
| `agentNotificationStatus()` | None | `unknown`, `unsupported`, `denied` or `failed`. Support alone cannot establish system permission. |
| `setPresentedAgentSession(id)` | Chat session ID or `null` | `void`. Tracks the presented conversation for the final native focus check. |
| `notifyAgentTurn(id, state)` | Chat session ID and `completed`, `failed`, `question`, `review` or `completed-review` | `void`. Electron looks up the current title and selects the fixed body. |
| `onAgentNotification(callback)` | Callback receiving a session ID | Unsubscribe function for `openpe:agent-notification` clicks. |

### Opening and recovery

The [Recent and example contracts](../projects/desktop.md#project-opening-and-recent-files) also cover `listExamples`, `previewExample`, `listRecent`, `openRecent`, `pinRecent`, `starProject`, `removeRecent`, `previewRecent` and `onRecentChanged`.

| Method | Input | Result and behaviour |
| --- | --- | --- |
| `writeWorkspaceRecovery(content)` | Serialized `WorkspaceState` v2 string, or `null` to clear | `void` after validated, queued atomic recovery persistence. |
| `open(onProgress?, format?)` | Optional progress callback and literal `altium` import filter | Native file picker; `{source,name,native:true,openId,projectKey,savedDigest}`, an already-open `{fileId}`, or cancellation `null`. |
| `openRecent(id, onProgress?)` | Opaque native ID of a recent or starred project and optional progress callback | The same native selection result or existing editor as `open`, without a picker. |
| `acceptOpen(openId)` | The numeric request ID returned by `open()` or `openRecent()` | Creates an opaque grant only for the matching verified pending open; stale or missing request IDs fail; returns `fileId:string`. |
| `newFile()` | None | `fileId:string` for a new project without a native destination. |
| `recoverFile(projectKey, digest, unsaved)` | Project identity and `savedDigest` from recovery, and whether it has unsaved edits | `{fileId,warning?}` for the recovered project, or `{fileId,source,filename,projectKey,savedDigest}` when changed files on disk replace one without unsaved edits. |
| `openDefaultExample(key, onProgress?, onSnapshot?)` | Bundled or discovered opaque example key, optional byte progress and an optional [early snapshot callback](../projects/desktop.md#opening-examples) | `{id,source,fileId,filename,projectKey,warning?}` from the original native example directory, retaining actual filenames. Only this result can admit a project. |
| `releaseFile(fileId)` | Opaque grant ID | Returns `void` and releases only that grant. If OpenPE cannot remove its own [KiCad lock marker](../projects/save.md#editing-in-one-application-at-a-time), it revokes the grant and rejects the call. |

The [opening progress contract](../projects/desktop.md#recent-projects-and-progress)
defines per-request callbacks for native and Recent opens, example files,
Source PDF previews and cited project-folder files. A progress ID grants no
access to a file.

### Conversations

| Method | Input | Result and behaviour |
| --- | --- | --- |
| `openConversations(projectKey, fileId)` | Project identity and the opaque grant ID that opens it | `{conversations:{sessions,activeSessionId}[],warning?}`; stored sets, oldest first, or none for a grant without a location. Reading keeps their files. |
| `keepConversations(projectKey, fileId, content)` | Project identity, grant ID and encoded conversations, or `null` when none has content | `void` once the file is on disk. Fails without changing the earlier file. |
| `settleConversations(fileIds)` | Up to 12 grant IDs of projects in the last completed recovery write | `void`; deletes the stored files these projects opened or wrote. |

### Project location

| Method | Input | Result and behaviour |
| --- | --- | --- |
| `revealFile(fileId)` | Opaque grant ID | `{status:'revealed'/'needs-save'}`. |
| `projectDirectory(fileId)` | Opaque live project grant ID | `{entries:[{name,kind:'directory'/'file',id?,bytes?}],truncated:boolean}`; relative names, empty folders and opaque file-observation IDs. |

### Resources and plugins

Use [`chooseComponentModel`](../assembly/API.md#component-step-models) for STEP and [`installPlugin`](../plugins/API.md#manifests-and-desktop-installation) for a local package.

| Method | Input | Result and behaviour |
| --- | --- | --- |
| `listSpiceModels(fileId)` | Opaque live project grant ID | A `string[]` of canonical local library references, most recent first. |
| `openSpiceModelPage(fileId, {source,partNumber,archive?})` | Opaque live project grant ID, manufacturer key, part number or empty string, optional browser-only search result | Opens an approved HTTPS manufacturer page in the system browser. Resolves without a URL. |
| `importSpiceModel(fileId)` | Opaque live project grant ID | `{libraries:SpiceModelCatalog[]}` after a native picker and bounded inspection, or `null` on cancellation. |
| `chooseSpiceModel(fileId, currentLibrary?)` | Opaque live project grant ID and optional current library path for native-dialog display | `{path:string, models:SpiceModelDeclaration[], issues:string[]}` or cancellation `null`; selects one local model library and returns bounded declaration metadata, never model bodies or execution permission. The returned path is relative to the project under `models/`. |
| `inspectSpiceModel(fileId, library)` | Opaque live project grant ID and project-relative SPICE library reference | `{path,models,issues}` from a fresh bounded project-directory observation, or `null` for an absolute external reference or an unsaved project without a prepared local library. Returns metadata only. |

### Ordinary files and the selected folder

| Method | Input | Result and behaviour |
| --- | --- | --- |
| `projectFilePreview(options)` | `{fileId,id}` from that grant's latest directory listing | `{source,bytes,binary,truncated,readOnly,encoding?:'latin1',pdf?:true}`; bounded text, PDF marker or binary metadata. |
| `projectFileWrite(options)` | `{fileId,id,source,expectedSource,encoding?:'latin1'}` | Updated `ProjectFilePreview` after an atomic ordinary-text write; checks original bytes, encoding, grant and frame. Native files use Core Source editing. |
| `projectFilePdf(options, onProgress?)` | `{fileId,id}` and optional read callback | `{base64,bytes}` for a verified local PDF up to 32 MiB, read through the same current grant and opaque observation. |
| `projectFolder(fileId)` | Opaque live project grant ID | `{located:boolean, folder:{name,missing,withheld?:'no-git'/'unreadable'/'ignored'}/null, problem?:string}`. `withheld` says why Git keeps the files private. The path stays in the host. |
| `chooseProjectFolder(fileId)` | Opaque live project grant ID | Native folder dialog for a saved project; `true` after a choice, `false` on cancellation. |
| `showProjectFolder(fileId)` | Opaque live project grant ID | `void`; opens the recorded folder in the system file browser, or fails if it is missing. |
| `clearProjectFolder(fileId)` | Opaque live project grant ID | `void`; ends running queries and forgets the folder without touching it. |
| `queryProjectFolder(fileId, requestId, query)` | Grant ID, request ID matching `[a-zA-Z0-9-]{1,80}` and a `list`, `search` or `read` query | The result of the matching [project folder](../projects/API.md#project-folder) query. |
| `withheldProjectFiles(fileId, names)` | Grant ID and names from its `projectDirectory` listing | `[name, reason][]` for the files that `project.files.*` keeps private under Git's rules; empty without a project folder. |
| `cancelProjectFolderQuery(requestId)` | Request ID | `void`; ends that query if it is still running. |
| `openProjectFolderFile(fileId, file, onProgress?)` | Grant ID, `{folderId,name,sheet?}` from a `project.folder.read` result and optional read callback | `{version,notes}` with `{text,extracted}` or `{pdf:{base64,bytes}}` for the whole [project folder](../projects/API.md#project-folder) file as it is now. Lines of `text` match the cited lines or rows. |
| `showProjectFolderFile(fileId, file)` | Grant ID and `{folderId,name}` | `void`; selects the file in the system file browser after the same checks. |
| `onProjectFolderChanged(callback)` | Callback without a payload | Unsubscribe function for `openpe:project-folder-changed`. |

### Close, Save and version history

| Method | Input | Result and behaviour |
| --- | --- | --- |
| `setDirty(value)` | `boolean` | `void`; native close protection, not a design mutation. |
| `onCloseRequested(callback)` | Callback | Unsubscribe function for native `openpe:close-requested` events. |
| `resolveClose(allow)` | `boolean` | `void`; answers an already-pending native close request. |
| `save(options)` | `{fileId,source,name,saveAs?:boolean,renameFiles?:boolean}` | `{name,path,projectKey,savedDigest,localExample?}` or cancellation `null`. |
| `historyList(options)` | `{fileId,offset?:number}` | `HistoryPage`. |
| `historyRead(options)` | `{fileId,id}` | Validated complete private snapshot string. |
| `historyCreate(options)` | `{fileId,source,message}` | `{id:string}` for one [validated local Git snapshot](../projects/version-history.md#git-execution-boundary). Extra fields are rejected. |

### Export

| Method | Input | Result and behaviour |
| --- | --- | --- |
| `exportProject(options)` | `{source,name,format:ProjectExportFormat}` | `{name,format:ProjectExportFormat}` or cancellation `null`. |
| `exportImage(options)` | `{dataUrl,width,height,name}` | `{name}` or cancellation `null`. |
| `exportEnclosure(options)` | `{source}` validated complete private snapshot | `{name}` or cancellation `null`; native STEP picker. |

## Agent notifications

The trusted Workbench main frame uses `openpe:agent-notification-status`,
`openpe:presented-agent-session` and `openpe:notify-agent-turn`. IDs match
`[a-zA-Z0-9-]{1,80}`. Reject extra arguments, unknown notification targets
and unsupported states. The notification request accepts no display text.
Before delivery, the workspace flushes its current state through the ordered
recovery writer and rechecks the live turn and title. A rename during the
write requires a fresh flush. Failed preparation skips the alert. Electron
indexes only eligible unarchived conversations from validated native recovery
submissions in this document, using the same title function as the header
and a single-line limit of 120 UTF-16 code units. No on-disk title lookup
or additional title setter is available.

Settings queries notification support after the opt-in is saved. Delivery
queues the turn's recovery write without waiting for a separate support
query, so a fast queued reply cannot replace the turn during that query.
The host checks the saved opt-in, native support and window focus before
showing an alert.
Questions and live reviews refer to the running turn. A `completed-review`
uses the same approval message as `review` but belongs to the most recently
finished turn, even if a queued follow-up has started.
Only the latest notification per conversation remains live. Direct Mode,
renderer replacement or loss, workspace clearing and window close revoke
targets.

On click, Electron brings the window forward before sending the conversation
ID. The renderer selects the conversation immediately unless a modal dialog
is open. It retains only the latest valid project and conversation IDs in
memory until the last modal closes. Select once only if notifications are
still enabled, Workbench is active, no close or quit is in progress and the
original project still contains the unarchived conversation. Disabling
notifications, entering Direct Mode, quitting or losing the target clears the
pending click.

A reported native failure suspends further attempts until restart. Some
systems silently suppress delivery. [Agent notifications](../agent/conversations.md#agent-notifications)
defines status selection and presentation.

## Library links and app updates

`openLibraryHomepage(site)` invokes `openpe:open-library-homepage` and resolves with
`void` after dispatch to the system browser. The trusted main frame supplies
`jlceda` or `easyeda` to open the corresponding fixed official HTTPS homepage.
The handler accepts only these IDs and rejects direct URL arguments.

`updateStatus()` invokes `openpe:update-status` and reads the current desktop
update snapshot. It returns `{version, phase, progress?, error?}` or `null`
when the host has no eligible update. Phases are `available`, `downloading`,
`ready` and `restarting`. Download progress is an integer percentage. A failed
download returns to `available`. A staged download returns to `ready` when
restart is deferred or a native handoff can be retried. Errors use fixed copy.
`onUpdateChanged(callback)` subscribes to `openpe:update-changed` with the same
snapshot shape and returns an unsubscribe function. `startUpdate()` invokes
`openpe:start-update` to download the selected update and request a reviewed
restart, or to request restart again with a verified staged download. Both
requests take no arguments and require the trusted main frame. Replacing the
originating renderer during a download defers restart. The native close
notification carries the optional reason `update` when restarting. Desktop
update state is shared across workspace views. See the
[startup check and release selection](../architecture/lifecycle.md#startup-and-plugin-lifecycle).

`updateNotice()` invokes `openpe:update-notice` and returns the installed version
or `null`. `dismissUpdateNotice()` invokes `openpe:dismiss-update-notice` to clear
the notice for the current launch. `openUpdateReleaseNotes()` invokes
`openpe:open-update-release-notes` and opens the fixed GitHub release page for the
offered version. All three are argument-free trusted main-frame calls. The notice
is available to Home after a packaged update relaunch.

## Simulation model selection

The [SPICE model service](../plugins/SERVICE.md#spice-model-downloads-and-inspection) gates native operations on the trusted main frame, a live project grant and enabled SPICE. The renderer cannot supply a path to import or a URL to launch.

- `openpe:list-spice-models` returns the local index for **Choose local SPICE model**. Selecting a result uses `inspectSpiceModel` before binding.
- `openpe:open-spice-model-page` resolves a [source key and part number](http.md#simulation-and-board-analysis) to a fixed official page. An empty number selects the manufacturer's catalog. An archive key additionally requires a matching browser-only result from this project's current search.
- `openpe:import-spice-model` shares the single-picker guard with `chooseSpiceModel`. **Import** allows one `.zip`, `.lib`, `.mod`, `.cir`, `.sp`, `.spi`, `.spice`, `.sub`, `.prm`, `.txt`, `.sp2` or `.sp3` file. The host checks a regular file twice, rejects changes and stores supported text libraries privately under `local` or their verified manufacturer identity. `SpiceModelCatalog` is `{path:string,models:SpiceModelDeclaration[],issues:string[]}`.

`inspectSpiceModel(fileId, library)` uses `openpe:inspect-spice-model` to inspect a traversal-free project-relative SPICE reference through a live grant. It returns `{path,models,issues}`, or `null` when an unsaved project has no prepared library or the path is absolute. A private bounded directory listing supplies an opaque observation to the shared directory reader; hidden/private files, links, missing files, expired grants, changed files, unsupported extensions and files exceeding the [library limits](../plugins/SERVICE.md#spice-model-downloads-and-inspection) fail.

A hash-matching managed library can be inspected from its private cache until it is saved. Frame and location checks surround the read. It uses the same declaration scanner, returns no model bodies, follows no includes and changes no binding. The native inspection paths and manufacturer downloads share the declaration scanner in `plugins/spice-simulation/host/spice-model-declarations.cjs`. Properties invokes it only while active with SPICE available, rejects stale revision/origin results and retains the accepted binding on failure.

Absolute references require the native picker.

`chooseSpiceModel` uses `openpe:choose-spice-model` through `plugins/spice-simulation/electron/spice-model-picker.cjs`. The host checks the main frame and live project grant before and after the picker and bounded file inspection, permits one picker at a time and rejects links, nonregular files, changed bytes and paths over 4,096 characters.

The optional current-library path only sets the native dialog location: an absolute local library or a traversal-free project-relative library is accepted within the same 4,096-character and extension bounds. Relative hints require a saved project location; unsaved projects ignore them. No hint authorizes inspection, follows includes or grants file access; inspection outside the project directory requires an explicit native selection. No other renderer dialog options are accepted.

The native picker accepts a .lib/.mod/.cir/.sp/.spice file up to 2 MiB. A selected project library with a verified managed identity uses the same bounds as project inspection. The ASCII declaration scanner permits opaque vendor 8-bit comment and body text and rejects binary controls. It scans up to 256 unambiguous top-level declarations for ordinary files or uses the [managed library limits](../plugins/SERVICE.md#spice-model-downloads-and-inspection), with up to 65 ports each. It returns only device entries. Exact pinned TI and power library hashes select reviewed public names generated from the reference records and hardware profiles.

Other files expose unreferenced declarations; subcircuit and primitive instance references hide helper dependencies, respecting local model/subcircuit scope and ignoring control blocks. A declaration cycle without an independent entry returns an empty model list. Unreferenced declarations in unreviewed files have no guaranteed physical classification.

`SpiceModelDeclaration` is `{name:string, kind:"model"|"subcircuit", device?:string, pins:string[]}`; names/ports are bounded to 128 ASCII characters. Identical definitions deduplicate; conflicting same-name definitions are skipped with bounded issues, and a file with no unambiguous definitions fails. Inspection never follows includes, reads another file, returns model bodies or executes directives. **Browse** keeps existing project model paths and prepares an immutable private copy of an outside standalone file for [native Save](../plugins/spice-simulation.md#project-files-and-model-identity). It does not publish to the local library index.

The renderer applies validated declarations through ordinary Properties transactions with revision/Source/project/plugin guards. Model catalogs do not enter design/recovery/history; only the selected external binding and active source are retained. Runtime compilation and pinned hash checks remain independent.
