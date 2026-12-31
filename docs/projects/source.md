# Source and ordinary project files

[Documentation](../README.md) · [Project files](README.md)

Open Source to work with the project’s actual files. Native drafts and ordinary file drafts have different validation and undo rules. See [Save](save.md) for the write boundary.

[Source editor](#source-editor) · [Source transactions](#source-transactions)

## Source editor

### File navigation

The project-file sidebar groups actual disk paths into nested folders, initially collapsed, including newly discovered folders. Sibling folders precede files; both use case-insensitive natural name order. Toggling folders retains state without selecting files or applying drafts; selecting a file reveals its ancestors. Rows show basenames, full-path accessible descriptions, neutral hover and keyboard focus fills, and a soft accent fill on the active file. Filter files matches the full relative path case-insensitively and lists files with their parent directory below the name. Up and Down move between the filter and visible rows. Escape clears the filter and returns focus to the field. Filtering preserves folder expansion, selection, drafts and editor history.

Use **Toggle Source file list** at the far left of the Source toolbar to hide the tree and its divider or bring them back. The button stays above the list, before the [history controls](../design/controls.md#toolbars-and-tool-settings). This works in a single editor and in [split view](../design/shell.md#split-editor), even with invalid drafts. The selected file, filter, folder expansion, preferred width and text history stay in place. The active row identifies the file. The editor provides its path as an accessible description.

The file list defaults to 24% of the Source body, between 144 and 224 px. The divider retains at least a 144 px file list and 160 px code area when space permits. Arrows resize, Escape cancels a drag and Home/double-click resets. Width persists across view changes without disturbing drafts, histories or folder state.

### File editing and previews

Open the selected native text in CodeMirror with JSON, S-expression or plain text highlighting. Each file retains history, selection, scroll and invalid drafts. Toolbar Undo and Redo use the selected file’s text history for pending drafts and ordinary files. Undoing the last draft keeps its Redo available. With a clean native file and no local redo, the buttons use project history. External replacement resets file history while view switches retain it.

When Source is active, **File** offers **Copy file contents**, **Apply Source edits** for native files or **Save file** for ordinary files, **Discard changes** and **Refresh project files**. Copy reads the entire selected text and is unavailable for PDFs. Apply, Save and leaving Source validate all pending native files as one undo edit. Discard asks for confirmation for pending native Source or the selected ordinary file. IME blocks applying and discarding. Errors remain editable in a bounded error-tinted region. [Project files and Source](README.md) owns validation and preservation.

Source lists the current project directory with its actual filenames, including empty folders and `footprints`, `models`, `datasheets`, `spice` and `thermal`. Native files keep validated editing. Ordinary text files, including `.scad` with OpenSCAD highlighting, are editable with Save file; project Save also saves pending text files. Each file retains its draft across selection, refresh and view changes. Binary files show metadata; large text shows a bounded read-only prefix with a truncation status. File offers Refresh project files in Source. Source reveal and window focus also reload the directory. Browsing preserves pending drafts. Ordinary file edits stay outside design undo, recovery and automatic Agent presentation; pending changes participate in project close review.

Opening a local PDF displays it in the code area. The [opening bridge](desktop.md#recent-projects-and-progress)
reports measured reads before the viewer receives the complete file. Native
drafts survive file browsing.

### Component highlights

Choose **Highlight → Source** on a schematic symbol or sheet block to open its record in the owning `.kicad_sch` file. Layout and Assembly open the footprint in `.kicad_pcb`. Source centers the reference or sheet name, unfolding it if needed. If the record has no such field, it marks the record type. The current caret, text history and file contents stay intact.

An active tag marks matching references in the displayed native file without scrolling. To return to a drawing, right-click inside a symbol or footprint with no text selected, or press Shift+F10 there. The [Highlight submenu](../design/panels.md#cross-mode-component-highlighting) uses the native UUID and sheet instance. A shared record with multiple instances has no unique return target. Ordinary files, previews and pending native drafts do not participate.

### Code presentation

Use line numbers/folding/brackets/two-space indent, semantic syntax, three-depth bracket colours/matching underline. Symbolic fold controls retain concise hover labels and accessible names. Indent lines or 8% rainbow blocks retain whitespace dots/tab arrows without decorating string contents. Line numbers and whitespace are enabled; lines do not wrap. Presentation never enters copied/saved text. Source uses independent code typography; Escape then Tab can leave focus.

Drafts and explicit observations remain current. Export applies valid drafts first. Picker cancellation retains those accepted edits and undo while preserving the destination and baseline.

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
JSON/S-expression/plain-text modes. UTF-8
primary files and byte-preserved Latin-1 auxiliary files retain their encoding.
Each file keeps drafts, text history, selection and scroll across switches,
including invalid drafts. Opening a clean project initializes CodeMirror from
Core's native files without browsing the project directory. Later hidden
edits defer clean presentation updates. Reveal and explicit observations
read the current Core baseline.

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
