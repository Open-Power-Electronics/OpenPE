# Setup and development

[Documentation](README.md)

OpenPE targets Windows x64, macOS arm64 and Linux x64 (glibc 2.41+, Debian 13 or equivalent). Linux arm64 and musl are unsupported. See [verification requirements](../AGENTS.md#verification-and-delivery) for checks by change type and [Architecture](ARCHITECTURE.md) for process, build and storage boundaries.

| Goal | Guide |
| --- | --- |
| Use the desktop app | [Install](#install-the-app) · [Desktop updates](#desktop-updates) · [Release notes](releases/v0.3.2.md) |
| Start a checkout | [Run from source](#run-from-source) · [Linux prerequisites](#linux-prerequisites) · [Browser development](#browser-development) |
| Verify a change | [Commands and CI](development/checks.md) · [Focused checks by area](development/verification.md) · [Performance measurements](development/performance.md) |
| Prepare a release | [Packages and solver builds](development/packaging.md) · [Generated resources](architecture/resources.md) |
| Keep local work safe | [Workspace artifacts](#workspace-artifacts) · [Storage locations](architecture/storage.md) |

## Install the app

Download the Windows x64 NSIS installer, macOS arm64 DMG, or Linux x64 AppImage or Debian package from [GitHub Releases](https://github.com/Open-Power-Electronics/OpenPE/releases). Each includes ngspice, Pulsim, Gmsh, Elmer, libraries and examples. Replace `<version>` in the Linux commands with the installer version.

For complete offline component previews, [add the official KiCad STEP library](components/README.md#add-the-official-step-library).

Run the unsigned Windows NSIS setup wizard, choose the installation folder, then select
**Install**. Fresh installations use the current user account. The finish page
offers **Launch OpenPE**. On macOS,
drag the app from its disk image to Applications.

The macOS app has no Developer ID signature or Apple notarization. If macOS cannot verify
the developer, confirm the download and its published SHA-256 before choosing
**Open Anyway** in System Settings → Privacy & Security. If macOS reports that
the app is damaged, stop and report the installer version and checksum.
[Apple’s first-launch guidance](https://support.apple.com/102445)

On Debian 13 amd64, run the following command from the download directory.
Then launch **OpenPE** from the desktop menu or run `openpe` as your usual user.

```sh
sudo apt install ./openpe_<version>_amd64.deb
```

To use the AppImage on a compatible Linux x64 desktop, run:

```sh
chmod +x OpenPE-<version>.AppImage
./OpenPE-<version>.AppImage
```

If FUSE is unavailable, launch with `./OpenPE-<version>.AppImage --appimage-extract-and-run`. Both Linux packages require glibc 2.41 or newer. See [Linux prerequisites](#linux-prerequisites) for desktop libraries and virtual-machine graphics.

### Desktop updates

Eligible desktop installations check GitHub Releases once after the main window
loads. A newer release adds **Update available** immediately above the Agent icon.
Select it to download and verify the update, review any unsaved work and restart
into the new version. Cancelling the review lets you restart with the staged
update later in the same session. An offline or failed check is silent.

After the updated app opens, Home shows a dismissible notice in the bottom-right
corner with the installed version, bundled highlights when available, and a
link to its GitHub release notes.

- Windows updates use an installed x64 NSIS build with the default OpenPE data directory.
- macOS updates use a user-owned arm64 application whose containing folder allows replacement. Copy OpenPE to Applications or another writable folder before opening it.
- Linux AppImage updates use an owner-controlled x64 image in a writable directory.
- Debian updates use the installed OpenPE `amd64` package and a graphical PolicyKit authentication agent with `pkexec`. Approve the system prompt to apply the local package upgrade.

## Run from source

Install Git, then clone [Open-Power-Electronics/OpenPE](https://github.com/Open-Power-Electronics/OpenPE) and open the checkout. Use the exact Node.js version in [`.nvmrc`](../.nvmrc) and the npm version in [`package.json`](../package.json) (`packageManager`). On macOS, install Xcode Command Line Tools with `xcode-select --install`.

Install rustup. In the checkout, run `rustup show active-toolchain`.
[`rust-toolchain.toml`](../rust-toolchain.toml) selects the compiler, Cargo
and the `wasm32-unknown-unknown` target for this project.
Desktop installers already contain the compiled module. Source builds also
require the [Pulsim build tools](development/packaging.md#pulsim-build).

On Linux x64, follow the [Linux solver build steps](development/packaging.md#maintainer-solver-builds)
after `npm ci` and before
starting the app, preparing examples or building OpenPE.

```sh
npm ci
npm run libraries:download
npm run dev
```

If dependency installation skipped scripts, run `npm run postinstall` before starting Electron.

`npm run dev` prepares the Rust module, formats and Home assets, verifies or downloads the
prebuilt solver resources, prepares Pulsim and starts Electron with renderer hot reload. Use
`npm run dev -- --verbose` for preparation logs. If a solver release is
unavailable, prepare [a verified local archive or rebuild](development/packaging.md#solver-release-access).

`npm run dev` leaves [project files unlocked](projects/save.md#editing-in-one-application-at-a-time).
Use `npm start` after a build to test desktop file locking.

Run one development server at a time. Save work and restart the app after Electron or service changes; renderer reload does not replace those modules. Agent integrations are configured separately in Settings. Manual editing and simulation do not require an Agent.

## Linux prerequisites

Use X11 or Wayland and the runtime libraries declared in `package.json` under `build.deb.depends`. Keep the Chromium sandbox enabled. Assembly, library models and STEP previews require WebGPU. Schematic and Layout retain SVG drawing when WebGPU is unavailable.

For a blocklisted virtual Mesa renderer, use `npm start -- --ignore-gpu-blocklist`; desktop checks use `OPENPE_E2E_MESA=1 npm run test:e2e`. This explicit compatibility option retains the sandbox. Proxy-based environments can use `NODE_USE_ENV_PROXY=1` and writable npm/Electron caches.

## Browser development

```sh
npm run examples:prepare
npm run dev:web
```

Open [http://127.0.0.1:3000](http://127.0.0.1:3000). Browser and desktop development share this port. Native file dialogs and Agent chat require Electron; authenticated CAD previews and bundled plugins follow the [browser preview boundaries](architecture/host.md#browser-development-previews).

Prepare missing CAD/thermal resources with `npm run thermal:prepare`, ngspice with `npm run simulation:prepare`, Pulsim with `npm run pulsim:prepare`, and the optional full KiCad STEP collection with `npm run libraries:download-models`.

## Workspace artifacts

| Path | Contents |
| --- | --- |
| `.openpe/` | Development and test caches, temporary fixtures, local inputs and optional app data overrides |
| `test-results/` | Check outputs, temporary profiles, audit inputs and [benchmark snapshots](development/performance.md) |
| `test-results/e2e/<check>-<id>/` | One desktop suite's screenshots, isolated profile and fixture designs |
| `test-results/ui/<feature>/<check>/` | Captures and diagnostics for one UI check |
| `test-results/benchmarks/<check>/` | Named performance reports, traces and isolated sample directories |
| `.openpe/records/` | Retained local evidence, diagnostics and original notices from completed checks |
| `.next/dev/`, `.next/cache/` | Local development output and rebuildable compiler caches |
| `out/`, `release/`, `release-*/` | Exported renderer, packages and maintainer solver archives |
| `lib/home-preview-sheets.json`, `lib/home-project-data/` | [Vector thumbnails and per-project native browser packs](examples/MAINTENANCE.md#thumbnail-and-project-data) |
| `tmp/` | Local experiments |
| `app/katex.generated.css` | Local [math stylesheet](architecture/resources.md#fonts-and-stylesheet) prepared before the renderer build |

The [output helper](../scripts/test-support/output.mjs) derives directories for
[UI checks](../scripts/ui/) and [benchmarks](../scripts/benchmarks/) from their
script paths. It rejects links and ordinary files at each directory level.
Repeating a check can replace named screenshots or reports. Isolated runs use
separate directories. Where the script accepts an explicit screenshot
destination, that destination takes precedence.

The shared [Flyback tag checks](examples/emc-flyback.md) use `test-results/flyback-tags/`.
Example editing runs and the full-sheet text audit keep their dedicated
`test-results/emc-editing-workflow/` and `test-results/example-text-layout/`
directories.

Each [desktop end-to-end suite](../scripts/e2e/) prints its own output directory.
Keep fixture designs and profiles in separate subdirectories. The editor
experience and Assembly render checks keep their [retained renderer
snapshots](development/performance.md#interaction-latency-measurements) under
`test-results/editor-experience-*/`. The shared desktop input lock is
`test-results/editor-experience.lock`. The
[FreeCAD handoff](examples/emc-flyback.md#edit-in-freecad-and-return-to-assembly)
uses `test-results/model-cad/` to share a specific redraw with the browser check.

The renderer artifact and native input [self-tests](development/performance.md#interaction-latency-measurements)
remove their own synthetic fixtures after a successful check. Failed fixtures,
benchmark profiles and recorded renderer snapshots remain available for review.

Keep the latest retained version under `release/v<version>/`. Store local
installers with their checksums in `local-build/` and publication records in
`publish/`. Verify the checksum against the published asset before treating
a local build as the distributed installer.

Follow the [build retention rule](../AGENTS.md#verification-and-delivery) after
verification. Cleanup can include unused builds from earlier runs, temporary
test profiles, redundant test results and rebuildable caches.

Review ignored paths with `git status --ignored --short`. Inspect each target
for unrelated files and nested repositories, especially in `.openpe/` and
`test-results/`. Resolve paths inside the workspace and reject links throughout
the target tree. Leave files in use or of uncertain ownership alone.

Preserve release deliverables, tracked files, native designs, offline resources,
original sources and notices, recovery data and backups.
The [saved plugin results](plugins/MAINTENANCE.md#project-data-directories) beside examples
are independent of test output. See [application storage](architecture/storage.md) and [generated resources](architecture/resources.md) for what each directory contains.
