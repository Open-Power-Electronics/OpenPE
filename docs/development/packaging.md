# Packaging and solver builds

[Documentation](../README.md) · [Development](../DEVELOPMENT.md)

Start from a [verified checkout](checks.md). [Packaged resources](../architecture/resources.md) lists the runtime inputs and build boundaries.

[Packaging](#packaging) · [Installed solver sources](#installed-solver-sources) · [Pulsim build](#pulsim-build) · [Solver release access](#solver-release-access) · [Maintainer solver builds](#maintainer-solver-builds)

## Packaging

`npm run package` prepares libraries, regenerates brand assets, builds the
desktop renderer and invokes electron-builder for local output. It then
checks packaged resources and service modules. See the
[build boundaries](../architecture/resources.md#desktop-packages-and-resources) for the
differences between a desktop package and a standalone renderer build.

OpenPE's interface is in English. Desktop packages keep English (US and UK),
Simplified Chinese and Traditional Chinese for Chromium's own prompts and
menus. Before the first window opens, the packaged app selects the primary
system language or an explicit Chromium `--lang` choice. Chinese script and
region select Simplified or Traditional Chinese. Other unsupported languages
use US English. This leaves keyboard input, Unicode project text and
application documents unchanged.

| Host | Output |
| --- | --- |
| Windows x64 | `release/win-unpacked/` and `release/OpenPE-<version>-x64.exe` |
| macOS arm64 | `release/mac-arm64/OpenPE.app` and `release/OpenPE-<version>-arm64.dmg` |
| Linux x64 | `release/linux-unpacked/openpe`, `release/OpenPE-<version>.AppImage` and `release/openpe_<version>_amd64.deb` |

To try either Linux package, follow [Install the app](../DEVELOPMENT.md#install-the-app) using the filename from your build.

`package.json` supplies the version and supported package targets.

macOS arm64 builds use a local ad hoc signature to seal the finished app
bundle. The embedded ngspice, Pulsim and thermal files retain their pinned bytes inside
that seal. This build uses no Apple signing credentials and is not notarized.

### Release candidates

The [Release build workflow](../../.github/workflows/release-build.yml) runs
manually with read-only repository access. It builds candidates for review.
Tagging and publication are separate maintainer actions.

Starting with v0.3.0, use `OpenPE <version>` for GitHub release titles and
`OpenPE v<version>` for release note headings. Publish desktop releases
without a prerelease label or the GitHub **Pre-release** flag unless the
maintainer explicitly requests a prerelease.

1. Review the [release notes](../releases/v0.3.3.md), the Home update highlights
   and the version in `package.json`, `package-lock.json` and the workflow
   default. Use the numeric version without the leading `v` for `expected_version`.
2. Select **Actions → Release build (no publication) → Run workflow** on the
   reviewed ref. Record the run's commit SHA. The shared job checks the requested
   version against both npm manifests before compiling Rust or starting the
   platform jobs. Windows x64, macOS arm64 and the pinned Debian 13 x64
   container [verify the same kernel build](checks.md#commands).
   Each host checks the version, documentation, types and
   full test suite before packaging. Before installing dependencies, the
   Windows Server 2022 x64 job checks that a held
   [project lock](../projects/save.md#editing-in-one-application-at-a-time) blocks
   a separate request for write access. Windows tests use the canonical
   local NTFS temp directory.
   The runner workspace and `RUNNER_TEMP` can be on [ReFS](https://github.com/actions/runner-images/issues/15315).
3. Check the shared kernel job, all three packaging jobs and the verification
   job. The latter downloads each artifact separately and compares the SHA-256
   sums of all four installers with the uploaded manifests. Review the build
   and its checksums before approving publication.
4. After approval, run [Publish desktop release](../../.github/workflows/release-publish.yml)
   manually on `main`. Enter the numeric `version`, the release build's
   `build_run_id` from its Actions URL and its full 40-character `source_sha`.
   The build must have run on `main` with successful push CI. Run publication
   while its artifacts are available and the npm manifests on `main` still
   match the version.

The [publisher](../../scripts/release-publish.mjs) downloads the three platform
artifacts on the GitHub runner and checks each installer against its
`SHA256SUMS`. It tags the reviewed source commit, reads its release notes,
and stages the four installers and their SHA-256 values in a draft.
It checks the uploaded names, sizes and digests before publishing as **Latest**.
GitHub supplies the two source archives. No local installer transfer or
rebuild is required.

Retry with the same inputs to resume a matching draft or verify an existing
release. Conflicting tags, unexpected assets and mismatched checksums stop
publication. The workflow never moves tags or replaces uploaded files.

The Linux job rebuilds the existing pinned solver archives with the documented
toolchain, then prepares them locally. File or archive hash differences fail
the build; the workflow never updates solver locks. A mismatch requires a
separate maintainer rebuild and reviewed pin update before a candidate can ship.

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
For a fresh build it retrieves the [Pulsim 3.1.0](https://github.com/lgili/Pulsim/tree/e292ab0cc8460c5c8c651b5f77416ffc38fb8f8a)
headers and license from GitHub and the Eigen 3.4.0 archive from the Spack
source mirror. It verifies the pinned hashes before compilation. Subsequent
builds reuse `.openpe/pulsim-src/`. The build produces
`resources/pulsim/3.1.0/` and a host-specific
`plugins/power-simulation/host/pulsim-build.json` inside the application.
Keep generated host binaries and this lock out of Git. The installer includes
Eigen sources in `third-party-source/eigen-3.4.0.tar.gz`.
`npm run pulsim:verify` performs an offline verification without rebuilding
or running the solver.

Run `npm test -- tests/simulation/pulsim.test.ts tests/project/power-files.test.ts`
for contracts. The isolated browser checks use
`node scripts/ui/simulation/workbench.mjs --pulsim` for a sampled voltage loop
and `node scripts/ui/simulation/workbench.mjs --pulsim-bridge` for two complementary
PWM pairs. Run graphical checks singly. With explicit solver authorization, set
`OPENPE_TEST_PULSIM=1` for these commands to include real numerical runs.
The browser still uses a simulated desktop host. See [Pulsim](../plugins/power-simulation.md)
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

| Host | Rebuild command | Pinned toolchain |
| --- | --- | --- |
| macOS arm64 | `npm run solvers:build-macos` | Apple clang 17.0.0, SDK 26.2, Homebrew GCC 16.2.0, CMake 4.4.5 |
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
[SPICE build details](../plugins/spice-simulation.md#portable-models-and-bundled-solver) · [Thermal build details](../plugins/layout-thermal.md#runtime-and-lifecycle)

`npm run solvers:publish` publishes the current macOS/Linux host's two archives to `Open-Power-Electronics/OpenPE` as prereleases with `--latest=false`. Make the corresponding sources, build scripts and notices available alongside the binary downloads. **Owner approval is required before publishing.**
