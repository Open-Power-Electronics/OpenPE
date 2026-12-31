# Tool activity and review cards

[Documentation](../README.md) · [Agent](README.md) · [Design](../../DESIGN.md)

The transcript shows proposed work, completed actions and questions separately. See [Agent tools](tools.md) for the conditions under which an action can execute.

[Tool activity, reviews and questions](#tool-activity-reviews-and-questions) · [Changes made during a turn](#changes-made-during-a-turn)

## Tool activity, reviews and questions

### Activity rows and batches

Every live OpenPE query, execute and observe request retains a compact activity row, including Auto calls. Work history preserves first-arrival order among provider progress and reply text when snapshots or results update; unresolved reviews are presented separately. Default rows are 26 px with 2 px vertical padding and no gap between adjacent rows, growing with the caption font size. Each row shows the capability name and state.

Use a magnifier for queries, an eye for observations and a wrench for commands. Completed and Applied use a small green completion mark with the full accessible state. Running, Needs review, Applying, Rejected, Call failed and Cancelled retain visible labels. A completed or applied call with a delivery failure shows Delivery failed and retains the execution outcome in its accessible description. Omit repeated transport names and per-tool timers.

Every tool batch starts folded in live and completed work. Its summary shows the tool-list icon, call count, status and trailing chevron. Expanding it reveals each call in chronological order under an inset rule. Both the batch summary and the individual call use the same height, insets and control positions. Show a completion mark when all calls in the batch succeeded.

Running tool icons use the profile accent. Running and applying calls show a circular spinner in the profile accent in the status slot. A new call entering visible live work shows at least one full spin in the group summary even when its result arrives immediately. An expanded live batch also shows the spinner on the individual call.

Text and accessible state reflect the actual result as soon as it arrives. Reduced motion keeps the icons static. Long names fit on one line with an ellipsis and retain their full text on hover.

The batch and individual tools share label typography and color. The batch status shows a warning icon for call or result delivery errors. Its tooltip and accessible text give the separate counts. Execution and delivery count independently when both fail on the same call. Rejected and cancelled calls retain their own row states.

During generation, each tool row retains its details and keyboard focus as calls accumulate. A new entry in completed history folds previously expanded history and returns focus inside the folding group to its summary. One activation expands the full batch in chronological order within the transcript. Tab moves directly from the summary to the first call. IME composition and key code 229 cannot toggle the history.

### Arguments and results

Expand a call to inspect Arguments and Results. JSON appears as key/value rows with indented nested fields. Plain text and previews cut within JSON display in the same bounded reading area. Previews retain their 6,000-character bound.

Arguments and Results each use a single heading with an inline information icon and Preview truncated when the displayed preview is incomplete. Arguments and Results omit the repeated operation name while their reading areas retain it in accessible labels. Truncated review arguments display the complete captured command in the Arguments reader while the capture is retained.

Pending and applying reviews always retain their captures. Older settled captures can be released to admit new reviews while their bounded previews remain in history.

### Review cards and retention

Pending review cards and applying commands stay outside both Work details and tool-history disclosures, after the latest reply, even when later tools run or the turn completes. Pending and applying cards show the operation description captured from validated command discovery as plain, wrapping text outside the parameter disclosure. Show pending and applying reviews on a bordered surface with visible Reject and Apply text buttons outside the tool-row disclosure. Use the error text colour for failed calls, delivery errors and issue totals.

A pending review never looks completed. During Apply, keep both action positions, label Apply as Applying and mark both actions unavailable without removing the focused button; repeated activation has no effect. When a focused review resolves, focus the next pending Apply in the same reply or its completed process header, falling back to the composer for an unfinished reply without a header. Other focus choices and hidden conversations stay untouched, and reveal does not replay restoration.

Settled rows return to compact history without repeating the description. Resolved reviews return to their chronological tool history. Delivery failures remain separate from the host execution outcome.

Activity is transient presentation retained with the mounted conversation, outside recovery, provider history, native design and undo. Retain at most 256 rows per conversation, pruning oldest settled rows while preserving pending reviews and in-flight calls. Never retain bridge tokens in activity. Keep message spacing tight and show the selected model in the composer, without repeating it under every reply.

Retained command reviews supply a compact pending-action count and Review button on a softly accent-tinted strip above the composer, sharing its centered readable width. Count only pending cards in this conversation; applying and settled actions leave the count. Review focuses the first pending Apply and reveals its card inside the conversation, or the action row when a tall card cannot fit. Pause following and reserve bottom scroll space so the floating Latest control cannot cover Apply/Reject.

Navigation preserves the current composer draft/selection and the editor/page viewports; it never executes, rejects or prepares a command, changes permissions or grants availability. Fenced proposals retain their existing reply Apply controls. If a focused entry disappears after its final pending card resolves, return focus to the surviving composer; hidden conversations and newer focus choices cannot restore or replay it. Composition and key code 229 cannot activate Review, Apply, Reject or Latest.

Pointer attempts during composition keep input focus. Require a fresh activation after navigation so a held key cannot approve or reject an action.

### Work disclosures and progress

During generation, the Agent header becomes a Thinking process disclosure when work appears. It starts expanded, with a chevron showing its state. It groups provider-supplied thinking summaries, intermediate reply text and tool batches in chronological order. Collapsing keeps receiving work and hides its controls while folded. A deliberate toggle pauses following and respects IME composition.

Live work starts expanded and scrolls with the conversation. The start of each answer section folds the process with a gradual fade that overlaps the answer entrance. The header can reopen it while that answer streams. A new work section starts expanded. Each new visible answer section enters with a soft fade and small rise.

While text streams, fade only the newest appended prose block, keeping the previous text and the line being extended stable. Revealing a conversation shows updates received while hidden without replaying the entrance. Completion, including Stop, fades the live work into one collapsed disclosure while the finished header settles with a soft fade. Reply and work motion follow the shared appearance preference.

If the live header or the disappearing process contained keyboard focus, move it to the completed Agent header without scrolling; drafts, other conversations and hidden panels retain their focus. Revealing a completed turn never replays that focus request.

The completed Agent header keeps the logo, provider name and elapsed time together on the left. The work disclosure chevron follows the header text. It turns down when the work is expanded. The header is the only disclosure row. Tool counts remain only on the individual tool-group disclosures. The entire header, including the timer, remains clickable and keyboard accessible with the Work details accessible name and a visible focus outline.

Missing timing omits the time without inventing a duration. Replies without process history use a static header. Completed work starts collapsed. When its retained tool batches include execution or result delivery errors, the header shows a muted Tool issues count at the right edge, with a tooltip and accessible description separating the two kinds.

Start the completed work disclosure and its tool batches folded, and retain focus on the activated summary. Pending reviews remain directly actionable outside the disclosure. Tool results do not override a user's disclosure choice.

In Workbench, a quiet pill aligned to the left below the Agent header places a circular spinner in the profile accent before the current status during context preparation, service connection and model activity when a running tool is not visible. Keep the spinner and status on one line for every Agent. Omit trailing ellipses from the source text. When the label exceeds the available width, truncate it with an ellipsis and show the full label on hover. The running status pill slides right into place on entry and slides left while fading when the status clears. A departing pill leaves the accessibility tree immediately. Use the actual provider status when available. Retire model status when visible reply text arrives, and prioritize outstanding question status. Direct Mode identifies replies by logo and name and shows the response status below its messages.

Outstanding unanswered questions show a static question icon and Waiting for your answer below the transcript. If all outstanding questions are being submitted, show the Signal E scan and Sending answers. Delivery failure returns to waiting and retains answers. Success, native cancellation, completion and Stop dismiss the question status when no requests remain. Completion and Stop retain elapsed time in the Agent header.

Assistant replies, intermediate text and execution/delivery diagnostics use neutral text colours even when a turn fails. A response error shows a compact, initially folded summary of at most two lines below any partial reply. A model connection reset uses a readable connection message. Expand the summary to inspect the literal response diagnostic. The full diagnostic stays outside the keyboard order while folded.

Tool error and Result delivery error appear inside the affected call’s disclosure above its arguments. The closed row summarizes the call or delivery status. Each diagnostic preserves literal multiline text in a focusable contained reader capped at 240 px or 35% of viewport height. Short diagnostics keep their natural height. Wrap long identifiers without widening the conversation, preserve blank lines and electrical symbols, and render markup literally. Diagnostic keyboard/wheel reading pauses following and stays within its own region at boundaries.

Expanded completed work has a quiet inset rule. Work details containing tool calls expand in the transcript. Work details containing only text keep a scrolling height capped at 360 px or 45% of the viewport. Work details content and each Work note provide keyboard reading targets. Scrollable readers use the shared quiet focus fill and native keyboard scrolling contained at their boundaries.

Running prose has no extra reading-region tab stops; collapsed or hidden work keeps its retained targets outside keyboard navigation. The latest reply text after the last retained activity stays outside the disclosure; replies without activity need no disclosure. Sanitize the complete reply before splitting presentation, keeping reserved title/proposal metadata hidden. Ordering anchors are transient, retained only for live process/tool records and excluded from recovery and provider history.

Progress is bounded to 128 blocks per mounted conversation and 128,000 characters per block, with explicit truncation; it never supplies a fabricated reasoning transcript.

Native details elements own completed-work and tool-history expansion. Browser-originated toggles and coalesced rapid changes update the retained presentation from the element's current state; the next pointer or keyboard activation responds to that actual state without an extra click. Completed work, folded tool history and individual tool details mount their bodies on first expansion, including a native opening.

Summary activation prepares the first body before the next keyboard action, so immediate Enter then Tab reaches its first focusable control; native openings retain the toggle-driven mount. Manual collapse keeps a visited body mounted and lets the native disclosure hide its controls from pointer, accessibility and keyboard navigation. Reopening retains nested tool disclosures, code-wrap choices and independent scroll positions; hidden bodies never overwrite their viewport with zero-size measurements.

New entries in completed tool history fold their batch before paint, preserving the summary and inspected tool details; an older queued native toggle cannot reopen that fold. Automatic turn completion creates a fresh collapsed work disclosure. These choices are transient mounted-conversation presentation, outside recovery, design data and undo.

### Pending questions

All runnable harnesses show pending questions in a shared panel directly above the active conversation composer. Keep the transcript, current composer draft and Stop control accessible. The question panel uses composer-aligned gutters, a bounded reading area, and a footer that stays visible while a long question scrolls. Multiple pending requests scroll within the panel.

Use the original headings and question wording, numbered headings and progress for batches, and full-row radio or checkbox targets with neutral hover and selected fills. Keep the Agent’s supporting detail visible and place each option description inline with its label. The custom field uses Custom answer or Your answer as its placeholder and has an accessible label. Preserve the transcript reading offset, the composer draft and independent editor viewports while the user interacts with the panel.

Question prompts serve as the visible legends, retain literal line breaks and wrap long identifiers within the card. They use 13 px at default typography with a 12 px floor. In batches, align the question number with the first prompt line. Submitted question text uses the same wrapping and line-break preservation inside the bounded receipt.

### Custom answers and submission

Custom answers use a labelled field starting at 36 px, growing with multiline or wrapped text up to 220 px or 30% of viewport height before scrolling internally. Shorter drafts shrink again; panel width and typography changes preserve text, focus and selection. Retain vertical resizing within the same height cap.

Enter and Shift+Enter insert line breaks without submitting. Ctrl+Enter or Command+Enter within an active, fully answered card invokes Continue through the same submission path. The shortcut preserves input while the card is incomplete, hidden, closed, composing or already sending, and repeated keys cannot deliver again.

Put selection instructions in the pending question group’s accessible description. Typing a single-choice alternative clears its selected option. Multiple selections and a custom answer can be combined. Keep the transcript scroll offset while the answer field has focus and background reply text grows.

A soft rule separates the question content from Continue and the answered count for batches. While a batch is incomplete, a crosshair beside the count focuses its first unanswered question and reveals it in the question panel. It cannot change a choice or submit. Remove it once all questions have answers. Show Sending once on the pending submission button.

Never preselect or automatically submit an answer. Continue requires an explicit answer to every question, synchronously claims one pending submission even when submit events repeat before a render, and resumes the originating run. Successful delivery keeps that card claimed; retryable failure releases it for an explicit retry. Retain answers/drafts through retryable delivery failures and session navigation.

### Answered and closed questions

Successful delivery replaces the form with a folded receipt. In Workbench, answered and closed questions sit under Question in the originating Agent’s thinking disclosure. Question uses the same compact disclosure layout as tool calls, with a question bubble on the left and a completion mark before the chevron after successful delivery. Direct Mode keeps the receipts in its transcript.

Expanding an answered question shows the complete literal questions and answers in a focusable Submitted answers region capped at 360 px or 45% of viewport height. List multiple answers to one question as separate bullets, preserving embedded commas and line breaks. Long receipts scroll internally and retain their position when closed and reopened; short receipts keep their natural height. Receipt scrolling shares the transcript reading-pause behaviour.

A retryable failure returns keyboard focus to Continue. A successful delivery returns focus to the composer and retains the receipt on the originating turn. A focus choice outside the sending form cancels that restoration. Hidden conversations do not restore or replay focus on reveal.

Stop or native cancellation closes the pending question and rejects late submissions. Closed questions remain folded in the originating turn. Direct Mode labels those disclosures with the question text. Expanded content shows the original prompts and choices, with selected choices retained and any custom drafts in focusable read-only textareas.

The archived reader contains scrolling. Users can select and scroll retained literal text with the keyboard; typing, stale change events and form submission cannot edit or deliver it. Native completion uses the same closed presentation. Native question requests cannot grant tool permissions.

### Question keyboard handling

IME composition, including 229, cannot submit or toggle disclosures. While an answer is composing, pointer Continue attempts preserve the field focus, literal text and selection without initiating delivery. Continue also blocks Enter/Space activation when the card still tracks composition or the native key carries composition/229, including a late confirmation after compositionend; textarea candidate input keeps its normal composition behavior.

Use shared theme/focus/field tokens and wrap at narrow widths or larger typography. Questions and progress remain transient conversation presentation.

## Changes made during a turn

Design edits made through Agent tools use the same project and schematic file unsaved indicators as manual edits.

After a Workbench turn ends, show **Changes applied this turn** below the reply
only if at least one tool command changed the design. Include the count and
one row per command in application order. Each row names the operation and its
target. Use the same unit suffix as the canvas and sent references for schematic
symbols and their fields. Distinguish assigning a footprint from clearing it.
Start with up to five rows expanded and longer lists folded. Keep the reader's disclosure
choice when later approvals append to the original reply.
The list records past applications, including edits made before Stop or failure.
Subsequent edits and editor Undo can change the design. Keep Undo in the editor.

Click a row or press Enter or Space to locate its target in Schematic, Layout
or Assembly. For a group, name the first changed object and count the others.
Locate the first surviving recorded object. If a longer group has no recorded
match, say that other members may remain. A change row follows a symbol into
an extracted sheet and keeps the eligible selection with Properties dismissed.
A sent reference stays tied to its original sheet and reports a missing target
if the symbol has moved to another sheet. Report a removed field as missing
even if its symbol remains. A board net opens Nets, clears the search and
highlights its row even without copper. Fit the net's routing in the viewport
or center a connected pad. Fit board graphics and zones to their current
extent. Use the drawn arc for its coordinates and zoom. Select footprint text
independently of its owner. A pad link inspects just that pad, respecting the
Pads filter, visible layers and both pad and footprint locks. Whole-sheet,
board and project operations open their sheet, board or root schematic.

Keep visibility and selection filters intact. The activated row reports
missing objects, blocked navigation and Assembly loading. Label the notice
**Last attempt** until another attempt in that list replaces or clears it.
Neither sent references nor change rows apply Source drafts or discard
Properties edits. Check Layout and Assembly Properties before switching
views and again on arrival. Include retained fields in collapsed
or hidden panels. If switching views would interrupt a pending Layout edit,
keep the current view and let the user wait or cancel the edit in Layout.
Once the editor accepts a change link, clear the previous Rule marker.
In the same view, keep the report open so the user can select the finding
again. Hiding the conversation or switching sessions preserves the current
selection and any Properties draft started after following the link.
Hidden conversations and composition, including key code 229, cannot activate
rows or toggle the list. See [turn summaries](tools.md#turn-summary)
for attribution and retention.
