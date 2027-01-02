# Application and project lifecycle

[Documentation](../README.md) · [Architecture](../ARCHITECTURE.md)

Follow startup from the service to a mounted Workbench. [Core](../CORE.md) defines the transaction boundary. [Agent tools](../agent/tools.md) and [analysis runs](../plugins/SERVICE.md) cover the other request paths.

[Startup and plugin lifecycle](#startup-and-plugin-lifecycle) · [Renderer and document lifecycle](#renderer-and-document-lifecycle) · [Shared capability path](#shared-capability-path) · [Calculation ports and review](#calculation-ports-and-review) · [Native saving and example preparation](#native-saving-and-example-preparation)

## Startup and plugin lifecycle

The service mounts the built-in adapters and the local QuickJS runtime. Native
installation reviews the exact package and permission set; runtime sources never
enter Node or renderer module loading. Per-project capability scopes bind
contributions to the originating host and cancel them on disable/uninstall.
[Package contract and limits](../plugins/SDK.md)

Electron loads service modules while initializing. Readiness awaits them, starts the service and window, and loads the renderer. Startup performs no example preflight. Bundled plugin state is persisted separately, and disable or uninstall cancels feature work across projects. [Plugin lifecycle](../plugins/MAINTENANCE.md#bundled-workbench-lifecycle)

### Desktop update and restart

After the packaged window loads, Electron schedules `electron/desktop-update.cjs`
once on a separate event-loop turn. Source and test runs skip the check. The
host requests the first 30 published entries from the fixed public OpenPE GitHub
Releases API over the system network, omitting credentials and rejecting
redirects. The request has an eight-second deadline and a 1 MiB response cap.
The host selects the highest eligible `vN.N.N` version newer than the installed
app with an uploaded, size- and SHA-256-described artifact for its installer.
The updater also accepts published prereleases with numeric tags. Explicit Update starts the
download over HTTPS from the fixed release route with one permitted redirect to
GitHub's release-asset origin. The host streams to a private temporary file,
bounds the download by the declared size and GitHub's 2 GiB asset limit, and
verifies its SHA-256 against the GitHub asset metadata before publishing restart
intent.

The native update relaunch passes `--updated` to the installed app. A packaged
launch with that flag offers the installed version to Home through trusted IPC.
The notice is scoped to the relaunched process and remains available until
dismissed. Its release-notes action opens the fixed GitHub tag for that version.

Restart runs the existing workspace close review, including for a clean
workspace. Cancellation retains the verified download for this process.
The host rechecks it before installation and preserves the workspace on a
failed handoff. `electron/desktop-update-install.cjs` schedules the verified
NSIS installer after Electron exits or replaces the owner-controlled AppImage
at its existing path. `electron/desktop-update-macos.cjs` mounts the image
read-only, verifies the replacement arm64 bundle and its sealed code signature,
and stages the swap beside the existing app for rollback if relaunch scheduling
fails. macOS publication uses an ad hoc signature, with release trust derived
from the verified GitHub artifact digest.
`electron/desktop-update-debian.cjs` uses desktop PolicyKit authorization for
the fixed root-owned package helper. It streams the verified package over
standard input. The helper verifies the root-private copy and package identity
before a local-only APT upgrade. In-app updates use no project grant and
expose only status and a zero-argument action through the
[Electron bridge](../api/electron.md).
macOS and Debian relaunch through a fixed operating-system process that waits
for the current Electron process to exit, allowing the app bundle or package
to replace Electron itself.

## Renderer and document lifecycle

Up to 12 projects remain mounted with independent Core/undo/Source/sessions; inactive Workbenches live in detached DOM. Only the active editor handles global keys. Closing blocks edits, cancels/suspends capabilities, stops replies and stores the conversations before the recovery write; a failure resumes editing. The grant is released after the project has left.

[Split editor](../design/shell.md#split-editor) is local Workbench presentation. `components/editor-panes.ts` assigns each retained view to at most one column. Focus determines the active view for navigation and capabilities. Both visible drawings can render and resize, and visible Source reads the current native files. The split, divider position and dock visibility stay outside Core and recovery.

Each mounted Workbench owns the shared [canvas mode](../design/panels.md#annotations) through `useCanvasModes`. Schematic, Layout and editable Assembly show both mode buttons in the status bar before the check indicators, outside the drawing transform and exported artwork. The active editor owns tool handlers and availability checks. Source and read-only previews have no switch.

Workbench retains pending component drawings while switching views. Component drawing uses its own pane assignments and a single local draft session. Only the active pane exposes the drawing command handle to Workbench. Its project
Save prepares them through the drawing capabilities before native writes. Close
review tracks their revisions until the drafts are applied or discarded.

Retained presentation is separate from document ownership. Pointer/camera readouts, conversations and recovery status avoid unrelated renders. Workspace presentation subscriptions retain immutable navigation snapshots, including project and conversation pin flags. When development refresh replaces the presentation implementation, DesktopWorkspace rebuilds only that cache and republishes current projects/status before paint; project, draft and mounted editor state remain intact.

After [project opening](#project-opening), hidden Layout, Assembly and clean Source retain their presentation and read current documents and revision guards on reveal. Library selection, version history, Plugins and About load their modules on first use. DesktopWorkspace loads [appearance preferences](../../components/useAppearance.ts) independently of the Settings controls. The Settings rail button starts loading the dialog module on pointer entry or focus. Opening Settings also requests it directly. [Settings categories and tabs](../design/shell.md#settings-and-appearance) mount on first visit and stay mounted until close. Deferred modal dialogs keep background input blocked and remain cancellable during loading. Native contexts and Send read current state. Internally owned immutable inputs support bounded caches; caller freezing never grants reuse. [Core](../CORE.md#immutable-data-and-bounded-caches) owns cache correctness.

`PanelFindController` routes presentation searches to the active pane, including
Assembly's bounded scene metadata adapter. `components/parts/component-highlight.ts`
resolves cross-mode targets from native associations for the existing camera
and selection adapters. The Source adapter in `components/project/source-highlight.ts` maps native drawing UUIDs to CodeMirror offsets in clean text. [Panel Find](../design/panels.md#panel-find) · [Cross-mode highlighting](../design/panels.md#cross-mode-component-highlighting)

`lib/schematic/wire-target.ts` snapshots visible anchors and wire bounds for the current gesture. Pointer updates reject candidates outside a conservative tolerance box before exact distance/projection checks, preserving native coordinates, inclusive tolerance and anchor tie priority.

Layout's numerical camera belongs to GUI and remains current independently of
paint. One pending animation frame consumes its latest pose; drawing commits
apply synchronously. Pointer mapping accounts for the presented pose.
Schematic and Layout share `components/drawing/compositor-viewport.ts` for
bounded CSS transforms. The browser-only `lib/layout-camera-presentation.ts`
registry consumes pending work and rebases the corresponding mounted SVG before
bounds, PNG/annotation capture and explicit Agent presentation observations.
It grants no Core or host authority. Accepted geometry, native bytes and undo
remain in Core.

## Shared capability path

```mermaid
flowchart LR
    UI[Human controls] --> Host[Per-project capability host]
    Agent[Workbench Agent adapters] <--> Bridge[Scoped service / Chat bridge]
    Bridge <--> Host
    UI --> Preview[Local gesture preview]
    Preview --> Core[ProjectCore]
    Host --> Core
    Preview --> Drag[Shared PCB drag preparation]
    Core --> Drag
    Host --> Ports[Host / plugin ports]
```

Host calls apply schemas, availability, revision and lifecycle checks before handlers. Core validates domain candidates and commits one transaction. Context reads current accepted state and bounded presentation through browser-safe ports; it cannot mutate design.

## Calculation ports and review

Workbench supplies calculation ports through `components/layout/pcb-commit-fill.ts`.
Each checked solve runs `components/layout/pcb-commit-fill.worker.ts` on an independent
Core plan. A [teardrop edit](../layout/zones.md#teardrops) sends temporary
clipping regions through the same port and omits display preparation. Core
checks the returned regions before preparing the final board. For a
[qualifying fill](../layout/zones.md#parallel-calculation-and-island-removal),
it sends one batch of independent clipping jobs and the available compiled module to
`components/layout/pcb-zone-clip.worker.ts`. This single-use child receives numeric
geometry and distances only. It acknowledges receipt before the parent starts
the local batch. Both batches must succeed before the parent resolves islands across
layers. Terminating the transaction also stops its child.
The Worker transfers only the requested contour coordinates back
to the transaction. Optional connectivity, display polygons and triangles
belong to the GUI and can be reused only for that exact immutable result.
`components/layout/pcb-rule-check.worker.ts` executes a separate read-only DRC query.
Each solve and DRC Worker terminates on completion, failure or cancellation. Core calls the
same pure functions directly in hosts without module Workers. Neither path
grants file access. [Core](../CORE.md#immutable-data-and-bounded-caches) owns
validation, cancellation and publication.

Workbench supplies the applied ERC and DRC severities to [Core queries](../rules/API.md#rule-check-queries). The renderer holds Assembly preview observations and applies ARC severities before publishing a report or exposing diagnostic codes to the project’s capability host.

### From Chat to Core

During [submission](../agent/chat.md#context-at-submission), `context/agent-prompt-context.ts` reuses the project parsed by the service validator. Prompt assembly checks the character limit before starting a provider. The prompt projection never becomes Core input. [Conversation titles](../agent/sessions.md#titles-and-provider-output) follow the same turn and recovery record.

Workbench shares one `lib/agent/chat-stream.ts` adapter across conversations. [Review and execution](../agent/tools.md#review-and-execution) defines how it serializes design mutations, checks pending Source and handles cancellation. Simulation Stop is independent of the design revision and still checks session and lifecycle gates.

## Native saving and example preparation

`electron/file-grants.cjs` owns one `ProjectLocks` set per desktop grant.
`electron/project-locks.cjs` tracks [design file identity](../projects/save.md#editing-in-one-application-at-a-time)
from acceptance through release. Only an unpackaged host using `OPENPE_DEV_URL`
skips exclusive handles and KiCad markers. `electron/native-project.cjs` reads
through the grant and publishes through `server/atomic-write.mjs`.
`electron/native-save.cjs` reserves destinations before asset preparation
and transfers ownership on a successful Save as. Opening a project after
an external edit uses the normal validated import path.

Desktop and example opens call `serializeNativeProject` in the shared project
bundle. The native packet stays private through validation and serialization.
This path validates every child sheet and releases its temporary parse after
serialization. Only projects that retain child sheets for later access need
to freeze and register those circuits.
The [native comparison](../CORE.md#immutable-data-and-bounded-caches) preserves
unchanged bytes while the parse stays private.
Only the validated snapshot crosses to the renderer, which checks it again
before Core admission. File grants and destination checks remain with the host.

### Project opening

The initiating Workbench owns a cancellable opening request through
`components/project/useProjectOpening.ts`. DesktopWorkspace checks it before importing
an example and before staging and selecting the document. An immediate retry
of the same example can reuse its pending read. Only the latest consumer
can release the returned grant, and only if no mounted document owns it.
Pending requests never enter recovery. The [opening controls](../projects/home.md)
remain local to the initiating surface.

For native Open and Recent, Workbench starts the validation frame on the
host's [progress event](../projects/desktop.md#recent-projects-and-progress).
The renderer can reuse that frame to check the returned snapshot. It still
checks cancellation and any intervening Settings dialog before admission.

`components/project/useProjectEditors.ts` loads the three additional editor
modules during an open, after native file selection. Home alone loads none
of them. An opening request can reserve empty geometry workers and a detached
WebGPU viewport. Only an internally owned, validated project starts board,
saved copper and local model preparation. The request keeps ownership through
grant checks and conversation loading. Cancellation releases unclaimed work.
DesktopWorkspace hands the jobs to the Workbench for that exact admission.
The jobs stay outside Core, undo and recovery.

For a native Open or Recent selection, DesktopWorkspace encodes the validated
project while the host accepts the file and updates Recent. Staging reuses
the encoding only for that same immutable project. If encoding fails or
the request is cancelled, DesktopWorkspace still awaits the grant so it can
release it without publishing the project.

For an explicit desktop example, the current consumer of a shared read can
validate and encode the [early snapshot](../projects/desktop.md#opening-examples)
while private history is being prepared. Only the exact source string in
the final result can reuse that work. A different result goes through full
admission. Cancellation or host failure publishes nothing.

The selected Workbench mounts the retained editors without selecting their
tabs. Hidden editors have no input or export ownership. A recovered project
can load the same modules while the recovery queue runs. Only the selected
project prepares its views. Pending Source and close gates still apply.
See [Layout workers](../layout/rendering.md#saved-copper-and-display-workers),
[Assembly](../assembly/scene.md#retained-scenes-and-requests) and
[Source](../projects/source.md) for individual readiness and resource limits.

After hydration, the Home Workbench owns the interactive shell during startup.
DesktopWorkspace validates the full recovery set before requesting grants.
Up to three reads run concurrently. Each completed project joins the current
mounted list in saved order. A later completion preserves edits and explicit
closes. Clean duplicate managed keys share one read, preferring the saved
selection's session state. The saved selection is a pending navigation request.
Selecting a ready editor or returning Home dismisses it, and dialogs defer it.
Manual file admission waits for the recovery queue. Until it settles, automatic
writes are paused. Close and quit include validated entries still awaiting a
grant. Failed reads leave those entries in recovery and keep other editors
available. While Home stays active, recovery retains a valid document ID.
A recovered project that was saved gets its location back as a read-only import if
the native files there still have the digest of its last opening or Save. If they
changed, a project without unsaved edits opens them instead and keeps its conversations.
`electron/project-conversations.cjs` resolves its opaque identity through the
Recent index and compares them. Its folder can be read, Save asks for a destination,
and opening the same file selects its editor. Every opening reads and compares the
files first. After a change, `FileGrants` drops the recovered location and the files
open as another project. Example edits recovered as a separate project have no location.

Save validates the complete project, resolves a grant/native picker, prepares verified model/footprint files, writes the native set by atomic per-file replacement with rollback, then updates grant/baseline. This path is independent of plugin UI. The desktop Rename dialog can request the [in-place filename change](../projects/save.md#saving-a-native-project) through the same Save port. Only the host tracks original files and transfers the Recent entry and pin to the new location.

`electron/project-directory.cjs` owns grant-bound directory listings, ordinary-text reads/writes and local PDF reads. Listing returns actual relative names and opaque file IDs. Reads and writes recheck the originating frame, grant, regular parents and file identity; writes compare the complete expected text before atomic replacement. Native text stays on the validated Core Source path. `components/project/useProjectDirectory.ts` loads the visible Source view, retains eight bounded previews and keeps ordinary-file drafts across selection, navigation and refresh. Save file writes the selected draft; project Save/close also handles pending file drafts, retaining them on failure. These files stay outside Core, document undo, recovery and automatic Agent context. Hidden/private entries and links are excluded; [Project files and Source](../projects/source.md#source-transactions) owns the bounds.

`components/project/ProjectPdfPreview.tsx` requests complete local PDF bytes through the same opaque observation, up to 32 MiB. It validates the byte count and PDF signature, creates an `application/pdf` Blob URL for an iframe, and revokes it on replacement or hiding. PDF display remains outside document state and Agent capture. Other binary files show metadata; large text has a bounded read-only prefix.

`scripts/prepare-default-examples.ts` reads and validates the original native sets and verifies pinned models, packages and notices. LM25017 and EMC custom package libraries and EMC symbols/rules are native project files, owned by Core with Source/undo/recovery/history. The native adapter renames project-bound libraries/rules and their library-table URIs together on Save as. Build asset preparation supplies pinned models without overwriting native library edits or generating project notices.

`server/example-discovery.mjs` scans bounded native entries in the example root using the native filename validator. `server/example-projects.mjs` resolves bundled and opaque discovered keys to original files. Listing reads directory entries without preparing models, creating history or granting file access. Opening validates and grants only the selected destination. Clean recovery rereads the original files, while dirty example recovery detaches its destination. A Save as copy keeps its workspace ID. Reopening its bundled source uses a distinct workspace ID if necessary and preserves it on recovery. Only a live grant, a recovered read-only location or a matching managed example key can reactivate an open example. [Root mapping and packaging](../examples/MAINTENANCE.md#original-project-directories-and-portable-assets) · [Per-project history and concurrency](../projects/version-history.md#per-project-opening-and-concurrency)
