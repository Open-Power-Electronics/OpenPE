# Home, recent projects and recovery

[Documentation](../README.md) · [Project files](README.md) · [Design](../../DESIGN.md)

Use the [example catalog](../examples/README.md) to find an original project. [Storage and recovery](../architecture/storage.md) covers persisted state, and [desktop project access](desktop.md) describes admission and grants.

[Launch and recovery](#launch-and-recovery) · [Opening a project](#opening-a-project) · [Home layout](#home-layout) · [Project cards and Recent](#project-cards-and-recent) · [Save and close](#save-and-close) · [Conversation storage and external changes](#conversation-storage-and-external-changes)

## Launch and recovery

On the launch after a desktop update, show the version notice in the bottom-right
corner of Home. Its heading names the installed version and leads into the
bundled feature highlights. Release notes opens the complete release in the
system browser. The card stays in place while Home scrolls, uses the current
theme and Accent color, and leaves focus on the current control when it appears.
Dismissal clears it for the current launch.

Home refreshes starred projects, host-discovered examples and desktop Recent history on activation and window focus, and after accepted native opens/saves. Recent keeps up to 32 entries: pinned projects in pin order first, then unique native locations in most-recent-use order, with the filename minus its `.kicad_pro` suffix in cards and File menus, and the full path for disambiguation. Pins and history survive application restarts; missing or unsupported files report an opening error without replacing live work.

A new profile starts with an empty Recent list. Explicit pins for EMC Flyback and Boost PFC appear first, once each, in catalog order. Unpin removes that shortcut and leaves any accepted native opening in ordinary history. Unpinning another project returns it to the front of ordinary history. Browser development uses the bundled Home catalog. Newly added native project directories appear in desktop Home without catalog editing or a rebuild. Discovery errors remain visible and retryable; opening uses the ordinary native project flow.

Home is document-free unless valid recovery restores projects. Example opening and clean recovery show progress and errors for the selected project only. Preserve malformed-recovery errors without idle overwrite. Navigation keeps live work, and new/open/example appends without applying another project's drafts. Reopening an open destination/example selects its editor.

## Opening a project

Opening a project shows the [shared loading screen](../design/foundation.md#brand-signal-e) in the content area.
Close project, Back and Escape cancel the pending open and return to the previous
view. Home, Plugins, switching projects or starting another open supersede the
pending selection. Settings stays open until dismissed, even if file reading
finishes. File actions that require the new document appear after admission.
The header and loading detail show the project name. Until the saved name is
available, use the Recent or example title, or the selected filename without
its final KiCad extension. Opening also prepares Schematic, Layout, Assembly
and Source. Schematic becomes usable as soon as it mounts. A quick switch
can join [work still in progress](../architecture/lifecycle.md#project-opening)
instead of restarting it. [Assembly](../assembly/scene.md#retained-scenes-and-requests)
can show the board while detailed components and CAD finish. Background
Assembly preparation never requests model downloads.

Startup checks for saved drafts, then shows the project name
and its position in the set during recovery. The [Signal E](../design/foundation.md#brand-signal-e)
tracks measured bytes when reading an unencoded workspace response, unpacking
a browser example or reading selected files. Multiple concurrent restores
count settled projects, regardless of completion order. A single restore
uses individual file progress when available. Validation and editor setup
clear the previous stage's measurement. Use the live Home rail and menus
throughout recovery. Show each project in the left rail as soon as it is ready,
even when an earlier project is still loading. Preserve saved order within each
pin group. Selecting a ready project opens its editor immediately and cancels
automatic navigation. Later arrivals leave that editor and its selection intact.
Home, Back, Escape, Close project, Plugins and a new open also dismiss automatic
navigation while keeping restored work in the project list. Settings retains
focus until dismissed. New files can be chosen immediately and join the workspace
once recovery completes.
The originating view stays mounted with its drafts and controls protected
while opening. Cancelled file selection and opening failures restore that view
with focus returned to its opener. Opening errors remain available for retry.

## Home layout

Center Home content to 960 px (except full-width) and the composer to 720 px. Home and its introduction use horizontal insets that grow from 16 to 32 px with the window. Center the 48 px mark and 28 px wordmark with a 12 px gap above “What will you Power next, Engineer”. Set the centered title at 28–36 px before the user font adjustment, with “Power” and “Engineer” bold and in the active Accent color. Introduction spacing is 28–56 px top and 40 px bottom, or 16 px and 20 px in short windows.

Keep the website's PCB texture fixed across the Home panel. Fade the traces behind the headline and leave the four supply routes visible at the sides with staggered six-second pulses. Reduced motion keeps the pulses static, and forced colours hide the decorative field. An opaque theme surface scrolls with the project sections so the traces stay clear of headings, page controls and cards.

The Home composer cycles through six power electronics briefs showing input, output and load. While Home is active and the field is empty, fade the native placeholder out and back in over 300 ms each, changing examples every six seconds. Keep the caret and typed text steady. Typed input, including whitespace, IME composition, a pending file read or an attached file stops the cycle. Reduced motion keeps a static example. Examples never become draft or submitted text. Home uses the same circular up-arrow button as Send, with the accessible name and tooltip “Start project”. It creates an empty schematic and transfers the brief and [attachments](../agent/composer.md#attachments-and-model-selection) to its first unsent conversation draft. A file alone is enough to start. While files are being read, Start project is disabled.

The Home draft stays in memory until project creation succeeds. Cancellation or failure preserves it. New project on the rail and opening an existing project leave it alone. Once transferred, files follow the conversation’s normal recovery rules. Nothing is sent to the Agent until the user sends the message.

## Project cards and Recent

Recent shows the first three opened or saved projects by default, or “No recent projects.” when empty. The File menu always lists the complete history. Recent and Examples start expanded. Sections toggle independently through their heading buttons, with a chevron, aria-expanded and keyboard Enter/Space activation. Each mounted Home retains its section state through list refresh; folding suspends card previews and context menus while retaining cards. IME composition, including 229, cannot toggle a section, change a star or activate paging controls.

Use the star in the top-left corner of any project card to show the project first in Examples. Click it or press Enter or Space to toggle it without opening the project. A filled accent star marks the same project in Recent, Examples and Local projects. Stars survive restarts independently of pins and recent history. A native file rename moves the star. Save as leaves it on the original.

Examples shows six cards by default, including any starred projects that fit. New profiles start with no stars. Starred personal projects appear first, followed by starred examples and local projects, newest first within each group. The nine featured projects and nine controller references follow in catalog order, skipping projects already shown. Each project appears once in this grid. Removing a star returns a featured example to its original position and a reference circuit to its usual batch. Personal projects stay in Recent until removed or displaced.

Recent pages by one row and Examples by two. Swipe horizontally or use the previous and next arrows to move between pages in each section independently. Hide navigation if all cards fit. Adjacent pages are inert and only the active page loads previews. Bounded host discovery adds a separate Local projects group when present. Cards have full-width 112 px previews above a soft rule, padded names/concise factual descriptions and a 12 px gap.

In **Settings → Appearance → Home**, select a preview under **Cards per row** to set the shared column count for all sections (1–6, default 3). Narrow sections reduce the column count to fit. A change to the effective column count returns to the first page. The column setting survives a restart. Reset on the Home tab restores three columns.

Use balanced hero text and semibold section and card titles. A thin rule separates each section heading from its page controls. Keep the schematic preview free of background dots and use the standard text colour for descriptions and paths. The small card arrow takes the accent colour on hover or keyboard focus.

Pin/Unpin preserves each card’s displayed native path, including both catalog shortcuts. Pinned Recent cards show an accent-coloured pin rotated 45 degrees in the upper-right corner of the card, over its preview. Recent cards lazily load schematic thumbnails from their actual native files when visible, retain the current preview while mounted and refresh on Home/list activation. Unavailable previews show a per-card notice; empty schematics use a finite empty view.

On desktop, hovering or focusing a Recent card reveals Project actions beside the star. Keep this button visible for touch input and while the menu is open. It opens the same Pin/Unpin, Rename and Remove from Recent menu as right-click or Context Menu/Shift+F10. Removing is disabled while pinned and otherwise removes only the list record, preserving disk files, conversations and open editors. Escape returns focus to the opener; IME composition, including 229, cannot open, activate or dismiss the menu.

Unpinning both shortcuts and removing the final history entry keeps Recent empty across restart. The actions menu is confined to Recent. Load example previews incrementally and cancel inactive work.

A 5 px dot in the theme accent colour marks the upper-right corner of a project folder with unsaved changes, including pending native Source and ordinary-file drafts. Save or undo to the saved baseline clears it. New/open/import/example starts clean. A new **Untitled project** shows an empty schematic and PCB. Source lists the [initial project files](records.md#new-projects). The matching FreeCAD document appears with the first Assembly solid. The schematic retains its viewport and selection when switching editor views or projects. Close project requests protected project closure.

### Actions on a project

Project context menu targets its clicked project: New session, Show conversations, Pin/Unpin, Rename, Save, Save as, Explorer, Close. New session activates the clicked project and reveals its conversation panel. It reuses the active unused, unarchived, non-running conversation or the newest such conversation; only when none exists does it create one, retaining existing messages, drafts and running streams. Double-click the editor project name or activate it with Enter or Space to rename.

Rename on a Recent card opens or activates that project before showing the same dialog as the rail. The compact dialog selects the current name and offers Cancel and Rename. Enter confirms outside IME composition. On desktop, select Save and rename KiCad files to save the complete project under the new filename in its current directory. This option starts checked for clean personal projects opened through Recent’s Rename action. Managed examples offer Save a personal copy.

[Native rename](save.md#saving-a-native-project) describes destination and undo behavior. Project and conversation names accept 1–120 characters on one line. Project rename updates the application header, project rail and native project settings in one undo edit; pending Source and close barriers retain the draft for retry. Conversation rename retains messages and unsent drafts. Managed examples Save directly; Save as creates a personal destination.

Explorer resolves a live saved/import location; otherwise activate and Save first.

## Save and close

**Save changes** shows the document title as plain text and offers Discard and Save.
Discard approves closing without saving the unsaved work. The header Close
button receives initial focus. Close or Escape cancels the review and keeps the
project and its drafts open. Busy actions prevent duplicate submission and
dismissal. Close/quit reviews native changes, pending Source and ordinary-file
drafts. A quit decision applies to the reviewed state, so an ordinary-file draft
edit can require another review even when the native design is unchanged. Live
work stays open until all reviews succeed. Save or cleanup failures remain
retryable. See [workspace recovery](../architecture/storage.md#workspace-recovery-and-conversations) for persistence and the [state API](../api/http.md#workspace-recovery) for field and size limits.

## Conversation storage and external changes

Conversations stay with their saved project. Close it with or without Save, or
discard its edits while quitting, and the next opening restores every message,
draft, attachment, annotation, name, pin and archived conversation with the same
one selected. Discard drops design edits only. Deleted conversations stay deleted.
Save as takes the conversations to the new project. A reply that is still running
stops first and keeps its text. Messages still queued behind a running reply are not
kept. Keep the project open and show the reason when its
conversations cannot be stored. Trying again is enough once the cause is gone.
Report stored conversations that cannot be read, keep their file and open the
project without them.

A project without a saved location has nowhere to keep conversations. Closing it
always asks when it has a message, a draft, an attachment, an annotation or a named
conversation. **Save project** appears when the design is unchanged and says
“Discard deletes its conversations.” With unsaved work as well, Save changes says
“Discard also deletes its conversations.” Save chooses a location and keeps both.
Quit returns an unchanged project at the next start without asking.

After a restart, a saved project finds its folder again as long as the project files
are the ones it last opened or saved. Source lists the ordinary files read-only, the
Agent can read them, and opening the same file or example leads back to the open
project. Save asks for a destination, as it does for an import. If the files are gone,
the project opens from recovery without a location or an error.

If another editor changed the files, a project without unsaved edits continues with
the files on disk and keeps its conversations, drafts and selection. It is one project
in the rail, open as if chosen from Recent. Unsaved edits include a Source draft. They
stay open, and a notice says that the files changed and that Recent opens the new ones.
If the changed files cannot be opened, the recovered version opens with the reason in a
notice, and other projects continue.

Files that change after the restart open from disk beside the recovered project, which
keeps its design, unsaved edits and conversations. Whichever of the two closes first,
the next opening restores the conversations of both. If both are open without unsaved
edits, the next restart joins them into one project.
