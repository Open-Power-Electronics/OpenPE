# OpenPE engineering contract

OpenPE · Electrical Engineering Studio is a local desktop workbench with Agent chat on the left and editable power electronics on the right. [Scope](README.md) covers original project files, schematic hierarchy, linked manual Layout, Assembly CAD, bounded Altium import and documented analyses. Never claim general import/model support, full KiCad ERC/DRC parity, autorouting or production qualification.

Before editing, read the [owning sections](docs/README.md) for affected behaviour and check them against the tree. Their detailed requirements apply. Update contracts and [architecture diagram](assets/architecture.drawio) when ownership, execution paths or supported artifacts change. Document each mechanism once, with implemented behaviour and verified limits. Use English for UI and maintained docs. Update `README.md` and its sole translation `README.zh-CN.md` together. Preserve electrical symbols, references and units.

Remove retired implementation, tests and docs together. No compatibility branches, aliases, migrations, inferred fields or fallback readers. Preserve current protocols and documented KiCad/vendor interoperability. Reject unsupported data before import, edit or rewrite. Preserve unknown files, unchanged bytes and metadata.

## Ownership and editing

- Follow [Architecture](docs/ARCHITECTURE.md) for layers, storage and lifecycle. Justify exceptions. Use OpenPE/`openpe` identities. Set data under `OpenPE` or explicit `OPENPE_DATA_DIR` before native naming. No former-brand fallback.
- Renderer has no Node or arbitrary path, executable, command or URL authority. Preserve isolation, sandbox, CSP and authenticated bounded loopback. Reject foreign origins. Context only observes bounded browser-safe data. API imports no Core, domain, GUI or platform implementations. Core uses only API contracts and pure domain logic.
- [Core](docs/CORE.md) governs transactions and caches. `ProjectCore` owns documents, Source drafts and whole-project undo. Workbench owns presentation, adapters and dirty baseline. DesktopWorkspace owns selection/recovery. Host ports own grants, writes and Git. Reuse only exact internally owned immutable inputs.
- GUI and Agent share preparation, validation and transactions via Core or bounded host capabilities. Preserve native dialogs and Agent restrictions. Verify native-byte/undo parity. Partial commands require explicit consent and actual displacement reporting. Expose editable parameters. Runtime discovery controls availability. Metadata grants nothing.
- Update the [owning API reference](docs/API.md) for ID/schema/result/route/bridge/lifecycle changes. Reject unsupported keywords. Edit TypeScript/generators, derive PCB schemas from canonical definitions and run `npm run build:format` for schemas, shared validators and service bundles.
- Apply [Design](DESIGN.md) to controls, shared Dialog sizes/chrome, panels and dropdowns. Generate brand assets only from `public/brand/openpe-mark.svg` via `node scripts/brand-assets.mjs`. IME including 229 cannot apply, discard, save or trigger tools. Retain hidden, invalid and stale drafts. Pending Assembly drafts block conflicting tools.
- Core gates edits by revision, Source and close. Commit the exact preview once in one validated transaction. Blocked/cancelled poses invalidate earlier previews. Preserve IDs and give copies fresh IDs/references. Geometry owns connectivity. Share `removeSelection` and `preparePartProperties`. Keep `exclude_from_sim` independent of models and Footprint styling.
- [Layout](docs/layout/README.md) governs sync, movement and fills. [Assembly](docs/assembly/README.md) governs 3D views and CAD. Preserve originating undo and fixed geometry. Check hidden/fixed geometry identically in preview and commit. Reject failed fills and retain copper. Viewing and workers cannot mutate designs. Match CAD parameters, preview and STEP with exact host keys for advanced shapes. [ERC/DRC](docs/rules/README.md) stay read-only and gated. Incomplete checks cannot establish clean results.

## Native files and recovery

