# Checks and generation

[Documentation](../README.md) · [Development](../DEVELOPMENT.md)

See [verification by feature](verification.md) for focused tests and [the engineering contract](../../AGENTS.md#verification-and-delivery) for required checks and opt-ins.

[Fast checks](#fast-checks) · [Full checks](#full-checks) · [Commands](#commands) · [Performance and size checks](#performance-and-size-checks) · [Test selection and scheduling](#test-selection-and-scheduling) · [Dependency and preview caches](#dependency-and-preview-caches)

Use a **fresh checkout** for [CI](../../.github/workflows/ci.yml).
[The same driver](../../scripts/ci.mjs) checks the pinned Node.js and npm versions
locally and on GitHub. Keep your development checkout separate. Both fast
and full checks can replace `node_modules` with `npm ci`.

## Fast checks

Pushes to `main` and pull requests run **one Windows x64 job**. Run the same
command locally with `npm run ci`. Fast installation skips package lifecycle
scripts including the Electron binary download. Every affected test file
runs, including resource-dependent and long-running suites.

On Windows, the first code check installs the complete locked tree and keeps
one compressed copy in `.openpe/ci-dependencies.bin`. Later runs verify the
installed files or restore them in a fresh checkout. A changed installation,
unusable cache or changed dependency inputs trigger a clean install. TypeScript
uses its own incremental record in `tsconfig.tsbuildinfo`. Automatic checks
can also reuse [verified STEP previews](#dependency-and-preview-caches).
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
- CI runs only the documentation checks for edits confined to the root READMEs,
  AGENTS, CONTRIBUTING, DESIGN and Markdown anywhere under `docs/`.
  Changes to bundled plugin resources,
  manifests, the SDK example package and original projects trigger code checks.
  CI installs the Markdown parser and its dependencies from the repository
  lockfile in a temporary directory, leaving project dependencies untouched.
  Other changes also run Next.js type generation, architecture checks and
  TypeScript. [Test selection](#test-selection-and-scheduling) then adds all
  affected tests. Rust source, toolchain and kernel build changes run
  locked Rust unit tests and the WebAssembly boundary tests.
- Model tests can fetch the pinned simulation files alone. Tests that need
  the official KiCad libraries request them separately. Home tests that need
  prepared examples use the bundled Gmsh and include the model preparation.
  Linux builds the local solver archives before preparing Gmsh. Preparation
  errors fail CI. The isolated 50,000-file search runs before other selected
  tests. These checks can take longer when a change has many dependents.

## Full checks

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
- [Release builds](packaging.md#release-candidates) run all Node tests without sharding
  on Windows, macOS and Debian 13 x64 before packaging. The shared job tests
  Rust and supplies the same module to all hosts. Real solver and optional
  CAD integration checks still require separate opt-in.

`npm run ci:prepare` overlaps Pulsim compilation and library preparation with
ngspice and thermal setup. The latter two run in order because they share
source archives. Home waits for libraries and both solvers. All tasks must
succeed before testing. On Linux, preparation requires both archives from
`npm run solvers:build-linux`. Linux CI builds them automatically for full
runs and releases. Use the [pinned build tools](packaging.md#maintainer-solver-builds).

Node tests use three concurrent files after any [isolated checks](verification.md).
Only the test step sets `NODE_COMPILE_CACHE` to `.openpe/ci-compile`.
On Windows, CI selects a canonical NTFS temporary directory and verifies
native project write protection before starting resource preparation or tests.
This keeps generated CAD files under the same verified temporary root.
Compare skips as well as failures. Windows sessions
without permission to create file symlinks skip the file-link cases in the
development cache and SPICE model picker tests. Verify those cases in the
hosted Windows full run.

## Commands

| Command | Purpose |
| --- | --- |
| `npm run check:docs` | Check [documentation navigation and coverage](../../CONTRIBUTING.md#maintain-documentation), npm commands and inline test and script paths |
| `npm run typecheck` | Check architecture boundaries and TypeScript |
| `npm test` | Prepare kernel and formats, check architecture and run tests |
| `npm run build:kernel` | Compile or verify the shared OpenPE WebAssembly module |
| `npm run build:format` | Generate schemas, validators, services, math CSS and Home data |
| `npm run examples:prepare` | Prepare portable Home assets and verify original projects |
| `npm run build` | Prepare resources and build the renderer |
| `npm run package` | Build and check the host installer |

Use the [verification index](verification.md) to select Node tests
and pass their paths after `npm test --`. For example, check the Home catalog,
native opening and recovery with `npm test -- tests/examples/reference-home.test.ts tests/examples/projects.test.ts`.
The [fixture index](../../tests/fixtures/README.md) lists the inputs.

Development, tests and production builds check the SHA-256 hashes of the Rust
sources, Cargo manifest, lockfile, build script and generated module before
reusing it. A cache miss runs Cargo offline with the lockfile. Only the
generated `public/openpe-kernel.wasm` ships alongside the compiler worker.
See [kernel ownership](../architecture/repository.md#rust-and-webassembly) for the
Rust and TypeScript directories.
After a Rust change during development, run `npm run build:kernel` and
reload the renderer after saving. Restart Electron to reload its parser.
Changing the toolchain file also
invalidates the cached module. Run the native unit tests with
`cargo test --locked --offline --manifest-path rust/Cargo.toml`.
Release builds compile once with the pinned Rust compiler. Before installing
dependencies, the native release plan checks the shared module and source
receipt. A missing file or mismatch stops that platform job. Run
`npm run build:kernel -- --verify` for the same check locally. Verification
never invokes Cargo or updates files.
[Example regeneration](../examples/MAINTENANCE.md#regeneration-and-resource-preparation) covers
the native projects and pinned KiCad versions.

Before a standalone typecheck on a fresh checkout, run `npx next typegen` to
generate the ignored `next-env.d.ts` and route types. `npm run dev` and
`npm run build` generate these files through Next.js startup/build.

## Performance and size checks

Use the same toolchain, inputs and build mode on both revisions. Keep the
results for the renderer, host services and WebAssembly module separate.

- Run `node scripts/ui/workspace/startup.mjs --bundle-only` without a browser.
  Compare **afterBytes** across revisions. It counts minified esbuild chunks
  reachable at startup once each. **startupValidatorBytes** reports the
  validator's share of that total. **beforeBytes** adds deferred editors to
  the same revision. The check also keeps full projects out of the thumbnail
  and project loader imports. It verifies the datasheet catalog, example model
  index and power-stage profiles load with their respective readers and stay
  outside startup.
  These figures measure the import graph only.
- Run `npm run build:format` and `npm run build:kernel` before comparing
  generated files. Count the validator inside the renderer or the service
  that bundles it only once. Measure installer size from a packaged build.
- After format generation, `node scripts/ui/agent/math.mjs` loads all
  local KaTeX faces in a browser and checks formula layout, MathML and
  keyboard scrolling. Run it separately from other browser checks.
- Set `OPENPE_SCREENSHOT_DIR` to a fresh directory per run to keep earlier
  evidence from the math, streaming Markdown, model compositing and model
  Render browser checks. Each script uses its usual directory when unset.
- After `npm run build`, run
  `node --import tsx scripts/check-renderer-workers.mjs` to exercise
  the emitted workers and verify their use of the compiled module in Node.
  See [Layout verification](../layout/verification.md) for coverage.
- With [explicit approval](../../AGENTS.md#verification-and-delivery), run
  `node scripts/ui/drawing/gpu.mjs` alone. It compares SVG and WebGPU
  in a browser and checks compact copper against general instances with and
  without a mask. Pixel comparisons use in-memory captures. In the two-zone
  fixture, changing all four color channels of the second zone must produce
  one 16-byte uniform write and no vertex writes for both solid and mixed
  layers. Replaying a masked frame writes zero bytes. Changing one blocker
  radius or panning horizontally writes four bytes each. Returning to the
  original view and removing the mask writes 20 bytes.
- Use the [offline kernel benchmarks](performance.md#offline-kernel-benchmarks)
  to compare TypeScript and Rust independently of [interaction timing](performance.md#interaction-latency-measurements).
- With [benchmark approval](../../AGENTS.md#verification-and-delivery), run
  `node --import tsx scripts/benchmarks/project-runtime.ts <example-id> 8`
  for in-memory timings. To inspect retained undo history, run
  `node --expose-gc --import tsx scripts/benchmarks/project-runtime.ts --history <example-id> 60`.
  Each move reads the full Source and native files. The check compares their
  digests and dirty state through undo and redo. It reports Node heap bytes
  after collection at open, after edits and after replay. Compare one example
  per fresh process with the same Node version and inputs. These values exclude
  native allocations and do not measure peak desktop memory. Use `all` for a
  correctness sweep. All modes accept 1 to 100 samples.
- For a fresh first edit, build the kernel and run
  `node --expose-gc --import tsx scripts/benchmarks/project-runtime.ts --first-edit <example-id> 5`.
  Each sample opens four independent documents from the same native files.
  It times a title change and a component move, each with and without completing
  idle board preparation. The order alternates. Opening and preparation have
  separate timings. Edit time includes the native read and dirty check.
  Hash comparison and undo/redo checks run outside that timing. Compare sample
  zero separately from subsequent runs in the same process.

## Test selection and scheduling

`scripts/test.mjs` discovers `*.test.ts` files recursively under `tests/`.
It skips fixture directories, hidden entries, dependencies and links.
Use `npm test -- "tests/pcb/*.test.ts"` to run a single area.
Node runs each file in an isolated process. Selected `*.serial.test.ts` files
run one at a time before other suites, so the 50,000-file search measures
responsiveness without competing test processes. Remaining files run with
bounded concurrency. A failure in either
group fails the run. Only complete successful runs update
`.openpe/test-timings-v1.json`, which schedules slower files first on later runs.
The runner executes every selected file on each run.

[Fast CI](#fast-checks) uses the same inventory. Its
[selection rules](../../scripts/ci-impact.mjs) follow runtime dependencies from
esbuild in reverse, including re-exports, aliases and literal dynamic imports.
They index CommonJS and worker entry points, connect literal worker URLs
and paths to their callers, and inspect literal paths in test fixtures.
Explicit inputs include workflows, native projects, resource preparation
scripts and Rust sources. Rust changes reach tests through the compiled
`public/openpe-kernel.wasm` asset. Suites that need the module should import the
[shared fixture](../../tests/fixtures/kernel.ts) or read the literal asset path.
Selecting one of these suites also prepares the kernel when only TypeScript
changed. A rename contributes both paths.

Dependency manifests, shared JavaScript configuration and an
unavailable base select every Node suite on the current host. Every affected
suite runs regardless of duration. The checked-in resource map controls
preparation and full-run shard placement only. Local timings and downloaded
files never determine membership. An empty selection runs no Node tests.
Computed reads and generated artifacts can escape static analysis.
Add explicit rules for such inputs and verify coverage with a full run.

Planning overlaps documentation, Next.js route type generation and independent
Home preparation. Format and resource writers finish before the compiler
and architecture checks start. The TypeScript cache also depends on the
Next.js and TypeScript configuration. Each code check runs the full project
through `tsc --noEmit`, which checks changed sources and their dependents.
Ordinary tests may overlap it after architecture and host checks pass.
Serial tests and suites requiring prepared resources, Rust or WebAssembly
wait for the compiler. Every started task settles before the driver exits.

For [manual CI](#full-checks), `--test-shard=2/2` takes
self-contained test families and isolated tests. `--test-shard=1/2`
takes all remaining files including every suite requiring prepared resources.
Partitioning precedes timing-based scheduling. Neither shard accepts additional
filters or updates the full-suite timing cache.

## Dependency and preview caches

For automatic code checks, [dependency reuse](../../scripts/ci-dependencies.mjs)
is scoped to Windows, architecture, Node.js, npm, the installer script and
the exact package manifest and lockfile. A project `.npmrc` disables reuse.
The installer checks the compressed bytes and relative paths before writing
to an empty directory. It compares a digest of every directory, filename,
length and file body for restored and existing trees. Only successful
`main` runs publish GitHub caches. Documentation-only runs bypass them.
Manual and release jobs keep their own clean installs.

Automatic code checks restore compressed STEP previews into
`.openpe/ci-step-previews`, keyed by the exact preview lock. Only a job
requiring those resources seeds an absent output directory. It copies only
locked files that pass [bounded decompression and digest checks](../components/models.md#assembly-lifetime-and-caches).
Missing or corrupt cache entries require fresh conversion. Normal preparation
still verifies the converter, sources and outputs. A successful main push
can populate the cache. Solver executables and project files are excluded.
