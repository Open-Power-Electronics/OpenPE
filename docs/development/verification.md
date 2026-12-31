# Focused verification by feature

[Documentation](../README.md) · [Development](../DEVELOPMENT.md)

[Test runner and responsiveness](#test-runner-and-responsiveness) · [Agent and editor checks](#agent-and-editor-checks) · [Project, runtime and desktop checks](#project-runtime-and-desktop-checks)

[AGENTS](../../AGENTS.md#verification-and-delivery) defines checks and authorization by change tier and host. [Development](checks.md) lists the common commands.

## Test runner and responsiveness

See [test discovery and scheduling](checks.md#test-selection-and-scheduling) for isolation, timing files and CI selection.

The search test samples elapsed time and main-thread CPU time every 5 ms
and once more at completion. It allows one gap of 100 to under 150 ms only
when the main thread used less than 100 ms of CPU during that gap. A second
gap of 100 ms or more fails the test. The 5.5 s search deadline, timeout
notice, cancellation within 1 s and worker shutdown checks remain independent.

`npm test -- --test-concurrency=2` lowers the full suite's memory pressure.

See [performance and size checks](checks.md#performance-and-size-checks)
for the startup graph, production worker checks and browser pixel comparisons.

The [renderer fixture builder](../../scripts/test-support/renderer.mjs) bundles
isolated UI checks and the [route preview benchmark](../../scripts/benchmarks/layout-route-preview.mjs)
in memory. The default [workspace entry](../../scripts/test-support/workspace.jsx)
and inline TSX entries use the same automatic JSX runtime. The builder applies the global, workspace and optional Layout styles,
fixture styles and CSS modules before mounting the single script.
[Layout checks](../../scripts/ui/support/layout-canvas.mjs) share the test board,
commit counter and error capture for each fresh routing or track page.
The [Node check](../../tests/layout/renderer-fixture.test.ts) compiles the Layout
editor and the [inspector fixture](../../scripts/ui/support/compact-properties.jsx)
for the [compact property panels](../../scripts/ui/workspace/compact-properties.mjs)
without opening a browser.
Fixtures that open examples through browser data opt in with `browserExamples`.
Other fixtures use the desktop build flag. Worker URLs are disabled unless
the fixture serves its own worker modules.

The [thermal workspace fixture](../../scripts/ui/support/thermal-workspace.mjs)
observes mounted project hosts inside the test bundle. Both the mocked panel
and the opt-in EMC check compare Source, history and dirty state around
analysis. The EMC check writes recovery only to its authenticated test service.

The [Agent response fixture](../../scripts/ui/support/agent-response.mjs)
mounts the same deferred reply component for code, tables and formulas.
Formula and streaming checks load the generated KaTeX stylesheet first.
Their page route serves only the local test page and the bundled WOFF2 fonts.

The [worker builder](../../scripts/ui/support/workers.mjs) supplies the six
Layout entries for design rule and EMC editing checks. Assembly fixtures
use board geometry plus the render, mesh and tag workers their checks
exercise. Each script is served at its original relative worker URL.

`tests/core/gui-agent-parity.test.ts` compares native KiCad bytes and undo for GUI
and Agent edits behind revision, Source and close gates. Host parity checks
include `tests/assembly/resource-capabilities.test.ts`,
`tests/project/file-capabilities.test.ts` and
`tests/workspace/workbench-project-actions.test.ts`. See the [API parity matrix](../API.md#gui-and-agent-coverage).

## Agent and editor checks

<!-- prettier-ignore -->
| Agent or renderer concern | Focused checks |
| --- | --- |
| Agent adapters | `tests/agent/acp.test.ts` (DeepSeek), `tests/chat/antigravity.test.ts`, `tests/agent/provider-runtime.test.ts` |
| Context usage by model, Codex rerouting, Claude Code model changes, tool calls, Pi retries, compaction and focus when usage clears | `tests/agent/context-usage.test.ts`, `tests/agent/codex-native.test.ts`, `tests/agent/claude-native.test.ts`, `tests/agent/provider-runtime.test.ts`, `scripts/ui/agent/usage.mjs`, `scripts/ui/agent/tools.mjs` |
| Agent CLI discovery, streamed startup, cancellation and selection | `tests/agent/discovery.test.ts`, `tests/agent/detection.test.ts`, `tests/agent/cli-settings.test.ts`, `tests/host/browser-previews-bridge.test.ts`, `scripts/ui/agent/providers.mjs` (mocked browser) |
| Model catalog limits, sharing, effort reads and retries | `tests/agent/catalog.test.ts`, `tests/agent/model-catalog.test.ts`, `tests/agent/providers.test.ts`, `tests/chat/transport.test.ts`, `scripts/ui/agent/effort.mjs` (mocked browser) |
| Agent turn notifications and settings | `tests/agent/notifications.test.ts`, `tests/agent/follow-ups.test.ts`, `tests/desktop/identity.test.ts`, `tests/desktop/startup.test.ts`, `scripts/ui/agent/notifications.mjs` (design references across `/new` and Retry, queued turns, recovery validation, host delivery, modal drafts and project isolation with simulated streams and native notifications) |
| Questions and answer delivery | `tests/agent/questions.test.ts`, `scripts/ui/agent/questions.mjs`, `scripts/ui/agent/reading.mjs` |
| Conversations through project close, Save, Discard, quit, restart, files changed in another editor, interrupted writes, failures, damaged files and moved examples | `tests/project/conversations.test.ts`, `tests/chat/sessions.test.ts`, `tests/workspace/state.test.ts`, `tests/desktop/recent.test.ts`, `scripts/ui/agent/project-conversations.mjs` (the real main script, preload and workspace with temporary files, controlled dialogs and Agents, no Electron) |
| Transcript reading, search, Edit, prompt history and focus | `scripts/ui/agent/reading.mjs`, `scripts/ui/agent/follow-ups.mjs`, `scripts/ui/agent/stop.mjs` |
| Retry after failure or Stop, including context usage and compaction | `tests/agent/retry.test.ts`, `scripts/ui/agent/retry.mjs`, `scripts/ui/agent/usage.mjs` |
| Markdown, user messages, code, tables and formulas | `tests/agent/markdown.test.ts`, `scripts/ui/agent/message.mjs`, `scripts/ui/agent/code.mjs`, `scripts/ui/agent/table.mjs`, `scripts/ui/agent/math.mjs` |
| Streaming Markdown | `node scripts/ui/agent/streaming-markdown.mjs` checks parser inputs after appends, corrections and hidden updates. It tracks table and code nodes and wrap choices across split list markers, adjacent quotations, indented code and partial table separators. It checks URL labels against earlier definitions, changing links and footnotes, partial formulas and final reply DOM equality. It feeds 2 KiB at 40 ms intervals through the production reply component in headless Chromium. Each sample includes synchronous rendering and layout. The median for roughly 400 KB must stay within three times the 20 KB median. The script also reports 100 KB and times the final whole-reply render separately. |
| Tool reviews, history and diagnostics | `scripts/ui/agent/tools.mjs`, `scripts/ui/agent/history.mjs`, `scripts/ui/agent/review-navigation.mjs` |
| Applied changes by turn, late approvals, partial batches, bound values, removed fields, footprint assignments, change links and sent references across units and sheets, Layout and Assembly drafts, Layout selection after DRC and conversation changes, pending moves, pad and text selection, rectangle edits, graphic and net framing and history isolation | `tests/agent/command-execution.test.ts`, `tests/agent/design-change.test.ts`, `node scripts/ui/agent/tools.mjs --changes` (also runs by default, requires headless WebGPU for Assembly) |
| Queued messages and attachments | `scripts/ui/agent/queue-preview.mjs`, `scripts/ui/agent/follow-ups.mjs`, `scripts/ui/agent/attachments.mjs`, `scripts/ui/agent/files.mjs`, `scripts/ui/drawing/annotations.mjs` |
| Native continuation after steering and full history replay | `tests/chat/sessions.test.ts`, `tests/agent/native-continuation.test.ts`, `tests/agent/follow-ups.test.ts`, `scripts/ui/agent/steer-continuation.mjs` |
| Conversation list, pinned column and project switches | `tests/agent/follow-ups.test.ts`, `scripts/ui/agent/conversation-list.mjs` (mocked browser), `scripts/ui/project/session-menu.mjs`, `scripts/ui/workspace/divider.mjs` |
| Design references and conversation commands | `tests/agent/references.test.ts`, `scripts/ui/agent/references.mjs` (mocked browser) |
| Project folder access, document text, composer row and files read by turn | `tests/project/folder.test.ts`, `tests/project/folder-queries.test.ts`, `tests/project/folder-search.serial.test.ts`, `tests/project/folder-agent.test.ts`, `tests/host/document-text.test.ts`, `scripts/ui/agent/project-folder.mjs` |
| Opening a file listed under an answer: lines, rows and pages, Back, Source drafts, changed or refused files | `tests/project/folder.test.ts`, `tests/project/folder-queries.test.ts`, `scripts/ui/agent/open-source.mjs` |
| Component drawing | `tests/parts/component-drawing-parity.test.ts`, `tests/parts/component-drawing-geometry.test.ts`, `tests/parts/symbol-drawing.test.ts`, `tests/parts/footprint-drawing.test.ts`, `scripts/ui/schematic/component-drawing.mjs` |
| Component STEP | `tests/parts/component-cad.test.ts`, `tests/assembly/component-step-scene.test.ts`, `scripts/ui/schematic/component-drawing.mjs --model-cad`, `tests/assembly/resource-capabilities.test.ts`, `tests/assembly/component-model-service.test.ts`, opt-in `tests/cad/kernel-native.test.ts` |
| [Panel Find](../design/panels.md#panel-find) | `tests/workspace/panel-find.test.ts`, `scripts/ui/workspace/panel-find.mjs`, `scripts/ui/assembly/checks.mjs` |
| Tags and net highlighting | `tests/parts/component-tags.test.ts`, `tests/schematic/net-highlight.test.ts`, `tests/pcb/tag-paths.test.ts`, `scripts/ui/layout/tag-paths.mjs`, `scripts/ui/assembly/tags.mjs` |
| [Cross-mode component highlighting](../design/panels.md#cross-mode-component-highlighting) | `tests/parts/component-highlight.test.ts` and `scripts/ui/workspace/highlight-fit.mjs` cover drawing links, the Highlight submenu and Source navigation. |

## Project, runtime and desktop checks

<!-- prettier-ignore -->
| Concern | Representative checks |
| --- | --- |
| Architecture/Core/API | `npm run check:architecture`; Core, capabilities, lifecycle and Agent-capability tests |
| Native Source/save/recovery | Native-save/materialization, workspace-state/storage/recovery-store/recovery-ipc/bridge/close tests; `scripts/ui/project/native-source.mjs` |
| [History playback and comparison](../projects/version-history.md#verification) | `tests/project/history-playback.test.ts`, `tests/project/history-session.test.ts`, `tests/project/history.test.ts`, `tests/project/file-comparison.test.ts`, `scripts/ui/project/history.mjs`, `scripts/ui/project/history-previews.mjs` and opt-in `scripts/e2e/history-playback.mjs` |
| Home catalog, discovery and recovery | `tests/examples/reference-home.test.ts`, `tests/examples/home-distribution.test.ts`, `tests/kicad/sexpr-kernel.test.ts`, `tests/examples/power.test.ts`, `tests/examples/projects.test.ts`, `tests/examples/preparation.test.ts`, [fixture index](../../tests/fixtures/README.md) |
| Home cards, Recent and starred projects | `tests/workspace/home-stars.test.ts`, `tests/workspace/appearance.test.ts`, `tests/workspace/recent-projects.test.ts`, `tests/desktop/recent.test.ts`, `scripts/ui/project/recent.mjs` |
| Desktop update checks | `tests/desktop/update.test.ts`, `tests/desktop/update-install.test.ts`, `tests/desktop/update-macos.test.ts`, `tests/desktop/update-debian.test.ts`, `tests/desktop/update-relaunch.test.ts`, `tests/desktop/startup.test.ts`, `tests/desktop/identity.test.ts`, `tests/workspace/close.test.ts` |
| Full editing workflows | `scripts/ui/examples/home-editing.mjs`; `scripts/ui/examples/emc-editing-workflow.mjs` |
| Board inclusion and canvas modes | `tests/schematic/section.test.ts`, `tests/parts/part-properties-presentation.test.ts`, `scripts/ui/drawing/annotations.mjs` and `scripts/ui/layout/priority.mjs` |
| Project opening and view retention | `scripts/ui/workspace/startup.mjs`, `scripts/ui/project/admission.mjs`, `scripts/ui/workspace/object-retention.mjs` (also `--local-packages`), `scripts/ui/drawing/render-isolation.mjs`, `scripts/ui/project/source-retention.mjs` |
| [Split editor](../design/shell.md#split-editor) | `tests/workspace/editor-panes.test.ts` and `scripts/ui/workspace/editor-panes.mjs` cover tab assignment, focus, resizing, dock visibility, collapsing the Source file list, Source validation and shared undo. |
| [Fitting highlights](../design/panels.md#fitting-highlights) | `scripts/ui/workspace/highlight-fit.mjs` checks Space on net and tag highlights, pane isolation, input composition and board Fit fallback across the three drawing editors. |
| Presentation work | `scripts/ui/drawing/canvas-render-performance.mjs`; `scripts/ui/layout/render-performance.mjs`; `scripts/ui/assembly/render-performance.mjs`; `scripts/ui/workspace/analysis-sidebar-resize.mjs` (SPICE and Layout Thermal grips, shared widths and camera/native retention) |
| 2D graphics | `tests/drawing/gpu.test.ts`, `tests/drawing/grid.test.ts`, `scripts/ui/drawing/gpu.mjs` (backend, SVG, reversal, loss and export pixels), `scripts/e2e/drawing.mjs` (isolated production Electron, WebGPU recovery, SVG, EMC Flyback preview, commit, undo and native files) |
| Annotation presentation | `scripts/ui/drawing/annotation-outlines.mjs` (curved/transformed SVG geometry, zoom, capture/export); `scripts/ui/drawing/annotations.mjs` (Schematic/Layout/Assembly workflows) |
| Kernel | `tests/kernel-service.test.ts`, `tests/schematic/contact-kernel.test.ts`, `tests/pcb/geometry-kernel.test.ts`, `tests/assembly/geometry-kernel.test.ts`, `tests/drawing/triangulation.test.ts`, `scripts/check-renderer-workers.mjs` |
| Domain/runtime measurements | [Offline kernel benchmarks](checks.md#performance-and-size-checks), `scripts/benchmarks/footprint-drag.mjs`, `scripts/benchmarks/emc-interaction.mjs`, `scripts/benchmarks/project-runtime.ts`, `scripts/benchmarks/startup.mjs` |
| SPICE | `tests/spice/model-downloads.test.ts`, `tests/spice/reviewed-components.test.ts`, `tests/spice/power-examples.test.ts`, `tests/spice/emc-flyback.test.ts`, `tests/spice/lm25017.test.ts`, `tests/spice/lm2596-adjustable.test.ts`, `tests/spice/stream.test.ts`, [runtime checks](../plugins/spice-simulation.md#verification) |
| Pulsim | `tests/simulation/pulsim.test.ts`, `tests/project/power-files.test.ts`, `scripts/ui/simulation/workbench.mjs --pulsim`, [opt-in numerical checks](packaging.md#pulsim-build) |
| Plugin/solver boundary | Workbench-plugin, participation, runtime and model-adapter tests; isolated simulation/thermal/Agent UI checks; `scripts/ui/simulation/thermal-workbench.mjs --parasitics-dock` (selected-net extraction through the actual Workbench with mocked host services) |
| Desktop file ownership | `tests/project/locks.test.ts`, `tests/native/save.test.ts`, `tests/assembly/fcstd.test.ts` and `scripts/e2e/flyback-assembly.mjs --from-freecad` ([isolated handoff](../examples/emc-flyback.md#edit-in-freecad-and-return-to-assembly)) |
| CAD geometry and admission | `tests/cad/geometry.test.ts`; `tests/cad/sketch.test.ts`, `tests/cad/parameters.test.ts`, `tests/cad/machining-sketch.test.ts`, `tests/cad/sketch-scene.test.ts`, `scripts/ui/assembly/cad.mjs --flyback` (offline CAD kernel), `scripts/ui/assembly/cad.mjs --profile` (mocked kernel), `tests/cad/host.test.ts`; `tests/cad/kernel.test.ts`; `tests/cad/step.test.ts`; opt-in `OPENPE_TEST_MODEL_CAD=1` native-kernel tests |
| Explicit desktop checks | `scripts/e2e/startup.mjs`, `scripts/benchmarks/desktop-startup.mjs`, `scripts/benchmarks/desktop-interaction.mjs`, `scripts/benchmarks/editor-experience.mjs` |

Run browser checks with `node scripts/ui/<feature>/<check>.mjs` from the
repository root. They use isolated renderer
fixtures and controlled services. Native dialogs, clipboard permissions,
desktop dispatch and GPU presentation, CAD kernel execution and provider
authentication require their own checks. Assembly benchmarks use pinned offline
STEP assets.

[Signal E asset tests](../../tests/brand-assets.test.ts) sample the body,
outline and waveform in the SVG master, app icon, README lockups and both
workspace captures. `node scripts/ui/workspace/appearance-escape.mjs` checks
the Green swatch, theme previews and custom accents.

`node scripts/ui/workspace/brand.mjs` checks the Home mark in light, dark and
forced colours and opens the example projects in an isolated renderer.
The fixture identifies [local Assembly preview reads](../components/models.md)
separately so replacement package requests still fail the check.
Pass `--about-only` for the About dialog checks
or `--update-notice` to verify the current version's Home highlights and dismissal.

Desktop benchmarks require explicit authorization and their own isolated profiles; use `npm run dev:web` for a dev renderer, since `npm run dev` already opens Electron. Run graphical checks serially, retain bounded input/overload guards and partial evidence, and stop on desktop overload. `OPENPE_EXPERIENCE_OPERATIONS` selects experience cases; `OPENPE_EXPERIENCE_NATIVE_AX=1` enables accessibility only in that benchmark's process (unset/`0` keeps the natural environment; other values fail). Detailed protocol and measurement assumptions are in the scripts; a frame marker is not a GPU fence.

The [editor performance guide](performance.md#interaction-latency-measurements) owns the
EMC Flyback timing protocol, retained-renderer A/B runs, Node/trace diagnostics and guarded
native-wheel measurements. Run the browser-free helpers with
`node scripts/benchmarks/support/<name>.mjs --test`.

- `clock` and `safety` check clock pairing and overload guards.
- `artifact` checks snapshot identity, copy races and module paths.
- `node-diagnostics` and `trace` check diagnostic limits, lifecycle and evidence.
- `native-input` checks the parser and compiled guards without native observation or input calls.

Real-solver/model sweeps are separate opt-in runs with prepared offline resources. Report only completed checks for the reviewed tree; mock tests and command listings are not real-solver or manufacturing evidence.
