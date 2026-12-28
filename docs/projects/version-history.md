# Local project version history

[Documentation](../README.md) · [Project files](README.md)

[Creating, comparing and restoring versions](#creating-comparing-and-restoring-versions) · [History dialog](#history-dialog) · [Shared history capabilities](#shared-history-capabilities) · [Destinations, grants and storage](#destinations-grants-and-storage) · [Original example opening](#original-example-opening) · [Git execution boundary](#git-execution-boundary) · [Verification](#verification)

OpenPE stores complete validated snapshots in private bare Git repositories.
Install Git separately and restart the app if needed. Versions are local and
independent of native Save, recovery, conversations, dirty state and Core's
in-memory undo. [Project files and Source](README.md) defines snapshot content;
[Core](../CORE.md) defines shared transactions.

## Creating, comparing and restoring versions

Open **Git** between **List** and **Rule** in the editor toolbar. Opening the window goes through the [Source apply gate](source.md#native-text-and-apply). Invalid drafts stay in Source. Pending Source blocks Commit and restore.

1. **Choose a destination.** Save the project once. Home examples already have a destination and an [initial version](#initial-versions).
2. **Create a version.** Enter a message above Changes. Click **Commit** or press Ctrl+Enter or Command+Enter in the field. The version captures the complete validated project, including unsaved edits. An identical latest snapshot produces a no-op error. Browsing and committing leave the native files and dirty state unchanged.
3. **Choose the comparison.** Worktree shows the latest version against the current validated project. Selecting a saved version compares its next older version with it. The oldest version compares against Worktree. **Compare from** can select any loaded version or Worktree. The four [comparison modes](#comparing-revisions-and-restoring-files) keep the same pair.
4. **Restore a file or version.** When browsing Worktree, the source is the comparison revision. Otherwise it is the selected version. Hover or focus a changed file row and use its restore icon to bring back a file present in the source. **Restore version** replaces the entire project.

The complete candidate must validate. A single-file restore preserves the exact native contents of sibling files and saved board artwork. A full restore reinstates the exact native files and saved copper. Either operation creates one undo edit. The normal dirty comparison applies. Choose **Save** to write the result.

## History dialog

Use the [shared centered dialog](../design/controls.md#dialogs-and-native-actions) with a Close button. Escape and backdrop clicks return focus to the opener and leave the editor mode selected. Git selection, display mode, cameras and the message draft survive closing and reopening.

The left sidebar contains two independently scrolling lists. The **Changes** heading includes the file count and aligns with the comparison toolbar at the editor dock header height. Keep the message field and full-width charcoal Commit button above the files. IME composition, including key code 229, blocks the shortcut. Before the first Save, explain that versions are separate from project files and show **Save project**.

Changes takes up to 58% of the sidebar height. Below it, **History** has a sticky heading, Worktree and a linear timeline. Refresh on opening and after Commit. Load 50 versions at a time and offer **Load older versions**. Show each message with local time and short hash in the tooltip and accessible description. Include the short hash in the visible label for duplicate messages. Use the Source row minimum of 30 px for files and versions. Selected rows have stronger neutral fill than hover. Put activity and confirmation in the footer.

### Comparing revisions and restoring files

The right pane has four editor icons at bottom right. Place **Restore version** immediately after them, using the file-row restore icon. Load graphical previews on first use and retain cameras across mode switches. Identify missing boards and sheets explicitly. Each pane names its revision beside Before or After.

| View | Read-only comparison |
| --- | --- |
| Schematic (default) | Equal panes with synchronized pan, zoom and Fit. Use the editor’s wire and junction metrics. Stable object IDs identify additions, removals and changes in values or order. Show the sheet selector only for multiple sheets. Initial Fit measures visible drawings after opening, including unchanged versions. Fit a sheet changed while hidden when next shown. |
| Layout | Equal panes with synchronized pan, zoom and Fit. Show saved packages, tracks, vias and copper fills without refilling or analysing connectivity. |
| Assembly | Equal panes with independent orbit, zoom and Fit. Show each snapshot’s board, assigned models and Model CAD. Omit design tools and editable properties. Display resource failures with Retry. |
| Source | Selecting a file opens paired native-text excerpts around the first changed region. Show the filename and status above the panes, the encoding when it differs and a byte count for binary files. |

In Schematic, apply gray to unchanged geometry, text and symbol labels, green to additions, red to removals and ochre to changes. Put the nonzero counts at top right, with a neutral legend if empty. In Source, highlight removed lines in red and added lines in green. Leave the opposite side neutral for pure insertions or deletions. Show up to 12,000 characters and 160 lines per side with explicit truncation notices. Scroll the two panes independently, keeping line numbers and plus or minus markers visible during horizontal scrolling and excerpt ranges outside the scrolling region.

Changes lists every changed native path with A/M/D status. Compare complete exported bytes and encodings. Electrical names and connections, copper order and geometry, and supporting files matter. File-list order and private PCB net UUIDs alone do not change native bytes. Omit private snapshot fields. With no file differences, center the empty-state icon, title and description.

For the [Assembly file](assembly.md), history compares canonical `Document.xml`. Restoring it reopens its editable solids. Restoring a KiCad settings file leaves those solids unchanged.

## Shared history capabilities

See the [Workbench API](API.md#workbench-and-history-capabilities) for `versions.list`, `versions.read`, `versions.create`, `versions.restore` and `project.save`. [Core commands](API.md#project-and-source-capabilities) cover `project.replace`, `history.undo` and `history.redo`.

The Git window and Agent use the same version operations. Restore reads the
selected ID again from the live destination and rechecks origin and revision
before committing. Agent restores preserve protected model and log bytes, and
their native comparison excerpts are private to the Git window. Revision,
review, Source and close gates follow
[Core](../CORE.md). Tools operate through the originating project's grant.

## Destinations, grants and storage

Personal repositories live under `OpenPE/project-history-v1`, keyed by SHA-256
of the normalized native destination. `OPENPE_DATA_DIR` selects application data.
Reopening a destination reconnects history; Save as associates an independent
repository. Renaming files in place also changes the destination. The old
repository stays keyed to the previous path. Changing only the display
name keeps the same history. History does not travel in KiCad files.

Home examples also use destination-keyed private history. Show in File Explorer
reveals the actual project folder. Closing preserves its private history.

Electron resolves opaque live grants. Main-frame replacement clears them;
closing releases only the owning project's grant. Reopening an open destination
selects its editor; saving cannot overwrite another open project's source.
Recovery stores no host destinations, grants or history records. Only clean current
examples reconnect their original catalog destinations; dirty ones keep
source/drafts/sessions without a destination. Other saved projects regain
[read access to their folder](desktop.md#project-identity-and-conversations) if its project
files are unchanged, and need Save before version history. A project without unsaved
edits whose files changed opens them with their destination. Retired or unknown example
identities fail validation. Recovery replacement waits for cancellation
to release grants, and malformed recovery is preserved; see
[Architecture](../ARCHITECTURE.md).

Save, File Export, STEP export from Assembly and version creation/restoration share one
operation lock per project. An in-flight operation blocks close. Accepted close
suspends commands and Core edits before recovery and grant cleanup. Failure
resumes the same drafts and undo history. The private Git repository persists.

## Original example opening

The [example directory contract](../examples/MAINTENANCE.md#original-project-directories-and-portable-assets)
defines native roots, catalog identities and opening. The private initial version
uses the current native files when opened or cleanly recovered. Save as starts
independent history at the personal destination.

### Per-project opening and concurrency

[Build preparation](../architecture/lifecycle.md#native-saving-and-example-preparation)
checks the complete bundled catalog and its pinned assets. At runtime,
opening or cleanly recovering an example reads and validates only that
project. Fixed keys resolve directly. A discovered key requires a fresh
bounded directory listing. Listing alone creates no history or grants.

Up to three different projects can open at once. Queued requests hold no
locks or grants. Concurrent opens of the same key in one renderer document
share a read, grant and history operation. A replacement document waits for
that operation to finish and reopens with a new grant. Before taking
[desktop ownership](save.md#editing-in-one-application-at-a-time),
the host rechecks the requesting frame and the native project. It then
initializes or verifies private history before returning the selected project.
Unavailable Git produces a warning on that project. Failed opens can be
retried, and each later open rereads the current native files.

### Initial versions

A pristine example has one private automatic `init`. The host validates the
native project once and uses the same immutable snapshot for this version
and the open response. Explicit version creation and Git reads still validate
their own input. Opening checks that the repository has only the main ref
and that it points to an application-authored
root commit with the `init` subject. It then checks the stored tree. A changed
snapshot replaces that seed with a parentless current seed and prunes the
superseded automatic objects. Multi-commit histories, other refs and other
subjects are preserved.

On the first open, Git initializes the private repository, writes the
snapshot and publishes the version in three processes. One `fast-import`
operation writes the blob, tree and parentless commit together. The snapshot
is a byte-counted data block. The host clears the unique staging branch
inside the import before `done`, then publishes the returned commit ID with
`update-ref` only if main still has the expected state. A failed import
cannot publish a version. Refreshing a sole automatic seed uses the same
write and publication checks.

## Git execution boundary

`server/project-history.mjs` writes `refs/heads/main` as
`OpenPE <local@openpe.invalid>`; this application identity also recognizes
application-authored seeds. There is no remote, branch/merge or deletion UI.

Git uses argument arrays, bounded stdin/output, isolated configuration, disabled
hooks/signing/credential prompts and no inherited Git overrides. The bridge
accepts an opaque grant, a private JSON snapshot within the [Core size limits](../CORE.md#immutable-data-and-bounded-caches), a one-line name up to 240 characters,
a full commit ID or bounded offset. Operations time out after 15 seconds and
reject same-repository concurrency. Compare-and-swap advances main only after a
complete snapshot write; reads must be reachable from main and validate now.
Shutdown terminates children. Missing Git/history never invalidates native files.

## Verification

| Check | Scope |
| --- | --- |
| `tests/project/history.test.ts` | Real Git in temporary repositories: bounds, reachability, persistence, comparison and grants |
| `tests/examples/projects.test.ts` | Original native bytes/filenames, directory grants, private seeds and bounded opening/retry |
| `tests/project/core.test.ts`, `tests/core/integration.test.ts` | Shared undo/revision/Source/close gates |
| `node scripts/ui/project/history.mjs`, `node scripts/ui/examples/refresh.mjs` | Mocked isolated history/recovery UI |
| `node scripts/ui/schematic/comparison.mjs` | Native LM5001/TPS61046 comparisons: visible initial Fit, themes, retained camera and hidden changes |
| `node scripts/ui/project/history-previews.mjs` | Four comparison modes, native PCB/CAD snapshots, read-only navigation, retained state and missing PCBs |
| `node scripts/benchmarks/startup.mjs [samples]` | 1–5 Node samples (default 3) for service startup, listing and a single isolated example with real Git |
| `node scripts/e2e/startup.mjs`, `node scripts/benchmarks/desktop-startup.mjs [samples] [label]`, `node scripts/e2e/history.mjs` | Opt-in isolated Electron startup/history |

Documentation changes need static checks only. Desktop runs require explicit
authorization; [AGENTS.md](../../AGENTS.md) defines verification boundaries.
