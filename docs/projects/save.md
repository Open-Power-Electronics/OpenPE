# Native access, Save and Save as

[Documentation](../README.md) · [Project files](README.md)

See [Source](source.md) for pending drafts and [desktop project access](desktop.md) for the bridge calls that carry grants.

[Editing in one application at a time](#editing-in-one-application-at-a-time) · [Saving a native project](#saving-a-native-project)

Electron pickers grant bounded file sets through opaque IDs. The renderer cannot
choose arbitrary paths, commands, executables or URLs. A host-established directory
is canonicalized with `realpath` before containment checks, so an ancestor symlink
such as macOS `/var` → `/private/var` is not a link inside the granted tree. A
symbolic link at that directory or anywhere inside it is rejected. Open project
grants compare those canonical paths. Windows grant identity stays case-folded.
On any other platform, `realpath.native` supplies the stored case; a case-insensitive
volume also folds a missing final component, and a case-sensitive volume does not.
Validation rejects
traversal, links, nonregular/oversized files, case-insensitive duplicate names,
file/directory overlap and invalid entry membership. The aggregate file-set
limit is 96 MB. A native PCB file supports up to 20 MB of UTF-8 text and three
million syntax nodes or atoms. An Assembly archive supports up to 32 MB with
each XML member bounded to 2 MB. Other native files are limited to 8 MB each.
The native reader streams nested directory entries within the supported
native path depth. It applies the file-count and byte budgets to admitted
source files. Ordinary directory browsing uses its own listing budget.
Cached local validation applies only to exact internally owned
immutable records; every file set still receives global checks.

Private PCB snapshot encoding reuses text and its JSON-escaped form together
at the first exact owned syntax record in each branch of the merged board.
Formatting that record stores up to three indentation variants and skips
separate caches for the lists inside it. A final owned file packet lends its
encoder once, then releases it. Public files remain independent string
containers. Clean imports retain their original bytes. These derivations
never replace project, native-file or size validation.

In browser development, Save prepares the full native set before starting any
download. The project, root schematic, PCB and matching `.FCStd` download as
separate files. `<stem>-support.zip` collects the remaining native files,
including child sheets, library tables, symbols, footprints and rules, when
present. Extract it alongside the main files to preserve relative paths and
encodings. Browser Open accepts the main files together. Use the desktop
reader for a full directory tree. The browser cannot verify whether the
user or browser accepted each download.

## Editing in one application at a time

Save and close a desktop project before opening its files in FreeCAD or
KiCad. Close the external files after saving, then reopen the project in
OpenPE. An open project keeps its grant even while another tab or project
is active. The browser only receives copies and cannot lock originals.

On acceptance the desktop host rechecks the observed identity and bytes of
the project, admitted schematic sheets, board and matching `.FCStd` before
granting access. Shared libraries, rules, models and unrelated files stay
outside this set.

With `npm run dev`, OpenPE closes each handle after reading. It does
not check, create or remove KiCad lock markers. Project grants
and file identity checks still apply. If another editor changes a design file,
reopen the project to load the changes or use **Save as** to keep a separate copy.

### File locking in packaged builds and `npm start`

OpenPE keeps read handles for the design files from acceptance through release. A KiCad
`~<filename>.lck` marker on a writable volume identifies OpenPE for each
`.kicad_pro`, `.kicad_sch` and `.kicad_pcb`. An existing marker blocks
admission. OpenPE removes only its own markers. If another editor removes a
warning, the next Save can restore it. After an abnormal exit a stale marker
may remain. Verify that all editors are closed before resolving it.

On Windows, OpenPE requests [exclusive file handles](https://docs.libuv.org/en/v1.x/fs.html#c.UV_FS_O_EXLOCK).
The release tests verify that other processes cannot open the files for
writing, rename them or delete them on NTFS. Read-only access can vary
between systems. Do not rely on the same write protection on other file
systems. Overriding a KiCad warning does not release the handles.

FreeCAD may already have a copy in memory with no open file handle. OpenPE
cannot detect or close that window. While OpenPE holds the file, FreeCAD
can still edit its in-memory copy but cannot save over the original.
Check for changes in both editors before saving a previously loaded copy
after release.

During Save the host keeps each handle until the synchronous file replacement
or removal, then immediately opens the replacement exclusively. There is no
continuous lock across that rename. On macOS, exclusive opens are advisory. On Linux
the KiCad markers are cooperative. Neither platform prevents an application
that ignores the locks from accessing a file. OpenPE rechecks file identity
before writing. Always use the close and reopen sequence.

Save as holds the original set and reserves the destination until publication
succeeds. On cancellation or failure the original project stays open. Project
close releases only that grant. Replacing the main document, losing its
renderer or closing the window revokes all grants immediately. If a Save
has already replaced some files, the host keeps the handles through rollback.
It can only verify and restore files that transaction already published.

## Saving a native project

Desktop Save validates the complete project and preflights the native destinations before
preparing verified model and footprint assets. Its private snapshot carries the
native texts prepared for the selected destination. The host writes that backing,
retaining explicit simulation flags and native order.
When comparing native text to an edit, component fields and label properties
such as `Intersheetrefs` accept equivalent placement of a single hide marker
inside or outside `effects`. This comparison preserves custom positions,
styles, unknown attributes, duplicate records and actual visibility changes.

Save and Save as pickers choose a `.kicad_pro` destination outside the host's
example root. An opened example can still Save to its live granted destination
without a picker. Save as renames the matching schematic, PCB, `.FCStd`,
project-bound `.kicad_dru` files, `symbols/<stem>.kicad_sym` files and
`footprints/<stem>.pretty/` directories, including supported native root library locations.
Root library tables update only the corresponding `${KIPRJMOD}` URI values;
logical symbol/footprint library IDs, package filenames, unrelated libraries and
other table text remain unchanged. These auxiliary files belong to native Source,
undo, recovery and history. Save protects all other open projects' source files
and rechecks native destinations after preparing assets. It replaces individual
native files atomically and attempts to restore written siblings on failure.
Deleting the last solid removes only the exact companion owned by the live
grant on successful Save. The host checks for external edits, removal and
filename collisions. If a sibling write fails, rollback restores the previous
companion only while the published file or its absence still matches the
operation. An external replacement stays untouched and the error identifies it.
Update baseline/grant only after success. Cancellation/failure preserves work.
Valid Source may already have committed before a picker is cancelled; that edit
remains undoable. Invalid Source blocks the picker/write.

Desktop **Save and rename KiCad files** uses the same destination mapping as
Save as, inside the granted directory. Choose a new filename stem without a
path or KiCad extension. Existing destinations, including case-only collisions,
block the rename. OpenPE checks original design locks and fingerprints of
unlocked sources, publishes the new files, then removes only the admitted
files superseded by this mapping. The old project entry is removed last.
These removals participate in the same sibling rollback. The directory itself,
unrelated files and result folders stay in place. There is no cross-file crash
guarantee. Projects without a saved destination use the native picker. Managed
examples require a personal destination outside the example root.
Undo restores the display name and project content. It does not reverse a
completed disk operation. Use the same option to change filenames back.

Portable `.lib`, footprint and STEP sidecars travel beside native files.
Simulation libraries use [verified filenames or managed content hashes](../plugins/spice-simulation.md#project-files-and-model-identity).
Native STEP references retain their KiCad paths. Save leaves unrelated files in
place. See [original project directories and portable assets](../examples/MAINTENANCE.md#original-project-directories-and-portable-assets)
and [version history](version-history.md) for example opening and snapshots.

Export applies valid Source and writes independent manufacturing and exchange
files without changing the save destination or baseline. It compiles the output
before opening the picker and publishes one atomic file replacement. The host
rejects linked destinations and protects open project sources. A missing file is
created with `O_NOFOLLOW|O_CREAT|O_EXCL` on POSIX after the parent is lstat'd
again and its realpath still equals the canonical parent. Windows has no
`O_NOFOLLOW`; a junction or other reparse point is rejected when `lstat` reports
a link or that realpath differs. Windows junction behavior is unverified.
Archives contain generated files only.
