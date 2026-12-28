# Agent tools and review

[Documentation](../README.md) · [Agent](README.md) · [API reference](../API.md)

Use [capability discovery](../api/contract.md) for the schema of a command or query. The [chat protocol](chat.md) defines the request, event and question payloads.

[A live Agent command](#a-live-agent-command) · [Envelopes and lifetime](#envelopes-and-lifetime) · [Review and execution](#review-and-execution) · [Schematic drafting and PCB guidance](#schematic-drafting-and-pcb-guidance) · [Turn summary](#turn-summary)

## A live Agent command

The service validates the submitted context and dispatches to the selected provider. Chat routes tool requests to the originating project. A turn without a capability bridge can use its submitted context and bounded schematic proposals. Provider shell, web and unrelated tools stay blocked. Installing a plugin grants no additional authority.

All Workbench adapters expose the three OpenPE tools below when the turn has a capability bridge. The transports bind each request to its run, session, project and Origin. The per-project host applies the same discovery, validation, permissions and review rules for every adapter. The separate question tool remains available on turns with a question bridge.

External HTTP tool callbacks and DeepSeek/Pi/Antigravity question callbacks use direct, authenticated loopback requests. They validate the turn-specific URL and token, reject redirects and bound response bodies. Provider runtime proxy settings apply to provider requests and do not receive local bridge traffic.

| Tool | Arguments | Result |
| --- | --- | --- |
| `openpe_query` | `{name:string, input?:JsonValue}` | Target query's result. Start with `name: 'capabilities.list'`; query current design data as needed. |
| `openpe_execute` | `{name:string, input?:JsonValue}` | Command result in Auto or for review:none; otherwise a pending command review in Review. A pending review is not a completed edit. |
| `openpe_observe` | `{after?:integer}` | `{cursor,events,truncated}`; a bounded immediate read, not a background subscription. |

## Envelopes and lifetime

Tool envelopes accept only the listed fields and reject unknown keys, invalid names/cursors and nonfinite/oversized JSON before dispatch. Names match `^[a-zA-Z][a-zA-Z0-9_.:-]{0,127}$`. Agent commands have no `expectedRevision` field or observation requirement; obsolete revision fields are unsupported. Auto execution and manual Apply use the current project state. Review checks the current command discovery metadata and availability before deciding whether confirmation is needed.

Bridge inputs and results allow 32 MiB minus 4,096 bytes of envelope headroom, with depth at most 64 and one million JSON nodes. A turn allows four pending calls and 256 total calls. Query and observation delivery has a 60-second deadline. Commands retain their subsystem deadlines. Solver work has no runtime timeout.

Each request carries a single-use response token. Renderer results require process authentication. A CLI helper receives only its scoped bridge token. Completion, disconnect, cancellation and project close revoke the live bridge.

The Agent transport also owns a separate question bridge (`server/agent/questions.mjs`) with single-use run/session/Origin-bound answers. All adapters share its bounded presentation protocol. Questions cannot execute capabilities or grant host permissions. User questions have no response deadline. Cancellation and completion revoke pending answers. Progress and question UI remain outside Core, undo, recovery and history replay. The runtime receives only answers submitted to the bound question. See [questions and turn limits](chat.md#questions-and-turn-limits).

## Review and execution

Live requests use the current permissions mode. Review resolves current command discovery metadata: queries/observation and commands with review none execute immediately; document edits, Source/ordinary-file draft changes and external writes require confirmation. Agent navigation that would apply Source rejects pending drafts rather than applying them implicitly; apply Source as a separate reviewed command. Unknown or unavailable commands fail without creating a review.

Agent commands and manual Apply execute against the current project state without a submission, observation or review revision precondition. Review captures immutable arguments; its transient GUI record separately retains the checked command discovery description for display, outside the executable command/result. This text grants no permission and is not an edit preview; Apply rechecks schema, availability, targets, domain constraints, Source, cancellation and close gates.

A pending result contains `{status,reviewId,command}`. The provider should await each project-changing command before preparing the next.

Auto invokes the same handler and never executes previously queued reviews. Workbench shares one `agentCapabilitiesForHost` adapter across its conversations: document mutations are dispatched in arrival order, starting each handler on current Core data. Failed or cancelled calls do not block later edits; queued calls recheck cancellation before reaching the host.

Queries and session/external operations remain outside that document queue so simulation Stop and lifecycle controls can still run. Core retains transaction/preparation revision checks within an executing operation and exact-preview GUI guards.

Each turn permits 32 reviews. A mounted conversation keeps up to 64 review records and 32 MiB of captured arguments. When a new review needs space, release the oldest settled captures first. Their outcomes and bounded previews remain in tool history. Pending reviews and commands being applied retain their complete arguments. Apply has independent cancellation and may remain manually actionable after bridge completion, subject to current validation. Reviews never persist. Fenced schematic proposals require successful completion, matching originating sheet/fingerprint and submission-time mode.

## Schematic drafting and PCB guidance

`server/agent/schematic-drafting.mjs` supplies fixed guidance independently of optional plugins. For creation and redraws, plan functional blocks, read `schematic.drafting` anchors and advisories, supply explicit wire paths and review the drawing and ERC evidence separately. Keep existing drawings for value or model tuning. Use labels for power, interfaces and justified distant connections. Without a bridge, describe the plan and the proposal limits.

The drafting query uses `lib/schematic/drafting.ts` and physical grouping before named-net union. It captures no extra data and cannot mutate the sheet. `schematic.wires` applies the supplied polylines in order through `lib/schematic/wiring.ts` in one Core commit. Selective discovery and accepted-edit revision reuse reduce transport. See the [schematic API](../schematic/API.md).

PE Layout Skill loads only fixed IDs from pinned resources, verifies hashes/lifecycle and injects trusted guidance before user context. Disable/uninstall cancels turns carrying it. The workflow adds no arbitrary file/process access or autorouting implementation.

## Turn summary

The summary uses local `openpe_execute` results. It adds no tool arguments, result fields, chat events or history content.

The Workbench Agent adapter observes the first design publication inside
each serialized document command. It compares the accepted project identities
and checks the returned revision against that publication. Undo and Redo
return a boolean, and a simulation run must add model references. A successful
edit counts even if result delivery fails or a later edit supersedes it.
Queries, navigation, drafts, external writes, unchanged designs and unsuccessful
commands contribute nothing. Fenced proposals keep their separate Apply state.
For batches, use returned identities or compare affected records in the two
accepted designs. Match component operations by native ID, including additions,
removals and changes to Value or its bound `Sim.Params`. Read the committed
Footprint field to distinguish assignment from clearing. Resolve a rectangle
on the original board before comparing its edges, polygon or zone. Count new
tag members by component owner and lock edits by the changed lock flag.
Skip missing inputs and unchanged members.

Chat appends the [change summary](reviews.md#changes-made-during-a-turn) to the
originating assistant message's local display state, including manual Apply
after completion. Each entry retains the operation, a target caption shortened
to 80 characters before the group count, the sheet or board identity and up to
eight distinct object IDs with a flag for a longer group. A deleted tag also
keeps its tag ID. Resolve current geometry by identity at activation. If an
object has left its original sheet, require a unique match by native ID in
this project before navigating to another sheet. The mounted conversation
keeps these entries independently of evicted tool previews and review arguments.
They never enter provider history, recovery, design or undo.
