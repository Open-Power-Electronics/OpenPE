# Setup and development

OpenPE targets Windows x64, macOS arm64 and Linux x64 (glibc 2.41+, Debian 13 or equivalent). Linux arm64 and musl are unsupported. [AGENTS.md](../AGENTS.md#verification-and-delivery) owns validation requirements; [Architecture](ARCHITECTURE.md#storage-and-build-boundaries) owns process, build and storage boundaries.

## Install the app

Download the Windows x64 NSIS installer, macOS arm64 DMG, or Linux x64 AppImage or Debian package from [GitHub Releases](https://github.com/Open-Power-Electronics/OpenPE/releases). Each includes ngspice, Gmsh, Elmer, libraries and examples. Replace `<version>` in the Linux commands with the installer version.

For complete offline component previews, [add the official KiCad STEP library](LIBRARIES.md#add-the-official-step-library).

Run the unsigned Windows NSIS setup wizard, choose the installation folder, then select
**Install**. Fresh installations use the current user account. The finish page
offers **Launch OpenPE**. On macOS,
drag the app from its disk image to Applications.

The macOS beta has no Developer ID or Apple notarization. If macOS cannot verify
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

Install Node.js 24 and Git, then clone [Open-Power-Electronics/OpenPE](https://github.com/Open-Power-Electronics/OpenPE) and open the checkout. On macOS, install Xcode Command Line Tools with `xcode-select --install`.

On Linux x64, follow the [Linux solver build steps](#maintainer-solver-builds)
after `npm ci` and before
starting the app, preparing examples or building OpenPE.

```sh
npm ci
npm run libraries:download
npm run dev
```

If dependency installation skipped scripts, run `npm run postinstall` before starting Electron.

`npm run dev` prepares formats and Home assets, verifies or downloads the
prebuilt solver resources, and starts Electron with renderer hot reload. Use
`npm run dev -- --verbose` for preparation logs. If a solver release is
unavailable, prepare [a verified local archive or rebuild](#solver-release-access).

Run one development server at a time. Save work and restart the app after Electron or service changes; renderer reload does not replace those modules. Agent integrations are configured separately in Settings. Manual editing and simulation do not require an Agent.

## Linux prerequisites

Use X11 or Wayland and the runtime libraries declared in `package.json` under `build.deb.depends`. Keep the Chromium sandbox enabled. Assembly, library models and STEP previews require WebGPU. Schematic and Layout retain SVG drawing when WebGPU is unavailable.

For a blocklisted virtual Mesa renderer, use `npm start -- --ignore-gpu-blocklist`; desktop checks use `OPENPE_E2E_MESA=1 npm run test:e2e`. This explicit compatibility option retains the sandbox. Proxy-based environments can use `NODE_USE_ENV_PROXY=1` and writable npm/Electron caches.

## Browser development

```sh
npm run examples:prepare
npm run dev:web
```

Open [http://127.0.0.1:3000](http://127.0.0.1:3000). Browser and desktop development share this port. Native file dialogs and Agent chat require Electron; authenticated CAD previews and bundled plugins follow the [browser preview boundaries](ARCHITECTURE.md#browser-development-previews).

Prepare missing CAD/thermal resources with `npm run thermal:prepare`, ngspice with `npm run simulation:prepare`, and the optional full KiCad STEP collection with `npm run libraries:download-models`.

## Checks and generation

| Command                    | Purpose                                                           |
| -------------------------- | ----------------------------------------------------------------- |
| `npm run check:docs`       | Check names, links, npm commands and inline test and script paths  |
| `npm run typecheck`        | Check architecture boundaries and TypeScript                      |
| `npm test`                 | Regenerate formats, check architecture and run data/runtime tests |
| `npm run build:format`     | Generate schemas, validators and service bundles                  |
| `npm run examples:prepare` | Prepare portable Home assets and verify original projects         |
| `npm run build`            | Prepare resources and build the renderer                          |
| `npm run package`          | Build and check the host installer                                |

Use the [verification index](ARCHITECTURE.md#verification) to select Node tests
and pass their paths after `npm test --`. For example, check the Home catalog,
native opening and recovery with `npm test -- tests/reference-home.test.ts tests/example-projects.test.ts`.
The [fixture index](../tests/fixtures/README.md) lists the inputs.
[Example regeneration](EXAMPLES.md#regeneration-and-resource-preparation) covers
the native projects and pinned KiCad versions.

Before a standalone typecheck on a fresh checkout, run `npx next typegen` to
generate the ignored `next-env.d.ts` and route types. `npm run dev` and
`npm run build` generate these files through Next.js startup/build.

## Packaging

`npm run package` prepares libraries, regenerates brand assets, builds the renderer and invokes electron-builder for local output. It then checks the packaged service's runtime modules.

| Host        | Output                                                                                                        |
| ----------- | ------------------------------------------------------------------------------------------------------------- |
| Windows x64 | `release/win-unpacked/` and `release/OpenPE-<version>-x64.exe`                                                |
| macOS arm64 | `release/mac-arm64/OpenPE.app` and `release/OpenPE-<version>-arm64.dmg`                                       |
| Linux x64   | `release/linux-unpacked/openpe`, `release/OpenPE-<version>.AppImage` and `release/openpe_<version>_amd64.deb` |

To try either Linux package, follow [Install the app](#install-the-app) using the filename from your build.

`package.json` supplies the version and supported package targets.

macOS arm64 beta builds use a local ad hoc signature to seal the finished app
bundle. The embedded ngspice and thermal files retain their pinned bytes inside
that seal. This build uses no Apple signing credentials and is not notarized.

### Release candidates

The manual [Release build workflow](../.github/workflows/release-build.yml) builds
Windows x64 and macOS arm64 on native runners and Linux x64 in a digest-pinned
Debian 13 container. The requested version must match `package.json`. It runs
documentation, type and full test checks before packaging, and uploads the
matching installers and their SHA-256 checksums as workflow artifacts. It does
not push code, create tags or publish GitHub Releases.
Review all platform results before approving publication.

Publish the four installers listed above and put the verified SHA-256 values in
the release notes. The workflow checksum files serve build verification. GitHub
adds two source archives, for six entries on the Release page.

The Linux job rebuilds the existing pinned solver archives with the documented
toolchain, then prepares them locally. File or archive hash differences fail
the build; the workflow never updates solver locks. A mismatch requires a
separate maintainer rebuild and reviewed pin update before a candidate can ship.

## Workspace artifacts

| Path                         | Contents                                                                                                       |
| ---------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `.openpe/`                   | Development and test caches, temporary fixtures, local inputs and optional app data overrides                  |
| `test-results/`              | Check outputs, temporary profiles, audit inputs and [benchmark snapshots](LAYOUT.md#examples-and-verification) |
| `.next/`, `out/`, `release/` | Renderer builds, packages and maintainer solver archives                                                       |
| `tmp/`                       | Local experiments                                                                                              |

Classify ignored files by their consumers before cleanup. Resolve each target
inside the workspace and reject links before recursive operations. Keep native
designs, prepared offline resources, corresponding sources and notices, current
builds, recovery and private Git history. See [Storage and build boundaries](ARCHITECTURE.md#storage-and-build-boundaries)
for application-owned stores and generated files.

## Solver release access

Ordinary `simulation:prepare` and `thermal:prepare` install or reuse verified host bundles; they do not compile or read credentials. `simulation:verify` and `thermal:verify` check installed resources offline. Runtime release archives require pinned SHA-256, size and file hashes; unexpected entries and links are rejected. GitHub redirects stay on approved GitHub hosts. Signed query parameters are accepted on GitHub's asset CDN hosts.

If an archive is unavailable, prepare it with the [matching build command](#maintainer-solver-builds). If you already have copies of the pinned archives, install them directly:

```sh
npm run simulation:prepare -- --archive path/to/ngspice.tar.gz
npm run thermal:prepare -- --archive path/to/thermal.tar.gz
```

## Maintainer solver builds

Maintainer rebuilds write to `release/solvers/`; the locks record archive names, release tags and hashes.

| Host          | Rebuild command               | Pinned toolchain                                                                                                                              |
| ------------- | ----------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| macOS arm64   | `npm run solvers:build-macos` | Apple clang 17.0.0, SDK 26.2, Homebrew GCC 16.2.0, CMake 4.4.5                                                                                |
| Debian 13 x64 | `npm run solvers:build-linux` | Debian GCC/GFortran and compiler runtimes 14.2.0-19, glibc 2.41, CMake 4.4.5, Debian patchelf 0.18.0-1.4, Make, Python 3, curl, patch and tar |

The Linux builders reserve private directories at `/tmp/openpe-ngspice-linux`
and `/tmp/openpe-thermal-linux` to stabilize absolute build paths embedded by
upstream tools. Each build moves its working files to a separate private
directory under `.openpe/build/` on exit. If an interrupted build still occupies
a reserved path, move your build directory aside before retrying. The builders
reuse hash-verified source downloads in `.openpe/downloads/`.

Linux x64 source builds prepare the two revision `-3` solver archives locally
with `npm run solvers:build-linux`. Desktop installers already contain both bundles.
For a new archive revision, generate
the pins with `npm run solvers:build-linux -- --update-lock`, review the diff,
and verify a fresh build with `npm run solvers:build-linux` before preparing
solvers and examples. Give changed archive bytes new archive names and release
tags. Ordinary archive installation needs no compiler.
[SPICE build details](SIMULATION.md#portable-models-and-bundled-solver) · [Thermal build details](THERMAL.md#runtime-and-lifecycle)

`npm run solvers:publish` publishes the current macOS/Linux host's two archives to `Open-Power-Electronics/OpenPE` as prereleases with `--latest=false`. Make the corresponding sources, build scripts and notices available alongside the binary downloads. **Owner approval is required before publishing.**
