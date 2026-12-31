# Project and Workbench API

[Documentation](../README.md) · [Project files](README.md) · [API reference](../API.md)

Use the project commands for native documents. Workbench commands cover the mounted window, history, exports, ordinary files and the selected project folder. See [desktop operations](desktop.md) for the host side.

[Project and Source capabilities](#project-and-source-capabilities) · [Workbench and history capabilities](#workbench-and-history-capabilities) · [Ordinary project files](#ordinary-project-files) · [Project folder](#project-folder)

## Project and Source capabilities

The owner is `core`. See [discovery](../api/contract.md#selective-discovery) for the API-owned catalog query. Queries have mutation `false`. Commands in this section have no abstraction level; Source update/updateFile/discard mutate `session`, and the remaining commands declare `document`.

| ID | Kind | Input | Result and behaviour |
| --- | --- | --- | --- |
| `project.snapshot` | query | `{}` | `ProjectSnapshot`. |
| `project.get` | query | `{}` | `CanonicalProject` or `null`. |
| `project.source` | query | `{}` | Canonical private JSON string. |
| `core.state` | query | `{}` | `CoreMetadata & {hasProject:boolean, sourcePending:boolean}`. |
| `source.get` | query | `{}` | `{source:string, sourceDraft:string/null, sourceError:string}`. |
| `source.files` | query | `{}` | `NativeFiles`, including pending native file edits when present. |
| `history.get` | query | `{}` | `{canUndo, canRedo, undoDepth, redoDepth}`. This is document undo, not Git. |
| `project.replace` | command | `{source:string}` | `ProjectSnapshot`; validates and replaces the whole project as one undo edit. |
| `source.update` | command | `{draft:string/null}` | Same result as `source.get`; updates the private aggregate draft without applying it. Prefer `source.updateFile` for native text editing. |
| `source.updateFile` | command | `{name:string, source:string}` | `NativeFiles`; changes one loaded native file's draft. `name` comes from `source.files`, not a filesystem path. |
| `source.apply` | command | `{}` | `ProjectSnapshot`; validates all pending files and commits once. Invalid drafts remain pending and the command rejects. |
| `source.discard` | command | `{}` | Same result as `source.get`; clears all pending drafts/errors. |
| `history.undo` | command | `{}` | `boolean`; undo one complete project edit. Host availability rejects when no undo is available. |
| `history.redo` | command | `{}` | `boolean`; redo one complete project edit. |

Native project admission and `source.apply` validate the [Assembly mask color](records.md#project-metadata) in the project settings. Changing the preview tint in Assembly issues no document command.

Pending Source blocks non-Source document commands, undo/redo and version creation/restoration. Read queries remain usable except `schematic.erc`, `layout.drc` and `layout.placement.preview`, which require applied Source. File drafts survive file selection; applying them is atomic at the project transaction level. Opaque aggregate `sourceDraft` can contain a native-file envelope; do not assume it equals the currently selected file's text. Per-file text comes from `source.files`.

`project.rename` is a Core object command with input `{name:string}` and result
`ProjectSnapshot`. It trims and validates the GUI's 1–120 character single-line
display name and updates native project settings as one undo edit. Source,
revision and close barriers apply.

## Workbench and history capabilities

Owner is `host`, level is absent. Document and external commands have optional review unless otherwise specified. Session commands use no review.

For a schematic, `workbench.state` reports the active `ui.selectionFilters`
as `symbols`, `wires`, `labels`, `text` and `sheets` booleans. [Design](../schematic/README.md#schematic-canvas)
defines the selection categories.

| ID | Kind / mutation | Input | Result and behaviour |
| --- | --- | --- | --- |
| `workbench.state` | query / false | `{}` | Originating project's bounded `WorkspaceContext`; without a document returns `ProjectSnapshot`. |
| `project.datasheet.page` | query / false | `{page:integer,image?:boolean}` | One complete pinned PDF page: `{exampleId,projectId,bindings,document,page,pageCount,text,image?:{mimeType:'image/png',data,width,height}}`. One-based page ≤ 1,000 and actual page count; image defaults to true. No URL/path/selectors. |
| `project.datasheet` | query / false | `{}` | `ProjectDatasheetContext` for the current example controller, including reviewed parameter JSON and source locators. No paths, URLs or example selectors are accepted. |
| `workbench.view` | command / document | `{view:'canvas'/'source'/'layout'/'3d'}` | `{view}`; GUI navigation validates/applies pending Source. Agent navigation has review none; leaving Source requires pending edits to be applied separately, while viewing Source retains drafts. In a [split editor](../design/shell.md#split-editor), a visible target receives focus in place. Other targets replace the active view. UI names are Schematic, Source, Layout and Assembly. |
| `workbench.sourceFile` | command / session | `{name:string}` | `{name}`; exact listed filename, 1–1,024 characters. Requires the originating Source editor to be active, retains pending drafts and rejects Agent selection of restricted model/log files. |
| `workbench.selection` | command / session | `{ids:string[]}` | `{ids}`; selects visible schematic objects allowed by current selection filters. Unique IDs, at most 30,000. |
| `workbench.panel` | command / session | `{panel:'parts'/'layers'/'history'/'settings'/null}` | `{panel}`. `history` opens Review mode. `layers` enters Schematic and opens Visualization. The GUI validates pending Source first. Agent calls for either panel require applied Source. |
| `project.save` | command / external | `{saveAs?:boolean}` | `{status:'saved'/'cancelled'}`; validates and uses the native dialog/live grant. Default `saveAs` is false. |
| `project.export` | command / external | `{format:ProjectExportFormat}` | `{status:'exported'/'cancelled'}`. Applies Source, compiles the requested output, then opens its native picker. Preserves the native save destination and baseline. |
| `enclosure.exportStep` | command / external | `{}` | `{status:'exported',name:string}` or `{status:'cancelled'}`; requires the originating active Assembly view, applied Source, CAD bodies, and the native bridge. Exports the current validated CAD solids through the STEP destination picker; saving is not required. |
| `versions.list` | query / false | `{offset?:integer}` | `HistoryPage`; offset defaults to 0, range 0–100,000. |
| `versions.read` | query / false | `{id:string}` | `{source:string}` for a validated reachable Git version. ID is 40–64 lowercase hexadecimal characters. |
| `versions.create` | command / external | `{message:string}` | `{id:string}` for the named tip. Publishes the current project as one snapshot. Playback steps stay out of Git. The input schema accepts 1–2,000 characters, the Git host requires one line of 1–240. Pending Source and overlapping file operations block creation. |
| `versions.restore` | command / document | `{id:string,file?:string}` | `{id,revision}`; restores a reachable version or one exact native filename from it in one undo edit. The complete candidate passes Source, revision, validation and cancellation gates. Save writes native files. |
| `project.examples` | query / false | `{}` | Current `{entries:[{id,title,description,section}],warnings}` from the host, without paths/grants. |
| `project.new` / `project.open` / `project.close` / `project.reveal` | command / session (`reveal`: external) | `{}` | `{status:'requested'}`; shared new-project flow, native picker, unsaved-work close confirmation or Explorer action. |
| `project.openExample` | command / session | `{id:string}` | `{status:'requested'}`; identity must come from `project.examples`; host re-resolves it before admission. |

See the [simulation API](../plugins/SIMULATION-API.md#panel-visibility) for SPICE and Pulsim panel commands.

### Workspace observations

```ts
type ProjectExportFormat =
  | 'netlist' // Schematic tree, KiCad intermediate XML
  | 'dxf' // PCB outline, AutoCAD 2000 DXF
  | 'gerber' // Full Gerber X2 and Excellon ZIP
  | 'drill' // Excellon drill ZIP
  | 'stencil' // Gerber paste and profile ZIP
  | 'jlcpcb' // Gerber, drill, BOM and placement ZIP
  | 'bom' // BOM CSV
  | 'placement' // Placement CSV
  | 'scad'; // Model CAD, OpenSCAD

type WorkspaceContext = {
  version: 1;
  capturedAt: string;
  project: CanonicalProject;
  source: { pending: boolean; draft: null; error: string; draftCharacters: number };
  ui: Record<string, unknown>; // Includes revision, view, activeSchematicId and selection.
  icDatasheet?: ProjectDatasheetContext;
  simulation: SimulationContext | { status: 'disabled' | 'not-opened' };
};
type HistoryPage = {
  version: string;
  commits: { id: string; date: string; message: string }[];
  more: boolean;
  needsSave?: boolean;
};
```

`date` is the Git commit date. Playback and timeline restore are confined to the active project session. Only the GUI can confirm a timeline restore. The capability accepts no caller-supplied frames or attribution.

`WorkspaceContext` includes bounded layer/grid/viewport, Layout/Assembly presentation, visible controls/errors and resident simulation observations, scoped to its project. Workbench operation messages stay private to the renderer. It does not contain credentials, model bytes or solver logs. View/context capture is not a separate editable design model. Full context contracts are in [`context/`](../../context/agent-workspace-context.ts).

Layout's routing observation reports fixed `obstacleMode: "walk-around"`,
`angle: "45"`, `clearance: 0.25` mm and `useExistingTrackWidth: false`, alongside
the configured width and current head. `mouseDragTrackBehavior` reports the fixed
`connected` mouse-track behavior; Layout exposes no corresponding selector.
Connected track dragging uses Shove and the fixed 0.25 mm routing clearance. These
observations grant no mutation capability.
Layout's `priorityLayer` reports an explicitly selected active board layer,
including noncopper layers, or `null` when the active layer follows `layer`.
`layer` retains the copper tool layer. `layers` reports the eye settings.
The [Layout selection rules](../layout/display.md#layers-labels-and-selection) own the
effect of layer priority and visibility on picking.

Layout's transient track-drag observation includes `mode`, exact `pickup`, corner `endpointTolerance` or connected `posture`, the requested `delta`, whether it is `blocked` or `constrained`, and the constrained `appliedDelta` when present. Connected and corner gestures can stop at a revalidated boundary between their last displayed valid displacement and the current cursor. These describe the current human preview. The registered `layout.drag` command uses the same connected/corner engine and exact pickup. It requires the exact requested pose by default; explicit `constrain:true` enables the same bounded boundary search and returns its applied displacement.

For connected footprint movement, send `layout.drag` a selection of `{kind:"footprint", id}` objects, a millimetre `delta`, and `clearance`. The checked path uses Walk Around and accepts `obstacleMode:"walk-around"` explicitly. Set `footprintPlacement:"free"` to use the GUI's direct reconnection and saved-fill preservation. Free drag requires a footprint-only selection and excludes corner, obstacle and constraint options. The result lists changed footprint IDs and rerouted track IDs, including any new elbow spans. `layout.move` and `layout.pose` accept the same option when the selection contains a footprint and retain saved fills, matching canvas Move. [Layout](../layout/drag.md#connected-footprint-drag) owns the supported geometry and placement limits.

Layout's `boardOutlineResize` observation is null when idle, or contains up to four `graphicIds`, the active `handle`, preview `bounds` and `blocked`. These describe a human preview; only an accepted Core transaction changes native geometry. `zoneResize` provides the same bounded handle/bounds/blocked observation with a single `zoneId` for a board-zone preview.

For gestures with live fill previews, a renderer Worker calculates fill paths with the shared pure geometry preparation. Its bounded queue retains one basis, one in-flight request and the latest pending candidate. Layout displays the newest completed result and temporarily masks it against newer pointer geometry while another result is pending. Request/generation and Source/revision/visibility/cancellation gates discard inapplicable results. Worker previews and masks are excluded from capability results, native geometry and connectivity. Airwires use the fill-free candidate on the renderer thread while moving. Edits with automatic refresh calculate accepted fills independently in Core. [Layout](../layout/zones.md) describes fill eligibility.

`ProjectDatasheetContext` is `{version:1, projectId:string|null, exampleId:string|null, basis:'validated-project', status:'available'|'not-example'|'controller-mismatch', bindings:[{schematicId,partId,reference}], record:ICDatasheetRecord|null}`. The full `record` follows the [IC datasheet JSON contract](../components/datasheets.md), which also owns record selection and controller binding. Read queries use validated state while Source is pending; they do not interpret drafts or imply board operating points or model equivalence. The host rechecks revision/cancellation after lazy loading; submission capture additionally rechecks the active sheet. The service rejects forged or cross-project reference observations. `source.files` remains native-only; Source shows actual local PDFs as ordinary project files; OpenPE does not generate a separate datasheet JSON. Internal reviewed records are bundled from `resources/example-catalog/ic-datasheets.json`.

### History and deferred actions

Git operations require the desktop bridge and a live destination grant. `versions.restore` shares Review mode’s single-file and complete-version restore, including exact Model CAD preparation, preservation of saved copper, and one whole-project undo edit. The optional file is an exact name from the reachable version’s native file set. Agent restores preserve protected model and log bytes. Save/export cancellation is a successful result with status `cancelled`, not proof of a write. Save/export/history accept no host paths.

Workspace requests return before dialogs/navigation finish, so `{status:'requested'}` does not claim a completed close/open. The live Agent adapter acknowledges only after a successful tool-result POST; local callers acknowledge automatically. `afterResult` dispatches on the next task after acknowledgement and retains the original cancellation authority until then. Failed delivery, Stop, changed revisions, inactive origins and disposed/suspended registrations prevent dispatch. Once started, native picker cancellation and close decisions follow the GUI flow. Opening another project never transfers the originating run's authority to it; subsequent tools remain scoped to the original project. New/open/close/Explorer requests require the active desktop editor and no conflicting file operation or confirmation.

`onAfterResult` receives only deferred actions whose results have been serialized.
Normal successful Agent completion drains these delivery/dispatch promises before
revoking the run; it never waits for arbitrary unresolved commands or solvers.
Stop/failure abort immediately. Dispatch, cancellation and failed delivery all
settle the deferred promise, preventing normal EOF from losing an accepted close.

### Datasheet pages

Full PDF page access is read-only and uses the same validated controller binding,
with cancellation, close and revision checks after the host read. `document` is
the pinned record's `datasheet` identity. `text` is extracted page text, not a
connectivity interpretation. The host may fetch the verified vendor PDF on
demand; [Datasheets](../components/datasheets.md#complete-pdf-pages) owns source, worker and
resource limits. The tool transport delivers the validated PNG as native image
content and keeps image dimensions and MIME type in the text result. DeepSeek
uses its private attachment store when the selected model route accepts images.
If that route cannot receive the PNG, the result includes the metadata and a
fixed diagnostic. Other query results retain ordinary JSON delivery. A Workbench
turn without a capability bridge receives the reviewed parameter excerpt and
source locators in its initial prompt.

### Image export

`workbench.exportSchematicImage`, `workbench.exportLayoutImage` and
`workbench.exportModelImage` are host commands with mutation `external` and
review optional. Each takes `{}` and uses the originating project's mounted
active drawing and the existing native PNG picker. They return
`{status:'exported',name}` or `{status:'cancelled'}`. Open the corresponding view
before calling the command. Closing or changing the drawing during preparation
blocks the picker. [Drawing export](../layout/measurement.md#annotations-and-png-export) owns
capture behaviour.

## Ordinary project files

These host capabilities share `useProjectDirectory` drafts and existing native preview/write handlers. They use relative names from the granted directory listing, never arbitrary paths or native grant IDs.

| ID | Kind / mutation | Input | Result |
| --- | --- | --- | --- |
| `project.files.list` | query / false | `{}` | Bounded filename/kind/byte/pending/access metadata; model/log entries remain metadata-only. |
| `project.files.read` | query / false | `{name}` | Current text/preview metadata, pending state and opaque `fileRevision`. |
| `project.files.update` | command / session | `{name,source,fileRevision}` | Stages the same ordinary text draft as GUI Source. |
| `project.files.save` | command / external | `{name,fileRevision}` | `{name,status:'saved',pending}` through the existing per-file host writer. |
| `project.files.discard` | command / session | `{name,fileRevision}` | `{name,status:'discarded'}` after discarding that ordinary-file draft. |

Mutations require a fresh read token and fully loaded editable text. Native files use `source.*`; binary/truncated previews stay read-only. Model/log formats and model/circuit/solver/log directories reject Agent content operations. Host credential/link/path restrictions still apply. The bounded observation cache rechecks origin, Core revision, destination, draft revision and cancellation. The writer checks disk bytes before replacement and retains a newer GUI edit if an earlier save completes. Pending native Source blocks ordinary-file mutations through these capabilities. Ordinary drafts participate in project Save/close while remaining outside Core, design undo, recovery and automatic Agent context. Agent `project.save` rejects while a protected ordinary draft is pending.

While the project has a [project folder](#project-folder), files that Git ignores stay private here too, by the rules around the board folder. They are missing from the list, and the other four capabilities fail with the reason. If those rules cannot be read, that holds for every file they could cover. The Source page is not affected.

## Project folder

A project has at most one folder that its Agent can search and read. The user chooses it in the native dialog. These queries are registered only while the project has a folder. Their owner is `host` and their mutation is `false`. No capability or bridge call writes to the folder. Direct Mode and browser development have no project folder.

<!-- prettier-ignore -->
| ID | Input | Result |
| --- | --- | --- |
| `project.folder.list` | `{folder?}` | `{entries:[{name,kind:'directory'/'file',bytes?,reason?}],complete,notes}` for one level, at most 1,000 entries. `reason` marks an entry whose content stays private. |
| `project.folder.search` | `{query,by?:'content'/'name',folder?}` | `{matches:[{name,line?,page?,sheet?,row?,text?}],complete,notes}`, at most 200 matches with up to 300 characters of text each. |
| `project.folder.read` | `{name,sheet?,start?,end?}` | `{name,unit:'line'/'page'/'row',sheet?,start,end,total,text,truncated,sheets?:[{name,rows}],notes}`, at most 400 lines or rows and 64 KiB. |

Names are relative to the folder, use `/` and have at most 1,024 characters. Absolute paths, `..`, backslashes and alternative spellings fail. No result or error contains a host path.

A search takes one literal phrase of 1–200 characters. It ignores case, repeated spaces and equivalent character codes, such as the two for Ω. It reads the files on disk, including changes that Git has not recorded. Four kinds of file have readable content:

- UTF-8 text up to 1 MiB, by line.
- PDF text layers up to 12 MiB, 64 pages and 128 KiB of text, by page. There is no OCR.
- `.docx` up to 32 MiB, by line. A paragraph or table row is one line.
- `.xlsx` up to 32 MiB, by sheet and row, with displayed values and saved formula results. Hidden sheets are left out.

An Office file may expand to 128 MiB and supplies its first 8 MiB of text. Other files show their name and size only.

Hidden, key, cache and backup files are left out, and links are not followed. KiCad files, model contents, logs and solver data stay private, as they do for ordinary project files. Inside a Git repository, files that Git ignores are left out too, including by the user's own ignore file. A nested repository applies its own rules, and a folder outside any repository has none.

Ignored files stay private even when the rules cannot be read. If Git is missing, or cannot read the repository around the folder or one of its rule files, all three queries fail with the reason and what to do. They also fail if Git ignores the folder itself. A repository inside the folder keeps only its own files back, with `complete:false` and an entry in `notes`. Each query asks Git again, so access returns as soon as Git works.

Every query ends within five seconds. A search that runs out of time or reaches 200 matches returns what it found with `complete:false` and explains it in `notes`. So does one that meets a file or folder it cannot open. Up to 64 MiB of extracted document text stays in memory until its file changes, so the same search can go on from there. Stop, another choice and **Stop using project folder** end a running query.

The host adds `version` and `folderId` to a read for the window, which removes both before the result goes to the Agent. `version` changes with the size or modification time of the file. `folderId` is 32 hexadecimal characters that stand for the chosen folder until OpenPE quits and tell nothing about its path. The list of files read keeps both, so the user can open the same file from it. `openProjectFolderFile` and `showProjectFolderFile` take `folderId` and a name, and fail if the project now has another folder or none. They follow the same rules as a query, asked again on every call. The Agent cannot call either. An opened text file or document has the limits above, and a PDF may have up to 32 MiB.
