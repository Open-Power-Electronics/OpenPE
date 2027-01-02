# Generated code and packaged resources

[Documentation](../README.md) · [Architecture](../ARCHITECTURE.md)

For the commands that produce these resources, see [generation checks](../development/checks.md) and [packaging](../development/packaging.md).

[Generated schemas and services](#generated-schemas-and-services) · [Example and renderer preparation](#example-and-renderer-preparation) · [Desktop packages and resources](#desktop-packages-and-resources) · [Development caches](#development-caches)

## Generated schemas and services

[Format generation](../../scripts/build-format.mjs) compiles the canonical TypeScript editor and recovery schemas into
separate entry points in `lib/project/validator.mjs`. They share common
definitions and identical PCB records. Ordered records remain distinct
from editor records. Both use the same checkers for exact, self-contained
geometry and option schemas in properties and array items. The compiler
works on private copies, leaving the published snapshot schema and
capability definitions unchanged.
The [Home thumbnail renderer](../../scripts/draw-home-sheet.mjs) loads the
project model. Format generation finishes the validator before building
the [Home previews](../examples/MAINTENANCE.md#thumbnail-and-project-data) and the project
service bundle.

### Validator diagnostics

Static validation
keeps the schema branches read by enum errors and property-key checks.
Unrecognized generated accesses fail the build. Generated code retains
exports and function names. The validators and ES modules shorten local
identifiers. CommonJS keeps parameter names used by native errors.
Both roots share schema path prefixes and constant parts
of diagnostic messages. Each failure gets fresh parameters. The generator
evaluates dynamic keys, enum values and messages in their original order.
A single error assignment followed by an immediate false return can share
rejection code. Temporary branch failures retain Ajv’s normal control flow.
Literal type errors in those branches stay inline because even a valid
nested list can fail the string alternative at every level.
Tests compare complete diagnostics with standalone Ajv output, including
property paths and escaped keys.
Calls between known static validators forward the original diagnostic path.
Private validators take this path directly when every reference is a
recognized call or a read of their errors. Exported validators and
recursive wrappers keep the context object.
The generator omits unused parent and root arguments only after checking
the parameter lists and calls. Other reads of those bindings fail the build.

### Shared service bundles

Host services share `server/generated/project-format.mjs` for project data. Manufacturing
and XML export use its native board reader and schematic hierarchy. Services
that need polygon operations, capability checks or KiCad stroke text import
`server/generated/clipper-format.mjs`, `server/generated/capability-schema-format.mjs` or
`server/generated/pcb-stroke-format.mjs` once per host realm. Agent context
uses the host's existing `datasheet-format.mjs` catalog reader. Manufacturing,
component STEP and Agent context use `model-cad-format.mjs` for CAD geometry.
Project readers and the Agent file policy use the same
`plugin-project-format.cjs` directory checks as the desktop host.
Each bundle retains its own immutable input registry. The renderer and its workers bundle their own
dependencies. Independent outputs build concurrently.
`scripts/write-generated-file.mjs` compares complete bytes,
preserves unchanged files and atomically replaces changed files with bounded
Windows retries.

### Fonts and stylesheet

Format preparation also derives the renderer's KaTeX stylesheet from the
installed package. It keeps the WOFF2 source of every font face and the
original layout rules. A change to the expected source lists stops the build
for review. Next fingerprints and packages the local fonts. The development
cache checks both the dependency stylesheet and its generated output.

## Example and renderer preparation

The Workbench reads Source status independently of Agent context assembly.
The datasheet catalog loads with its readers. The PCB model preview loads
the example model index and package preparation together. The library service
exports the model path helpers alongside the catalog without adding that
index to renderer startup. The part inspector uses the
SPICE circuit, pin and example component helpers directly. Opening simulation
loads the deck compiler, the EMC Flyback validation data and the
[power-stage profiles](../examples/TESTBENCHES.md).

`scripts/examples/shared/native-files.ts` publishes the example converters' output to
the Home catalog's explicit root, directories and filenames. [Example maintenance](../examples/MAINTENANCE.md#regeneration-and-resource-preparation)
owns generation, required KiCad versions and portable assets. Build-time model
and PDF preparation shares the [pinned file publisher](../examples/MAINTENANCE.md#prepare-resources).
[Test fixtures](../../tests/fixtures/README.md) documents the retained regression inputs.

`next.config.mjs` sets the checkout as the Turbopack root. This keeps module
resolution and build traces inside the project even when a parent directory
has its own lockfile.

`scripts/dev.mjs` shares format and [Home preparation](../examples/MAINTENANCE.md#regeneration-and-resource-preparation)
between development and production builds. This includes the [bundled component display
meshes](../components/models.md#assembly-lifetime-and-caches). The library STEP worker checks
the source and display mesh digests before reuse. `npm run build` generates formats before checking architecture
alongside Home preparation, while bundled solver preparation runs in parallel.
All stages must succeed before `next build`. `npm run package` runs
`scripts/package-desktop.mjs` after `libraries:download`. It regenerates the
brand icons, runs the production build, then `electron-builder`.
For this build Next.js replaces `globalThis.OPENPE_DESKTOP_PACKAGE` with
`true`, removing the browser project loader and native packs from the
renderer. [Home thumbnails](../examples/MAINTENANCE.md#thumbnail-and-project-data) remain
available independently. A missing desktop bridge cannot open bundled data.
The after-pack hook stages and verifies the reviewed native catalog under
`examples-native/`. Packaging never copies the working tree recursively.
`scripts/pack-solver-sources.mjs` selects the thermal runtime and build
materials by host lock, verifies the original solver source hashes and
streams the gzip archives through Zstandard. For gzip inputs of 8 MiB or
larger, long-distance matching uses a 64 MiB window, rising to 128 MiB
from 32 MiB of input. The ignored cache key includes the upstream hash,
codec version, level and window profile. Even a cache hit must match
every byte of the original TAR after decompression at the destination.
If either stream fails or the bytes differ, verification stops both
pipelines and waits for cleanup before reporting the original error.
See [solver sources](../development/packaging.md#installed-solver-sources) for extraction.

## Desktop packages and resources

The package includes runtime dependencies and matching optional dependencies.
PDF.js retains its package entry, the pinned distribution's minified legacy
reader and worker, fonts, character maps, colour profiles and WebAssembly.
File filters omit the viewer, duplicate
builds and selected source maps from PDF.js and QuickJS. The CFB reader
uses the Node entry point. Its duplicate browser builds, Flow copy and
development files stay out of the archive. The plugin worker
loads only the [synchronous release build](../components/maintenance.md#licenses-and-replaceable-parser)
of QuickJS.
The command then runs
`scripts/check-packaged-modules.mjs` with `ELECTRON_RUN_AS_NODE=1` from the app
resources directory. The check resolves every bare import reachable from the
packaged service, including `express`, `occt-import-js`, `pdfjs-dist`, and
`@napi-rs/canvas`, and fails if a module resolves outside the archive.
For CommonJS `main` entries such as `cfb`'s `./cfb`, the checker uses Node
resolution and requires both the declared and resolved paths to stay inside
the dependency's directory. Export and executable paths remain exact.
It also parses the native EMC schematic and board through the packaged host
and its bundled Rust module, runs a local plugin in the packaged sandbox, exercises both KiCad
catalogs, reads each [pinned STEP source](../components/models.md)
and [display mesh](../components/models.md#assembly-lifetime-and-caches), and checks
the packed blocks, notices, dynamic PDF.js resources and
the exact set and SHA-256 hashes of [bundled SPICE libraries](../examples/MAINTENANCE.md#original-project-directories-and-portable-assets).
For a separate local build, pass its output directory name, for example
`node scripts/check-packaged-modules.mjs release-size-check`.

The supported hosts and package paths are listed in [Packaging](../development/packaging.md#packaging).
The manual release workflow uses `scripts/release-artifacts.mjs` to check the
runner and package versions. It hashes the expected installers in place and
passes their exact paths plus `SHA256SUMS` to the artifact upload step.
Windows ships a complete NSIS installer. The
[desktop updater](lifecycle.md#startup-and-plugin-lifecycle) verifies the entire release
asset, so the build uses solid 7z compression and omits the unused
differential block map.
See [Release candidates](../development/packaging.md#release-candidates) for review and publication.
Icons derive from the Signal E master. The macOS packager seals the app using an
ad hoc signature and `build/entitlements.mac.plist`, then checks the signature
and the packaged solver hashes. Linux desktop metadata matches
`ai.openpe.desktop`. `build/after-pack.cjs` rejects links and special files
and sets directories and executables to 0755, other files to 0644. Umask 022
keeps later `.desktop` entries readable after root-owned installation.

Shared `extraResources` include the
[desktop KiCad library subset](../components/README.md#resources-and-preparation),
`resources/thermal/1`, the [Pulsim](../development/packaging.md#pulsim-build) notice, Eigen source and the
ngspice manifest and source notice. Each target adds only its own Pulsim
executable under `pulsim/3.1.0`. The package check verifies its hash,
embedded build lock and notice. ngspice runtime files are `build.win`, `build.mac` and
`build.linux` `extraResources`, matching the `win32-x64`, `darwin-arm64` and `linux-x64` file
lists in `resources/ngspice-lock.json` exactly. `asarUnpack` extracts
`occt-import-js` and `@napi-rs` outside the archive.
Development checks solver resources alongside the format and Home cache.
Thermal checks run before ngspice checks because the bundles share source
archives on Linux. A cache miss rebuilds formats and waits for the prepared
thermal runtime before generating analytical Home models. Preparation completes
before the renderer and desktop start. After the renderer reports readiness,
an HTTP probe shares the startup deadline so the first page can compile in one request.
The runner releases the response body and cancels outstanding probes when
startup ends. Use `--verbose` for full stage diagnostics. Missing resources
can require network access. A disk build does not reload Electron or service
modules in a running instance.

## Development caches

The development-only cache in `scripts/dev-preparation-cache.mjs` reuses the
format, model and Home stages when inputs and outputs match
`.openpe/dev-preparation-v1.json`. Inputs cover code, dependency manifests,
pinned resources and the curated native projects, including their libraries.
Generated format bundles, portable STEP copies and downloaded reference
circuits are outputs. Solver result trees are excluded. Fingerprints traverse
and hash up to four inputs concurrently, verify file identity and use chunks
of at most 256 KiB.
Only successful preparation with unchanged inputs updates the record. Solver
resource checks run on every development start.

For local output ownership and cleanup, see [Workspace artifacts](../DEVELOPMENT.md#workspace-artifacts).
Project-specific ignore rules are scoped to `examples/` and `tests/fixtures/`.
Native designs, lockfiles, notices, pinned inputs, required generated
service/schema files and brand assets remain tracked. Next.js regenerates the
ignored `next-env.d.ts`.