- [Project files and Source](docs/projects/README.md) governs original design files, companion documents, import, Save and export. Altium import creates a separate project. Never publish snapshots as designs, disguise JSON as KiCad or create `.openpe.json`. Source edits actual text. Retain history and drafts on cancellation or failure. Apply, Save and leaving Source validate all pending files and commit once. Pending Source blocks conflicting edits, history creation/restore and Assembly entry, while keeping sidebar visibility usable.
- Retain ordinary drafts through navigation, refresh and write failure. Count them for Save/close but exclude them from design, Core, undo, recovery and automatic Agent context. Binary/truncated views are read-only. Keep PDF display separate from validated read-only host [datasheets](docs/components/datasheets.md). Never substitute local PDFs or generate project datasheet JSON.
- Electron issues bounded in-memory grants via dialogs or opaque example keys. Main-frame replacement clears grants. Same-document and subframe navigation preserve them. Save needs a live grant and the complete native set. Preserve logical IDs on Save as and library edits during preparation. Preflight targets, reject traversal/links, protect every open source, replace files atomically per file and roll back siblings on failure. No cross-file crash guarantees.
- Export applies Source and compiles before the picker without changing destination/baseline. Explorer needs a live grant or activation and Save first. [Git restore](docs/projects/version-history.md) is one gated whole-project undo. Snapshots exclude grants, destinations and results.
- Isolate mounted projects, keys, views, sessions and streams. Compare destination-native bytes to the current baseline plus Source drafts. Viewing, chat and export never dirty designs. Validate complete recovery with separate native drafts. Exclude host grants, destinations, appearance and simulation state. Preserve malformed recovery/errors without idle overwrite. Only the recovery reader deletes retired app-data `workspace.json` without migration or backup.
- After approved close, block Core and suspend/cancel capabilities before recovery and project-only grant release. Wait for cancellation and release before replacement. Resume drafts/undo on failure. Quit pauses recovery writes, reviews all unsaved work and rechecks background changes. Discard only after every decision succeeds. Failed/cancelled Save or cleanup keeps app, service and work alive. Await recovery before reload/quit.

## Resources and analysis

- [Example maintenance](docs/examples/MAINTENANCE.md) and [Libraries](docs/components/README.md) govern generation, pinned assets, provenance and licenses. Package the single `examples/` root as `examples-native/`. Open originals. Never copy, regenerate, clean or download Home content at runtime. No runtime KiCad CLI or user-library discovery. Keep preflight off startup. IDs grant nothing. Never hand-edit snapshots/pinned sources, substitute assets or use preview downloads.
- [Plugins](docs/plugins/MAINTENANCE.md) governs ownership and lifecycle. Keep PE Layout Skill fixed. Local packages require native approval, versioned manifests and bounded QuickJS with declared JSON/reads only. No native or network authority. Cancel disabled work. Verify provider policies/state, confirm uninstall and preserve unrelated global config.
- [SPICE](docs/plugins/spice-simulation.md) and [Layout Thermal](docs/plugins/layout-thermal.md) use verified bundled solvers, argument arrays and private temp directories. Accept only validated project/settings/opaque IDs. No supplied decks, scripts, executables, paths, URLs, system discovery or environment overrides. Preserve portable immutable allowlisted `.lib` assets in root `models/` with grant/link/hash checks. Only finite completed runs add references in one undo.
- [Layout Parasitics](docs/plugins/layout-parasitics.md), [Power Integrity](docs/plugins/power-integrity.md), [EMC Analysis](docs/plugins/emc-analysis.md) and [Pulsim](docs/plugins/power-simulation.md) define their supported inputs, execution and limits.
- Desktop Run requires a saved destination. Isolate results in plugin folders outside design, undo, recovery, dirty state and native discovery. Preserve prior success and unrelated or damaged files. Restore without solving, downloading or migrating. Bound logs/display without capping positive finite SPICE timing, runtime, file size or samples. Only explicit Stop retains validated partials. Thermal is read-only and requires enabled fills. Distinguish PCB and junction temperatures. For SPICE heat verify full-resolution final-20% terminal power and state assumptions.

