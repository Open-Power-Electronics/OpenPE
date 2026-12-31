# Message composer and context

[Documentation](../README.md) · [Agent](README.md) · [Design](../../DESIGN.md)

Choose references, attachments and a model before sending. For the submitted data and validation limits, see [chat requests](chat.md).

[Composer and context usage](#composer-and-context-usage) · [References and slash commands](#references-and-slash-commands) · [Attachments and model selection](#attachments-and-model-selection) · [Project folder](#project-folder) · [Queued messages and steering](#queued-messages-and-steering)

## Composer and context usage

Composer is one rounded surface with permissions on the left and model, effort and message actions on the right, even at minimum width. Settings → Agents owns Messages sent while running. Queue (default) sends follow-ups in order after successful completion. Steer injects text into the active Codex turn without interrupting it. Other Agents, connecting turns and attachments use Queue. No mode picker appears in the composer.

The composer shows one primary action. During a run, an empty draft shows Stop, text shows Queue or Steer, and any file or annotation shows Queue even without text. Stop returns when the draft has no non-whitespace text or attachments. In Direct Mode, a text draft shows disabled Send until the current run ends. [Escape](conversations.md) can still stop a run while preserving the draft.

Send, Queue, Steer and Stop use the same 32 px circular button, profile accent and focus treatment at every width. Their icons are an up arrow, a list with a plus sign, a turning arrow and a solid square, respectively. Each button has a tooltip matching its accessible name.

A paused queue with a new draft shows Queue without Stop. Show remaining text capacity in the last 500 characters of a Workbench draft and indicate the limit when full. The compact permission menu fits its content and uses 4 px popup insets and 6 px vertical row padding. The menu shows **Review changes** and **Auto-approve**. Each option’s accessible description explains its effect. The permission trigger uses a checked shield in the profile accent for Review and a yellow exclamation shield for Auto. Keep its 30 px target transparent and borderless.

Hover and the open menu emphasize the shield stroke.

Keyboard focus uses a quiet outline. Queries, observation and presentation/session controls execute directly in Review; file drafts, design edits and file writes require Apply/Reject confirmation. Agent navigation cannot implicitly apply pending Source; source.apply is a separate reviewed change. Review cards capture immutable arguments against the current project state; mode changes never run old cards. Fenced proposals retain submission mode.

The Workbench composer shows Context usage beside the model picker when the
current conversation has a report for the selected Agent and model. Start each
turn with the requested model. If the Agent reports a different model, clear
the indicator and wait for a new count for that model. Leave the picker
unchanged. Switching the picker hides or reveals the latest count according
to the exact model ID.

Show the percentage of the reported window used, or the used token count alone
when the window is unknown. Hover and keyboard focus reveal exact counts in tokens.
Keep this read-only indicator separate from the draft character limit. Clear
it when a turn starts, including Retry, and on confirmed compaction, Stop or
failure. Updating the count preserves focus. If the focused indicator
disappears, return focus to the same visible composer without scrolling or
changing its draft or selection. Respect newer focus choices and never replay
the return when a conversation becomes visible.

After a tool call, show usage for the new Claude Code or Pi response only
when it has its own count. Incomplete blocks of the same Claude Code message
keep its last complete count only while the main reply uses the same model.
Ignore models and counts reported by Claude Code subagents. Pi also clears
usage when an automatic retry starts. Hide the indicator through missing
reports and Pi's zero placeholders. A fresh count can equal the previous one.

Compaction in progress is a temporary status. After a successful turn with
confirmed compaction, show one quiet Earlier context compacted divider above
that turn's Agent header. A retried turn needs its own confirmation.
Keep the original transcript intact. Usage and dividers stay with the mounted
conversation through navigation and remain outside recovery, history replay,
design and undo.

## References and slash commands

The [SPICE file request](../components/properties.md#choose-a-spice-model-file) in Schematic Properties adds a normal component reference to the active draft. The same Send checks apply.

In the Workbench composer, `@` opens a list of accepted schematic components, nets and sheets. Use the reference shown on the canvas, including the unit suffix for multi-unit symbols such as `U1A` and `U1B`. Show the object type and owning sheet for components and nets. Distinguish sheets with the same name by their hierarchy and, when needed, their filenames. If connectivity cannot be indexed, explain why nets are unavailable and keep components and sheets selectable.

Filter by typing, with prefix matches first. Keep the first 64 matches and indicate when more are available. Preserve the highlighted object when a project edit reorders the list. If the match disappears, clear the highlight and require another choice. Click or use Up, Down and Enter to insert a literal `@label` at the caret. Only a chosen match carries an identity.

A comma, ellipsis (`…`), em dash (`—`) or en dash (`–`) can follow a reference without a space. Keep the inserted space before an opening parenthesis or an operator such as `+`. Editing or extending a label removes its binding. Choose again for names such as `@SW-OUT` or `@SW.OUT`. Replacing selected text clears overlapping bindings even when the pasted text looks identical.

A single hyphen unlinks the reference immediately. Smart punctuation restores the link only when typing a second consecutive hyphen at the same position converts the pair to `—`. Other edits, moving the caret, changing the selection, losing focus, switching conversations or starting composition (including key code 229) cancel this opportunity.

Keep [up to eight references](chat.md#chat-requests-and-sse) through draft changes, Edit, recall and recovery. During a run, references use Queue. Recheck only targets that are still linked before sending or queueing and again at dispatch. Explain a missing or renamed target and retain the draft or pause the queue with the entry intact.

Underline references in sent user messages. Use the picker's sheet description in each link's accessible name and hover text, including the owning sheet for components and nets. Activating a link focuses the destination canvas and selects eligible geometry for a component or net. A sheet reference fits the drawing even on a return visit. Ordinary sheet navigation retains the saved viewport. Respect pending edits, visibility and selection filters. Stale references cannot redirect to another object with the same label.

At the start of a line, `/` lists conversation commands. `/new` uses New session, including reuse of an existing idle conversation, and focuses the destination input. While a project closes, disable `/new` across the workspace and explain why. Keep the command in the draft if the workspace declines the request. `/stop` uses Stop generation during a run. Show unavailable commands with a reason, including `/compact` while OpenPE cannot shorten the conversation context on demand. Choosing an available command removes just the command text and preserves other draft content. Neither picker submits a prompt. Keep focus in the input. Escape dismisses the picker before Stop. Hide both lists during composition and when the conversation is hidden. Composing keys, including 229, cannot open a list or confirm a choice.

## Attachments and model selection

In the Home and Workbench composers, the 30 px **Attach files** button shows a plus sign to the left of **Agent permissions**. Accept a multiple selection, a file drop on the composer or pasted images in the message field. Preserve ordinary text paste. A selection succeeds together or leaves the draft unchanged. Block submission while reading files. Escape still stops the current run. Place files in the attachment tray with a thumbnail or document icon, filename, image dimensions or text length, Preview and Remove. Label extracted PDF text explicitly. File previews use the shared wide compact Dialog to display the actual outgoing image or literal text. Sending files without a typed prompt is allowed. Files use Queue during a run and survive Edit, history recall and session changes. The queue count includes both files and annotations. See [Chat attachments](chat.md#chat-attachments).

Pending annotations stack as compact rows in a subtle rounded tray above the composer input, with the input surface in front below. Each row shows a 28 px screenshot, a single-line comment and a right-aligned Remove action. Stale rows show Earlier capture with a detailed accessible description. Open a row for its full comment and capture details; sent-message attachments retain readable thumbnail-and-text rows.

Removing through a focused pending-attachment Remove control moves focus to the following item, or the previous item when removing the last row. Removing the final capture returns focus to the surviving composer before the tray unmounts, preserving its literal draft, caret and selection. Reveal surviving controls only within the attachment tray. Background changes, newer focus choices and hidden conversations cannot restore or replay this focus.

Composition and key code 229 cannot open/remove pending captures; pointer attempts while composing retain composer focus. The annotation dialog retains its own comment-composition and cancellation gates.

Send starts with the current project context and explicit user attachments. Scoped Workbench tools can read reviewed controller parameters and individual PDF pages as needed. A Workbench turn without a capability bridge receives the reviewed parameter excerpt with source locators. [Datasheets](../components/datasheets.md#submission-and-on-demand-context) owns reference access.

Use official transparent Agent marks, with attribution. Monochrome follows the actual background. Claude, Pi and Antigravity retain official colours. List Codex, Claude Code, DeepSeek Harness, Pi and Antigravity CLI even when unavailable. Detection and version never imply sign-in. In Settings, show only the version number below each name when known. The right-hand icon exposes detection status on hover and through its accessible name, including unverified sign-in for available CLIs. Agent rows use 24 px marks and reserve 24 px for status.

### Model and effort controls

One compact button beside Send shows the current model and, when available, its reasoning effort. Every Agent uses this picker. The popup aligns to the right edge of the button within the viewport and prefers an 8 px gap above it. Both views use the same 208 px width where the viewport permits. Switching views changes only the panel height and keeps the edge nearest the trigger fixed. The effort controls have 6 px vertical insets.

A compact, centered button shows the current strength above the model name. Clicking either line replaces the button and slider with the model list inside the same panel. Selecting a model returns to the controls in the same panel. The arrow and **Choose model** label form one full-width Back button that stays above the scrolling list. Clicking anywhere on that row or pressing Escape returns without changing the model or effort. Selecting a different model focuses its adjustable slider so the arrow keys work immediately. Reduced motion skips the transition. The 12 px track sits inside a 30 px control and has one tick per supported choice in the advertised order. Clicking, dragging or using Arrow keys, Home or End applies a choice and leaves the popup open. A single supported choice shows one fixed tick. With no usable effort options, opening the picker starts at the model list. After selection the model button stays available, and the slider appears only when the model provides effort options.

Model lists wrap long names and show up to five rows before scrolling. The selection check sits in the left column, aligned with the Back arrow. Model names align with **Choose model**. Arrow keys navigate model choices and Enter confirms. Escape closes the model list or the popup, Tab moves through the controls and exits, and an outside click dismisses.

Preserve saved choices on failure. Show the current catalog model or Choose model.

### Provider catalogs and defaults

The composer shows concrete chat models advertised by the selected Agent. Omit the Codex service entries `gpt-reserve` and `codex-auto-review` and any model that explicitly excludes text input. Keep other model IDs even when effort information is missing. Show the exact ID beside a name shared by multiple choices in the same Agent. A saved or default ID outside this list cannot select a substitute.

At startup, load the selected available Agent’s model catalog once. Load another available Agent’s catalog on first selection. Home, projects and conversations share those in-memory results for the current window. Opening the picker uses the shared catalog and shows a loading row while its initial request is pending. Preserve the draft and saved model choice.

Claude lists concrete model IDs and omits Default and unresolved aliases. Codex, Claude Code, Pi and Antigravity remember separate effort preferences. Codex, Claude Code and Antigravity start at Medium, and Pi starts at High. Their controls show each supported native effort.

When the current model lacks the saved value, use that Agent’s default if offered, then the first supported effort. Retain the saved preference when switching models or Agents. Usable catalog effort choices display the concrete selected strength in the shared button. A listed model with no usable effort metadata can send without an effort override.

Send and Queue capture the picker’s resolved model ID and any supported effort. Antigravity loads the selected model’s advertised thinking levels on demand. DeepSeek displays the selected model’s native Reasoning effort options and labels when the Harness advertises them. The initial choice follows the Harness unless an explicit saved choice matches the current model and remains available.

Provider default is selectable when advertised. Changing the model loads its effort options on demand, and Send waits for the selected model’s options. Failed loads are retryable.

### Detecting providers and handling errors

Unavailable adapters disable execution, model and effort controls. During blocking model discovery, the empty draft shows Loading models… in place of its usual placeholder. With a draft present, the model field shows its loading label. When discovery succeeds and requires an explicit model choice, the empty draft shows Choose an available model to send.

With a draft present, the model field shows Choose model. These prompts share the normal placeholder area without adding a row. The composer shows the current availability reason below its controls when discovery fails or yields no usable reasoning options. A saved model absent from the catalog stays in preferences and the field shows Choose model until an available model is selected.

An unfinished startup probe stays pending while completed Agents become available independently. Successful redetection in Settings invalidates the catalogs and reloads the selected available Agent. An interrupted scan leaves missing statuses unknown. If the selected Agent is unavailable or its scan failed, **Agent settings** opens the Agents section for another check.

**Retry models** reloads just the affected Agent after a discovery failure or an empty list that blocks sending. Home keeps project creation available and offers retry through the model error icon. **Retry reasoning options** requests the selected model's exact options. Neither action submits the draft or changes the saved preference.

Agent settings respects composition and returns focus to the draft before opening. Composition also blocks opening the model and reasoning effort menu. Home Start project remains available independently of Agent discovery because it only creates a local project with an [unsent draft](../projects/home.md#home-layout).

## Project folder

A project can have one [project folder](../projects/API.md#project-folder) that the Agent can search and read but never change. The first row of the composer then shows Reads, a folder icon and the folder's name. Keep the row on one line, shorten a long name with an ellipsis and show the full name on hover. The X at its end is named Stop using project folder. It gives the folder up at once, even while a turn runs, and returns focus to the composer with the draft intact. A folder that cannot be found keeps its row and adds Folder not found until it is back. The same place says Git not found, Git cannot read it or Ignored by Git while its files stay private for that reason, with the remedy on hover. Without a folder there is no row.

List the files the Agent read in a turn between the answer and its review cards, so they can be checked before Apply. The heading gives their number, such as **3 files read from the project folder**. Each row names a file and the places read: lines of text and Word documents, pages of a PDF, or a sheet and its rows. Join adjoining ranges, as in Lines 3–12, 40–42. Wrap long names inside the row. Start with up to five files expanded and longer lists folded.

Show the list when the turn ends, or together with the first change to review while the turn still runs. Count a read only when its result reached the Agent. Listing, searching, failed reads and claims in the reply add nothing, and a turn without a read has no list. Stop and failure keep the files read until then. The list stays with the mounted conversation, outside recovery and provider history.

Each listed place opens the file read-only in Source: text at its lines, a PDF at its page in the PDF viewer, and Word and Excel files as extracted text, where each line of a sheet is one row. Mark the cited lines and keep focus on the place that opened them. The file covers the project files in Source without joining their list. Its toolbar shows the file name before its folder, the full name on hover, and Show in file browser. It has no Apply, Save, draft or undo. Back returns to the previous view, and pending Source drafts stay as they were. Long lines wrap.

Check the folder, its rules and the file again on each opening, on return to the window and when the choice of folder changes. A changed file shows its current content under a note that the lines, pages or rows may have moved, and marks none. A file that is missing, ignored or private, or was read in a folder the project no longer uses, shows only the reason. Never show a file of the same name from another folder.

Composition, including key code 229, and a held key cannot give the folder up. Composition cannot toggle the list. Hidden conversations cannot activate either control or take focus when the row leaves.

## Queued messages and steering

Queued messages form an inset tray connected to the composer above its input, using neutral surfaces, a one-based position, a single-line text preview, a Steer action, a trash icon and a More menu with Edit message / Send next. Truncate only the message text with an ellipsis. Keep the paperclip and attachment count visible on the same line and include the count in the preview button description. Use the same upward turn arrow for Steer in the queue and composer.

### Queue preview and focus

Activating its text opens a read-only preview of the full literal message and an independent snapshot of its captured annotations. Long text has a focusable scroll area capped at 360 px or 45% of viewport height. Attachment-only entries show their captures.

While a message with attachments is queued, its preview explains why Steer is unavailable. Preserve draft text, selection and queue order during inspection. If the item leaves the queue, keep the open snapshot with No longer queued status. Closing returns focus to the opening row or to the composer when the row has retired. Hiding the conversation dismisses the preview.

Deleting via a focused Remove control moves focus to the following item's Remove control, or the preceding item when deleting the last row. Each keyboard removal requires a fresh key press so holding Enter cannot remove the next row. When the queue becomes empty, focus the current composer without changing its draft or caret/selection. Reveal the focused control only within the queue's own scroll area. Background removals and newer focus choices never trigger restoration or move the conversation/editor.

### Steering and queue limits

Steer promotes one text-only queued item into its originating active Codex turn and removes it only after native acknowledgment. Accepted steering messages append to the conversation after the response already in progress, preserving acceptance order for multiple inputs. Unavailable steering stays disabled.

Edit restores the message and annotations only when the draft has zero characters and no attachments, then focuses that conversation's input with the caret at the end and the draft tail visible. Focus restoration does not scroll the conversation or editor, repeat on streamed updates, or transfer to an inactive session.

Retain at most 16 queued messages, each bounded to 16,000 text characters and the normal annotation limits. Stop/failure pauses the remaining queue; Resume queue explicitly restarts it. Mounted sessions retain their own queue through navigation; queues are transient and do not survive reload or project closure.

The shared default behavior persists separately from project recovery.

### Queue input and composition

The composer tracks compositionstart/compositionend as well as native isComposing and key code 229. Active composition cannot send, queue, steer or stop through its keyboard or pointer actions even when a key event omits its composition flag.

Queue Preview, Remove, Steer, More and Resume controls use that same active-composition gate; blocked attempts retain composer focus, draft selection, queue contents/order and the paused state without opening a menu or starting delivery. Preserve intermediate text literally without smart-punctuation transforms; normal actions and punctuation resume after compositionend. A pending punctuation caret update cannot move a newly composing or changed draft.

### Continuation after steering

When Codex confirms every Steer request and finishes successfully, the next
Send, queued message or Retry can continue the same native session. If Codex
confirms only some requests, the next submission replays the eligible history
in order. Only confirmed instructions appear in that history. With no
confirmations, a successful reply remains eligible for normal continuation.

After an accepted Steer, sending a draft from Edit on a sent message
replays the full eligible history. This applies whether the user chose Edit
during the reply or after it finished. The draft remains an edit through text
changes, including clearing the field and undoing the deletion. Retry leaves
that draft and its edit status intact. Recalling a message with Up Arrow
replaces the draft. The original messages stay in place.
