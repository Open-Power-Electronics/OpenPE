# Source and ordinary project files

[Documentation](../README.md) · [Project files](README.md)

Open Source to work with the project’s actual files. Native drafts and ordinary file drafts have different validation and undo rules. See [Save](save.md) for the write boundary.

[Source editor](#source-editor) · [Source transactions](#source-transactions)

## Source editor

### File navigation

The project-file sidebar groups actual disk paths into nested folders, initially collapsed, including newly discovered folders. Sibling folders precede files; both use case-insensitive natural name order. Toggling folders retains state without selecting files or applying drafts; selecting a file reveals its ancestors. Rows show basenames, full-path accessible descriptions, neutral hover and keyboard focus fills, and a soft accent fill on the active file. Filter files matches the full relative path case-insensitively and lists files with their parent directory below the name. Up and Down move between the filter and visible rows. Escape clears the filter and returns focus to the field. Filtering preserves folder expansion, selection, drafts and editor history.

The file list defaults to 24% of the Source body, between 144 and 224 px. The divider retains at least a 144 px file list and 160 px code area when space permits. Arrows resize, Escape cancels a drag and Home/double-click resets. Width persists across view changes without disturbing drafts, histories or folder state.

### File editing and previews

Open the selected actual native text in local CodeMirror JSON/S-expression/plain highlighting. Each file retains history, selection, scroll and invalid drafts. The toolbar shows icon-only Copy and Apply buttons. For ordinary files, a labelled Save file button replaces Apply. The accessible description distinguishes validation of all pending native edits from writing one ordinary file. File switching retains pending edits. Apply/Save/leaving Source validates the complete pending set as one undo edit. File offers Discard changes in Source, with a compact confirmation for pending native Source or the selected ordinary file. IME blocks applying and discarding. Errors remain editable in a bounded error-tinted region. External replacement resets history while view switches retain it. [Project files and Source](README.md) owns validation and preservation.

Source lists the current project directory with its actual filenames, including empty folders and `footprints`, `models`, `datasheets`, `spice` and `thermal`. Native files keep validated editing. Ordinary text files, including `.scad` with OpenSCAD highlighting, are editable with Save file; project Save also saves pending text files. Each file retains its draft across selection, refresh and view changes. Binary files show metadata; large text shows a bounded read-only prefix with a truncation status. File offers Refresh project files in Source. Source reveal and window focus also reload the directory. Browsing preserves pending drafts. Ordinary file edits stay outside design undo, recovery and automatic Agent presentation; pending changes participate in project close review.

Opening a local PDF displays it in the code area. The [opening bridge](desktop.md#recent-projects-and-progress)
reports measured reads before the viewer receives the complete file. Native
drafts survive file browsing.

### Code presentation

Use line numbers/folding/brackets/two-space indent, semantic syntax, three-depth bracket colours/matching underline. Symbolic fold controls retain concise hover labels and accessible names. Indent lines or 8% rainbow blocks retain whitespace dots/tab arrows without decorating string contents. Line numbers and whitespace are enabled; lines do not wrap. Presentation never enters copied/saved text. Source uses independent code typography; Escape then Tab can leave focus.

Hidden clean Source defers presentation until reveal; drafts/explicit observations remain current. Export applies valid drafts first; picker cancellation retains those accepted edits/undo while preserving destination/baseline.

## Source transactions

### File discovery and editing

Source lists regular project folders and files, including empty folders,
`footprints/`, `symbols/`, `models/`, native `3D/`, `schematic-spice/` and
`layout-thermal/`. Native files keep validated editing; fully loaded ordinary text files
are editable through the project file editor, with OpenSCAD highlighting for
`.scad`. PDFs open in an inline viewer.
Editing one native file stages only its changed text against the accepted
file set. Drafts retain invalid text for correction. Apply reassembles and
validates the complete native file set in one transaction. Each draft file
uses the native per-file byte allowance.
File's Refresh project files action, returning to Source and window focus
reload the listing.
Unsaved projects show native files until they have a granted location. Hidden,
private Git/history/cache entries, credential-key files and links are excluded.
Listings stop at 4,096 inspected entries and twelve nested levels, with a visible
partial-list message. Text previews read at most 1 MiB; large files show a bounded
read-only prefix and other binary files show size metadata. PDFs up to 32 MiB
are read through the same grant and displayed locally. Eight preview buffers/editor
states are retained per Workbench. Ordinary text drafts retain their original text and
encoding across file selection, views and refresh. Save file writes the selected
draft. File's Discard changes action asks before clearing the selected
ordinary-file draft.
Project Save validates and applies pending native Source first. It then
writes pending ordinary-file drafts before saving native content.
Changed disk bytes reject the write and retain the draft. Pending text participates
in project close review. These file edits never enter Core, native drafts, undo,
recovery, native save/export sets or automatic Agent context.

### Explicit Agent access

Agent `project.files.*` capabilities explicitly access these same ordinary-file
drafts through relative listed names and opaque read revisions. Native files use
`source.*`. `workbench.sourceFile` selects a listed file in the active Source
editor and retains pending drafts. Model contents and logs remain unavailable to
Agent reads/writes, including model/circuit/solver/log directories. Listings
expose metadata only. Agent Save asks the user to review pending restricted
ordinary-file drafts in Source before saving. Pending native Source blocks
ordinary-file Save and Discard, and Agent draft updates. Destination/draft changes,
stale disk bytes and cancellation reject pending work without discarding drafts.
The [API contract](API.md#ordinary-project-files) defines schemas and results.

### Native text and Apply

Source edits every loaded native text file using bundled CodeMirror
JSON/S-expression/plain-text modes. Copy returns the selected file. UTF-8
primary files and byte-preserved Latin-1 auxiliary files retain their encoding.
Each file keeps drafts, text history, selection and scroll across switches,
including invalid drafts. Hidden clean Source defers native materialization;
reveal and explicit observations read the current Core baseline.

KiCad and OpenSCAD fold markers search only the currently parsed CodeMirror
syntax tree. A closing bracket beyond that tree can become a fold target
when parsing reaches it. These display queries never parse or validate the
rest of a project.

Apply, Save and leaving Source validate all pending files, prepare changed advanced
CAD through the fixed host kernel and commit one whole-project undo edit.
Invalid, failed or stale preparation retains drafts and blocks writes. With a
native file selected, File's Discard changes action asks before clearing all
native drafts.
Pending Source blocks conflicting canvas/Agent commands, document undo/redo,
sheet creation/switching, history creation/restoration and Assembly entry. File
selection does not apply drafts. Recovery stores drafts separately from
validated content. Display decorations never change copied/stored text or dirty
state; preserve Save forwarding, IME and Escape then Tab navigation.

### PDF previews and plugin files

Source shows local PDFs at their actual paths. It creates no synthetic reference group or project datasheet JSON. The host matches [reviewed Agent references](../components/datasheets.md) separately against the validated controller.

Project-owned plugin files live in a directory named after their plugin package.
Shared project-root `models/` contains model assets, including portable native `.lib` sidecars, and follows
normal Source/Save/history preservation. Plugin-owned data is excluded from
native discovery and file-set validation, including flat `<native-stem>.*`
SPICE/thermal artifacts and private `.pending-<uuid>-backups` /
`.previous-<uuid>-backups` directories inside the owning plugin folder. Source
can inspect/edit fully loaded artifact text as ordinary files; results never
enter design undo, recovery or dirty state. Only current project-bound v2
manifests are loaded. Unknown files remain untouched. [Project plugin data](../plugins/MAINTENANCE.md#project-data-directories)
owns directory identities; [SPICE](../plugins/spice-simulation.md#execution-streaming-and-completed-results)
and [Layout Thermal](../plugins/layout-thermal.md#completed-desktop-records) own publication.
