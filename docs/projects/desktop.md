# Desktop project access

[Documentation](../README.md) · [Project files](README.md) · [Electron bridge](../api/electron.md)

These contracts expand the [Electron methods](../api/electron.md#bridge-methods) for files, grants, recovery and project identity. See [Save](save.md) for the write sequence.

[Project opening and recent files](#project-opening-and-recent-files) · [Project access and directory browsing](#project-access-and-directory-browsing) · [Recovery and version history](#recovery-and-version-history) · [Export](#export) · [Project identity and conversations](#project-identity-and-conversations)

## Project opening and recent files

### Direct Mode selection

`setRawKiCadMode(value: boolean)` invokes `openpe:set-raw-kicad-mode` for the trusted main frame. `chooseRawKiCadFiles()` invokes `openpe:choose-raw-kicad-files` while the mode is active and returns `{ id, names }` or `null`. A caller cannot supply paths or file contents. [Direct Mode transport](../agent/README.md#direct-mode-transport) owns selection and turn limits.

### Native projects and imports

`open()` invokes `openpe:open` with no arguments. Its picker accepts one
KiCad project or PCB file through the [native reader](README.md), or supported
Altium inputs. **File → Import Altium Designer…** sends the literal `altium`
after the optional progress request ID to restrict the picker to Altium inputs.
Other selector values fail. For
[Altium input](README.md#altium-designer-import), the same call handles the
conversion review and directory picker. Cancellation returns `null`. Only the
converted native copy can become a pending open or recent project. A standalone
PCB receives a live source grant and chooses its project destination on first
Save.

`listExamples()` invokes `openpe:list-examples` with no path arguments and returns `{entries:[{id,recentId,title,description,section}],warnings:string[]}`. The single resource root reports `section: "examples"`. The opaque `recentId` matches a native history entry to the same example for starring. The File menu lists the discovered [catalog](../examples/README.md#catalog) in manifest order. Discovered local projects appear separately. Local IDs are `local-` followed by a 64-character lowercase SHA-256 digest. Listing creates no grants or histories. `openDefaultExample` resolves local keys against a fresh scan. When a recovered project already shows the example and its files have not changed, it returns the `fileId` of that project. Unknown, removed and linked entries cannot grant access. Home refreshes on activation and window focus. [Source and packaged root mapping](../examples/MAINTENANCE.md#original-project-directories-and-portable-assets)

The desktop Rename dialog alone sets `renameFiles: true` on `save`. It is
mutually exclusive with `saveAs`. The host derives the filename from the
validated project name and the directory from the live grant. The
[native save rules](save.md#saving-a-native-project) apply. The Agent's
`project.save` input and Core's display-only `project.rename` stay unchanged.

### Recent projects and progress

`listRecent()` invokes `openpe:list-recent` without arguments and returns
`{initialized:boolean,entries:[{id,title,description,pinned:boolean}],starred?:{entries:[{id,title,description}],examples:string[]},warnings:string[]}` with pinned entries first, then newest-first native history, at most 32 entries total. A new profile starts empty. Pinned native entries retain pin order. EMC Flyback and Boost PFC precede them in catalog order when explicitly pinned.
For native history, `title` is the native filename and `description` its display-only absolute path. The fixed `emc-flyback-demo` and `pfc-boost-stm32` shortcuts use catalog titles and host-resolved native paths, and open through `openDefaultExample`. Pin/Unpin preserves the displayed address. Each pinned shortcut hides its matching native history entry. `initialized` reports whether the native-use index exists; entries always contain the complete visible list.

The optional `starred` selection lists saved projects by opaque native ID with a filename and display path, plus example IDs resolved against discovery. An absent preference or empty selection means no projects are starred. An unreadable preference produces an empty selection and a warning.

`starProject(id,starred)` invokes `openpe:star-project` with a listed Recent or starred native ID or a catalog or discovered example ID and a boolean. Success emits `openpe:recent-changed`. The host serializes changes to app-data `starred-projects.json` as `{version:1,files:string[],examples:string[]}` using the same path validation, link checks and atomic replacement as Recent. The index allows 512 unique entries in total and at most 1 MiB. Unknown paths cannot be supplied by the renderer. A native rename updates the saved path separately from Recent. Removing a star changes no pins, native files, grants or recovery data. Starred native IDs remain valid for `openRecent` and `previewRecent` after eviction or removal from Recent.

The optional callbacks on `open` and `openRecent` receive
`{stage,name,progress?}` from `openpe:open-progress`. The host sends `reading` after selection when it
starts reading the native files and `validating` when parsing the read bundle
into a project. The display name is a bounded basename, with the resolved
entry filename used during validation. The event is sent to the initiating
trusted main frame with the matching per-call request ID. Preload removes
the callback when that call settles. An existing editor can activate directly
without those stages. The validated pending-open response still governs
`acceptOpen` and native access. Starting another native Open or Recent request
supersedes the previous staging slot immediately. A picker or reader that
finishes late cannot replace the newer selection. Cancelling in the renderer
ignores late responses and releases any newly acquired unclaimed grant.

During `reading`, `progress` can carry `{completed,total}` bytes for the
current native file. The optional callbacks for `openDefaultExample`,
`projectFilePdf` and `openProjectFolderFile` receive these byte counts directly.
Multi-chunk reads report positions at 512 KiB intervals. The reading stage
can clear its counts between files. Cited PDFs report intermediate positions
only for a window open. The host checks the initiating frame on delivery.
Switching away invalidates the receiver and settling the call removes the
listener. The ordinary grant and validation checks still govern every result.

`openRecent(id, onProgress?)` invokes `openpe:open-recent` with a `recent:<64 lowercase hex>`
host-derived ID and returns the same validated source or existing `fileId` shape
as `open()`. New opens use `acceptOpen(openId)` bound to their exact staged request; existing destinations activate their
editor. The host rechecks the existing grant after recording Recent; if close
released it during that write, opening continues with native reading and staged
acceptance. The renderer cannot submit paths. Host resolution precedes the ordinary
bounded native reader, including link and unsupported-content rejection; missing
files stay listed and fail visibly on open. Trusted-main-frame checks surround
asynchronous calls. `onRecentChanged(callback)` subscribes to the payload-free
`openpe:recent-changed` notification and returns an unsubscribe function.

`electron/recent-projects.cjs` stores `{version:1,files:string[]}` at the fixed
app-data `recent-projects.json` path: at most 32 unique absolute native entry
paths, each at most 4,096 characters, and a 1 MiB read bound. Windows paths
deduplicate case-insensitively. Accepted opens, selected examples and successful
Save/Save as move their entry to the front. Cancellations, rejected reads and
directory listings never add entries. No grants or document content persist
in this index, and listing grants no file access. Writes are serialized and
atomically replace the index; malformed/linked data is preserved with a
retryable error. Index-write failures surface on listing without failing an
already-completed native open/save. Only an absent index returns `initialized:false`.
The separate app-data `recent-pins.json` stores exactly `{version:1,files:string[],defaultPinned:boolean}` with the same path, uniqueness, link and read bounds. An absent file starts without pins. With `defaultPinned` true the catalog fills available places ahead of personal pins. Editing a shortcut sets the flag to false and stores the selected pin paths explicitly. At most 32 pins are visible. Pins survive native history churn; accepted opens retain pinned native locations within the history bound. Unsupported pin data is preserved and fails visibly without migration. These indexes are separate
from workspace recovery, Core/undo, Agent context and project dirty state.

`pinRecent(id,pinned)` invokes `openpe:pin-recent` with a listed native ID or a fixed `default:emc-flyback-demo` or `default:pfc-boost-stm32` selector and an exact boolean. Native paths are host-resolved; renderer paths are rejected. It atomically writes pin preferences and emits `openpe:recent-changed`. Unpinning a native entry first retains it at the front of ordinary history, then publishes the preference; the two files are individually atomic, not crash-atomic together. Unpinning either catalog shortcut removes it from the pinned list. An accepted native opening remains ordinary history. Re-pinning that native location restores the shortcut. No grant, design data, recovery or dirty state changes.

`removeRecent(id)` invokes `openpe:remove-recent` and atomically removes one
listed unpinned native ID. Pinned entries reject removal until unpinned. Removal touches only the private index, never
native files, grants, open editors, stored conversations or Git history. Errors preserve the list;
success emits `openpe:recent-changed`.

`electron/project-folder.cjs` stores `{version:1,projects:{[id]:path}}` at the
fixed app-data `project-folders.json` path, with a 1 MiB bound. Each `id` is the
`recent:<64 lowercase hex>` ID of a saved project, and each path comes from the
native dialog. The host refuses links, whole drives, the home folder and those
above it, and hidden, cache or backup folders. It can be the board folder, one
inside it or one around it. Save as gives the copy the same folder, since the
documents stay where they are, and a rename moves the entry. Writes are
serialized and atomic. A damaged index is preserved and reported. The index
stays apart from project files, recovery, grants and Agent context.

### Previews and example keys

`previewRecent(id)` invokes `openpe:preview-recent` with a listed Recent or starred native ID.
`previewExample(id)` invokes `openpe:preview-example` with a listed
`local-<SHA-256>` example ID. Both return the validated root `Circuit` for
read-only schematic thumbnails, including native sheet blocks and ports.
Example preview resolution requires an unlinked file inside the discovered
example root. Both requests use the ordinary bounded native reader without
allocating a grant or staging an open. The host rechecks the entry and trusted
frame after reading, limits the serialized circuit to 8 MB, coalesces reads by
renderer origin and ID, and serializes up to 32 pending previews across both
routes. It never updates Recent, Core, native bytes, models, fills or history.
Visible Home cards load lazily,
retain only their current thumbnail and refresh on Home/list activation; hidden
or replaced card responses cannot publish. Missing/unsupported files show a
per-card preview error without blocking other cards or opening actions.

### Opening examples

`openDefaultExample(key)` opens the [selected original](version-history.md#per-project-opening-and-concurrency), including during clean recovery. The host checks the originating main frame before granting access, after native reads and history work, and before returning the result. Home performs no catalog preflight.

An explicit open can supply `onSnapshot(source)` as the third argument.
Preload requests this event with the positive per-call progress ID and
`true`. The current trusted main frame can receive the bounded, validated
snapshot on `openpe:example-snapshot` before Git finishes. This event carries
no grant, location or project key. Preload filters by request ID and removes
both listeners on success or failure. Recovery uses only byte progress.
The [opening request](../architecture/lifecycle.md#project-opening) owns
any work started from this text.

Inputs never let a renderer choose an arbitrary filesystem path. Returned save paths are display results, not reusable permissions; project export returns only its filename and format. Grants live in Electron memory, remain out of documents/recovery and are revoked on main-document replacement. Save as protects other live project destinations. Native/project writes retain their existing validation, asset preparation and sibling-rollback requirements in [Project files and Source](README.md).

## Project access and directory browsing

Accepting an open binds the [design files](save.md)
to the native grant. Previews and directory listings do not hold them.
Only the host can use the retained file handles. A failed acquisition releases
the new reservations. A successful Save as transfers ownership to the new
destination. Release, main-frame replacement, renderer loss and window
closure revoke the associated access. External edits enter through Open.

Directory browsing uses `openpe:project-directory` and
`openpe:project-file-preview`, `openpe:project-file-write` and
`openpe:project-file-pdf` through `electron/project-directory.cjs`. They
check the originating main frame and grant before/after asynchronous work.
Listings include regular project folders/files, exclude hidden/private entries,
keys and links, and are bounded to 4,096 entries and twelve nested levels. File
reads accept only opaque IDs from the latest listing, recheck parent/file
identity and read at most 1 MiB. Replaced/closed grants and main-frame navigation
invalidate observations. Binary files return metadata; truncated text is explicit.
Ordinary text saves compare the expected original bytes, retain encoding and
replace atomically after rechecking the grant and main frame. PDFs are loaded
only when selected and displayed through a local Blob URL, released on hide or
selection change. Source keeps eight preview buffers. `project.files.*` provides
explicit access. Directory files stay outside native Source, recovery and automatic Agent context;
`source.files` continues to return Core's validated native set only.

## Recovery and version history

`writeWorkspaceRecovery` uses the fixed `openpe:workspace-recovery-write` channel
and the host-owned recovery filename; it exposes no read or path selection.
[`electron/workspace-recovery.cjs`](../../electron/workspace-recovery.cjs) checks the
trusted main frame before forwarding to the service's shared recovery store in
[`server/workspace-storage.mjs`](../../server/workspace-storage.mjs). Strings must
contain a complete valid workspace within the 96 MiB UTF-8 envelope; encoded
JSON `null` is invalid, while the argument `null` clears recovery. Full project
Source, draft, session and workspace validation precedes compact JSON storage.
HTTP GET/POST/DELETE and IPC writes use one ordered queue; a failed write leaves
later attempts retryable. DesktopWorkspace writes through the required native
recovery bridge. IPC failures propagate to recovery/quit error
handling, and close waits for the same write acknowledgement.

Native Git history pages contain 50 entries. The host accepts an integer `offset` from 0 to 1,000,000 and 40-character lowercase hexadecimal commit IDs. [Capability schemas](API.md#workbench-and-history-capabilities) apply first. [Version history](version-history.md#git-execution-boundary) defines snapshot publication and read validation.

## Export

Project export uses `openpe:export` with `{source:string,name:string,format:ProjectExportFormat}` and returns `{name:string,format:ProjectExportFormat}` or `null`. The source must be a complete validated snapshot and the name is bounded to 200 characters. Unknown fields and unsupported formats fail before the picker. The host checks the originating main frame after the picker, protects open project sources, rejects linked destinations and rechecks before atomic replacement. Export creates no project grant or baseline. [Format IDs](API.md#workbench-and-history-capabilities) · [Design exchange](export.md#design-exchange) · [Manufacturing export](export.md#manufacturing-export)

Image export accepts a verified PNG data URL, at most 48,000,000 characters, with integer dimensions from 1 to 4,096 pixels. It opens a native picker and does not change project dirty state or destination grants.

STEP export from Assembly retains the `exportEnclosure` bridge method and `enclosure.exportStep` capability as current protocol identifiers. It accepts validated source containing CAD bodies within the Core snapshot limits. The host reuses the preview kernel's fixed OpenCASCADE construction with verified packaged Gmsh, a 60-second geometry bound and completed-artifact validation, then opens the native STEP/STP picker and writes atomically to that selection. Renderer input supplies no path, executable or script. Overlapping independent bodies remain separate unless explicitly combined. STEP contains analytical profiles, selected-edge treatments and Boolean cutouts with their XYZ poses, excluding PCB/package shapes and material/color/opacity properties. Export is independent of Layout Thermal plugin state and does not run a solve, edit the project or grant a native project destination.

## Project identity and conversations

`projectKey` identifies a saved project without naming its location. It uses the
`recent:<SHA-256>` form of a Recent entry, which the host derives from the normalized
path of the opened or saved file. Files inside the bundled example folder use their
place in that folder instead, so an example keeps its identity when an update installs
it elsewhere. New projects have no identity until the first Save. Moving a project
outside OpenPE gives it a new one. The renderer treats the value as opaque. The host
accepts no path in its place.

[`electron/project-conversations.cjs`](../../electron/project-conversations.cjs) stores
`{version:1,sessions,activeSessionId}` for a closed project in the app-data folder
`project-conversations-v1`, in a file named after the identity. It validates the content
with the recovery session rules when writing and reading. The file contains no path,
design or grant. A project without messages, drafts, attachments, annotations or named
conversations stores nothing and removes the copy it had opened.

One file holds up to 32 MiB of UTF-8. A larger set is refused, so the project stays open.
The folder keeps at most 64 files and 256 MiB, and a new file replaces the ones written
longest ago. Requests are serialized, and each write replaces its file atomically and
reaches the disk before the call returns. A file that cannot be read, or that belongs to
a project saved over by this one, is never replaced. New content then uses a second file
for the same identity, and the next opening reads both.

Stored sets for one identity open in increasing modification time order. Before
replacement, the host verifies that the closed temporary file is newer than every
regular copy for that identity, including the previous target. This preserves close
order across restarts even if the clock stalls or moves backwards. If the filesystem
cannot represent that order, the write fails before publication. For existing ties
the original filename sorts first, then the suffixed names in lexical order. The
exact order of previously tied writes cannot be recovered.

`openConversations` reports unreadable files in `warning`. It omits a file whose content
another open project already has. Recovery is newer than a stored set that shares a
conversation with it. [Workspace recovery](../architecture/storage.md#workspace-recovery-and-conversations) defines the
order of the two writes.

`savedDigest` is a SHA-256 digest of the names and bytes of all native files the project
was opened from or last saved to. `recoverFile` looks the identity up in Recent, reads the
files there and compares their digest. If it is the same, it grants the read-only location
of an import and never a Save destination. If it differs and `unsaved` is false, it opens
the files like `openRecent`, with the same Save destination, and returns their `source`.
Every other case returns a grant without a location. `warning` explains changed files
beside unsaved edits and files that cannot be read or opened. A missing digest or file, a
location that is already open and an identity that Recent no longer lists return no warning.

`open`, `openRecent` and `openDefaultExample` compare the files again before they return
the `fileId` of a recovered project. If they changed, that project loses its location and
the files open as another project with the same identity. Each of the two stores its own
conversations when it closes and never replaces the file of the other. Stored
conversations go to the project that has the location. A recovered project without one
keeps those it already has.
