# Conversations and transcript

[Documentation](../README.md) · [Agent](README.md) · [Design](../../DESIGN.md)

Use the [composer](composer.md) to send or queue a message. The [review controls](reviews.md) show actions taken during the turn.

[Agent conversation](#agent-conversation) · [Conversation list](#conversation-list) · [Conversation layout and scrolling](#conversation-layout-and-scrolling) · [Editing, retrying and stopping](#editing-retrying-and-stopping) · [Markdown, formulas and code](#markdown-formulas-and-code) · [Agent notifications](#agent-notifications)

## Agent conversation

Stack the Agent header, answer, cards and message actions with an 8 px vertical
gap. Within a tool review, use 4 px between the summary, description and
actions, and 8 px between detail previews. Adjacent action buttons use a 4 px
gap. Reply and review actions wrap while retaining their minimum control height.

The session header aligns with the project view strip and shows the current conversation title as a 15 px semibold heading. Select conversations through the rail or its [conversation list](#conversation-list). Clicking a project folder opens its newest unarchived conversation by creation order and reveals the conversation panel, retaining its messages, draft, annotations, pin and running stream. Pin order and the previously selected conversation do not affect this choice.

Folder navigation never creates a conversation; New session is available from the plus button at the right of the conversation header, the project context menu, the conversation list and the composer.

The header button focuses the destination input and is disabled during project close. Composer composition and key code 229 block activation. Subordinate rings switch existing conversations. Unnamed conversations provisionally use the first prompt/New session, compacted to at most 24 Unicode characters with an ellipsis when shortened, preferring a word boundary. On Send, the selected CLI is asked for a brief topic label in the same answer (prefer 2–4 words or 6–12 Chinese characters, at most 24 characters, retaining essential part numbers and electrical terms).

Accepted automatic titles use the same compact limit; manual names retain their full text.

The first valid title from a successful response replaces the provisional title in the header and rail and persists in recovery. Existing names, including manual renames during generation, always win. Invalid, missing, cancelled or failed suggestions retain the provisional title. Names retain their full accessible text. Messages/drafts/streams are independent; preferences are shared. Disable Agent switching for the running active session. Closing a saved project [keeps its conversations](../projects/home.md) for the next opening.

## Conversation list

Resting the pointer on a project folder for 400 ms replaces its name popup with
that project's conversations. The header shows the project name and a pin
button. Each unarchived conversation has a row with its full name, in the order
of the rail rings and with the same current and pinned marks. New session sits
at the bottom. The list opens without taking focus. It closes 250 ms after the
pointer leaves the folder and the list, or switches after the same delay when
the pointer moves to another folder. Passing over the rail shows only name
popups. Clicking a folder keeps its usual result and dismisses the list until
the pointer moves on a folder again.

Choosing a row matches clicking its ring and closes the list. Right-click opens
the conversation menu of that ring, with the list still in view. Rename closes
the list before its dialog opens. New session matches the project menu.

The popup sits 10 px right of the folder with the project name on the same line,
and grows out of the name popup it replaces. It stays inside the window and
below the caption. Long lists scroll between the header and New session and
open at the current conversation. Long names end in an ellipsis and show in
full on hover.

**Show conversations** in the project menu opens the list with focus on the
current conversation, or focuses the pinned column when it already shows that
project. Up, Down, Home and End move through the pin button, the rows and New
session. Enter and Space activate. Context Menu and Shift+F10 open the
conversation menu. Escape and Tab close the popup and return focus to the
folder. Choosing a row there moves focus to its ring. A popup opened from the
menu ignores pointer movement and closes on an outside click. Archiving or
deleting the focused row moves focus to its neighbour. Escape closes an open
popup before it can stop a reply. Menus and dialogs above the list close first.
Composition, including key code 229, cannot move focus, activate a row or close
the list.

The pin button turns the list into a column between the rail and the
conversation, on the rail's surface. The column shows the current project and
follows project switches. Its header lines up with the conversation header. The
choice covers the whole window and survives a restart. While the column is
visible, the current project's folder shows only its name, and other folders
still open their popups. The conversation and editor keep their minimum widths,
so the column needs a window of at least 1176 px. In a narrower window the list
works as a popup until there is room again. The column stays when the
conversation is hidden. Hiding the conversation in a narrower window does not
bring it back.

Home and Plugins offer the same popup, including on Home, where folders have no
rings. The column appears only in the editor. Without an open project there is
no list. Reduced motion opens the popup without a transition. Hidden project
editors never respond. Agent observations leave out the names in the list.

## Conversation layout and scrolling

The conversation heading, transcript and composer share a 4 px left inset from the navigation rail as the Agent panel resizes. The left Agent panel uses typography one pixel below the shared interface/content/code preferences: 15 px heading, 14 px messages/input and 13 px Agent names/controls/code at default settings, with a 12 px floor. Preserve user font-family/weight/style choices and relative size adjustments. Editor, Home and portalled menus retain their own shared typography; control targets and the 1.6 message line height stay unchanged.

The chat input starts at 44 px at default typography, grows with multiline or wrapped drafts up to 220 px or 30% of viewport height, then scrolls internally. Shorter drafts shrink it again; restored sessions, width and font changes use the same native content sizing. Once the input scrolls, Expand draft raises the limit to 520 px or 50% of viewport height. Collapse draft restores the usual limit.

Both actions keep the same input, return focus to it and preserve its text and selection. Expansion stays with the mounted conversation while its draft remains, including across navigation. An empty draft resets expansion. Composition cannot resize the draft.

Shift+Enter inserts a newline and a non-repeated Enter submits behind the normal composition gates. When questions share the panel with a draft, cap the input earlier while keeping Expand draft available. Bound the queue and attachment trays when stacked. Reserve reading space for the transcript and keep overflowing controls reachable within the composer area. The Home composer retains its own sizing.

### Empty conversations and suggested requests

Empty conversations offer editable prompts. Use compact rows of at least 36 px with a short muted dash centered on the first line. On hover or keyboard focus, extend the dash and reveal the 16 px insertion mark without shifting the text. Keep the mark visible on touch devices and always show the check for an existing line.

Let each full request use the available line width and keep each number with its unit on screen. Use ordinary spaces in the draft. Expose group names and insertion actions to assistive technology without visible headings or secondary captions. Show design examples for a blank project and circuit questions when there are schematic parts or board footprints.

With draft text or pending attachments, offer refinements instead. Append each on its own line, preserving existing text and attachments. An exact line already present shows a check and only refocuses the draft.

Disable additions beyond 16,000 characters. Activation focuses the end of the draft without sending. Composition and key code 229 block activation, and pointer attempts during composition keep input focus.

### Composer actions and focus

Activating Send, Queue, Steer or Stop returns focus to that composer before dispatch, without scrolling the conversation or changing a retained draft selection. A newly opened dialog or navigation keeps its own focus, and later streaming/completion never replays the focus request. Pointer actions during composition keep the input focused and cannot submit or stop.

### Long messages and reply status

User bubbles fit right-aligned neutral accent-strong surfaces with default on-accent text and literal line breaks. Messages taller than six rendered lines initially show a six-line preview with Show more / Show less; shorter messages omit that control. Measure actual wrapping as panel width and typography change. Each mounted message retains its expanded choice through conversation hiding, independently of other messages and outside recovery.

Expansion preserves literal text and attachments. Collapsing through the focused toggle reveals the complete six-line summary within that conversation when it fits, or the surviving Show more control in a shorter viewport, with a small inset against pixel rounding. Retain its focus and manual reading pause without moving the editor/page.

A hidden conversation or a newer focus choice cancels this reveal; background collapses do not reposition the viewport. Enter and Space toggle it behind composition and key code 229 guards; if reflow removes a focused toggle, return focus to its message without scrolling.

Assistant replies show the provider logo and name above the tool activity and reply body. Reply text streams directly without a redundant receiving status. The Agent header leads with the logo.

Elapsed time follows the provider name on its text baseline during generation and after completion, cancellation or failure. Omit Worked for prefixes and percentages. Failed replies show Run failed after the elapsed time with a soft error tint. On a work disclosure, include Run failed in its accessible description alongside any tool issues.

### Following new work

Scrolling up, including a small movement near the bottom, or selecting text within the current conversation pauses following. Manually opening or closing transcript disclosures, expanding a user message, wrapping code or interacting with bounded reading areas pauses following before layout changes. Keyboard and wheel scrolling inside work, tool previews, diagnostics, code and formulas keep the outer conversation at its reading position.

Clearing a selection or layout clamping after a collapse cannot resume a manual reading pause. Latest messages explicitly returns to the bottom and resumes following, focusing the current composer before its floating control disappears without changing the retained draft/caret/selection or moving the editor; deliberate outer-conversation scrolling back to the bottom also resumes.

If that scrolling removes a focused Latest control, return focus to the surviving composer without changing its caret/selection; hidden conversations and newer focus choices remain untouched.

Automatic completion and programmatic focus restoration preserve the current reading state. IME composition and key code 229 cannot activate the reading controls through keyboard input. Selections outside that conversation, including the composer and right editor, cannot pause its stream. Selection observation remains active-conversation-only and retains no selected text.

Conversation viewport resizing, including composer growth, and delayed content layout, including Markdown and disclosure changes, keep the latest output visible only while following; they preserve an existing reading position otherwise.

### Latest messages

Latest messages is an icon-only button with an accessible name. Keep the down arrow visible in every state. While the Agent is working, add three dots beside the arrow in a pill and describe the running state.

It floats from a zero-size sticky anchor inside the native transcript scroll container. The button uses a thin border and muted icon at rest. Scrolling and later transcript growth reveal it when the last transcript entry extends at least 160 CSS pixels below the viewport.

An explicit reading action such as opening a disclosure can reveal it sooner while content extends below the viewport. Text selection alone pauses following without revealing the button early. When the latest entry fits, hide the button and retain the reading pause. Measure message content independently of bottom padding, review clearance and the transcript minimum height.

If the bottom position would cover selected text, raise it to the nearest clear space within that viewport. When no space fits, temporarily hide it unless it holds keyboard focus. Clearing the selection restores the usual position. Its appearance/removal preserves the reading viewport and scroll range.

The transcript reserves space for the sticky control and any review clearance within the viewport. Wheel input over it uses the native conversation scroll/overscroll path in either direction, including continued input after the control disappears at the end of a gesture. Keep the editor/page viewports, focus and selections unchanged. A pointer event already claimed by composer composition cannot release a manual reading pause.

## Editing, retrying and stopping

Sent user messages offer Edit, including annotation-only messages. Allow the pencil control to sit beside a plain bubble when it fits and below the message otherwise. Reveal it on hover or keyboard focus and keep it visible on touch devices. Reserve its space to keep the message in place. In the focused empty composer, an unmodified, non-repeated Up Arrow recalls the most recent sent user message in the current conversation.

With the caret at the start of a recalled draft, Up Arrow moves to the previous message and places the caret at its start. With the caret at the end, Down Arrow moves to the next message and places the caret at its end, or returns to an empty composer after the newest message. The initial recall places the caret at the end. Text or attachment edits and hiding the conversation end history navigation and retain the current draft. Selections and carets away from the relevant boundary retain native navigation.

Edit restores the complete literal text and independent copies of the captured annotations into an empty composer, using its current Agent/model/effort/permission choices. Existing draft characters (including whitespace), pending attachments or input delivery make the action unavailable. Composition and key code 229 cannot activate it; a pointer attempt during composition keeps the composer focused. Restored captures retain their original identity, bytes and earlier-capture status rather than being refreshed.

The Edit button places the caret at the restored draft end and reveals its tail. Caret restoration only scrolls within the composer. A newer focus choice or hidden conversation cancels deferred caret restoration. Editing leaves the original transcript, design and queue intact and sends nothing until an explicit composer action.

In Workbench, a failed or stopped turn shows Retry beside Edit on the original user message. Keep both icons visible while Retry is present. Retry starts a new turn with the original text and independent copies of all captured annotations and files, including attachment-only messages. It uses Send’s current Agent, resolved model, reasoning effort, permission mode, project context and conversation history. Recheck only the original message’s design references against the current project. Revalidate the attachments together and report any missing or invalid capture without sending a partial message. Keep the original turn, draft, selection and pending attachments intact. Return focus to the composer before dispatch.

Hide Retry while the conversation is hidden, suspended, running or dispatching queued messages. Retrying leaves a paused queue paused. Apply the same availability and file-reading checks as Send. Pointer, Enter and Space activation respect composition and key code 229. Repeated activation cannot start a second concurrent turn.

Escape in the message input invokes Stop for its running conversation and preserves the current draft; idle, repeated or modified Escape has no stop action. Escape in menus retains normal dismissal, and composition events including key code 229 cannot stop generation. Stop works before text and with an empty next draft, cancels only that session/capability work, preserves partial text/drafts and rejects late proposals. Stop clears the running pill and shows “Generation stopped” as plain status text below any partial reply. Successful completion alone exposes fenced Apply. Live review state reflects actual execution and actionable errors; reviews are transient.

## Markdown, formulas and code

Wide code blocks and block formulas show a subtle cue at each edge with more content in that direction. Each cue follows its own horizontal scroll position and fades at the edge of the available range. Fitting content shows no cues. Keep the scrollbar, keyboard scrolling and selection available throughout.

Block formulas retain local KaTeX layout and accessible MathML inside a focusable Formula region capped at 360 px or 45% of the viewport height. Wide or tall formulas scroll within that region without widening the conversation; arrow keys use the native scroll area. Surviving formula viewports retain their scroll positions through hidden updates. Inline formulas stay in the text flow.

Response tables keep native table semantics and Markdown column alignment. Size columns to their content within the reply width and wrap long cell content. Table rows take their natural height in the transcript. Find reveals table matches through the transcript scroll area. Streaming and hidden updates retain mounted tables.

While a visible reply grows, reuse completed top-level Markdown blocks. Resume parsing only across a blank line in the original text after a paragraph, heading, table or closed code or math fence. Keep adjacent blocks together, including a table header and its pending separator. Keep lists, quotations, indented code and footnotes with possible continuations until the next independent break. Preserve blank lines inside open code and formulas. A formula that spans paragraphs must appear only once. After a correction, resume at the last unchanged break before the edit.

Use earlier definitions when reading link and footnote references. A URL used as a reference label must point to the defined destination or stay plain text while unresolved. Some references may stay literal until the reply ends. Update resolved references when their definitions change and remove links to deleted targets. Keep independent tables and code between a reference and its definition in place. When the turn ends, including Stop or failure, render the complete retained text together so references resolve as they do in a reopened reply. Preserve surviving table, code and formula readers and their reading state through this final render.

Code blocks show a quiet language header (at most 32 characters, or Code for unlabelled blocks), a Wrap code toggle. The language control folds and reopens the mounted reader by pointer, Enter or Space, with composition guards. Folded numbered blocks show their line count. Wrap and Go to line require the open reader. Reopening restores the same wrap mode and scroll offsets within current bounds. Folding pauses transcript following, retains focus on the disclosure and keeps the hidden reader out of keyboard navigation.

Blocks of 2–2,000 logical lines show a quiet line-number gutter that stays at the left during horizontal scrolling. Wrapped continuations keep their logical line number, and blank source lines count. Numbers are presentation only and stay outside selection and keyboard navigation. Larger blocks retain their unnumbered reader. Numbered blocks offer Go to line from the toolbar or Ctrl+G / Command+G with the code reader focused.

Validate against the current logical line count. A successful jump highlights the target and focuses the reader, preserving horizontal position. Reveal the line within the code reader and, if needed, the conversation. Escape returns to the previous control. Hiding the reader dismisses the dialog.

Composition cannot open or confirm it. Code starts unwrapped; wrapping visually breaks long lines and identifiers within the same bounded scroll area, without changing literal code, indentation or line breaks. Each mounted block retains its wrap choice through streamed updates and conversation hiding; other blocks remain independent. Wrapped and unwrapped modes retain separate scroll offsets within that mounted block. Returning to a mode restores its earlier viewport, with native clamping to the current content bounds.

Hidden Wrap activations cannot change the mode or overwrite retained positions with zero-size measurements.

These offsets are transient presentation, outside recovery and design data. The toggle supports pointer, Enter and Space, with composition and key code 229 guards. Inline code stays inline. Long code scrolls within a focusable block, capped at 360 px or 45% of viewport height, without widening the conversation. Focus anywhere in the Agent conversation, including code controls, cannot invoke design undo or schematic tool shortcuts. Explicit project Save remains available through its existing global handler; composition and key code 229 block that handler.

Lazy-load local Markdown/KaTeX at first visible assistant reply, including visible recovery; filtered plain text serves loading or initially hidden replies. Conversations hidden by session/project navigation, Home or a collapsed Agent panel keep receiving raw text, questions, tools and completion state while retaining already mounted Markdown without reparsing streamed updates. Newly mounted hidden text parts stay plain until revealed. Reveal consumes the latest raw text and preserves surviving code-block scroll state.

Live display clocks stop ticking while hidden and recompute elapsed time from the original start when shown; provider execution, queues, capability gates, cancellation and final timing remain current and unchanged. Support bounded GFM/code/math with contained overflow. Parser-generated footnotes retain reference/return links and accessible descriptions scoped to each mounted Markdown section, including repeated references.

Pointer or Enter navigation focuses the matching local note/reference and reveals it through the conversation reading areas, pausing following without changing the page fragment or scrolling the editor/page. Composition and key code 229 cannot activate these links. Authored relative/local links stay inactive.

Reply links, Edit, Wrap code and transcript disclosures use their existing neutral hover fill for keyboard focus; focusable code, formula, tool-preview and answer reading areas use that fill to identify the keyboard scroll target. User text stays literal; disable raw HTML/remote images/unsafe links/KaTeX trust and preserve raw response/formula source.

## Agent notifications

**Settings → Agents → Agent workflow → Agent notifications** is a desktop
switch, off by default and shared across Workbench conversations. An enabled
turn can send one system notification while the window is in the background
or its conversation is hidden, including Home, another project or session,
and a collapsed sidebar. Use the current conversation title and only the
applicable status, “Turn completed.”, “Turn failed.”, “Waiting for your answer.”
or “Waiting for your approval.” Pending questions and unapplied changes take
priority over completion. Stop and restored history stay silent. Returning
to the conversation before delivery cancels the alert. Changing the setting
or hiding the conversation never replays an earlier status.

Delivering an alert preserves keyboard focus. Clicking it brings OpenPE
forward. With no modal dialog open, immediately reveal the conversation
in its project's sidebar. Otherwise, keep the current project, conversation,
draft and focus intact until the user closes the last modal. Then reveal
the conversation from the most recent valid click. Turning off notifications
cancels the pending switch.

Settings shows reported denial, unsupported notifications or delivery failure.
When permission is unknown, the switch’s accessible description directs users
to system settings. Never request
permission repeatedly. [Electron bridge](../api/electron.md) owns
title freshness and delivery limits.

[Panel find](../design/panels.md#panel-find) searches the rendered transcript. It keeps the composer draft, disclosures and Preview viewport. It scrolls the matching rendered containers into view and leaves other readers in place. Revealing a match pauses following until the usual reading controls resume it.
