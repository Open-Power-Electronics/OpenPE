# Provider sessions, models and steering

[Documentation](../README.md) · [Agent](README.md) · [API reference](../API.md)

[Chat requests](chat.md) define the fields sent with a turn. A continuation and a queued follow-up use the same project and provider gates.

[Provider sessions](#provider-sessions) · [Models and reasoning effort](#models-and-reasoning-effort) · [Conversation continuity and steering](#conversation-continuity-and-steering) · [Titles and provider output](#titles-and-provider-output)

## Provider sessions

Codex requires a supported stable 0.x app-server from 0.170.0, a confirmed ephemeral thread and a reported positive model context window. Claude Code requires 2.1.332 or later and an enabled native auto-compaction state, checked each turn. It keeps the runtime in memory and rotates the scoped MCP connection between turns. Pi requires private session-file support. Each turn checks the session ID, private file, model, effort and automatic-compaction state through RPC. DeepSeek Harness requires proof of enabled compaction when its isolated ACP session starts. Antigravity does not expose a verified automatic-compaction setting. Long conversations can reach the provider context limit. These checks do not change provider settings on disk.

All five adapters keep the original process for qualifying Workbench turns. DeepSeek and Antigravity reuse the live ACP session after an end-of-turn response. Pi waits for successful settlement and checks the same private session before sending another prompt. No process is shared across conversations. A stopped, failed or unavailable process cannot receive another prompt. Model discovery and Direct Mode use separate short-lived processes.

The DeepSeek patch, Pi extension and Antigravity MCP helper keep a fixed tool set for the session. Immediately before each prompt, the service writes the validated loopback endpoints and single-turn credentials to an exclusive temporary file encrypted with AES-256-GCM using a fresh nonce and a process-specific key supplied to the helper. Each invocation reads and authenticates one binding before dispatch. The service removes it at settlement and revokes the underlying bridges. Missing or invalid bindings reject calls. Idle processes have no active bridge.

An unavailable or mismatched continuation returns HTTP 409 with `code: 'OPENPE_AGENT_CONTINUATION_UNAVAILABLE'` before model execution. Workbench then makes one full submission. Once a resumed turn is admitted, any runtime failure is shown as that turn's failure.

Antigravity reads the ACP `model` select and the current model's `thought_level` select. Exact-model queries switch only the discovery session and preserve the original catalog default. An empty `efforts` array leaves the native level unchanged. The adapter verifies each requested model and thinking level against the returned ACP configuration before sending text or images.

## Models and reasoning effort

Reasoning effort values are native provider settings, defined once in
[`lib/agent/providers.ts`](../../lib/agent/providers.ts) and generated for the service.
Chat admission rejects values outside the selected provider's protocol: Codex
accepts `none/minimal/low/medium/high/xhigh/max/ultra`, Claude accepts
`low/medium/high/xhigh/max`, Antigravity accepts `none/low/medium/high/xhigh/max`, and Pi accepts `off/minimal/low/medium/high/xhigh/max`.
DeepSeek uses the separate native selection field. `none` and `off` are distinct values,
never translated aliases. These sets bound the protocols; each model can support
fewer values. Model discovery returns `efforts?: ReasoningEffort[]` per model;
an empty array means no effort control, while an omitted field means its support
is unknown. A selected model with unknown effort support uses the native setting. The composer sends the exact resolved model ID, including a selected catalog default, and queued messages retain that ID. On switching to a provider without a remembered choice, Codex, Claude Code and Antigravity start at `medium` and Pi starts at `high`. The composer resolves that preference against the selected model as defined in [model and effort controls](composer.md#model-and-effort-controls), and the submitted native value reaches the provider unchanged.

Each catalog holds at most 4,096 model IDs. Claude and Pi accept up to 4,096 source entries. Prompt-free Codex, Claude and Pi catalog records are limited to 16,000,000 UTF-16 code units. For Pi only a successful matching `get_available_models` response can exceed the ordinary event limit.

Codex and Pi request the effective default alongside the catalog. A complete list waits up to 1.5 seconds for a missing default response within the discovery timeout. If that response stalls or the CLI exits normally while it is pending, the picker keeps the list without guessing a default. An abnormal exit during that wait fails discovery. Repeated Codex and Pi IDs keep the first label, any text restriction and the common explicitly advertised effort choices.

Codex discovery requests pages of 100 with `includeHidden:true`, up to 64 pages and 8,192 source records. A repeated cursor, incomplete page sequence or exceeded bound fails the request. Codex retains the recognized values from `supportedReasoningEfforts` without excluding models that omit effort metadata or offer only unrecognized values. Only an explicit `null` model in the effective configuration permits a text-capable `isDefault` recommendation. A Chat request without `effort` leaves the native Codex setting in effect.

Claude discovery
uses a bounded, initialization-only `--bare` control session with empty tools
and MCP configuration and no session persistence, so hooks, plugins and prompts
cannot run. It uses the returned `resolvedModel`, or an already concrete native `value` when that optional field is absent, as each selectable ID and label. Omit unresolved aliases. A Default row that resolves to a concrete ID contributes that model only if no ordinary row supplies it. Ordinary declarations take precedence because Default can describe different automatic effort controls. IDs retain provider prefixes and context-window suffixes. Duplicate declarations of the same kind must agree on effort metadata. Malformed resolutions, conflicting efforts and catalogs with no concrete models fail visibly. The picker has no implicit Claude default, and submission passes the selected concrete ID unchanged through `--model`. Discovery reads only public model metadata and supported effort levels. This catalog does not establish authentication,
account entitlements, configured alias overrides or managed-policy limits.
Pi derives native levels from each model's `reasoning` and `thinkingLevelMap`,
including explicit `xhigh`/`max` mappings and disabled levels; non-reasoning
models expose only `off`. Codex and Pi verify requested effort against the initialized session. Pi also verifies the selected provider-qualified model ID against session state and reports that same identity in runtime events.
Claude receives an explicit effort through both `--effort` and the spawned
child's `CLAUDE_CODE_EFFORT_LEVEL`, without changing the parent environment or
provider configuration. Its model-only `agent-info` does not claim an effective
effort that the CLI has not reported.

### ACP model options

DeepSeek and Antigravity read model and effort selects in native order, including nested groups up to 16 levels deep. A select accepts up to 4,096 model choices or 64 effort choices, with at most twice that number of entries including groups.

For an unqualified catalog request, use [ACP session options](https://agentclientprotocol.com/protocol/session-config-options) when the Agent advertises `sessionCapabilities.options`. Send only the private working directory. An invalid reply fails that read. Agents without the capability and reads targeting a specific model use a private `session/new`. Discovery never sends a prompt.

The initial discovery session can read a saved model's effort options. Only an advertised ID can be selected. A missing saved model leaves the advertised choices intact. Once the list is complete, the service waits up to 1.5 seconds for a saved model switch. If switching fails or times out, the picker keeps the list and can retry the exact model with the normal ACP timeout. The [HTTP contract](../api/http.md#http-routes) distinguishes a saved preference from a required exact selection.

A verified model switch can advertise new choices. Append previously unseen IDs without replacing the initial default, the order or another model's effort options. The window shares these additions until refresh. Reject a combined catalog above 4,096 models. An unsuccessful exact read leaves the existing catalog intact. Each turn still checks the requested ID against its own live session.

### DeepSeek model options

DeepSeek catalog entries use `deepseekReasoning: {currentValue, options:[{value,label,description?}]}` for a model whose ACP `reasoning_effort` select has been read. `null` means the model advertises no such option. Omission means its options have yet to be loaded. The option list has at most 64 distinct values and includes `currentValue`. Labels and descriptions are bounded to 100 and 300 code units. The initial catalog reads the default model's options.

An exact-model query reads one selected model's configuration in an isolated discovery session without sending a prompt or replacing the catalog default. The desktop shares each successful lookup within the current catalog. An explicit `deepseekReasoningEffort` value is an opaque string of up to 128 code units without control characters. An advertised empty string requests Provider default.

OpenPE checks the selected model's options again in the turn's ACP session and verifies the model and strength in the returned `session/set_config_option` state when a change is needed. Omitting the field uses the session's native setting.

## Conversation continuity and steering

Exactly one of `history` and `continuation` is required. A full submission includes the entire eligible history in order. The 32 MiB HTTP body and 1,048,576-character assembled text limits apply before model execution. A continuation submits only the current message, explicit attachments and bounded project context. The Workbench transcript stays complete while the original runtime manages and compacts the context it has already received.

Workbench offers native continuation when the runtime meets the [provider session requirements](#provider-sessions). A successful qualifying turn returns an opaque `continuation` scoped to the Origin, mounted owner, conversation, project or submitted schematic identity, provider, model, reasoning effort and capability availability. The credential is single-use and renewed on each successful qualifying turn. The service retains at most eight idle native sessions for up to 30 minutes each. Native provider session identifiers stay in the service.

Every admitted turn issues its own capability, question and steering credentials. A full submission replaces the prior idle session for that owner. The renderer releases idle sessions on unmount or Workbench suspension. Renderer replacement, mode changes, plugin changes and service shutdown invalidate retained state. Desktop quit waits for pending native session disposal. A failed or stopped turn cannot issue a continuation. Direct Mode keeps its separate one-shot transport.

Workbench tracks steering by request ID until `done`. With no `input-accepted`
events, the reply remains the last message. With every request acknowledged,
the last distinct acknowledgment identifies the end of the transcript.
Repeated acknowledgments do not move that boundary. If at least one input was
accepted and another was rejected or remains unconfirmed, Workbench releases
the continuation on the next submission and sends full history. A receipt
before `done` resolves only its own request ID, even after a delivery error.
Unacknowledged inputs stay out of the transcript.

After accepted steering, Workbench also releases the continuation before
submission if the conversation, provider, model or recorded messages changed,
or if the submitted draft came from Edit on a sent message. Replacing a
message's design references counts as a change even when its text is identical.
The mounted conversation tracks the draft's origin independently of turn completion.
Each queued message keeps its own origin through dispatch or restoration to
the composer. A full submission includes accepted inputs in their
[display order](composer.md#continuation-after-steering).

### Queue and delivery lifetime

Chat owns each mounted conversation's transient follow-up queue. Enqueue captures immutable message text, chosen reference identities, attachments and provider/model/effort/proposal-approval choices; dispatch captures fresh bounded design/workspace context and revision, then uses normal admission, history and capability gates. Only successful completion advances the queue; Stop/failure pauses remaining entries.

Live capability permissions still follow the current mode. `server/agent/input.mjs` separately binds text steering to the originating run/session/Origin and an ephemeral token. Codex alone registers a native `turn/steer` handler after a turn ID exists; acknowledgment appends a normal user message to conversation history. Steering neither restarts the provider nor changes the original submission basis, grants or tools. Rejected/uncertain delivery retains draft/queue text, and repeated request IDs cannot inject duplicate input.

Completion/Stop/disconnect revoke the handler. Queues and bridge identities remain outside design, Core, undo and recovery; only accepted inputs enter conversation history. See [queue controls](composer.md#queued-messages-and-steering) and [turn limits](chat.md#questions-and-turn-limits).

## Titles and provider output

When `requestTitle` is true, the existing restricted provider prompt asks for one `openpe_session` fenced JSON block containing only `{title:string}` in the same response, using the compact topic-label guidance in [conversation titles](conversations.md#agent-conversation). The renderer accepts one complete block with at most 512 payload characters and a valid single-line title of at most 60 characters, only after successful completion, then compacts the automatic name to at most 24 Unicode characters before adoption. It hides this reserved metadata during streaming and Markdown loading, preserves raw reply text and excludes metadata from history replay.

Missing, malformed or duplicate blocks leave the current provisional title unchanged. No extra CLI process, new tool or naming permission is introduced. Adoption is bound to the originating session/message and cannot overwrite an existing name, including a manual rename made while the turn runs. Accepted names use the existing session `name` recovery field.

Codex app-server input and dynamic-tool item notifications may echo the full submitted images or tool result. The host bounds each raw JSONL record at 33,554,432 UTF-16 code units. Above the ordinary 2,000,000-code-unit event limit, it discards those item echoes and projects the successful turn-start reply and turn-completed notification to their consumed fields before applying the ordinary limit. These echoes never enter Chat SSE. Assistant output and tool or approval requests keep their own existing bounds and permission checks.

Pi RPC can echo input, aggregate transcripts and capability calls or results.
Bridged DeepSeek ACP sessions can echo capability arguments and results in tool
notifications. Both adapters bound raw records and strip the recognized echoes
before Chat SSE. Assistant output and events used by OpenPE retain their ordinary
limits.

DeepSeek ACP reports fixed diagnostics for failures during startup, session
creation, model selection and response. Recognized connection, authentication,
quota and rate-limit failures retain their category. Native diagnostic text and
provider response bodies stay outside the chat stream.

Pi's assistant error events are provisional until the native `agent_settled`
event. When Pi starts an automatic retry within the same RPC session, OpenPE
reports the retry and removes the abandoned attempt's text from the stream,
retaining earlier assistant output. Failed settlement reports the final Pi
failure category and retains the last attempt's partial reply. RPC rejections
and failed settlements use fixed diagnostics for recognized connection,
authentication, quota and rate-limit errors. Native error text and stderr stay
outside the chat stream. OpenPE sends one prompt per turn and uses Pi's own
retry settings.
