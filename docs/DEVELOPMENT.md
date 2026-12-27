# Setup and development

OpenPE targets Windows x64, macOS arm64 and Linux x64 (glibc 2.41+, Debian 13 or equivalent). Linux arm64 and musl are unsupported. [AGENTS.md](../AGENTS.md#verification-and-delivery) owns validation requirements; [Architecture](ARCHITECTURE.md#storage-and-build-boundaries) owns process, build and storage boundaries.

## Install the app

Download the Windows x64 NSIS installer, macOS arm64 DMG, or Linux x64 AppImage or Debian package from [GitHub Releases](https://github.com/Open-Power-Electronics/OpenPE/releases). Each includes ngspice, Pulsim, Gmsh, Elmer, libraries and examples. Replace `<version>` in the Linux commands with the installer version.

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

Install Git, then clone [Open-Power-Electronics/OpenPE](https://github.com/Open-Power-Electronics/OpenPE) and open the checkout. Use the exact Node.js version in [`.nvmrc`](../.nvmrc) and the npm version in [`package.json`](../package.json) (`packageManager`). On macOS, install Xcode Command Line Tools with `xcode-select --install`.

Install rustup. In the checkout, run `rustup show active-toolchain`.
[`rust-toolchain.toml`](../rust-toolchain.toml) selects the compiler, Cargo
and the `wasm32-unknown-unknown` target for this project.
Desktop installers already contain the compiled module. Source builds also
require the [Pulsim build tools](#pulsim-build).

On Linux x64, follow the [Linux solver build steps](#maintainer-solver-builds)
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

Prepare missing CAD/thermal resources with `npm run thermal:prepare`, ngspice with `npm run simulation:prepare`, Pulsim with `npm run pulsim:prepare`, and the optional full KiCad STEP collection with `npm run libraries:download-models`.

## Checks and generation

Use a **fresh checkout** for [CI](../.github/workflows/ci.yml).
[The same driver](../scripts/ci.mjs) checks the pinned Node.js and npm versions
locally and on GitHub. Keep your development checkout separate. Both fast
and full checks can replace `node_modules` with `npm ci`.

### Fast checks

Pushes to `main` and pull requests run **one Windows x64 job**. Run the same
command locally with `npm run ci`. Fast installation skips package lifecycle
scripts including the Electron binary download. Every affected test file
runs, including resource-dependent and long-running suites.

On Windows, the first code check installs the complete locked tree and keeps
one compressed copy in `.openpe/ci-dependencies.bin`. Later runs verify the
installed files or restore them in a fresh checkout. A changed installation,
unusable cache or changed dependency inputs trigger a clean install. TypeScript
uses its own incremental record in `tsconfig.tsbuildinfo`. Automatic checks
can also reuse [verified STEP previews](ARCHITECTURE.md#verification).
For a cold comparison, run `npm run ci` in a fresh checkout without restoring
`.openpe/`, generated resources or `tsconfig.tsbuildinfo`. Check the reported
selection with `npm run ci -- plan` first. The log times dependency setup,
the compiler and tests separately. GitHub also spends time provisioning the
runner, checking out the repository and transferring caches.

- `npm run ci -- plan` previews the selection using installed dependencies.
  The log and GitHub step summary name the base commit, required resources,
  selected suites and the change responsible for each selection.
- GitHub compares the whole push against the previous tip, or the pull request
  merge against its base. Each push runs independently so a later push cannot
  cancel checks for an earlier range. A new run for the same pull request
  replaces the previous one. To replay a comparison in a clean checkout of the
  same revision, run `npm run ci -- fast <base-sha>` with the full commit SHA.
  Use `npm run ci -- plan <base-sha>` to inspect the same comparison.
- Locally, CI includes commits since the common ancestor with `origin/main`,
  staged and unstaged edits and new non-ignored files. Without a local
  `origin/main` reference it compares the working tree with `HEAD`. With
  no differences it checks the last commit against its first parent. When
  the old tip is unavailable, CI selects every test on the current host.
- Changes confined to the root README files, AGENTS, CONTRIBUTING, DESIGN
  and Markdown in `docs/` or `docs/releases/` run documentation checks only.
  CI installs the Markdown parser and its dependencies from the repository
  lockfile in a temporary directory, leaving project dependencies untouched.
  Other changes also run Next.js type generation, architecture checks and
  TypeScript. [Test selection](ARCHITECTURE.md#verification) then adds all
  affected tests. Rust source, toolchain and geometry build changes run
  locked Rust unit tests and the WebAssembly boundary tests.
- Model tests can fetch the pinned simulation files alone. Tests that need
  the official KiCad libraries request them separately. Home tests that need
  prepared examples use the bundled Gmsh and include the model preparation.
  Linux builds the local solver archives before preparing Gmsh. Preparation
  errors fail CI. The isolated 50,000-file search runs before other selected
  tests. These checks can take longer when a change has many dependents.

### Full checks

Run `npm run ci -- full` locally to install from scratch and run the complete checks,
Rust tests, resource preparation and Node suite on your host.
For the cross-platform run, choose **Actions → CI → Run workflow** on the
reviewed ref. Automatic checks cannot cancel a manual run.

- `npm run ci -- checks` runs documentation, route types, architecture and
  TypeScript on Ubuntu.
- On both Windows Server 2022 x64 and macOS arm64, GitHub runs
  `npm run ci -- test 1/2` and `npm run ci -- test 2/2` independently.
  The first runs Rust tests and prepares all external resources. The second
  runs self-contained tests, including the isolated search test. Both verify
  the Rust compiler and build WebAssembly. Each host check requires both
  shards to pass. Use `npm run ci -- test` to run the pair together locally.
- The manual Linux x64 job uses the same pinned Debian 13 container,
  shared Rust module, solver build and unsharded checks as the release
  workflow. It skips installer production and upload.
- [Release builds](#release-candidates) run all Node tests without sharding
  on Windows, macOS and Debian 13 x64 before packaging. The shared job tests
  Rust and supplies the same module to all hosts. Real solver and optional
  CAD integration checks still require separate opt-in.

`npm run ci:prepare` overlaps Pulsim compilation and library preparation with
ngspice and thermal setup. The latter two run in order because they share
source archives. Home waits for libraries and both solvers. All tasks must
succeed before testing. On Linux, preparation requires both archives from
`npm run solvers:build-linux`. Linux CI builds them automatically for full
runs and releases. Use the [pinned build tools](#maintainer-solver-builds).

Node tests use three concurrent files after any [isolated checks](ARCHITECTURE.md#verification).
Only the test step sets `NODE_COMPILE_CACHE` to `.openpe/ci-compile`.
On Windows, CI selects a canonical NTFS temporary directory and verifies
native project write protection before starting resource preparation or tests.
This keeps generated CAD files under the same verified temporary root.
Compare skips as well as failures. Windows sessions
without permission to create file symlinks skip the file-link cases in the
development cache and SPICE model picker tests. Verify those cases in the
hosted Windows full run.

### Commands

| Command                    | Purpose                                                           |
| -------------------------- | ----------------------------------------------------------------- |
| `npm run check:docs`       | Check names, links, npm commands and inline test and script paths  |
| `npm run typecheck`        | Check architecture boundaries and TypeScript                      |
| `npm test`                 | Prepare geometry and formats, check architecture and run tests    |
| `npm run build:geometry`   | Compile or verify the local PCB WebAssembly module                |
| `npm run build:format`     | Generate schemas, validators, services, math CSS and Home data    |
| `npm run examples:prepare` | Prepare portable Home assets and verify original projects         |
| `npm run build`            | Prepare resources and build the renderer                          |
| `npm run package`          | Build and check the host installer                                |

Use the [verification index](ARCHITECTURE.md#verification) to select Node tests
and pass their paths after `npm test --`. For example, check the Home catalog,
native opening and recovery with `npm test -- tests/reference-home.test.ts tests/example-projects.test.ts`.
The [fixture index](../tests/fixtures/README.md) lists the inputs.

Development, tests and production builds check the SHA-256 hashes of the Rust
sources, Cargo manifest, lockfile, build script and generated module before
reusing it. A cache miss runs Cargo offline with the lockfile. Only the
generated `public/pcb-geometry.wasm` ships alongside the compiler worker.
After a Rust change during development, run `npm run build:geometry` and
reload the renderer after saving. Changing the toolchain file also
invalidates the cached module. Run the native unit tests with
`cargo test --locked --offline --manifest-path rust/pcb-geometry/Cargo.toml`.
Release builds compile once with the pinned Rust compiler and each host checks the same
module and source receipt before testing and packaging.
[Example regeneration](EXAMPLES.md#regeneration-and-resource-preparation) covers
the native projects and pinned KiCad versions.

Before a standalone typecheck on a fresh checkout, run `npx next typegen` to
generate the ignored `next-env.d.ts` and route types. `npm run dev` and
`npm run build` generate these files through Next.js startup/build.

### Performance and size checks

Use the same toolchain, inputs and build mode on both revisions. Keep the
results for the renderer, host services and WebAssembly module separate.

- Run `node scripts/check-startup-ui.mjs --bundle-only` without a browser.
  Compare **afterBytes** across revisions. It counts minified esbuild chunks
  reachable at startup once each. **startupValidatorBytes** reports the
  validator's share of that total. **beforeBytes** adds deferred editors to
  the same revision. The check also keeps full projects out of the thumbnail
  and project loader imports. These figures measure the import graph only.
- Run `npm run build:format` and `npm run build:geometry` before comparing
  generated files. Count the validator inside the renderer or the service
  that bundles it only once. Measure installer size from a packaged build.
- After format generation, `node scripts/check-agent-math-ui.mjs` loads all
  local KaTeX faces in a browser and checks formula layout, MathML and
  keyboard scrolling. Run it separately from other browser checks.
- Set `OPENPE_SCREENSHOT_DIR` to a fresh directory per run to keep earlier
  evidence from the math, streaming Markdown, model compositing and model
  Render browser checks. Each script uses its usual directory when unset.
- After `npm run build`, run
  `node --import tsx scripts/check-pcb-fill-worker-bundle.mjs` to exercise
  the emitted workers and verify their use of the compiled module in Node.
  See [Layout verification](LAYOUT.md#examples-and-verification) for coverage.
- With [explicit approval](../AGENTS.md#verification-and-delivery), run
  `node scripts/check-drawing-gpu.mjs` alone. It compares SVG and WebGPU
  in a browser and checks compact copper against general instances with and
  without a mask. Pixel comparisons use in-memory captures. In the two-zone
  fixture, changing all four color channels of the second zone must produce
  one 16-byte uniform write and no vertex writes for both solid and mixed
  layers. Replaying a masked frame writes zero bytes. Changing one blocker
  radius or panning horizontally writes four bytes each. Returning to the
  original view and removing the mask writes 20 bytes.
- Use the [offline contact and airwire benchmark](LAYOUT.md#offline-contact-and-airwire-benchmark)
  to compare TypeScript and Rust independently of [interaction timing](LAYOUT.md#interaction-latency-measurements).

## Packaging

`npm run package` prepares libraries, regenerates brand assets, builds the
desktop renderer and invokes electron-builder for local output. It then
checks packaged resources and service modules. See the
[build boundaries](ARCHITECTURE.md#storage-and-build-boundaries) for the
differences between a desktop package and a standalone renderer build.

OpenPE's interface is in English. Desktop packages keep English (US and UK),
Simplified Chinese and Traditional Chinese for Chromium's own prompts and
menus. Before the first window opens, the packaged app selects the primary
system language or an explicit Chromium `--lang` choice. Chinese script and
region select Simplified or Traditional Chinese. Other unsupported languages
use US English. This leaves keyboard input, Unicode project text and
application documents unchanged.

| Host        | Output                                                                                                        |
| ----------- | ------------------------------------------------------------------------------------------------------------- |
| Windows x64 | `release/win-unpacked/` and `release/OpenPE-<version>-x64.exe`                                                |
| macOS arm64 | `release/mac-arm64/OpenPE.app` and `release/OpenPE-<version>-arm64.dmg`                                       |
| Linux x64   | `release/linux-unpacked/openpe`, `release/OpenPE-<version>.AppImage` and `release/openpe_<version>_amd64.deb` |

To try either Linux package, follow [Install the app](#install-the-app) using the filename from your build.

`package.json` supplies the version and supported package targets.

macOS arm64 beta builds use a local ad hoc signature to seal the finished app
bundle. The embedded ngspice, Pulsim and thermal files retain their pinned bytes inside
that seal. This build uses no Apple signing credentials and is not notarized.

### Release candidates

The [Release build workflow](../.github/workflows/release-build.yml) runs
manually with read-only repository access. It builds candidates for review.
Tagging and publication are separate maintainer actions.

1. Review the [release notes](releases/v0.3.1.md), the Home update highlights
   and the version in `package.json`, `package-lock.json` and the workflow
   default. Use the numeric version without the leading `v` for `expected_version`.
2. Select **Actions → Release build (no publication) → Run workflow** on the
   reviewed ref. Record the run's commit SHA. The shared job checks the requested
   version against both npm manifests before compiling Rust or starting the
   platform jobs. The workflow shares one Rust
   geometry build across Windows x64, macOS arm64 and the pinned Debian 13
   x64 container. Each host checks the version, documentation, types and
   full test suite before packaging. Before installing dependencies, the
   Windows Server 2022 x64 job checks that a held
   [project lock](FORMAT.md#editing-in-one-application-at-a-time) blocks
   a separate request for write access. Windows tests use the canonical
   local NTFS temp directory.
   The runner workspace and `RUNNER_TEMP` can be on [ReFS](https://github.com/actions/runner-images/issues/15315).
3. Check the shared geometry job, all three packaging jobs and the verification
   job. The latter downloads each artifact separately and compares the SHA-256
   sums of all four installers with the uploaded manifests. For local review, download one
   `OpenPE-<version>-<platform>` artifact per platform. Each includes
   `SHA256SUMS`. Verify the four installers against their respective checksum
   files and job summaries. Extract each artifact into its own directory so
   one checksum file cannot overwrite another.
4. After approval, tag the exact reviewed commit as `v<version>`. Attach the
   four installers and include the verified SHA-256 values in the release
   notes. GitHub supplies the two source archives. Leave workflow-only files,
   including the shared geometry module, off the public asset list.

The Linux job rebuilds the existing pinned solver archives with the documented
toolchain, then prepares them locally. File or archive hash differences fail
the build; the workflow never updates solver locks. A mismatch requires a
separate maintainer rebuild and reviewed pin update before a candidate can ship.

## Workspace artifacts

| Path                         | Contents                                                                                                       |
| ---------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `.openpe/`                   | Development and test caches, temporary fixtures, local inputs and optional app data overrides                  |
| `test-results/`              | Check outputs, temporary profiles, audit inputs and [benchmark snapshots](LAYOUT.md#examples-and-verification) |
| `.next/dev/`, `.next/cache/` | Local development output and rebuildable compiler caches                                                       |
| `out/`, `release/`, `release-*/` | Exported renderer, packages and maintainer solver archives                                                 |
| `lib/home-preview-sheets.json`, `lib/home-project-data/` | [Vector thumbnails and per-project native browser packs](EXAMPLES.md#thumbnail-and-project-data) |
| `tmp/`                       | Local experiments                                                                                              |
| `app/katex.generated.css`   | Local [math stylesheet](ARCHITECTURE.md#storage-and-build-boundaries) prepared before the renderer build       |

Follow the [build retention rule](../AGENTS.md#verification-and-delivery) after
verification. Cleanup can include unused builds from earlier runs, temporary
test profiles, redundant test results and rebuildable caches.

Review ignored paths with `git status --ignored --short`. Inspect each target
for unrelated files and nested repositories, especially in `.openpe/` and
`test-results/`. Resolve paths inside the workspace and reject links throughout
the target tree. Leave files in use or of uncertain ownership alone.

Preserve release deliverables, tracked files, native designs, offline resources,
original sources and notices, recovery data and backups.
The [saved plugin results](PLUGINS.md#project-data-directories) beside examples
are independent of test output. See [Storage and build boundaries](ARCHITECTURE.md#storage-and-build-boundaries)
for the application-owned stores and generated files.

## Installed solver sources

The desktop package includes corresponding sources for Gmsh, Elmer,
ngspice and their listed dependencies. Use a Zstandard-capable archive
tool with support for windows up to 128 MiB to open `.tar.zst` files
manually. Installation and simulation need no
extra extraction tools. The original `.tar.gz` and `.tgz` downloads remain
in the local resource directories. The build leaves `.tar.xz` files intact.

Under the installed resources directory, `solver-sources.json` records the
original and installed names, sizes and SHA-256 hashes, plus the size and
hash of each byte-verified TAR. Thermal sources are in `thermal/1/sources`
and ngspice sources in `third-party-source`. Linux shares the Debian GCC
archives from the thermal directory. The first package build can spend
several minutes preparing these archives.

## Pulsim build

Source builds need Git, CMake 3.22+ and a C++23 toolchain. On Windows x64,
install Visual Studio 2022 Build Tools with Desktop development with C++,
the Windows SDK and CMake. macOS arm64 targets current Xcode and Linux x64
targets Debian 13 with GCC 14. Installed apps need no build tools.

`npm run pulsim:prepare` runs during desktop development and build. It checks
the host-specific binary, build inputs, notice and Eigen source archive.
For a fresh build it retrieves only the [Pulsim 3.1.0](https://github.com/lgili/Pulsim/tree/e292ab0cc8460c5c8c651b5f77416ffc38fb8f8a)
headers and license and the Eigen 3.4.0 archive, verifying the pinned hashes
before compilation. Subsequent builds reuse `.openpe/pulsim-src/`. The build
produces `resources/pulsim/3.1.0/` and a host-specific
`plugins/power-simulation/host/pulsim-build.json` inside the application.
Keep generated host binaries and this lock out of Git. The installer includes
Eigen sources in `third-party-source/eigen-3.4.0.tar.gz`.
`npm run pulsim:verify` performs an offline verification without rebuilding
or running the solver.

Run `npm test -- tests/power-simulation.test.ts tests/project-power-files.test.ts`
for contracts. The isolated browser checks use
`node scripts/check-simulation-ui.mjs --pulsim` for a sampled voltage loop
and `node scripts/check-simulation-ui.mjs --pulsim-bridge` for two complementary
PWM pairs. Run graphical checks singly. With explicit solver authorization, set
`OPENPE_TEST_PULSIM=1` for these commands to include real numerical runs.
The browser still uses a simulated desktop host. See [Pulsim](PULSIM.md)
for circuit coverage.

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
