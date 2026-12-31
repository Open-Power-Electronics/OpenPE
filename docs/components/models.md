# STEP access and previews

[Documentation](../README.md) · [Components](README.md)

[Prepare the official library](README.md#add-the-official-step-library) for offline use. [Assembly](../assembly/README.md) covers model alignment and inspection.

[Sources and lookup order](#sources-and-lookup-order) · [Local STEP files](#local-step-files) · [Pinned example assets](#pinned-example-assets) · [Tessellation and preview limits](#tessellation-and-preview-limits) · [Assembly lifetime and caches](#assembly-lifetime-and-caches)

## Sources and lookup order

The desktop build checks the STEP sources in the reference, EMC and portable
catalogs and stores one lossless Brotli file per distinct SHA-256 in
`resources/catalog-steps/`. The packager selects only files named by the
current pins, including the two EMC enclosure sources. It checks every input
against its pin and compares each decoded file with the source before reuse.
Cached files from earlier catalogs stay outside the package.
Packaged lookup, placement and Save as resolve the approved ID and reference
first. Only the pinned digest can select a compressed source.
`server/catalog-steps.mjs` bounds decoding at 30,000,000 bytes and checks the
original hash and any specified byte count before returning native STEP data.
Source builds read the matching original files. Both builds retain the same
model names, transforms, notices and KiCad references. Editable Home files
and [display meshes](#assembly-lifetime-and-caches) remain separate.

The example catalog appends pinned instance models to the existing model choices
by footprint ID and exact portable path. A second model on an installed socket
does not change the default geometry of newly placed sockets. The same catalog
feeds offline preparation, preview meshes and Save as. [Boost PFC](../examples/boost-pfc.md)
uses this for the fitted power packages, both sockets and a single plug-in board.
`server/portable-example-assets.mjs` combines the installed EMC Flyback
variants with the verified assets for Boost PFC and the [four projects that share a converter](../examples/MAINTENANCE.md#shared-converter). Shared paths
must have identical content identities. A package used only by an off-board
schematic connector must match the pinned definition and model link before
preparation copies its STEP file.

Browser development exposes only read-only footprint detail and model mesh previews through the [authenticated preview transport](../api/preview.md). It resolves fixed bundled example assets and prepared official library IDs/model indices through the existing library service. It performs no downloads, cache writes, model imports or reads of arbitrary project-local paths. Missing official models require explicit build-time preparation with `npm run libraries:download-models`. Browser CAD and component previews share a serial parse queue and bounded STEP worker pool; model scale, pose, material, visibility, picking and scene caches retain their existing renderer behavior.

The local STEP asset store resolves fixed example identities, official footprint and model indices, or validated component model references. Paths, transforms and visibility describe the design. They grant no filesystem access. See [Assembly alignment](../assembly/README.md#model-resolution-and-alignment) for instances without explicit links.

Official reads try bundled resources first, then the private library model directory used for [manual setup](README.md#add-the-official-step-library) and on-demand caching. A download must match the bundled versioned footprint or a validated NextPCB or EasyEDA reference. The host enforces each provider’s byte limit and source, rejects redirects, checks STEP data, shares concurrent requests and publishes verified cache entries atomically. For official library files, the [download service](../../server/library/service.mjs) can retry a transport error once within a single 60-second deadline. A 404 leaves the 2D geometry usable with the model unavailable. Unsupported custom pad previews report their limits.

For EasyEDA and NextPCB provider STEP files, concurrent HTTP previews of
the same validated model can share the download and conversion. Together
the two sources keep the four most recently used successful responses of
at most 4 MiB each in private memory. A hit requires the same live drawing
and model index. NextPCB also requires the same live product record with
one provider asset and one native model. Expiry, replacement or eviction
prevents reuse. Each caller gets a separate buffer. Placement, STEP import
and Assembly continue to resolve their own bytes.

## Local STEP files

Select a file through [Component models](properties.md#footprint-and-model-assignment). The desktop [STEP picker](../assembly/API.md#desktop-step-picker-and-model-requests) checks the selected file and tessellates it before accepting a choice. The host stages approved bytes in an immutable content-addressed cache. Only an accepted assignment changes the PCB.

A project with a granted location can load verified relative STEP files there. Unsaved projects can preview approved staged files and exact bundled portable references for the footprint. [Save and Save as](../projects/save.md#saving-a-native-project) prepare verified sidecars and preserve changed files. Component STEP files supply preview geometry. For editable solids, see [Model CAD](../assembly/cad.md).

## Pinned example assets

The reference examples bundle 46 hash-verified STEP files and the source-extracted WE-DD-7345straight
footprint under `resources/example-catalog/footprints/`. The subset contains 42 official KiCad 10 models and four pinned source models absent from that release. The custom footprint retains the LM25017 expert board's local pad geometry. EMC separately pins 32 files in
`resources/example-catalog/emc-flyback-assets.json`, including 26 upstream component
models, two OpenPE analytical bodies, one mounting assembly, one manufacturer supplement, and
two static enclosure source models outside the footprint catalog. See
[MODEL-SOURCES](../../resources/example-catalog/footprints/emc-flyback/MODEL-SOURCES.md).
L2 and T1 are `L_8040_Shielded.step` and `T_EFD25_SMD.step`. Their bytes are
OpenPE analytical solids, so no third-party license applies to them. L1 has a marked reproducible rigid assembly-frame
alignment, retaining topology/colours. The 30 component models serve all 88 EMC
footprints, including the [five supports](../examples/emc-flyback.md#enclosure-cad). Preparation
verifies fixed hashes and notices. `npm run examples:prepare` first runs
`scripts/prepare-emc-analytical-models.ts`, which prepares the two analytical
models and verifies the [tracked mounting assembly](../examples/MAINTENANCE.md#emc-flyback-package-models), then
`scripts/download-manufacturer-models.mjs`, which fetches only the WE-CMB
manifest URL, follows redirects solely to that entry's `approvedHosts`, and
rejects every other host. The WE-CMB file stored for the project is the pinned
derivative, not the raw download. Example previews never download. Build preparation, native
Save and PCB export copy required model files beside the destination using
`${KIPRJMOD}/models/<model>.step`. LM25017 and all nine featured projects keep custom libraries and tables as
native Source files under `footprints/<stem>.pretty/` and `symbols/<stem>.kicad_sym`,
retained and renamed by Core on Save as. Asset preparation preserves these files
and avoids duplicate libraries. The [installed EMC package variants](../../resources/example-catalog/emc-flyback-packages.json)
retain their own `EMC_Demo` IDs and bound model paths. Their 19 linked
STEP identities agree with the original inventory.
The example libraries use distinct names in the bundled footprint catalog.
`OpenPE_PFC`, `OpenPE_BuckBoost`, `OpenPE_Inverter`, `OpenPE_Balancer`
and `OpenPE_LLC` keep their project variants separate on case-insensitive
filesystems. The balancer's converter and inductor symbol defaults refer to
the fitted minimal-silkscreen packages. Project preparation supplies missing
pinned package/table sidecars. Native STEP references retain their documented KiCad paths.
Build preparation leaves license files untouched. The power hardware generators
include the relevant original licenses and notices alongside the designs.
Pinned shared sources and packaged notices retain the provenance. Portable SPICE files follow the
[SPICE](../plugins/spice-simulation.md) `models/<component>.lib` naming. `footprints/` holds `.kicad_mod`
packages, `symbols/` holds `.kicad_sym` libraries and `models/` holds STEP files.
Flat STEP basename collisions use an eight-character content hash
suffix. Stable registry IDs and model bytes are unchanged.
Asset preparation rejects links, never deletes files and fails on an existing
differing asset instead of overwriting it.

## Tessellation and preview limits

`occt-import-js` 0.0.23 tessellates STEP in workers for Three.js. Conversion is
cancellable with a 45-second timeout, two service jobs and one conversion per
worker. Initialized parsers are reused, then released after 30 idle seconds,
32 jobs or a 128 MiB WASM heap; JavaScript old-generation memory is 256 MiB.
Failure/cancellation/timeout/close terminates the affected worker. Reuse keeps
identical tessellation parameters and never caches failures. A missing STEP
source or explicit tessellation rejection confirms the current preview is
unavailable. Network errors, timeouts and worker failures remain retryable.
Chooser 3D previews one footprint. Assembly renders the board and available packages.

Four pinned Würth STEP assemblies (WE-DD-7345straight, WE-LQSH-2010,
WE-LQSH-2512 and WE-CMB 744822222) carry surface colours on the component
definition. `server/step-appearance.mjs` matches their SHA-256 hashes and
reads the same solids without the single assembly occurrence to recover its
solid and face colours. Mesh and face counts must agree before recovered
colours fill uncoloured ranges. Positions, normals, indices, face ranges and
saved STEP bytes come from the original model. The analytical 750311591 STEP
has no colour records and uses the neutral preview material.

## Assembly lifetime and caches

Home preparation builds lossless component display meshes with the bundled
OCCT converter. `scripts/prepare-step-meshes.mjs` resolves only the component
links in the pinned reference, EMC and portable footprint catalogs. `server/step-preview-lock.json` binds the
converter, STEP source lengths and SHA-256 digests to the exact decoded mesh
bytes. The producer digest covers the complete STEP worker and appearance
reader, including their imports, plus the OCCT JavaScript and WebAssembly
files. The build reuses verified Brotli files in `resources/assembly-previews/`
and uses up to two parsers for missing ones. Each source digest is assigned
once per run. Damaged files and streams with trailing data
fail preparation without replacement. The desktop packager selects mesh
filenames from the lock. Other files stay in the local cache. The package
check compares the embedded lock with the source, checks the exact file list
and decodes each selected mesh through the packaged reader.
Run `node scripts/prepare-step-meshes.mjs --verify` to compare every prepared
mesh, including signed coordinates, face ranges and colours, with fresh OCCT
output. Only regenerate the lock with `--refresh-lock` after reviewing changes
to the pinned models, parser or tessellation rules.

The selected online model preview requests its WebGPU device on a detached
canvas during the transfer. Geometry, controls and drawing wait for the requested
model. Changing the selection or closing the view cancels pending device work.
On an uncached EasyEDA preview, an empty parser pool starts OCCT alongside the
download. The worker remains available for other conversions and retires on idle
timeout or an abandoned read if still unused. A cached response skips this work.

The library-model route resolves the actual STEP bytes before conversion. Its
worker may reuse a display mesh only for a matching source length and SHA-256.
It limits decompression to the locked size and checks the decoded SHA-256
before parsing. For desktop HTTP delivery, the worker transfers a complete
JSON response buffer to the host. A verified array keeps its original encoded
coordinates and the worker serializes the resolved model descriptor. A miss
or damaged accelerator uses ordinary conversion without a runtime write.
Project component parsing and analytical CAD use the ordinary
converter directly. Meshes carry the attribution and terms of their source
models and stay outside editable designs, native Save and STEP export.

During [project opening](../projects/home.md#opening-a-project) the initial
Assembly scene can read local packages and prepare local CAD previews within
the existing budgets. Desktop library reads use [local mode](../api/http.md#library-preview-progress).
While waiting for admission, opening can read the first visible matching
model of up to 32 distinct local footprints through the ordinary conversion
queue. It stops starting reads on scene handoff, cancellation or exhaustion
of the component coordinate budget. In the scene one local footprint lookup
can run ahead of placement. Mesh conversion and budget checks follow board order.
Vendor lookups, downloads and assigned references outside `${KIPRJMOD}/`
wait for a visible view. The loader continues through other local packages
and resumes at the missing model on reveal. Project STEP reads still require
their ordinary host checks. Late models never reset the camera. See
[retained scenes](../assembly/scene.md#retained-scenes-and-requests) for disposal.

`components/assembly/model-preview-cache.ts` reads responses with a declared length of at least
2 MiB into memory, independently of the profile's Blob storage. A one-shot
`components/assembly/model-mesh.worker.ts` receives a copy of the encoded bytes, decodes UTF-8
and parses the mesh. It transfers double-precision positions and normals and
16- or 32-bit indices, preserving the original face ranges. Cancellation
terminates the worker. Smaller or unsized responses decode locally. If the
worker cannot start, the view decodes the retained bytes without a second request.

The shared CPU cache holds up to 256 footprints, 128 meshes and 12 million
numeric values. Board conversions serialize across projects, reserving
service capacity for the chooser. Queued work rechecks cancellation and
the cache. Failed jobs remain retryable.
Each Assembly scene shares a completed mesh template between identical hash-only portable STEP references. Each instance retains its transform and opacity and counts towards the scene limits. Failed loads stay out of the cache. GPU resources belong to the scene.
