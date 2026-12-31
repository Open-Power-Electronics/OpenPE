# Local project version history

[Documentation](../README.md) · [Project files](README.md)

[Creating, comparing and restoring versions](#creating-comparing-and-restoring-versions) · [Review mode](#review-mode) · [Shared history capabilities](#shared-history-capabilities) · [Destinations, grants and storage](#destinations-grants-and-storage) · [Original example opening](#original-example-opening) · [Git execution boundary](#git-execution-boundary) · [Verification](#verification)

OpenPE stores complete validated snapshots in private bare Git repositories.
Install Git separately and restart the app if needed. Versions are local and
independent of native Save, recovery, conversations, dirty state and Core's
in-memory undo. [Project files and Source](README.md) defines snapshot content;
[Core](../CORE.md) defines shared transactions.

## Creating, comparing and restoring versions

Open **Review mode** beside Interaction and Annotation at the lower left of a drawing, or press Ctrl+6. Opening Review goes through the [Source apply gate](source.md#native-text-and-apply). Invalid drafts stay in Source. Pending Source blocks Commit and restore.

1. Select **Playback timeline** in the middle of the five toolbar actions. The timeline replaces the shortcuts with two aligned tracks, a centered Play button, stepping controls and playback speed. Select Play to follow the recording across Schematic, Layout and Assembly. Use the left arrow to pause and return to the shortcuts.
2. Select **Compare versions** to put the latest commit on the left and the current Worktree on the right. This requires a commit. **Split editor** in Review opens the same comparison. Opening Compare closes playback. Opening the timeline closes Compare.
3. Select **New commit**, enter a message and choose **Commit** or press Ctrl+Enter or Command+Enter. Save once to choose a destination. Home examples already have a destination and an [initial version](#initial-versions). **Commit saves one snapshot of the current project and clears playback through that revision across all views.** The selected playhead position does not change the snapshot.
4. Select **Commit history** to show just the version list and a back arrow. To compare or restore older versions, open **Compare versions** first, then choose a version from **Commit history**. Worktree uses the comparison version as its restore source. Otherwise the source is the selected version. Hover or focus a changed file row and use its restore icon to bring back a file present in the source. **Restore version** replaces the entire project.

The complete candidate must validate. A single-file restore preserves the exact native contents of sibling files and saved board artwork. A full restore reinstates the exact native files and saved copper. Either operation creates one undo edit. The normal dirty comparison applies. Choose **Save** to write the result.

## Review mode

A compact toolbar floats over the active [editor](../design/shell.md#editor-modes). Chat, the editor controls, status bar and properties dock keep their positions. The dark toolbar floats above the footer and grows upward for the timeline, commit list and message field. The compact toolbar shows only Commit history, Compare versions, Playback timeline, New commit and Exit review. The [left grip](../design/controls.md#toolbars-and-tool-settings) moves the bar without moving the playhead. Expanding the toolbar keeps it within the canvas. Opening the list leaves the drawing alone until a version is selected. Reduced motion skips the transition. Each version takes one row. Hover for the short hash and timestamp. The timeline, commit list and message field each replace the shortcut row. Use the back arrow or press Escape inside the bar to return. Leaving the timeline stops playback and returns to the live editor. Reopening it resumes at the same position. The selected commit remains visible when leaving the version list. Composition, including key code 229, cannot submit the draft. The message survives closing and reopening the tools for the same destination.

Human edits use the upper track and Agent edits the lower track. The person and robot stay fixed beside the tracks as they scroll. Both share one playhead and the same sequence of accepted edits. Blue marks Schematic, mint marks Layout and amber marks Assembly. A brighter clip marks the current edit. Gray system edits span both tracks and show a gear when space permits. Clips carry no numbers or titles. The header has no step counter. Named commits remain in the version list. One color key stays at the lower right below both tracks. It highlights the current view and stays fixed while the tracks scroll. Single-view playback keeps change summaries off the canvas. Source edits are excluded. Selecting Source leaves Review.

Each operation adds its playback duration to the timeline. Short sequences grow at 25 pixels per second. Longer ones initially fit up to 432 pixels at a minimum of 10 pixels per second, then scroll. Scroll over either track to pan horizontally. Hold Alt, Ctrl or Command while scrolling to zoom around the pointer. Opening the player focuses the timeline. With the timeline or playback buttons focused, plus or equals zooms in, minus zooms out and 0 fits the full sequence. Keyboard zoom centers on the playhead when visible, otherwise the middle of the visible range. Zooming preserves the selected time and playback speed. The view follows the playhead as playback moves out of sight.

Click either track, or drag the vertical playhead, to pause and seek. Playback and seeking use a single drawing, even when paused. Entering the timeline temporarily hides an existing editor split and retains its two views and divider position. The active drawing follows the recording. The footer switches directly to Interaction or Annotation on that drawing. Selecting the active Review button exits to Interaction. Selecting a different editor pauses at its last recorded edit. A tab with no recorded edits shows the current snapshot without moving the playhead. Going back to the shortcuts and browsing commits preserves the playhead, scale and speed. With the slider focused, arrow keys step between edits, Home and End seek to the bounds and Space toggles playback. Playing at the end restarts the entire sequence, even with one edit.

At 1× a Schematic edit takes 2.2 seconds, Layout 2.4 seconds and Assembly 2.1 seconds. System edits take one second. Choose 0.5×, 2× or 4× to change speed. The clock waits for the visible preview. Edit timestamps identify the original operation. Idle time is omitted.

The player reconstructs motion from adjacent accepted snapshots and stable IDs. Selection outlines and fills reuse the annotation colors. Moving connections and edited objects use the theme accent in the 2D views. Assembly uses its normal CAD selection. A selection appears, the component or group accelerates and slows into place, and the selection fades. Connected endpoints follow the part. Straight wires and tracks grow along each leg in stored order, with a pause at bends and between runs. Assembly moves existing CAD bodies in the 3D scene. The player never records or draws a mouse cursor. Rewinding reverses the action. Other changes, including 2D edits affecting over 256 items, may appear as a single update. A partial pose never enters a project, Git, undo or recovery.

Workbench holds immutable project references in memory in the order of [Core edit events](../CORE.md#document-ownership). Each applied edit, undo, redo, revert or restore can add a frame. The command determines the view when possible. Undo and redo follow the edited view when known. Drafts, unaccepted proposals, pointer previews, rejected commands, ordinary-file edits, camera changes and analysis results add none. A command that changes several files still makes one step. The record carries no chat text, tool arguments or provider identity.

Memory use grows with edits in the current session. Normal Save keeps these steps. A successful Commit releases the submitted steps and preserves edits made during publication. A failed Commit keeps them for retry. Closing a project, reloading, Save as or renaming its destination starts a fresh recording. Uncommitted playback is excluded from recovery. Recovery of the current design and drafts follows the [workspace rules](desktop.md). Browsing and committing leave native files, undo and dirty state unchanged.

### Restoring a point on the timeline

Select **Restore this point** beside the speed control during playback or while paused. Playback pauses at the last completed edit. If the playhead is inside a clip, the preview shows the project immediately before that edit. This includes any applied Source changes between clips. Use Home to reach the beginning of the first clip. The button is disabled at the live end of the recording.

Check the project, position and number of later edits in the confirmation. **Cancel** leaves the timeline paused. **Restore** returns to Interaction and permanently discards all later session edits across the project, including applied Source edits. The earlier undo history remains available and Redo is cleared. New edits continue from the restored state. Saved files, Git commits and the Save baseline stay unchanged. Choose **Save** to write the restored design.

A changed recording, revision or destination invalidates confirmation. Finish pending editor changes and file operations first. Unrelated ordinary-file drafts are preserved. [Core](../CORE.md#document-ownership) owns the accepted state and undo history.

### Comparing revisions and restoring files

Each new comparison starts with the latest saved commit and the live Worktree, independent of the playback position or a previously selected pair. Only playback uses the actual predecessor of each operation to reconstruct movement. The expanded toolbar lists Worktree and 50 saved versions at a time. Expand it during a saved comparison to browse changed files. **Load older versions** extends the list. Duplicate messages include a short hash. Use the **Before** selector to choose the base of a saved comparison. The comparison restore controls use saved versions.

Compare uses the [split editor](../design/shell.md#split-editor). Both panes show the same drawing mode, with Before on the left and After on the right. Each has a tab strip, a read-only status bar and a separate Properties toggle. Switching drawing tabs updates both sides. Closing either pane keeps the other revision in the player. Leaving comparison restores the live editor arrangement. Graphical previews load on first use and retain cameras across view switches.

| View | Read-only comparison |
| --- | --- |
| Schematic | Stable object IDs identify additions, removals and changes in values or order. In a hierarchy, follow the first affected native sheet. Use the sheet selector to inspect a different sheet for this pair. Fit measures drawings once visible, including sheets changed while hidden. |
| Layout | Show saved packages, tracks, vias and copper fills without refilling or analysing connectivity. Overlay changed footprints, straight and curved tracks, vias, zones and graphics. Compare net assignments by native name and include linked symbol captions. Board-wide settings can change file bytes without a highlighted object. |
| Assembly | Independent orbit, zoom and Fit. Show the board, assigned models and Model CAD. Open Properties on the After side to inspect changed CAD bodies and single-axis displacements. Omit design tools and editable properties. Display resource failures with Retry. |
| File details | Selecting a changed file explicitly opens the native-text excerpt around the first changed region. Compare shows both sides. Show the filename and status, the encoding when it differs and a byte count for binary files. |

Schematic and Layout fit the drawing on first reveal and when the drawing ID changes. Playing, seeking and toggling Compare preserve the view. Scroll to zoom around the pointer and drag to pan. With the drawing focused, use the arrow keys to pan, plus and minus to zoom and Space or Home to fit. Playback and comparison leave the lower corners clear of camera buttons. Both panes share the camera. Compare dims unchanged artwork and uses green for additions, red for removals and ochre for modifications. The split view shows nonzero counts at top right. Missing boards and sheets have explicit notices. In file details, highlight removed lines in red and added lines in green. Leave the opposite side neutral for pure insertions or deletions. Show up to 12,000 characters and 160 lines per side with explicit truncation notices. Scroll the two panes independently, keeping line numbers and plus or minus markers visible during horizontal scrolling and excerpt ranges outside the scrolling region.

Changes lists every changed native path with A/M/D status. Compare complete exported bytes and encodings. Electrical names and connections, copper order and geometry, and supporting files matter. File-list order and private PCB net UUIDs alone do not change native bytes. Omit private snapshot fields. With no file differences, center the icon and **No file changes** heading.

For the [Assembly file](assembly.md), history compares canonical `Document.xml`. Restoring it reopens its editable solids. Restoring a KiCad settings file leaves those solids unchanged.

## Shared history capabilities

See the [Workbench API](API.md#workbench-and-history-capabilities) for `versions.list`, `versions.read`, `versions.create`, `versions.restore` and `project.save`. [Core commands](API.md#project-and-source-capabilities) cover `project.replace`, `history.undo` and `history.redo`.

Review mode and the Agent use the same version operations. Restore reads the
selected ID again from the live destination and rechecks origin and revision
before committing. Agent restores preserve protected model and log bytes, and
their native comparison excerpts are private to Review mode. Revision,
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
The [early snapshot callback](desktop.md#opening-examples) can overlap editor
preparation with this step. It cannot grant access or publish the project.
Unavailable Git produces a warning on that project. Failed opens can be
retried, and each later open rereads the current native files.

### Initial versions

A pristine example has one private automatic `init`. The host validates the
native project once and uses the same immutable snapshot for this version
and the open response. Explicit version creation and Git reads still validate
their own input. Opening checks that the repository has only the main ref
and that it points to an application-authored
root commit whose entire message is `init`. It then checks the stored tree. A changed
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
accepts an opaque grant, a full commit ID or bounded offset for reads. Git child
processes time out after 15 seconds. Concurrent operations on a repository are
rejected. Reads must be reachable from main and validate now. Superseded seeks
cannot replace a newer selection. The preview cache holds at most four reads
and 96,000,000 snapshot string code units. Restore reads again.

The [desktop bridge](../api/electron.md) accepts one complete validated project snapshot and a single-line message of 1–240 characters. Git rejects a snapshot identical to the current tip. The host writes the snapshot tree and one commit, rechecks the grant and advances main with compare-and-swap. No playback steps, actor metadata or undone edits are sent for publication. A failed publication leaves the previous tip in place. Shutdown terminates children. Missing Git never invalidates native files.

## Verification

With explicit permission for an independent desktop run, build OpenPE and run `node scripts/e2e/history-playback.mjs --inspect` to open an EMC Flyback copy. A scripted Agent stream uses registered commands. The test drives Undo and Redo through the editor. It undoes the routing trial before the board review to retain native mounting-hole placement attributes outside library synchronization. It needs no provider or solver. Each run creates a design and profile in sibling directories under a fresh `test-results/e2e/` directory.

Open Playback timeline and select Play once. Watch R7 move and the two-leg GATE connection grow in Schematic. The first Layout edit moves R5, R6 and R7. The final Assembly edit lowers the transparent cover. The example starts from one reference commit and holds 8 Schematic, 7 Layout and 4 Assembly edits in memory. Omit `--inspect` for the automated desktop check or use `--capture` to capture the isolated playback viewport at 1×. The check applies and undoes a Source edit, confirms the timeline excludes it, commits once, checks that Git has exactly two versions and verifies the native files are unchanged.

| Check | Scope |
| --- | --- |
| `tests/project/history-playback.test.ts` | Gesture timing, reverse scrubbing, pin and wire alignment, bends and separate runs |
| `tests/project/history-session.test.ts` | Transaction attribution, timeline restore, undo branches, stale confirmations and commit boundaries, private net identity, layout and CAD overlays |
| `tests/project/history.test.ts` | Real Git in temporary repositories: bounds, reachability, persistence, comparison and grants |
| `tests/examples/projects.test.ts` | Original native bytes/filenames, directory grants, private seeds and bounded opening/retry |
| `tests/project/core.test.ts`, `tests/core/integration.test.ts` | Shared undo/revision/Source/close gates |
| `node scripts/ui/project/history.mjs`, `node scripts/ui/examples/refresh.mjs` | Mocked isolated history/recovery UI |
| `node scripts/ui/schematic/comparison.mjs` | Native LM5001/TPS61046 comparisons: visible initial Fit, themes, retained camera and hidden changes |
| `node scripts/ui/project/history-previews.mjs` | Three design views, explicit file details, native PCB/CAD snapshots, read-only navigation, retained state and missing PCBs |
| `node scripts/benchmarks/startup.mjs [samples]` | 1–5 Node samples (default 3) for service startup, listing and a single isolated example with real Git |
| `node scripts/e2e/startup.mjs`, `node scripts/benchmarks/desktop-startup.mjs [samples] [label]`, `node scripts/e2e/history.mjs` | Opt-in isolated Electron startup/history |

Documentation changes need static checks only. Desktop runs require explicit
authorization; [AGENTS.md](../../AGENTS.md) defines verification boundaries.