## OpenPE Agent runtime

- Scope [tools](docs/agent/tools.md) to one Workbench project and the read-only folder chosen for it. Detect Codex, Claude Code, DeepSeek Harness, Pi and Antigravity without assuming authentication or support. All harnesses get bounded questions without permission grants. Raw KiCad gets questions only. Limit DeepSeek/Pi/Antigravity to registered OpenPE tools and scoped questions per turn. Block provider file, shell and network tools. Never read credentials, fake answers, switch providers silently or interpolate user input into shell commands.
- Follow [Agent review and execution](docs/agent/tools.md#review-and-execution). Serialize document mutations per project. Freeze review arguments. Agent and Apply use current data without caller revisions. Recheck schema, availability, targets, domain, Source and close. Auto uses the same host and never executes queued reviews. Fenced proposals require success and original sheet/fingerprint/mode. Stop keeps drafts/text and blocks late proposals.
- Bind tools/streams to run, session, project and origin. Revoke tokens on cancellation, disconnect or completion. Bound explicit Send context and scope live observations to current state. Never expose other projects, credentials, logs, model bytes or disabled results. Preserve raw text, immutable session annotations behind Source/visibility gates and bounded lazy Markdown/KaTeX. Hide proposal payloads. No raw HTML, external images or trusted evaluation.

## Verification and delivery

Keep changes local. Each push requires an explicit request for the current changes. Require explicit permission before launching Electron, `npm run test:e2e`, desktop visual/integration checks or benchmarks. Real solvers/providers require opt-in. Mocks prove no native, provider or solver behaviour. Run graphical checks singly. Stop only owned tests on overload. Never force-close the user's app or lose unsaved work.

Use the highest applicable tier by behaviour and dependencies. Review scoped diffs for formatting and unrelated changes.

- Docs/rules, also in mixed changes — `npm run check:docs` and content/format review against implementation.
- Presentation without state, interaction or contract changes — review UI, styles and copy. Run `npm run typecheck` for TS/JSX. Bundling or asset generation changes require full checks.
- Local renderer interaction without shared state, document, persistence, API or host changes — typecheck plus focused regressions or browser check including affected keys/IME. Add tests only for meaningful new behaviour.
- Core, domain, circuits, shared state/lifecycle, Source, native data, Save, recovery, history, API, security, service, Electron, dependencies or build config — focused regressions, `npm run typecheck`, full `npm test` and `npm run build`. Include names affecting native data or recovery.

Use [focused checks](docs/development/verification.md) and feature opt-ins. Iterate with `npm test -- <test paths>` where applicable. Run required full checks when stable. Serialize commands sharing outputs. Reuse unchanged passes including built-in architecture checks. Rerun after relevant changes, failures or unresolved concerns. Build/dev/package may download resources. Keep Home sweeps and mesh refinement separate. Offline sweeps never fetch.

Use `scripts/source-editor-test-helpers.mjs` on actual selected native files, JSON for projects and native parsers for schematics/boards. Use `scripts/async-browser-test-helpers.mjs` for async predicates. Keep desktop fixture designs and profiles in sibling directories.

Test the current supported host locally. Report reviewed-tree passes, focused/full coverage and gaps separately for Windows x64, macOS arm64 and glibc Linux x64. Mark unavailable hosts unverified. Linux solver builds target Debian 13 / glibc 2.41+. Distinguish disk builds from running instances. Renderer reload cannot update Electron or services.

Remove dead code without suppressing errors. Keep dependencies, builds, releases, downloads and secrets out of Git. By default, remove build outputs created for the task after verification. Retain requested deliverables and any builds the user asks to keep. Follow [Workspace artifacts](docs/DEVELOPMENT.md#workspace-artifacts) to protect existing files and evidence. Resolve cleanup targets inside the workspace and reject links before recursive operations.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
