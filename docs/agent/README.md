# OpenPE Agent

[Documentation](../README.md)

A Workbench conversation belongs to one project. The active mode determines which tools it can use. Provider detection, model availability and authentication are separate checks.

## Follow a turn

| Stage | Behaviour and interface |
| --- | --- |
| Choose a provider | [Settings → Agents](../design/shell.md#agents) · [CLI discovery](#provider-discovery) · [Sessions, models and reasoning effort](sessions.md) |
| Prepare a message | [Composer, references and attachments](composer.md) · [Conversation list, transcript and notifications](conversations.md) |
| Send or steer | [Chat payload, context and events](chat.md) · [Continuation and steering](sessions.md#conversation-continuity-and-steering) |
| Inspect or edit a design | [Scoped tools, execution and review](tools.md) · [Tool cards, questions and turn summaries](reviews.md) |
| Read original KiCad text in isolation | [Direct Mode](#direct-mode) · [Selection and HTTP contract](#direct-mode-transport) |
| Verify changes | [Interaction checks](#agent-interaction-checks) · [Verification catalog](../development/verification.md) |

## Provider discovery

Agent identities are shared by the renderer, recovery and generated service catalog from [`lib/agent/providers.ts`](../../lib/agent/providers.ts). Local detection always returns all supported entries; missing executables do not remove supported identities from Settings or the picker.

Detection, model discovery, both chat modes and provider CLI operations share one service-owned resolver. A manually selected launcher takes precedence for that provider. If it disappears, the service reports the selected path with `custom: true` and an error until the user replaces it or restores automatic detection. Changing the selection rejects concurrent changes and conflicting turns or plugin operations. Success discards only that provider's idle continuations and plugin cache. The renderer refreshes detection and invalidates its model catalogs. Cancellation, rejected probes and failed writes retain the previous settings.

Automatic lookup checks PATH first, except for Windows Codex, which prefers the standard per-user npm install. The service reads the first 256 PATH components directly, skips relative paths and duplicates, and checks up to eight files concurrently in PATH order. It inspects up to 32 matches, then absolute package locations from `PNPM_HOME`, `VOLTA_HOME` and `NPM_CONFIG_PREFIX` and the fixed installations below. Launcher lookup stops waiting after 15 seconds.

The five version checks and four capability checks can overlap when Node reports at least nine available processors. Otherwise each CLI completes its version check before its capability check. Probes each have a ten-second limit. Capability checks accept complete flags from either output stream on successful exit. Only a completed probe can mark a provider available.

The resolver accepts absolute, normalized paths named for the CLI, checks regular files and requires executable permission on Unix. Windows uses drive paths, `.exe` or recognized `.cmd` layouts and only `agy.exe` for Antigravity. No command string or Windows batch file is executed. A versioned directory scan reads at most 128 entries at one level, skips linked directories and sorts dotted versions numerically, newest first. Codex also accepts hexadecimal build directories ordered by modification time. These locations describe supported layouts. A desktop app may omit its CLI or ship an incompatible version.

- **Windows** checks the per-user npm prefix and WinGet links. Codex checks `%LOCALAPPDATA%\Programs\OpenAI\Codex\bin` and the versioned and flat layouts under `%LOCALAPPDATA%\OpenAI\Codex\bin`. Claude Code checks `%USERPROFILE%\.local\bin` and `%APPDATA%\Claude\claude-code\<version>`. Antigravity checks `%LOCALAPPDATA%\agy\bin` and `%USERPROFILE%\.gemini\bin`.
- **macOS and Linux** check `~/.local/bin`, `/usr/local/bin`, `/usr/bin`, Homebrew, user npm, pnpm and Volta bins, versioned nvm bins under `$NVM_DIR/versions/node` (default `~/.nvm/versions/node`), and `~/.gemini/bin` for Antigravity. Linux also checks the user Nix profile. The child PATH appends the selected nvm bin when applicable and user-local, local and Homebrew bins for Node launchers. macOS checks system and user Applications for Codex, ChatGPT and DeepSeek Harness resources and checks versioned Claude binaries under `~/Library/Application Support/Claude/claude-code`.
- **Pi** checks the managed `~/.pi/agent/bin` and an absolute `PI_CODING_AGENT_DIR` bin. Windows resolves the managed launcher or known npm CLI entries, preferring the packaged bundle.

Windows Codex and Claude Code npm launchers resolve the native binaries in their known packages. Claude Code model discovery requires `--bare`.

Windows DeepSeek Harness npm lookup resolves `node_modules/@deepseek-ai/dsh/lib/bin.js`. It checks a sibling Node, up to eight absolute PATH results and the standard Program Files Node installation within ten seconds, at most five seconds per probe. It requires external Node.js 24.9.0 or later and rejects Electron. For [DeepSeek Desktop](https://github.com/deepseek-ai/deepseek-harness/blob/master/apps/desktop/cli/dsh.cmd), the recognized `resources/runtime/cli/bin/dsh.cmd` layout instead launches the vendor's `DeepSeek Harness.exe` in Node mode with its fixed packaged dispatcher. OpenPE never supplies its own Electron for DeepSeek. Both distributions require `--profile` and `--patch` and use the same guarded ACP adapter.

| ID | Display name | CLI | Runtime boundary |
| --- | --- | --- | --- |
| `codex` | Codex | `codex` | Scoped live OpenPE tools through `app-server`. |
| `claude` | Claude Code | `claude` | Scoped live OpenPE tools through the fixed stdio MCP helper. |
| `deepseek` | DeepSeek Harness | `dsh` | Scoped live OpenPE tools through the guarded ACP adapter. |
| `pi` | Pi | `pi` | Scoped live OpenPE tools through the restricted RPC adapter. |
| `antigravity` | Antigravity | `agy` | Custom ACP agent with a fixed OpenPE stdio MCP server. |

`installed` reports detection of a local CLI; `available` reports whether the detected integration can run under OpenPE's restrictions. Authentication remains `unknown`.

Install [Antigravity CLI](https://antigravity.google/docs/cli/getting-started), sign in with `agy login`, then use **Settings → Agents → Detect agents**. Detection checks the CLI's ACP flags. Each discovery or new conversation starts a fresh `agy acp` in a temporary directory with a uniquely named workspace agent. The definition excludes default components and built-in tools. The adapter disables default customizations and exposes no client terminal or filesystem capabilities.

When the turn has project or question access, it registers only the fixed OpenPE MCP helper under a unique session server name and requests eager schemas. During that session’s prompt it acknowledges a single call only for an exact, fully qualified tool name registered in that session. Repeated call IDs within a turn, generic MCP dispatch, persistent grants and other permission requests are denied. The helper validates the scoped endpoint and the host still applies the normal review and project gates. Discovery attaches no servers.

The CLI owns its authentication and any native account or conversation data. OpenPE closes the ACP session and removes its temporary workspace when [native continuation](sessions.md#conversation-continuity-and-steering) ends.

DeepSeek ACP disables client filesystem and terminal capabilities, rejects permission requests and starts with an empty MCP server list. A private session patch registers the three project tools through the native tool registry when the Workbench capability bridge is present. Before ACP startup, the patch verifies that the registry resolves each name to its registered definition and that an unknown tool is denied. When the harness creates the session, its scoped registry excludes built-in tool schemas outside the allowlist. The execution guard admits only the registered OpenPE definitions and the native `ask_user_question` tool when the separate question bridge is present. An incompatible tool-registration, scoping or guard interface fails the turn.

Pi uses an isolated RPC process with built-in tools, discovered and configured extensions, skills, prompt templates, context files and MCP disabled. OpenPE copies its sole allowed extension, `server/agent/pi-tools.mjs`, to a private temporary directory and removes it after the RPC session. The extension registers the three project tools for a bridged Workbench turn and `openpe_ask_user` for a turn with the separate question bridge. The CLI keeps `--no-tools` and receives a fixed `--tools` allowlist for turns with the extension. The extension checks the exact active tool set and blocks other tool calls. OpenPE requires the extension's RPC proof of that set before sending the prompt.

## Provider adapters and model discovery

`electron/agent-cli-picker.cjs` owns the native CLI picker. The desktop service
keeps per-provider choices in `agent-clis-v1.json` under app data through
`server/agent/cli-settings.mjs`. No project, recovery record, browser preference
or HTTP request supplies a launcher. `server/agent/discovery.mjs` resolves the
same choice for detection, models, both chat modes and provider CLI operations.
See [provider discovery](#provider-discovery) for lookup and invalidation.

`server/agent/models.mjs` owns bounded provider model/effort discovery before
inference, including Claude's initialization control exchange and the
DeepSeek, Pi and Antigravity session catalogs.

`server/agent/acp.mjs` owns the shared ACP transport. `server/agent/antigravity.mjs` defines the isolated workspace agent and its session MCP server. The ACP and Pi RPC transports retain their live child processes between eligible turns. `server/agent/agent-turn.mjs` binds their helpers to the current turn. The DeepSeek ACP adapter reads the selected
model's native effort choices in an isolated session. The renderer shares those
reads across composers. Native effort values share the generated provider
contract with renderer preferences and chat admission. [API](chat.md#chat-requests-and-sse) owns their protocol limits.

[DesktopWorkspace](../../components/DesktopWorkspace.tsx) owns one detection scan per window at startup. [The stream reader](../../lib/agent/discovery.ts) publishes each completed probe in provider order. As soon as the saved preference and its available CLI are known, the workspace can load that catalog while slower probes continue. A manual refresh keeps the last verified set until completion. Changing a CLI immediately retires its previous status and models. Switching between Workbench and Direct Mode clears model catalogs and restarts any interrupted scan.

[The model catalog](../../components/agent/model-catalog.ts) shares one in-flight request and in-memory result per Agent in the window. It indexes choices by exact ID and shares additional ACP effort reads until reset. Leaving a model cancels a pending effort read once its last composer releases it. Reset aborts associated reads and ignores late completions. [AgentComposer](../../components/agent/AgentComposer.tsx) uses that catalog for the [model picker](../../components/agent/ModelSelect.tsx), effort choices and status. It measures input overflow only in visible conversations. Expanding a draft changes the existing textarea's CSS height limit.

## Steering, settings and notifications

Chat owns mounted conversation follow-up queues and `server/agent/input.mjs`
owns the separate run/session/Origin-bound native steering bridge. The Codex
adapter registers same-turn input after initialization; other adapters retain
queued submissions. `components/agent/AgentSettings.tsx` shares behavior settings
and the pinned conversation list across mounted projects;
`server/agent/settings.mjs` persists the exact settings
envelope in `agent-settings-v1.json`, separate from workspace recovery, provider
configuration and designs. Its pure validator is generated from
`lib/agent/settings.ts` by the normal atomic format build. Browser development
uses the independent `openpe.agent-settings.v1` local-storage key.

Chat observes question, review and outcome transitions for turns started
in the mounted conversation. DesktopWorkspace coordinates title freshness
and routes notification clicks through existing project/session selection.
`electron/agent-notifications.cjs` owns native delivery and the in-memory
index derived from validated workspace submissions. See the [Electron
bridge](../api/electron.md) for the bounded calls and revocation rules.

## Direct Mode

On desktop, open [Settings → Agents](../design/shell.md#agents) and turn off **OpenPE harness**. Workbench is the default. Direct Mode keeps the selected Agent and model. Turn the switch back on in the Direct Mode header to return to the open projects, conversations and drafts.

1. Choose one or more files with the native picker before sending. Selected filenames appear beside the Agent controls. Changing the selection or Agent starts a new conversation and retains the composer draft.
2. Choose model and effort, then use **Send** or **Stop**. The provider receives the complete original file text, the prompt and previous completed turns. Replies appear as plain text with the shared [question panel and submitted answers](reviews.md#pending-questions). Keyboard and pointer actions respect IME composition.
3. Leaving the mode clears its selection and conversation. Unsaved Workbench changes still go through normal close review.

On entry, `DesktopWorkspace` keeps workbenches mounted, blocks Core edits, suspends capability hosts and pauses recovery writes. Chat cancels normal generation and active reviews. Electron changes the authenticated loopback mode and interrupts in-flight requests. Installed plugins and settings persist. Direct Mode bypasses native design parsing and project context. A frame replacement or mode exit cancels Direct Mode chat, revokes the selection and restores regular admission rules.

## Direct Mode transport

This desktop-only path is active after `setRawKiCadMode(true)`. The native picker accepts 1–8 explicitly selected regular `.kicad_pro`, `.kicad_sch` and `.kicad_pcb` files with distinct basenames and at most 2 MiB of UTF-8 text in total. It rejects links, unreadable files, NUL bytes and invalid UTF-8 without replacing a previous selection. It returns `null` on cancellation. The service retains the exact text, including BOM, whitespace and line endings. `server/agent/raw-kicad-chat.mjs` holds one in-memory selection and returns an opaque ID and filenames. Local paths stay on the host.

`POST /api/raw-kicad/chat` is authenticated with `X-OpenPE-Token`. It accepts `{selection, provider, prompt, history, model?, effort?, deepseekReasoningEffort?}` with the same provider/model selectors as ordinary chat. `selection` is the current picker ID. `prompt` is nonblank and at most 16,000 characters. `history` holds every completed user/reply pair, in order, as `{role:'user'|'assistant', text}` entries. The complete history may occupy up to 128 KiB of encoded JSON and the full request body up to 256 KiB. An oversized request fails before provider execution. One turn may run at a time. SSE emits `text-delta`, `text-replace`, `question-request`, `question-closed`, `error` and `done`. Disconnect, mode exit and frame replacement cancel the turn.

The host frames the original text with filenames and byte lengths. The mode admits Agent/model discovery and the [shared question routes](chat.md#chat-requests-and-sse), with workbench HTTP routes and native operations blocked. Normal chat cannot enable Direct Mode through its request body. The question bridge uses the selection ID as its session ID and a fresh run ID and token for each turn. A valid answer goes to the originating provider. A disconnected provider question request closes its card. Direct Mode has no capability or steering bridge. DeepSeek's guard admits only the native question tool, and the Pi extension and Antigravity MCP helper register only `openpe_ask_user`. See [the mode lifecycle](#direct-mode).

## Agent interaction checks

The [follow-up tests](../../tests/agent/follow-ups.test.ts) cover steering identity, retries, revocation, native protocol fixtures and settings preservation. The following [opt-in checks](../../AGENTS.md#verification-and-delivery) exercise the UI without a real provider.

| Check | Coverage |
| --- | --- |
| [Follow-ups](../../scripts/ui/agent/follow-ups.mjs) | Queue order and promotion, settings, Stop, failure, session isolation, suggestion and action focus, newer focus choices and editing during uncertain delivery. Also covers draft expansion, retained selections, caret and reading position, narrow or short viewports, repeated keys and IME. Composition cases include trusted pointer Remove, Steer, More and Resume, keys without composition flags and normal actions after composition. |
| [Stop](../../scripts/ui/agent/stop.mjs) | Keyboard and pointer cancellation retain the draft, selection and composer focus. |
| [Providers](../../scripts/ui/agent/providers.mjs) | Project and conversation switches during delayed detection. |
| [Effort](../../scripts/ui/agent/effort.mjs) | Unknown availability, delayed discovery, retry, blocked submission, saved choices, draft selection and offline Home. |
