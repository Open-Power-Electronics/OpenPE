# Library licenses and verification

[Documentation](../README.md) · [Components](README.md)

Use these checks when changing [bundled libraries](README.md#resources-and-preparation), [catalog search](search.md) or [STEP previews](models.md).

[Licenses and replaceable parser](#licenses-and-replaceable-parser) · [Verification](#verification)

## Licenses and replaceable parser

Official libraries and the derived index use CC BY-SA 4.0 with the KiCad
libraries exception. Preserve notices; redistributed collections retain their
attribution/share-alike obligations. OpenPE is not endorsed by KiCad.
About OpenPE displays packaged `public/licenses/` notices. Three.js uses MIT.
It includes [Mapbox Earcut 3.0.2](../../public/licenses/earcut.txt) under ISC.
The [Rust display triangulator](../../rust/layout/triangulation/) adapts its
winding, bridge and triangle order. `occt-import-js` uses LGPL-2.1, and
Open Cascade has its LGPL-2.1 exception.
OpenPE permits modification and reverse engineering needed to debug changes.
Bundled ngspice, Gmsh, Elmer and OpenBLAS notices are `public/licenses/ngspice.txt`
and `public/licenses/thermal.txt`. Locks cover `win32-x64`, `darwin-arm64`
and `linux-x64`. [Solver bundle maintenance](../development/packaging.md#solver-release-access)
owns archive access and rebuilds; [SPICE](../plugins/spice-simulation.md#portable-models-and-bundled-solver)
and [Layout Thermal](../plugins/layout-thermal.md#runtime-and-lifecycle) own solver configuration
and corresponding sources.

The [Pulsim build](../development/packaging.md#pulsim-build) includes the upstream MIT
notice and Eigen notices in `public/licenses/pulsim.txt` and the matching
Eigen source archive in the installer.

Full datasheet pages use pinned `pdfjs-dist` 6.5.438 (Apache-2.0) and
`@napi-rs/canvas` 1.1.0 (MIT) in a host worker. About OpenPE includes
`public/licenses/pdf-reader.txt`, preserving their upstream license texts and
the bundled PDF.js font/CMap/codec notices. npm production dependencies deliver
the PDF.js worker, fonts, CMaps and WASM; the canvas native packages are unpacked
from ASAR. No system PDF renderer or runtime executable discovery is used.

Assembly and the library, footprint and standalone STEP previews use Three.js
scene objects and OpenPE's [WebGPU renderer](../assembly/scene.md#interactive-webgpu-viewport). The rendering
code builds its own triangle hierarchy and reconstructs the image locally.
It uses the generated studio environment and the same model data as the
editing view.

The Git glyph adapts Microsoft's VS Code Codicons `source-control.svg` at revision
`ceaa8663a7e63e2bac7f1ecac128ce31404b7487`. The redrawn geometry retains its
three-node branch structure with round nodes, balanced spacing and the shared
2-unit stroke, inheriting the UI color and control size. Its CC BY 4.0 license,
attribution and source URL are bundled in `public/licenses/vscode-codicons.txt`
and listed in About OpenPE.

Wire adapts KiCad 10.0.0 `resources/bitmaps_png/sources/light/add_line.svg`,
the Draw Wires action icon, preserving its diagonal, round caps and 2-unit stroke
while using the UI text color. The adapted artwork remains under CC BY-SA 4.0;
`public/licenses/kicad-icons.txt` bundles attribution, the source URL and license,
also listed in About OpenPE.

`scripts/download-parser-source.mjs` prepares parser source commit
`c2148e54b456b571238d35cac037d304053d64b2` and Open Cascade
`d2abb6d844231cb8f29be6894440874a4700e4a5`. Packages ship corresponding
archives/manifest/instructions under `resources/third-party-source/`. Extract
Open Cascade into `occt/` and follow the included build scripts with Emscripten
3.1.69. Replace JS/WASM under
`resources/app.asar.unpacked/node_modules/occt-import-js/dist/`; the parser is
unpacked to support replacement. Do not package missing notices/source.

Local plugins use `quickjs-emscripten-core` and the synchronous release build
`@jitl/quickjs-wasmfile-release-sync`, both pinned to 0.32.0. Their MIT notices
are included in `public/licenses/quickjs.txt` and About OpenPE.
[Plugin execution boundaries](../plugins/SDK.md) describe
the worker and resource limits.

## Verification

The live NextPCB sweep defaults to one library service. Use `--clients 2` or
`--clients 3` for independent service instances with the same per-instance
limits. HTTP 403 and 429 from NextPCB pause the sweep.
Pass `--exclude path/to/components.jsonl` for each earlier sweep to verify
distinct catalog identities in a new output directory.

The opt-in supply audit reuses completed symbol and footprint checks from each
`--cad` report with catalog manufacturer names. It checks up to 50 distinct
identities per batch through NextPCB's separate `searchSupplyChain` service.
This diagnostic isolates repeated MPNs and verifies storefront HTML against
each returned SKU. It runs independently of the chooser's storefront searches. The output under `test-results/` contains separate lists for
priced, unpriced, failed and unqueried identities plus a summary. HTTP 403 and
429 stop further requests and retain the results collected so far. Pass
`--resume <audit-directory>` with the same CAD reports to reuse completed
results and retry the remaining identities in a new output directory.

| Check | Scope |
| --- | --- |
| `npm run libraries:verify` | Prepared catalogs, symbols, fields and starter models |
| `node scripts/download-kicad-models.mjs --verify` | Complete archive/inventory, offline |
| `npm run examples:check-models -- --render` | Offline parsing of 46 reference, 32 EMC and 135 portable models with all eighteen Assembly views |
| `tests/library/catalog.test.ts`, `tests/core/integration.test.ts`, `tests/project/core.test.ts` | Catalog/access boundaries, placement/assignment and atomic synchronization |
| `tests/library/prices.test.ts` | Mocked catalog pricing, exact distributor identity and rejection of KiCad pricing requests. |
| `tests/library/datasheet-pages.test.ts`, `tests/host/browser-previews.test.ts`, `node scripts/ui/library/nextpcb-library.mjs` | Exact datasheet identities, bounded fetching, PDF rasterization and chooser scrolling, retry and focus with mocked catalog responses |
| `tests/library/nextpcb.test.ts`, `node scripts/ui/library/nextpcb-library.mjs` | Mocked online catalog boundaries, native validation, retry/cancellation and chooser/IME behavior |
| `node scripts/check-nextpcb-models.mjs --count 10000` | Opt-in live NextPCB sweep of unique catalog identities, native symbols, footprints and each supported STEP reference. Records per-asset outcomes in `test-results/nextpcb-models/` and resumes from recorded components. |
| `node scripts/check-nextpcb-prices.mjs --cad test-results/nextpcb-models/components.jsonl` | Opt-in live HQ Online quote audit for identities with validated NextPCB symbols and footprints. Repeat `--cad` for additional reports. |
| `tests/library/jlcpcb.test.ts`, `node scripts/ui/library/details.mjs` | Catalog transport, EasyEDA conversion, GUI/Agent queries, portable adoption and the attribution disclosure/links in an isolated browser |
| `tests/library/footprint-geometry.test.ts`, `tests/library/nextpcb-project-assets.test.ts`, `tests/library/package.test.ts` | Exact vendor geometry, native package sidecars, portable STEP adoption, offline reuse and shared undo |
| `node scripts/ui/assembly/sync.mjs` | Isolated Workbench Assembly synchronization status/retry, Source/close/IME gates and retained scene/camera; mocked host, no Electron |
| `node scripts/ui/layout/package.mjs` | Isolated Layout package preparation/placement, sidecars, undo and cancelled/stale/Source/close/IME rejection; mocked host, no Electron |
| `tests/assembly/step-parser-pool.test.ts`, `node scripts/check-step-parser-reuse.mjs` | Worker bounds/recovery and exact 31-file mesh parity |
| `node scripts/ui/library/scroll.mjs`, `node scripts/ui/workspace/object-retention.mjs` | Mocked isolated chooser/state retention |
| `node scripts/ui/library/assignment-preview.mjs` | Isolated browser check of shared chooser layout, STEP previews with an unsaved grant, model-index confirmation and retry, retained placement scene, IME and native undo |
| `node scripts/e2e/libraries.mjs` | Opt-in desktop interaction |

`KICAD_CLI` is test-only for `libraries:verify` and must report KiCad 10.x.
Documentation changes need static checks, without downloads/previews; desktop
checks follow [AGENTS.md](../../AGENTS.md).

References: [official libraries](https://www.kicad.org/libraries/download/),
[library exception](https://www.kicad.org/libraries/license/),
[parser source](https://github.com/kovacsv/occt-import-js/tree/0.0.23).
