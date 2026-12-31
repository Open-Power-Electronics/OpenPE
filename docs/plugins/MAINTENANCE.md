# Plugin implementation and maintenance

See the [plugin catalog](README.md#catalog) for individual guides and shared workflows. This document covers the Plugins page, registration, data ownership, provider integrations and verification.

[Lifecycle](#bundled-workbench-lifecycle) · [Project data](#project-data-directories) · [Add a built-in](#built-in-plugin-structure) · [Local SDK](SDK.md) · [Capabilities](#shared-capability-interface) · [Providers](#provider-discovery-and-management) · [Verification](#verification)

## Page and categories

The navigation rail's Plugins action opens search, refresh, details and these
categories without changing the conversation Agent or mounted project state:

| Category            | Entries                                                                                         |
| ------------------- | ----------------------------------------------------------------------------------------------- |
| All plugins         | Installed plugins grouped by origin                                                            |
| OpenPE              | Workbench plugin catalog, including available packaged plugins, and OpenPE-installed provider plugins |
| Codex / Claude Code | Installed provider plugins without a matching receipt                                           |
| DeepSeek Harness    | Selected bundles recorded as direct dependencies of local profiles                             |
| Pi                  | Packages configured for the local Pi user                                                       |
| Unknown origin      | Entries whose installation records could not be read                                            |

The page opens to All plugins. Search applies to the selected view.
Provider entries identified by the `@builtin` marketplace suffix are
omitted from visible lists and counts. Provider lists load independently.
Failures retain successful categories and native controls. Rows are keyed by
provider, qualified plugin ID and scope.
Enable/disable acts immediately; Uninstall requires confirmation. Keep confirmed
rows and empty states during refresh/mutations, with per-provider loading and
actionable errors. Catalog warnings use Refresh's accessible description.

Use the Blocks icon after Open project in the rail. The Plugins sidebar takes 19% of the page within 148–228 px.
The catalog uses two columns and switches to one when its content is narrower
than 552 px. Show counts beside
category names. Preserve projects, drafts, conversations and the Home brief
through navigation. Keep provider choice in the category list.

Align the search field, local install and refresh on one line beside the title.
Below 552 px of catalog width, move the whole toolbar under the title and let
the search field fill the remaining space. All plugins shows a heading for
each origin with matching entries. A category shows its own list below the
page title. Sort each list alphabetically by display name, ignoring case and comparing embedded numbers numerically. Each softly bordered row shows a 44 px mark,
name and short description. Installed rows expose a detail action and a separate
enabled switch where the provider confirms the state. Details show
publisher, version, source, origin, scope and available actions. Install
actions use transparent resting surfaces. Detail and uninstall confirmation
footers follow the [shared footer treatment](../design/controls.md#dialogs-and-native-actions).
Successful changes update silently. Use the relevant category or action for
loading, warnings and recoverable errors.

Toolbar groups appear when an installed and enabled plugin contributes an
action. Use the shared [toolbar order and spacing](../design/controls.md#toolbars-and-tool-settings).
The shared PluginLogo uses 17 px in toolbars and 64 px in details, with a
4-unit outline on its 64-unit viewBox. Pulsim shows two staggered PWM pulses
without a frame. SPICE shows a waveform across a chip with pins.
Built-in plugin icons use the active profile's [Accent color](../design/foundation.md#colour-tokens)
for signal paths and nodes. Layout Parasitics highlights one of two parallel
traces joining plated pad rings. EMC Analysis highlights two pairs of
wavefronts radiating from a single point.

See [analysis controls](CONTROLS.md) for shared dock dimensions, action footers and feature settings.

## Bundled workbench lifecycle

[Direct Mode](../agent/README.md#direct-mode) suspends the workbench and blocks bundled, local and provider plugin operations for the duration of the mode. Plugin installation and enablement settings are retained.

Built-in plugins start installed and enabled. Their Install action activates packaged
resources without downloading code or running provider CLIs. Uninstalled
packaged plugins remain available to install in the OpenPE category.

`plugins/catalog.mjs` validates the built-in manifests. Installed local packages
extend the catalog without rebuilding OpenPE.
In `dev:web`, all bundled plugins start installed and enabled. The
development host keeps plugin changes in process memory and resets them
on restart. Layout Parasitics uses the renderer, PE Layout Skill serves bundled
guidance, and the solver plugins use the bundled runtimes. SPICE, Pulsim and manual
thermal runs keep results in the current renderer session. Codex and Claude
Code plugin management uses the same provider adapters and OpenPE receipts as
desktop. Native project result operations require the desktop host.

`server/plugins/workbench.mjs` atomically persists installation and enabled flags
in application data. `workbench-plugins-v1.json` owns SPICE, Layout
Thermal, PE Layout Skill, Layout Parasitics and EMC Analysis.
`workbench-power-integrity-v1.json` owns Power Integrity.
`workbench-power-simulation-v1.json` owns Pulsim. Each record requires
exactly one explicit row per assigned plugin. Each missing file initializes its
own bundled defaults. A partial, obsolete or malformed file is preserved and
blocks catalog access and capability gates that depend on that record.

| Action              | Effect                                                                                                                      |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| Install / Enable    | Makes an installed packaged feature available                                                                               |
| Disable / Uninstall | Removes its action/resident registrations, releases UI/probes and cancels owned work; Uninstall also clears installed state |

Uninstall retains native documents, model/footprint files, completed analysis
records, verified caches and bundled runtimes.

Simulation attributes remain editable through Source. Simulation tags stay available independently of installation. When enabled, SPICE and Pulsim expose their respective Schematic controls and Properties for tagged components. The service checks each route independently. A late reply cannot re-enable closed tools.

[SPICE](spice-simulation.md), [Pulsim](power-simulation.md) and [Layout Thermal](layout-thermal.md) manage cancellation, restoration and result retention independently. Closing an analysis through Disable or Uninstall cancels active plugin work, including [tag measurements](layout-parasitics.md#measuring-tagged-routes), [EMC reviews](emc-analysis.md) and the [Power Integrity worker and SPICE import](power-integrity.md#import-from-spice). Disabling SPICE also cancels that import and [model downloads](SERVICE.md#spice-model-downloads-and-inspection). The local model library stays on disk. [PE Layout Skill](pe-layout-skill.md) revokes guidance reads and cancels turns using the skill.

## Project data directories

When a built-in plugin persists results, its manifest's `projectDirectory` names the folder under the project root. Session-only tools leave that folder uncreated.

| Plugin            | Project files                                                          |
| ----------------- | ---------------------------------------------------------------------- |
| [SPICE](spice-simulation.md#desktop-storage) | `schematic-spice/<native-stem>.*` for completed results |
| [Pulsim](power-simulation.md#results) | `power-simulation/<native-stem>.manifest.json` for the latest completed transient |
| [Layout Thermal](layout-thermal.md#completed-desktop-records) | `layout-thermal/<native-stem>.*` for completed results |
| [Layout Parasitics](layout-parasitics.md#importing-a-copper-network-into-schematic) | Session-local R/L results and copyable SPICE subcircuits. An explicit import adds an editable R/L block to the project schematic. |
| [Power Integrity](power-integrity.md#capabilities) | Session-local setup and DC results |
| [EMC Analysis](emc-analysis.md#evidence-and-session-lifetime) | Intent, review, checklist and exceptions stay in the panel session. Explicit report downloads are separate files. |
| [PE Layout Skill](pe-layout-skill.md#agent-behavior-and-limits) | The manifest reserves `pe-layout-skill/`. The workflow currently writes no project data. |

The shared [project data resolver](../../plugins/runtime/project-data.mjs) maps plugin identities to these
names. Local plugin identities use `name@publisher` to avoid publisher collisions;
the current JavaScript sandbox adds no filesystem/storage permission. Installation
packages, bundled resources and application-wide plugin enablement remain app
infrastructure. Empty project directories are not created for stateless plugins.
This layout does not make session-only settings persistent.

Shared model assets belong in the project's root `models/` directory, including
simulation `.lib` files and 3D models. They are project resources available across
plugins; manifests cannot reserve the shared `models/`, `footprints/` or
`symbols/` directories for plugin data. Native model sidecars follow normal Source/Save/history preservation.
Solver results and private [publication and rollback folders](SERVICE.md#publishing-desktop-results) stay inside their owning
plugin directory, outside native design/recovery/undo. Native discovery skips
plugin data directories. Home packaging includes shared models and excludes
generated results. All writes retain their live project-grant, link and integrity
checks. Examples use the same layout and retain original model bytes.

## Built-in plugin structure

Each plugin directory owns its `manifest.json` and the `domain/`, `renderer/`, `host/`,
`electron/` or `resources/` directories as needed. Core native simulation fields,
shared controls, project grants and result-file persistence remain host/Core
infrastructure. The [plugin runtime](SDK.md) owns manifest validation, capability scopes,
local packages and sandbox execution. The architecture checker enforces each
subdirectory's original browser/domain/host boundary.

The [catalog](../../plugins/catalog.mjs) imports each built-in manifest. Register custom artwork in [renderer.tsx](../../plugins/renderer.tsx). Add the feature's bounded host
and renderer ports as needed. [`createPluginScope`](../../plugins/runtime/capabilities.ts) permits only manifest-declared
capabilities owned by that plugin, retains schema/revision/review checks and
cancels active requests on disable/disposal.

Write one guide at `docs/plugins/<directory>.md` for each `plugins/<directory>/manifest.json`. Use the manifest name as the guide title and the [plugin catalog](README.md#catalog) link text. For example, the [Pulsim manifest](../../plugins/power-simulation/manifest.json) maps to [Pulsim](power-simulation.md).

- Under **Quick start**, give an example with inputs, steps and an expected result.
- Under **Capabilities**, cover the exact plugin ID and operations, availability and effects. Explain storage, failure handling and limits. Link directly to the plugin’s section in the [API reference](API.md) for schemas and to [Core](../CORE.md#plugin-boundary) for review and cancellation.
- Under **Verification**, distinguish automated checks from opt-in runs.

The [documentation check](../../CONTRIBUTING.md#maintain-documentation) compares each guide and its catalog entry with the manifest. Its API link must identify the section that documents all declared operations. Keep nested topics for one plugin under that heading.

## Shared capability interface

Human controls and [Agent tools](../agent/tools.md) call one host per project. Use [`capabilities.list`](../api/contract.md#selective-discovery) for live availability and input schemas. See [review and execution](../agent/tools.md#review-and-execution) for immutable arguments and the validation performed at Apply.

| Interface | Contract |
| --- | --- |
| Catalog, provider packages and PCB guidance | [Plugin API](API.md) · [Agent provider detection](../agent/README.md#provider-discovery) |
| Schematic analyses | [SPICE and Pulsim](SIMULATION-API.md) |
| Board analyses and reports | [Layout Thermal, Layout Parasitics, Power Integrity and EMC Analysis](ANALYSIS-API.md) |
| Solver requests, result lookup and streaming | [Analysis service](SERVICE.md) |
| Installed JavaScript queries | [Package manifest, permissions and execution](SDK.md) |

Service-owned CLI and lifecycle checks apply to every request. Confirmed changes publish `workbench.plugins.changed` or `provider.plugins.changed`. Refresh reconciles uncertain outcomes. Closing a project aborts its work but cannot undo completed external writes. [Core](../CORE.md#plugin-boundary) owns the plugin boundary.

## Provider discovery and management

OpenPE detects externally supplied Codex, Claude Code, DeepSeek Harness, Pi and Antigravity CLI runtimes. **Detect agents** refreshes their status in Agent connections.

Antigravity is available in Agents only. OpenPE does not inventory or manage Antigravity plugins.

Provider plugin actions follow discovered CLI support:

| Provider    | Discovery                                                                      | Mutation                                                    |
| ----------- | ------------------------------------------------------------------------------ | ----------------------------------------------------------- |
| Codex       | `plugin marketplace list --json`, then `plugin list --marketplace NAME --json` | Supported add/remove; narrow app-server enable/disable RPC  |
| Claude Code | `plugin list --json`                                                           | Supported install/uninstall/enable/disable, user scope only |
| DeepSeek Harness | Existing `profiles/<name>/package.json` files under `DSH_HOME` or `~/.dsh` | Read-only |
| Pi | `pi list --no-approve` | Read-only |

DeepSeek Harness reports selected bundles that appear in both
`dsh.profile.bundles` and the profile's direct `dependencies`. Each profile is
a separate scope. This excludes selections supplied solely by the Harness
installation. Discovery reads the profile manifest without booting or
initializing the profile, applying patches, or resolving dependencies. Pi
lists user packages through its native CLI with project approval disabled.
These entries show **Configured** because neither inventory establishes an
active extension in an OpenPE session. Pi resource paths and remote source URLs
stay in the host.

Codex source failures retain successful results with a partial-list warning.
OpenPE does not query online recommendations. UI mutations target installed
entries; the installation API accepts explicit `plugin@marketplace` identities.
Provider-managed/non-user-scope entries stay managed by their provider.

Codex switches write only `plugins."ID".enabled` through `config/value/write`,
rechecking policy and effective state. Renderer-selected keys/paths are rejected.
OpenPE never reads other tools' credential files, edits provider configuration
files directly, or approves interactive CLI requests. Cancellation cannot reverse completed CLI
writes. Installed state proves neither authentication nor restricted-thread
compatibility. Provider plugins do not add tools or permissions to OpenPE's
catalog: Codex receives its dynamic tools, and Claude uses the
application-owned stdio MCP bridge, with unrelated shell/web/tool access restricted.

## Receipts, caches and restart boundaries

`plugin-installations-v1.json` records successful installs by provider,
qualified ID and user scope. Removal deletes the receipt. Failed/cancelled
commands create none; persistence failure after CLI success is explicit.
Transactions serialize across providers and persist atomically. Receipts
identify origin, not authoritative installed state: only listed entries can
match them. Preserve corrupt records and show Unknown origin.

Provider caches last five minutes. Visits reuse them; Refresh and mutations
invalidate them, including uncertain outcomes, while retaining confirmed rows.
Responses require the current `controlsVersion`; unversioned and unsupported
protocols cannot enable controls or enter the reusable provider cache.
Renderer refresh does not reload Electron/service modules; preserve unsaved
work before restarting.

## Service boundaries

Authenticated loopback plugin routes reject arbitrary paths, commands,
executables, URLs and catalog selectors. `/api/plugins` reads provider plus
optional `refresh=true`; writes accept provider, fixed action and qualified ID.
`/api/workbench-plugins` accepts only discovered catalog IDs/actions; local
installation remains a separate native operation.

Provider processes use argument arrays, closed stdin, 4 MB combined output and a
60-second deadline; Codex switch RPCs use 15 seconds. One operation runs per
provider; receipt transactions serialize across providers. These limits do not
apply to ngspice runtime.

Codex/Claude model discovery allows 300 ms for owned child EOF exit; completed
Codex/Claude turns allow 500 ms. Their Windows cleanup starts at most one
process-tree helper with a one-second deadline, then falls back to the captured
child process if still open. POSIX cleanup spawns the child as a process-group
leader and signals that group with `kill(-pid)`; `ESRCH` means the process has
already exited. An exited child cannot start a new PID-based helper.

Display metadata comes from real-path-contained CLI package roots. Manifests
are limited to 128 KB. Codex and Claude Code icons are read in full from
supported local image files. Claude Code uses the `icon` field in its plugin
manifest. SVG icons reject active and external content and render as images.
The response exposes display fields and image data only.

DeepSeek Harness discovery inspects up to 128 entries in the profiles directory
and reads only contained profile manifests up to 128 KB. Pi and DeepSeek Harness
inventories are limited to 2,000 displayed entries per provider.

## Verification

| Check                                                                                                                  | Scope                                                                                                                            |
| ---------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `tests/plugins/workbench.test.ts`, `tests/plugins/workbench-capabilities.test.ts`                                       | Persistence, shared lifecycle, service cancellation and Layout Parasitics extraction and import gates |
| `tests/plugins/runtime.test.ts`, `tests/plugins/runtime-integration.test.ts`                                            | Local package validation, native approval, QuickJS isolation/limits, JSON transport, scoped discovery and lifecycle cancellation |
| `tests/pcb/design-plugin.test.ts`                                                                                      | Bundled hashes, trusted instructions, incomplete catalogs and turn cancellation                                                  |
| `tests/plugins/catalog.test.ts`                                                                                                | Installed lists, receipts, provider/scope/policy isolation, bounds and concurrency                                               |
| `tests/host/browser-previews.test.ts`, `tests/host/browser-previews-bridge.test.ts`                                              | Browser authentication, fixed plugin endpoints and desktop-only project grants                                                   |
| `node scripts/ui/simulation/thermal-workbench.mjs --parasitics-dock`                                                        | Net, Output tag and Terminal picking, pad connectivity, native file preservation and dock switching in the Workbench with mocked host services |
| `node scripts/ui/layout/parasitics-panel.mjs`                                                                    | Net, Tag and Terminal tabs, pad connectivity, geometry validation, request cancellation, SPICE copy, retryable measurement and import, and IME guards |
| `tests/chat/transport.test.ts`, `tests/agent/acp.test.ts`, `tests/agent/provider-runtime.test.ts` | Model discovery, native protocol transport, streaming and cancellation |
| `tests/core/capabilities.test.ts`, `tests/agent/capabilities.test.ts`                                                       | Schemas, review/revisions, cancellation and synthetic scoped transports                                                          |
| `node scripts/ui/workspace/plugins.mjs`, `node scripts/ui/agent/tools.mjs`, `node scripts/ui/agent/effort.mjs` | Isolated mocked lists, controls, Agent commands and model-specific effort selection                   |
| `node scripts/e2e/plugins.mjs`                                                                                         | Opt-in desktop checks with fixtures; no real installs                                                                            |
| `node scripts/ui/agent/deepseek.mjs --run` | Opt-in real desktop and installed DeepSeek check: isolated OpenPE data, model discovery/selection and one fixed chat request; uses the harness's existing authentication |

Mock tests do not establish installed-provider compatibility or authentication.
Documentation changes need static checks; real provider mutations and desktop
checks follow [AGENTS.md](../../AGENTS.md).
