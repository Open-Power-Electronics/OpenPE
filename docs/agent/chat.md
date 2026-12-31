# Chat requests and stream events

[Documentation](../README.md) · [Agent](README.md) · [API reference](../API.md)

The authenticated [HTTP routes](../api/http.md#agents-and-conversations) carry Workbench chat. See [Direct Mode](README.md#direct-mode-transport) for the separate text-only mode and [sessions](sessions.md) for continuation and steering.

[Chat requests and SSE](#chat-requests-and-sse) · [Chat attachments](#chat-attachments) · [Context at submission](#context-at-submission) · [Stream events](#stream-events) · [Context usage and compaction](#context-usage-and-compaction) · [Questions and turn limits](#questions-and-turn-limits)

## Chat requests and SSE

```ts
type ChatRequest = {
  provider: 'codex' | 'claude' | 'deepseek' | 'pi' | 'antigravity';
  prompt: string; // Nonblank, at most 16,000 characters.
  context: unknown; // Required. Native continuation requires a nonempty id of at most 128 characters.
  history?: unknown[]; // Complete eligible conversation in order for a full submission.
  nativeSessionOwner?: string; // UUID of the mounted Workbench conversation.
  continuation?: string; // Single-use 64-character hexadecimal credential; requires nativeSessionOwner.
  effort?: 'none' | 'off' | 'minimal' | 'low' | 'medium' | 'high' | 'xhigh' | 'max' | 'ultra';
  deepseekReasoningEffort?: string; // DeepSeek only. Requires an explicit model.
  model?: string; // Validated provider model identifier.
  sessionId: string; // Required; [a-zA-Z0-9-]{1,80}.
  capabilities?: boolean;
  requestTitle?: boolean; // Ask the same CLI response for a suggested conversation title.
  annotations?: AgentAnnotation[];
  files?: AgentFile[]; // See Chat attachments.
};
```

Chat requests reject unknown top-level fields. At submission the client combines the current accepted project snapshot with the sheet fingerprint and live observations in `WorkspaceContext`. See [context at submission](#context-at-submission) for snapshot preparation. `AgentAnnotation` is the bounded immutable screenshot/selection structure in [`lib/agent/annotations.ts`](../../lib/agent/annotations.ts); up to four annotations are accepted per message.

ACP images require the session's advertised image support. Unsupported attachments fail visibly. ACP model IDs are opaque select values with a 512-code-unit bound and no control characters. OpenPE preserves them through recovery and chat admission, rechecks membership in the new session and verifies the applied choice in the returned configuration before submitting a prompt. Pi provider-qualified IDs can contain nested namespaces, a leading `@` in the upstream ID and `+` suffixes, up to 512 code units in total. The [provider validators](../../lib/agent/providers.ts) also govern recovery and Direct Mode. Provider credentials, arbitrary executable paths and shell commands are not request fields.

Workbench can include up to eight explicit design references in `context.workspace.references`, in message order. Each has `kind`, `id`, `label`, `sheetId` and `sheetName`. IDs are limited to 128 UTF-16 code units and labels to 256. Sheet names and component values retain at most the first 256 code units. [Reference capture](../../context/agent-reference-context.ts) uses the accepted schematic hierarchy.

| `kind` | Identity and label | Additional field |
| --- | --- | --- |
| `component` | Symbol ID and displayed reference designator, including the unit suffix for multi-unit symbols | `value` |
| `net` | A member ID on the indicated sheet and the connectivity index's display name | `wireCount` on that sheet |
| `sheet` | Sheet ID and name | `componentCount` |

A net must match exactly one network by sheet, display name and the originally selected member ID. Adding a label preserves the binding only if the displayed name stays the same and the original member remains on that net. Preserve the chosen ID and refresh the wire count at submission. If connectivity cannot be indexed, reject net references while still accepting valid component and sheet references.

The service checks every field against the submitted project before including these records in either provider overview. Extra fields, mismatched records and stale targets fail admission. References grant no tool access. A full history replay retains earlier literal message text without resubmitting these records.

`context.workspace.projectFolder` holds the name of the chosen [project folder](../projects/API.md#project-folder), up to 255 characters and never a path. A turn with live tools then receives guidance to search the folder when a written requirement could constrain a change, and to cite the file and place it relied on. Without a folder, the field is absent and the prompt contains nothing about it.

Assembly attachments use `target: 'object'` and can include a `solid` element. Its ID is the native Model CAD object UUID. The snapshot records its name, shape, position, rotation, size, material, opacity and any colour override. Its board fingerprint and Assembly view fingerprint retain their existing meanings. The solid properties describe the capture time. Query the current Assembly state before editing a captured solid.

The host derives the controller reference from the validated project. PDF pages are loaded by explicit page queries. [Datasheets](../components/datasheets.md#submission-and-on-demand-context) owns the reference and page limits.

## Chat attachments

Workbench accepts up to four explicitly selected files per message in addition to the design annotations. [Agent file validation](../../lib/agent/files.ts) defines the extension list and exact payloads. Each file has a basename of up to 200 characters. Paths, hidden names, extra fields and unsupported formats are rejected.

- `{name, kind:'image', image:{dataUrl,width,height}}` carries a PNG using the annotation image bounds of 1,600 × 1,200 pixels and 1,000,000 data URL characters. PNG, JPEG and WebP inputs are limited to 12 MiB each, 40 megapixels and 16,384 pixels per side. The renderer sends a single re-encoded frame, reducing size as needed.
- `{name, kind:'text' | 'pdf-text', text}` carries nonempty UTF-8 text. All text attachments together may occupy 128 KiB. Supported text includes CSV, Markdown, JSON, source code and selected KiCad and SPICE text formats. These are literal references, with no import or execution.
- The authenticated PDF endpoint accepts at most two concurrent reads. A worker with a 160 MiB old-generation limit and a 20-second deadline extracts text from up to 64 pages. No original PDF is saved or sent to the provider. Extraction omits diagrams and has no OCR. Unsupported, oversized and textless documents fail without partial delivery. This route cannot resolve URLs, paths or reviewed datasheet identities.

PNG blocks follow design screenshots in file order. Prompt metadata identifies the matching image number. File names and text are untrusted data and confer no authority. The ordinary Chat and assembled provider limits still apply. Home uses the same file picker and validation for [new project drafts](../projects/home.md#home-layout). Direct Mode uses its own file picker.

## Context at submission

[Direct Mode](README.md#direct-mode) suspends each retained Core and capability host. Direct Mode frames selected file text for the provider and shares the question bridge. Workbench context capture, capability calls and proposal interpretation stay outside this path.

Workbench prepares the accepted project snapshot when a Chat submission or progressive observation first needs it. An accepted Source change invalidates that preparation. The snapshot is private to that Workbench and reused only for its exact current Core Source. Opening leaves Agent execution idle. Send combines the prepared design data with the current sheet, active view, selection, Source metadata and analysis status. Turns with a capability bridge read detailed presentation and analysis only through scoped queries. Turns without a bridge capture those observations at Send. Scoped queries read current state and return independent results. Inactive-project observations cannot capture another project's visible controls. A project switch while references load rejects the observation before visible controls are captured. [API](#chat-requests-and-sse) owns the validated provider projection.

Conversation drafts and user messages retain each selected design reference as a kind, sheet ID, object ID, label and starting offset. Recovery checks bounded, ordered, non-overlapping spans against the literal text independently of current object availability. Only explicit submission resolves the selected targets into [provider context](#chat-requests-and-sse). The picker and navigation use the originating project's accepted schematic pages. Neither grants access to other documents or modifies the design.

On a full submission, Send includes every eligible message from the active conversation in its original order. Failed replies are excluded, and stopped replies contribute their retained partial text. Prior attachments contribute only their metadata. Workbench keeps validated file snapshots with the originating draft or user message in conversation recovery. Reading files and restoring them through Edit never changes project data, undo or the dirty baseline. Only explicit submission includes their content.

A queued follow-up reads the conversation when it dispatches. On a native continuation, Send delivers the new message, current attachments and fresh bounded project context. The runtime can compact its own context. The Workbench transcript stays complete, and the per-turn tool bridge always receives new credentials. A native session can retain inputs and tool results already delivered within that conversation. [API](#chat-requests-and-sse) owns admission and invalidation.

For hierarchy or PCB group locks, Send supplies the current native design files to the local workspace validator. Only the semantic summary reaches the provider. With scoped tools, the initial overview includes sheet identities and counts, active view and selection, selected component identities and values, Source status, PCB and Assembly counts, analysis status and reviewed datasheet identity.

Read the smallest current query for the task, including `core.state` for revisions, `schematic.get` for a sheet, `layout.get` or `modelCad.get` for geometry, and `workbench.state` for current presentation and analysis. A Workbench prompt without a capability bridge retains the bounded active-sheet components, simulation fields, pin definitions and geometry-derived connections, selected-object geometry, view-specific PCB/Assembly summaries, reduced analysis observations and reviewed controller parameters.

Connection pin tuples are `[reference,pinNumber]`. Bounded collections report `total`, `items` and optional `truncated:true` at 256 entries, with selections taking priority. The layout attachment context carries the board ID, linked sheet ID and fingerprint. Project navigation lists, duplicate design summaries, native and Source draft text, artwork, copper geometry and preservation metadata stay outside these prompt projections.

The accepted PCB's pad placement overview includes up to 32 rules, prioritizes
the current Layout selection and identifies truncated collections. Prompt labels
are bounded to 96 characters. The Agent refreshes rules with `pad.rules.list`
when planning or changing pad placement through live tools.

### Agent actions

**Agent actions** starts a separate request with empty history, the current
sheet ID, the configured Agent, an optional prompt and the selected command
schema. It requests low reasoning effort when the cached model supports it.
The action limits discovery and queries, accepts at most one successful
command on the starting sheet and rechecks the original Core revision.
Cancellation or a view change blocks late edits. Each change is one undo step.

**Organize schematic** supplies bounded geometry and accepts `schematic.organize`.
The command routes to the final component and block positions once and checks
the project-wide net partition. **Assign tags** supplies bounded component,
sheet-local net and tag summaries and accepts only `schematic.tags.assign`.
It can request `schematic.drafting` for the sheet and `part.tags.get` for
components on it. A blank prompt asks for functional groups or current loops.

## Stream events

Chat frames use `data: <JSON>\n\n`, with comment heartbeats every 15 seconds. The public event union in [`lib/agent/chat-stream.ts`](../../lib/agent/chat-stream.ts) includes:

| `type` | Payload fields |
| --- | --- |
| `status` | `stage?`, `text` |
| `input-ready` | `runId`, `sessionId`, `token`; active same-turn text steering is available. |
| `input-accepted` | `requestId`, `sessionId`, `prompt`; native acknowledgment, emitted before subsequent streamed text/completion. |
| `text` | `text` |
| `text-delta` | `delta` |
| `text-replace` | `text` |
| `error` | `text` |
| `timing` | `timings` |
| `agent-info` | `model?`, `reasoningEffort?` |
| `context-usage` | `usedTokens`, `windowTokens?` for the current model context. |
| `context-usage-cleared` | No payload. Discard the previous usage report and any pending display update. |
| `context-compacted` | No payload. The provider confirmed a compaction during this turn. |
| `process` | `id`, `text`, `append?`; provider-supplied progress, separate from final response text. |
| `question-request` | `runId`, `sessionId`, `requestId`, `token`, `questions:AgentQuestion[]`. |
| `question-closed` | `requestId`, `sessionId`; invalidates an unanswered native request. |
| `capability-request` | `runId`, `sessionId`, `requestId`, `token`, `tool`, `arguments` |
| `done` | `outcome?: 'completed'/'failed'/'cancelled'`, `continuation?` for a qualifying completed Workbench turn |

## Context usage and compaction

Each turn attributes `context-usage` to the requested model until the service
reports a valid `agent-info.model`. When that ID changes, the renderer
immediately discards displayed and pending counts and uses the exact ID for
subsequent reports. Missing, invalid or repeated IDs and effort-only updates
do not invalidate a count on their own.
Apply the [provider model ID rules](../../lib/agent/providers.ts) without alias
resolution. Codex, Claude Code and unqualified Pi IDs are bounded to 200 ASCII characters. Provider-qualified Pi IDs can use up to 512 characters including the prefix.
DeepSeek Harness and Antigravity use the [ACP transport limits](sessions.md#titles-and-provider-output). In Workbench, each uses one `process` ID for consecutive thought chunks. The next thought after an OpenPE capability request or reply text starts a new block. Status and usage updates leave the block intact.

Both counts are integers in tokens. The range is 0 to 9,007,199,254,740,991
for `usedTokens` and 1 to 9,007,199,254,740,991 for `windowTokens`.
A missing or invalid used count suppresses the report. A missing or invalid
window leaves only the used count. Each report replaces both values.
The service uses the following provider data and excludes cumulative billing
totals, local estimates and compaction summaries.

- Codex supplies `tokenUsage.last.totalTokens` and `modelContextWindow` on
  `thread/tokenUsage/updated` for the active thread and turn. For that same
  thread and turn, `model/rerouted` supplies a valid `toModel` as a model-only
  `agent-info` update. The thread keeps its initial model for continuation.
  Early model, usage and compaction notifications share the pending
  event limit of 256 records and 2,000,000 UTF-16 code units in total.
  Replay matching notifications in order once the `turn/start` response
  identifies the turn. On full-history submissions without native continuation,
  `turn/started` can also identify it first.
- The service reports the model from Claude Code's `system` initialization
  message or the retained session on continuation.
  For both streamed `message_start` and direct `assistant` messages, the adapter
  reads the main reply's `message.model` and `message.usage`. It ignores subagent
  reports. A different valid model ID clears the adapter's previous count
  even if the message ID is unchanged. The adapter sends a model-only
  `agent-info` before any count for the new model.
  The model change leaves the continuation settings intact.
  Add `input_tokens`, `cache_read_input_tokens` and `cache_creation_input_tokens`
  only when all three are valid. Incomplete blocks of the same message keep
  its count while the model stays the same. A new message without a count
  after a tool call retracts any remaining count with `context-usage-cleared`.
  A successful result can only add `modelUsage[model].contextWindow` to the
  current count for the exact valid model ID on that report. Without a match
  the count stands alone. A result cannot restore an invalidated count.
- DeepSeek Harness and Antigravity supply `used` and `size` on the active
  ACP session's `usage_update`.
- Pi supplies `usage.totalTokens` on `message_update` and the assistant
  message in `message_end`, with `model.contextWindow` from `get_state`.
  Ignore zero placeholders and failed or aborted message endings. Pi's
  adapter retracts any outstanding count with `context-usage-cleared` at
  `agent_start`, `turn_start`, assistant `message_start` or `auto_retry_start`,
  before any waiting or retry status. A tool result leaves usage intact
  until the next request starts. Suppress duplicates within one assistant
  response and accept an identical count from the next response.

A `compacting` status only signals work in progress. Codex confirms a
`contextCompaction` item through `item/completed`, Claude Code sends a
`compact_boundary` system message and Pi returns a successful
`compaction_end` with a result. The current ACP sessions have no negotiated
compaction notifications. A change in usage cannot establish compaction.
Confirmation invalidates earlier counts. See [context usage in the composer](composer.md#composer-and-context-usage) for the successful-turn display rule.

## Questions and turn limits

User questions use the shared `AgentQuestion` shape in `lib/agent/chat-stream.ts`: `{id,header,question,detail?,options:{label,description}[],multiSelect}`. Codex enables `features.default_mode_request_user_input` only in the ephemeral thread configuration, leaving user configuration unchanged. Its `item/tool/requestUserInput` answers preserve question IDs and native `{answers:{[id]:{answers:string[]}}}`. Claude runs bidirectional stream-JSON with only `AskUserQuestion` enabled as a built-in tool; its `can_use_tool` control response passes the original questions plus answers keyed by question text. Every other control permission request is denied. DeepSeek uses its native `userQuestions` seam and canonical selected/custom answer items. Pi uses `openpe_ask_user` from the fixed extension. Antigravity uses the same question schema via the OpenPE MCP helper. These transports grant no document, file, shell or arbitrary network authority.

Each run permits 32 question batches, four pending batches, 1–4 questions per batch and at most eight options per question. Questions have at most 4,000 characters, detail 16,000, headings 100, option labels 200 and descriptions 2,000; each explicit answer has at most 16,000 characters. All questions require an answer; single-select permits one answer and multi-select at most nine unique values including custom text. Secret and permission-intent requests are rejected. No selection is submitted automatically; waiting for the user has no response deadline. Question tokens bind run/session/Origin and are revoked after one accepted response, native cancellation, Stop, disconnect or completion. Pending questions and progress are transient mounted conversation presentation, excluded from recovery, history replay, design and undo. A continued runtime retains the answers delivered to its native session according to its context management.

Runnable Agent turns have no OpenPE wall-clock or inactivity deadline after initialization, including silent model work, streaming, tool execution and user questions. Stop, disconnect, project/plugin lifecycle cancellation and provider failures still end the originating run. Codex/Claude startup and Pi state initialization are bounded to 30 seconds; their timer is cleared before model work proceeds. ACP initialization/session/configuration requests retain individual 30-second deadlines; `session/prompt` has no deadline.

Model discovery, query/observe delivery, steering acknowledgment and owned-child cleanup retain their separate bounds. Windows cleanup runs absolute `%SystemRoot%\System32\taskkill.exe /t` and throws when `SystemRoot` is missing or not absolute. A taskkill failure falls back to signaling the owned child handle if exit has yet to be observed. Node delivers direct process errors through the child process error handler. POSIX cleanup spawns that process in its own group and signals the group with `kill(-pid)`. These limits do not grant a runtime override field in Chat requests.

The current runners primarily emit incremental/replacement text; decoders also support `text`. A capability-request response goes to `/api/chat/tool-result`, not to a new document host. Closing the request cancels its originating provider stream and scoped capability bridge.

Steering is text-only, nonblank and bounded to 16,000 characters, with at most 32 distinct request IDs per run. Request IDs match `[a-zA-Z0-9-]{1,80}`. The input bridge rejects extra fields, foreign Origin/session/token, reused IDs with changed text and inactive runs. Identical retries share the original delivery/result and emit one acceptance. The token never grants project tools or native permissions. Codex uses `turn/steer` with the exact `threadId` and `expectedTurnId`; it never starts a replacement turn.

Native errors reject only the steering request, while the original response can continue. Explicit native rejection returns `code:'OPENPE_STEER_REJECTED'`, allowing a new identity on a later explicit retry. A 15-second acknowledgment deadline reports uncertain delivery without automatic reinjection; uncertain retries retain their original identity and late acknowledgments may still arrive before the turn ends. A failed queued steering attempt pauses the queue until explicit resumption.

Completion, cancellation and disconnect revoke the bridge. Other current adapters do not register same-turn input; their follow-ups use the renderer's normal queued Chat requests. The renderer captures fresh context at queue dispatch; queued entries and tokens never enter recovery. Browser-only Agent settings use `openpe.agent-settings.v1`; desktop settings use the authenticated service independently of workspace recovery.
