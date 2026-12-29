# NextPCB online catalog

[Documentation](../README.md) · [Components](README.md)

See [search and caching](search.md) for shared filters and [listing details](catalog-data.md) for prices and PDF previews.

[NextPCB catalog and service limits](#nextpcb-catalog-and-service-limits) · [NextPCB symbols and project assets](#nextpcb-symbols-and-project-assets)

The selected deepest category ID determines the displayed path and lower-field
values. Selecting an ancestor clears lower selections. **All categories** clears
the category selection; **All subcategories** in a lower field selects its parent
ID. A field without a selected parent or real children stays disabled, with no
invented categories. The second category field lists all descendants beneath the
selected root using breadcrumb labels and their actual category IDs, so the two
category fields do not limit the host's supported hierarchy depth. Field
descriptions expose the selected
path. Both symbol and footprint choosers retain the same authenticated routes and
`library.categories`, `library.search`, `library.detail`, placement and assignment
capabilities as Agents.

Selected details group native information into Basic information, Symbol details,
Package, 3D models and Description.

`components/library/LibrarySourceSelect.tsx` owns source/category presentation and cancels
obsolete category reads. Selecting HQ Online loads its categories; merely opening
the default KiCad chooser performs no remote requests. Category errors have an
explicit retry and cannot replace the current results. The catalog search
and category picker load independently.
A source switch retains each source's query, category and completed browsing state for the chooser's
lifetime, including separate draft and committed queries. Typing alone keeps
the current results.
The initial category is All categories.
The **HQ Online · NextPCB** source searches the HQ Online storefront first.
The **JLCPCB · EasyEDA** source uses the JLCPCB assembly catalog. Display
names leave the API source keys, project libraries and native IDs unchanged.
Enter or double-click on a valid result starts placement.

## NextPCB catalog and service limits

`server/library/hq-catalog.mjs` reads fixed routes under
`https://www.hqonline.com/api/goods/`. The category menu uses
`hqEcsDgkCategoryIndex/getList` with up to 2,000 roots and children in total.
Repeated identical leaves under one parent appear once. Conflicting IDs
reject. An empty query under All categories browses the store's Operational
Amplifier and Comparators category (1737). The host can request this fixed
page alongside the category tree. It verifies the category before matching
any products. Explicit category IDs must pass validation before the request.
A keyword or package query across
all categories uses `products/search`. A selected category uses
`products/list` with the verified category ID. The store's keyword endpoint
ignores category IDs, so the host applies the search terms within the selected
category to the part number, HQ number, manufacturer, package and description.
Package filters check the storefront's declared package. Pages hold up to
50 products. An empty or sparse page can still have a next offset.

`server/library/nextpcb.mjs` resolves those products against
`https://library.nextpcb.com/api/chiplet/products/kicad/queryPage`.
On the first checked search for a part number, the host can send the same
keyword to the NextPCB metadata index while waiting for the HQ response.
This requires spare capacity, an uncached storefront page and a single
part-number token outside category, package, price and inventory filters.
The host cancels unused lookups. Only a validated storefront match can
start a drawing read or supply a result.
One CAD keyword lookup can serve multiple storefront rows. While it runs,
the host streams verified matches from the start of the batch. Unresolved
order numbers use individual CAD searches with up to four concurrent lookups
per request. Matches stream in storefront order while later lookups continue.
After resolving the first candidate, the host starts new lookups for up to
two more seconds, ending by second 15 of matching. It allows up to one more
second for pending lookups. A short page resumes at the first unresolved
storefront position, preserving skipped and out-of-order candidates in the
cursor calculation. Only fast windows at a storefront boundary span two pages.

While drawing checks are pending on a streamed append with no query or
resource filters, the host can prepare up to four subsequent index lookups
from the same HQ page. A verified category can restrict the page. Once the
full 16-candidate window has been assigned, each free worker can prepare one
lookup while the remaining matches finish. If matching stops with a short
page, the host can instead retain up to four unfinished index reads for the
next request to join. Only completed matches count towards the cursor.
Neither operation starts additional storefront or drawing reads. Only one
group can run. It releases its reads after two seconds, on cancellation or
when the current request finishes. A new page that has joined a read can
finish independently and still checks every candidate against the storefront.
A failed group pauses further read-ahead for at least one minute and honours
a longer retry delay.

The host checks the first 50 CAD candidates per lookup. A match
requires a unique complete order number and maker, including reviewed
storefront labels such as ADI for Analog Devices and TI for Texas Instruments.
HQ brand numbers do not identify CAD manufacturers. Unresolved and ambiguous
products are skipped. The returned ID uses the matched native record,
`NextPCB:<manufacturer_id>_<percent-encoded MPN>`. The host reads
`/api/chiplet/kicad/productDetail` on the same origin for detail, including
a separate check for footprint links missing in the CAD search index.
Standalone footprints need an allowlisted native link. Symbol results can
lack a footprint. The host checks native files before preview or use.
Line breaks and tabs in CAD descriptions become spaces.
Native `.kicad_sym` and `.kicad_mod` links must point to the HTTPS
`file.eda.cn/web1/M00/` or `/web2/M00/` paths. Scheme-relative links on the same
CDN resolve to HTTPS. Filenames can contain percent-encoded characters such as
spaces, and decoded names must retain the expected file extension without path
separators. Requests forbid credentials, query strings, fragments and redirects.
JSON and native responses each stop at 2 MB, with eight concurrent
catalog operations and a 20-second operation deadline. Storefront search
and NextPCB matching have independent deadlines. Symbol detail requests
the symbol and linked footprint in parallel, bounded to at most 16 simultaneous
native reads. If the symbol fails to load or validate, the host releases its
package read immediately. A separate preview sharing that read can finish.
A rejected footprint link or an unavailable package leaves an
independently valid symbol usable. Standalone footprint detail reads and
validates the package on its own, including when the symbol is absent or
invalid. Disconnect or close cancels work. Memory caches expire after
five minutes and retain one category tree, up to 16 storefront pages,
128 CAD metadata pages, 1,024 verified product matches, 32 component records,
16 validated symbol details, 16 validated footprint details and 1,024 small
verified symbol status records. Reusing a CAD match across queries requires
an identical SKU, HQ number, order number, maker and package. Stock and
pricing always come from their own storefront observations. Separate detail caches
can hold both drawings for a complete checked page. Each also protects
the four most recently viewed details from background scans until their
original expiry. Status checks can reuse successful validations beyond native
detail eviction. A selected preview and background check share in-flight
symbol work. Identical concurrent catalog and native reads share the same
transfer and cancel it when the last caller leaves. Errors remain retryable.
Provider business rejection codes are reported separately from transport
failures; upstream messages and raw responses are not forwarded to the renderer.
Electron supplies its system-network `net.fetch` adapter, shared with existing
vendor resource reads, so the service follows system proxy settings without
exposing credentials or networking to the renderer.

## NextPCB symbols and project assets

Symbols use the manufacturer part number as Value, normalize a trailing `?`
reference placeholder and bind any supplied footprint to the same NextPCB ID.
Embedded symbol geometry, pins and other fields remain native KiCad data and
pass the shared project validator. Symbol detail checks the linked package with
the same `createPCBFootprint` preparation used by Layout. Standalone detail uses
the shared footprint parser, and assignment checks the target symbol's pin
numbers against the package. Unsupported linked package geometry produces a
diagnostic in symbol detail while allowing placement of a valid schematic symbol.
The assigned Footprint is retained for explicit reassignment in Properties.
Footprint assignment still rejects unsupported geometry. Embedded remote 3D
references must use a validated `${KICAD<n>_3DMODEL_DIR}` library path; native
offset, scale, rotation, visibility and opacity remain intact. NextPCB
`20210108` package conversion expresses inch-based model
`at` coordinates as metric `offset` coordinates when exactly representable at
native precision. [KiCad model parser](https://github.com/KiCad/kicad-source-mirror/blob/10.0/pcbnew/pcb_io/kicad_sexpr/pcb_io_kicad_sexpr_parser.cpp#L869-L887)
The shared converter retains exact circle, arc and polygon artwork, user text, pad thermal
angles and mask/paste settings. Native line-width records from `20210108` and
`20211014` footprints are accepted alongside supported stroke records. Unsupported shapes,
pad types or ambiguous fields still reject without dropping geometry.

Adopting a NextPCB package prepares its STEP models through the bounded host
service. A single provider `3d` STEP asset is paired only with a single embedded
model record; its transform is retained. The asset uses the same fixed HTTPS CDN
and no redirects, with a 32 MiB limit and STEP parsing before acceptance. Without
a provider STEP asset, an explicit official KiCad reference resolves through the
versioned KiCad model store; `.wrl` references resolve the corresponding STEP
basename in that store. Confirmed unavailable STEP assets are omitted from the
prepared package without discarding the verified footprint. Transient reads
remain retryable. Models are never inferred from a package name. NextPCB SPICE downloads and
arbitrary model URLs/local paths are unsupported.

Schematic placement prepares supported linked packages for both online catalogs,
including additional sheets and Virtual components. Verify the selected symbol's
footprint and model records in the chooser. **Place** prepares the supported
package and its available STEP assets before arming the canvas. A left click
commits the symbol and the prepared package in one edit. Transient preparation
errors stay in the chooser and allow retry. Placement adds the native
`.kicad_mod` under `footprints/<catalog>.pretty/` and its `fp-lib-table` entry in
the same Core edit as the symbol. Existing project packages are reused offline.
Filenames follow native limits. Differing files and library mappings reject
adoption and retain their bytes. Model references use
`${KIPRJMOD}/models/<SHA-256>.step`, backed by verified immutable bytes in the
component model store. The project can preview staged assets immediately. Save
and Save as write the footprint library and STEP assets beside the native
project, including STEP files referenced only by a downloaded library footprint.
Browsing leaves project files alone.

No remote model paths receive local file access. Search/preview never edits a project;
placement embeds the accepted symbol and uses ordinary Core undo/native Save.
Loaded native boards retain their existing authority and never refetch just for viewing.

NextPCB files are fetched on demand, not bundled or relabeled as official KiCad
library content. Provider metadata is untrusted data. Catalog access adds no
general downloader, external-page embedding, login or executable authority.
