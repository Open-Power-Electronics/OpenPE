# Storage and workspace recovery

[Documentation](../README.md) · [Architecture](../ARCHITECTURE.md)

Use this map to distinguish application state from [original project files](../projects/README.md), [version history](../projects/version-history.md) and [generated resources](resources.md).

[Recent projects and storage locations](#recent-projects-and-storage-locations) · [Workspace recovery and conversations](#workspace-recovery-and-conversations)

## Recent projects and storage locations

`electron/recent-projects.cjs` owns the private indexes of recent and starred projects. The main process
records accepted native opens and successful saves, serializes atomic index
writes and returns opaque IDs plus display paths. Listing never reads project
contents or creates grants. Recent and starred project opens resolve those IDs in the host and
reuse the native reader/acceptance flow. [API](../API.md) defines the protocol and
bounds; [Design](../projects/home.md) owns presentation.
`recent-pins.json` stores pinned native locations and the catalog shortcut preferences separately from the native-use index. Pin/Unpin and removal write only these private Recent stores. Recent and discovered
Example thumbnails share one bounded IPC read queue and use the native reader
without granting or staging a project. `HomeProjectCard` retains
one schematic thumbnail per mounted card and reuses `CanvasContextMenu` for
keyboard/IME-safe Pin/Unpin and removal from the list.

| Data | Location/lifecycle |
| --- | --- |
| Native design and supporting files | Granted project directory with the original design and companion files |
| Verified portable simulation models | Separate immutable `models/<component>.lib`, retained through plugin removal |
| [Downloaded SPICE libraries](../plugins/SERVICE.md#spice-model-downloads-and-inspection) | Private OpenPE library index and verified bytes. Save carries explicitly bound files as [native sidecars](../plugins/spice-simulation.md#project-files-and-model-identity). |
| Completed desktop results | Direct `schematic-spice/<native-stem>.*` / `layout-thermal/<native-stem>.*`; project-bound manifest and current success |
| Completed Pulsim result | `power-simulation/<native-stem>.manifest.json` with a checksummed configuration, grid and solver identity |
| Workspace recovery | App data `openpe-workspace-v2.json`; an opaque identity and file digest for each saved project, no host destinations/grants/plugin results |
| Conversations of closed projects | App data `project-conversations-v1/<project identity>.json`; at most 64 files, 32 MiB each and 256 MiB together, removed once recovery holds the project again |
| Home stars | Desktop app data `starred-projects.json` stores native locations and example IDs. Browser development stores catalog IDs only in `localStorage` under `openpe.starredExamples`. See [Home project access](../projects/desktop.md#recent-projects-and-progress). |
| Recent native locations and pins | App data `recent-projects.json` and `recent-pins.json`; bounded host-only path indexes, separate from recovery and live grants |
| Project folders | App data `project-folders.json`; one host-only path for each project, separate from project files, recovery and live grants |
| Appearance and Layout preferences | App data `appearance-v1.json` includes [per-project List settings](../api/http.md#appearance-settings). `layout-preferences-v1.json` holds independent Layout preferences. |
| Workbench lifecycle | App data `workbench-plugins-v1.json`, `workbench-power-integrity-v1.json` and `workbench-power-simulation-v1.json` |
| Provider origin receipts | App data `plugin-installations-v1.json` |
| Original Home projects | `examples/<stem>/` and `examples/references/<stem>/`, packaged under `examples-native/` per the [example asset rules](../examples/MAINTENANCE.md#original-project-directories-and-portable-assets) |
| Destination-bound project history | App data `project-history-v1/<normalized-destination-sha256>.git`; outside every project directory |
| Solver/tools and corresponding source | Versioned `resources/ngspice/`, `resources/pulsim/`, `resources/thermal/`, `resources/third-party-source/` |
| Official libraries/models and locks | `resources/kicad/`, private verified caches and source-controlled locks/notices |

`server/project/flat-analysis-files.mjs` owns the per-directory queue shared by result-store instances and individual-file publication. SPICE and Layout Thermal keep logical artifact identities while writing stem-prefixed physical files and publishing the project-bound manifest last. Private sibling `*-backups` folders hold staged and previous bytes for failure rollback. Unknown sidecars and other projects stay protected; cross-file filesystem crash atomicity is not guaranteed. SPICE and Thermal readers require current v2 records. Pulsim uses the same publication queue for its single v1 record. These host results never enter Core documents.

## Workspace recovery and conversations

DesktopWorkspace sends serialized recovery through the required desktop preload
`writeWorkspaceRecovery` port. `electron/workspace-recovery.cjs` checks the trusted
main frame and forwards the fixed write-only IPC to the service. A native bridge is required to save recovery. IPC errors remain
visible and do not trigger a second write through HTTP. The
`createWorkspaceRecoveryStore` instance in `server/workspace-storage.mjs` orders
HTTP GET/POST/DELETE and IPC writes in one queue. Both write paths validate the
complete workspace and 96 MiB UTF-8/canonical JSON bounds before atomic
persistence; callers await completion, including quit. This changes host
transport, not Core or Uniform API permissions.

Conversations of a project live in workspace recovery while it is open and in
`project-conversations-v1` while it is closed. `electron/project-conversations.cjs`
owns that folder. Close stops running replies, stores the conversations, rewrites
recovery without the project, removes it from the workspace and releases its grant, in
that order. DesktopWorkspace compares the live conversations again in the step that
removes the project, so a draft typed during the writes is stored too. A failure up to
that step keeps the project open with its grant, so it can still be saved. If the KiCad
lock cannot be released afterwards, the project stays closed, the host revokes the grant
and a notice names the leftover `.lck` files. Another project can close while the grant
is being released. Quit and update restart run the same steps for each discarded project
before the final recovery write.

Opening reads the stored file and leaves it in place. The next completed recovery
write contains the project, and only then does DesktopWorkspace ask the host to
delete the file. An interruption can therefore leave a project in both places and
never in neither. On the next start recovery wins over a stored copy that shares a
conversation with it. Sets with no conversation in common came from separate
openings, and the project opens with both. The host remembers which open project
already has the content of a file and never overwrites any other file. This also
keeps apart a recovered project and the changed files opened beside it, which share
an identity. Stored files are read only for a project that has its location. [API](../projects/desktop.md#project-identity-and-conversations)
defines the identity, format and limits.

Recovery retains optional `pinned: true` on each project and optional `pinned: true` and `archived: true` conversation flags; other flag values and an archived active conversation are rejected. DesktopWorkspace owns project pinning, while ProjectNavigation presents pinned project groups first without reordering mounted editors or selecting another project. Workbench updates preserve that workspace-owned flag. Archive retains conversation content, Delete removes only that conversation, and removing the last visible conversation creates an empty one. These GUI operations remain outside Core/undo/native dirty state.

ProjectNavigation owns the [conversation list](../agent/conversations.md#conversation-list)
and `ConversationList` draws its popup and pinned column. Each Workbench keeps a
host for the column between its rail and conversation, filled only while that
project is on screen. WorkspaceDivider subtracts the host's width. The pin is an
Agent setting, outside recovery.

Recovery validates the full current envelope, including sessions and drafts, on
every write. A private LRU holds up to 24 exact validated project and save-baseline
texts within 16,000,000 bytes. Plain text counts two bytes per UTF-16 code unit.
When a text exceeds an equal share per open document or the remaining space,
the generated Node service can store it in independent compressed blocks of
up to 524,288 code units. Each block uses UTF-8 when it round-trips exactly
and UTF-16LE for isolated or split surrogates. Only the compressed bytes are
retained. The cache checks length and every code unit before reusing a
validation, with at most two compressed candidates per project
ID. Unretained or changed text goes through complete import again. The renderer
uses plain text only. [Core admission](../CORE.md#workspace-admission-and-snapshot-limits)
describes the temporary handoff during reopening.

Malformed current recovery is preserved. The reader deletes retired `workspace.json`
without migration. Replacement waits for grant release. Quit pauses ordinary writes
and removes discarded revisions only after all decisions succeed.
