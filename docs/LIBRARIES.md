# KiCad libraries and model delivery

OpenPE uses bundled official KiCad libraries, pinned native example footprints
and the explicitly selected NextPCB and JLCPCB online catalogs. It uses bundled
resources and host adapters without installed KiCad resource discovery or runtime
CLI conversion.
Catalog availability does not imply support
for every feature or simulation model. [FORMAT.md](FORMAT.md) defines native
data, [LAYOUT.md](LAYOUT.md) defines synchronization and editing in Assembly, and
[API.md](API.md#library-capabilities) defines capability schemas.

## Resources and preparation

`resources/kicad.lock.json` pins KiCad 10.0.0 symbol/footprint commits and the
optional model archive. `npm run libraries:download` prepares
`resources/kicad/10.0.0/`, starter symbols/search indexes and parser source
archives. Symbols may be packed `.kicad_sym` or `.kicad_symdir` directories.
Downloads/caches stay outside Git; locks, generators and notices remain tracked.
`npm run package` includes the KiCad symbol and footprint libraries, search index,
and the three starter STEP models. Curated examples retain their own model assets.
Schematic and PCB editing use these local libraries offline.

Default preparation includes these STEP models:

- `Resistor_SMD:R_0805_2012Metric`
- `Capacitor_SMD:C_0805_2012Metric`
- `Package_TO_SOT_SMD:SOT-23`

`npm run libraries:download-models` prepares the optional hash-pinned collection
of 7,236 STEP files for a development checkout. Originals and notices live in
`resources/kicad/10.0.0/models/`; the archive stays under
`resources/third-party-source/`. Differing existing files are preserved as
conflicts.
`node scripts/download-kicad-models.mjs --verify` checks existing resources
offline; the complete collection is separate from default preparation.

### Add the official STEP library

Download the pinned KiCad 10.0.0 source archive from the
[official KiCad 3D model repository](https://gitlab.com/kicad/libraries/kicad-packages3D/-/tree/10.0.0).
Extract it, then copy the `*.3dshapes` folders and `LICENSE.md` from the extracted
repository directory into your OpenPE library model directory. Keep the folder
names and relative paths. For example, the resulting path ends in
`library-models/10.0.0/Package_SO.3dshapes/SOIC-8_3.9x4.9mm_P1.27mm.step`.

| Host | Library model directory |
| --- | --- |
| Windows | `%APPDATA%/OpenPE/library-models/10.0.0/` |
| macOS | `~/Library/Application Support/OpenPE/library-models/10.0.0/` |
| Linux | `$XDG_CONFIG_HOME/OpenPE/library-models/10.0.0/` (defaults to `~/.config/OpenPE/library-models/10.0.0/`) |

If you set `OPENPE_DATA_DIR`, use `library-models/10.0.0/` inside that directory.
Reopen the component preview to use the local STEP files offline.

## Symbols and embedded designs

`scripts/build-starter-symbols.mjs` generates
`lib/kicad-starter-symbols.json` from official geometry. Empty sheets embed
symbols when placed; loaded designs retain embedded variants, fields and pin
mappings. The worker resolves inheritance and validates supported geometry
before placement. Multi-unit instances have distinct UUIDs with shared
reference/value/fields; import/round trips check references and units.

New `Connector`/`Connector_*` symbols default to simulation-excluded; other
placements honour upstream defaults. The schematic chooser places components.
The SPICE settings Components list or `part.participation` edits
`simulation.excluded`, exported as `exclude_from_sim`, independently of model
support. The list requires the enabled plugin; Core/Source edits remain available
independently of plugin state.

A nonblank assigned Footprint determines physical styling and PCB participation
through `lib/symbol-role.ts`. Instance assignment overrides library defaults;
unplaced previews use defaults. Ground/power remain markers. Namespace and
simulation fields never determine physical role.

## Footprint assignment and Layout

The component's Footprint field and linked package share one Core transaction.
`PCBProjectSync` prepares library details/networks; Core validates acceptance.
Reassignment replaces geometry while retaining matching identity/placement;
clearing assignment removes its package and retains copper. Manual Layout
placement updates the schematic assignment.

Loaded boards remain authoritative until relevant primary-sheet inputs change.
Opening and saving do not refetch or normalize packages.
Source aliases survive until explicit reassignment. Ordinary Value, simulation
and custom captions retain native nets, fills and packages while refreshing
linked captions; power-symbol Values remain electrical. Participation-only
changes retain PCB bytes. Async preparation cannot replace pending Source,
newer revisions or a closing project. Accepted synchronization joins its
originating undo edit; clean materialization retains its baseline. Footprint and
Model browse buttons open an assigned online footprint by exact identity and
prefer the project's downloaded footprint and STEP files. Search remains
available to browse other packages. Detailed
connectivity/copper handling belongs in [Layout](LAYOUT.md#project-integrity-and-schematic-synchronization).

## Catalog service and chooser

Authenticated routes accept bounded IDs/model indices, never renderer paths or
URLs:

| Route                       | Purpose                                     |
| --------------------------- | ------------------------------------------- |
| `/api/libraries/symbols`    | Ranked/paged search or detail by ID         |
| `/api/libraries/footprints` | Ranked/paged search or detail by ID         |
| `/api/library-model`        | STEP conversion by footprint ID/model index |

`server/libraries.mjs` owns workers; `server/library-worker.mjs` indexes/resolves
catalogs within the real resource root and file bounds. Shared resolution,
placement and ranking rules in `lib/library.ts` generate
`server/library-format.mjs` through `npm run build:format`; edit sources, not
bundles.

Symbol and Footprint drawing reuse the KiCad, NextPCB and JLCPCB catalog search,
categories and detail. The Project source previews current project objects
without a catalog request. Catalog selections load the editable geometry
supported by [component drawing transactions](CORE.md#component-drawing-transactions).
KiCad footprint imports also retain native `point` records with their local
position, size and layer. The footprint drawing shows them with the layer
artwork and carries them into the saved package alongside its STEP references.

The KiCad source in the Footprint and Model choosers combines official
namespaces with pinned native examples, including all seven reviewed Würth
Elektronik footprints and their linked STEP models. Filter by the native
namespace or search by footprint ID or pinned STEP filename. Search
deduplicates shared footprint IDs before ranking and pagination. Detail and
assignment use the original native IDs and asset provenance. The on-disk KiCad
index tracks the official resource tree.

Bundled search ranks all matches before returning pages of at most 100. Exact IDs/names,
prefixes and partial names precede keywords/descriptions, with stable ID ties.
For KiCad symbols, `lib/common-symbols.ts` lists common part families by category.
The chooser matches a prefix of at least two characters or a run of at least
three digits against these names locally. A space or hyphen after a recognized
series prefix is optional. For example, `LM-358` and `1N 4148` also match
`LM358` and `1N4148`. Within the applicable name tier, the worker brings one
actual result per matching family to the front before pagination. Both the
chooser and the worker prioritize a complete family name over longer matches.
For example, `LM35` suggests `LM35` before `LM358` and ranks `LM35-D` first.
All variants and original IDs remain available. Suggestions do not guarantee
a particular package, footprint, datasheet or stock level.
Empty queries browse alphabetically. Workers retain the last ranked query per
kind so appending pages avoids repeating a search.

Search for common package codes such as `0603`, `SOT-23` and `SOP8` directly in
KiCad, NextPCB and JLCPCB. Use `package:<name>` to search for other package
labels. Package queries match the linked native footprint for KiCad symbols,
the native ID for KiCad footprints and the declared Package field for online
sources. Named package matching ignores case, spaces and punctuation. Chip
size matching uses the package code and excludes parenthesized metric aliases.
Ordinary KiCad symbol search also matches the linked footprint name and ID.
Online package searches follow sparse pages automatically, as described below.

The Model chooser searches for footprints with model references and verifies
the selected variant's preview before confirmation. It loads the mesh on selection.

The [library search API](API.md#library-capabilities) combines all enabled
requirements. An unknown value cannot satisfy a requirement. The chooser
keeps filters per source until closed. Toggling a filter
submits the current keyword and restarts paging. Project drawings stay local
and have no catalog filters.

For symbols, **Pin filters** combines two optional conditions. **Pin count**
requires an exact number of distinct pin numbers across all units. Blank accepts
any count. **Match footprint pad count** requires a linked footprint with as
many distinct numbered pads as the symbol has pins. Equal counts do not verify
the pin assignments. Apply or Enter in the count field submits both conditions
with the current keyword and resource filters. Reset clears only the two pin
conditions and repeats the search. Dismissing the panel keeps its draft separate
from the applied filters for each source.

| Button | Match |
| --- | --- |
| Footprint | The symbol's resolved link has a 2D footprint. |
| 3D model | The footprint has a model reference. JLCPCB symbol rows also require a successful STEP check. Model selection always requires this filter. |
| Datasheet | The catalog has a supported PDF reference for that part. |
| Price & stock | A single control requires both an exact USD offer and positive inventory. NextPCB uses HQ Online. JLCPCB uses its own assembly inventory and [assembly quote](#component-pricing). KiCad omits this filter. |
| Pin match | Footprint searches compare the candidate's numbered pad count with the current symbol's pin count. Assignment and Layout use the target component. Draft footprint selection uses the symbol drawing when available. |

Pin match counts distinct nonempty identifiers across all symbol units and
excludes non-plated holes from footprint pad counts. Count equality alone
cannot establish electrical compatibility. Assignment validates the pad
identifiers against the target symbol. The button appears only in footprint
searches with a positive target count. Symbol and model choosers omit it.
Only the count is sent to the catalog service.

KiCad browsing stays local and has no price or inventory checks. The worker
filters the full ranked search for native requirements and keeps the resolved
metadata for reuse. Cold searches report progress. The host checks up to 16
candidates per filtered request and retains the catalog cursor even when no
rows qualify. KiCad totals count native matches. Online footprints use their
own part IDs. Both online sources use storefront availability before CAD reads.
Filtered pages contain availability only. The chooser requests actual tiers
on selection and downloads a PDF only when opened.

Ordinary catalog queries do not read CAD for result rows. The symbol chooser
requests status-checked pages via `library.search`. An ordinary checked page
considers up to 16 candidates. JLCPCB checks up to 32 symbols when all active
filters use catalog metadata alone. A required footprint or model on a
symbol allows up to four new EasyEDA checks within the window of 16.
Confirmed states need no new reads. The cursor stops before the next unchecked
row, even across a storefront page boundary. Filtered footprints and pin or
pad counts use groups of four within a shared 20-second deadline. For a
JLCPCB component code with required drawing checks, the host returns the
first candidate separately so later suggestions cannot delay that result.
Package queries and JLCPCB price, stock and PDF filters can scan the rest
of a native page to find those candidates.
Online batches can cross a provider page boundary. Follow the returned cursor
even after an empty page. The KiCad worker uses
the resolved symbol's footprint assignment for checked rows and details.
It checks each distinct linked footprint once per page, shares the small native
facts with pin and pad filters and keeps the geometry in the worker until requested.
An unresolved link or temporary read failure leaves the status unknown.
NextPCB starts native checks as soon as the order numbers match.
Overlapping pages share four active checks and up to four waiting checks,
leaving room for previews, searches, categories and prices. Each page starts
optional checks for ten seconds from its first check. Checks already in
progress can finish until second 20. Cancelling the page releases its reads.
Footprint, model, datasheet and terminal-count filters use windows of four
candidates so required reads can start within the native concurrency limit.
Each required symbol check retains its own operation deadline. A failed
package transfer or temporary network failure during a required drawing
check keeps the current cursor available for retry.
JLCPCB overlaps one row's STEP check with the next
row's serialized EasyEDA CAD read. It checks each row's references in order
through the first available STEP or confirms
that each supported link is absent or unusable. Browsing and storefront-only
filters keep JLCPCB rows and cursors during an EasyEDA CAD or STEP check pause,
timeout or interrupted connection. Remaining checks on that page stop after
a connection failure. Unverified drawings stay unknown.
An individual STEP denial or exhausted transient HTTP retry leaves the
affected status unknown. Filters requiring drawing evidence report these
errors and retain the current cursor for retry. Other failed JLCPCB checks
reject the batch with the part ID and provider error. Retry reuses completed
checks. Mesh parsing starts when the model is opened.
The chooser receives the eligible page size and a running count of confirmed
checks on the same request. A confirmed absence counts as a completed check.
Online symbol searches without pin or pad counts stream entries as soon as
all active filters have positive evidence. Other checks can continue after
a match appears. Users can select a row immediately and place
it once its own detail has passed validation. The chooser distinguishes
pending checks from [completed unknown results](../DESIGN.md#properties-and-library-choosers)
without changing the data returned by the service or the sorting rules.
Updates merge by catalog ID and preserve newer stock observations.
Only search checks update Footprint and Model in result rows. Selecting a
symbol leaves both values and their sort order intact. Preview tabs respect
the checked states and can report additional drawing or mesh errors locally.
Once the catalog fixes both membership and order, the host can send a
[validated cursor](API.md#library-search-filters) before optional drawing
checks finish. This applies to browsing, price and inventory filters, and
JLCPCB PDF metadata. Filters needing native evidence await the final result.
The chooser retains streamed rows on page failure and marks unfinished checks unknown.
Retry replaces that page at the same cursor, preserving prior pages and any
selection still present. A newer negative quote removes the match even if an
older page arrives later.
Agents receive only the completed result.

All symbol sources show **Datasheet**. Only online catalogs show **Price & stock**.
A datasheet check reads metadata only. All catalogs use the same PDF reference checks as
the preview below. This indicates a supported reference. Download and parsing
are verified only when requested. JLCPCB stock comes from its own catalog's
`stockCount`. NextPCB uses verified HQ Online stock, independently of whether
a USD tier exists. Positive stock means available, an explicit zero means
unavailable, and absent or unverified stock stays unknown. KiCad has no
catalog inventory. These indicators do not establish orderability at a given
quantity. A warehouse check requires both positive stock and an exact USD offer.

HQ Online price and inventory requirements run before NextPCB CAD resolution.
The host retains up to 2,048 matched product identities and their availability
for five minutes. A newer selection or refresh takes precedence over an older
page. Within each search batch exact MPN matches come first, then other
matches. Within each group, priced entries precede the remaining entries in
stable storefront order. The storefront cursor counts all rows, including
unmatched and filtered products. No prices or observations enter designs or
recovery.

Symbol, footprint and model choosers keep every unique match and fetch the
next page when at most one viewport remains below the visible list. Scrolling,
keyboard navigation, resizing and each completed page recheck that distance.
The chooser follows advancing cursors through empty and overlapping pages
until the buffer is full or the catalog ends. There is no cumulative row or
page limit in the chooser. One foreground page can overlap the preceding
page's optional symbol checks. Those checks can update existing rows only.
Paging again cancels older checks and leaves unverified cells unknown.
Foreground search failures pause paging until Retry. A new search, source
change or close cancels both requests.

The shared read-only catalog transport retries a transient connection
failure or HTTP 408, 500, 502, 503 or 504 once after 200–400 ms within the
original deadline. EasyEDA CAD waits at least one second between attempts.
The transport skips automatic retries on an active Retry-After, cancellation,
denial, rate limiting, redirects and invalid content. EasyEDA's separate
denial policy appears below. Concurrent identical JLCPCB catalog requests
share the pending response. Each caller can cancel independently.

Submit from any source with Search or non-composing input Enter. Editing or clearing
the draft retains accepted rows, selection, preview, count and appended pages.
Choosing a KiCad part suggestion submits its name with the current filters.
Submitting a query or changing category restarts paging. Retry resumes a failed
page, preview or category request. Initial loading uses the branded indicator. The chooser retains
search/filter/selection/preview through appends and errors. Confirm only current loaded valid details, ignoring stale,
repeated or composing Enter. Symbols enter a canvas preview before committing;
footprint assignment uses Core. [DESIGN.md](../DESIGN.md) owns presentation.

### Component pricing

Selecting an online symbol, including the first result, checks its own
catalog after 120 ms. KiCad has no pricing requests, panel or supply filter.
The host rejects unsupported catalog and source pairs before any lookup.
**Refresh price** and **Retry** request a fresh quote for the same catalog
identity. Changing the selected entry or closing the chooser cancels pending
requests and discards the quote tables. No unit prices are cached.

The warehouse indicator requires a verified USD tier and positive inventory.
Inventory alone cannot establish a price. The chooser orders that column by
the combined state and reports each observation in hover text. An empty quote
removes the check even if inventory is positive. Failed checks leave the price
unknown. With the filter active, a confirmed negative refresh removes the
entry, and a pending retry cannot confirm an unverified match.

- JLCPCB uses the international assembly catalog's `componentPrices` for the
  exact component code. The chooser checks up to 32 distinct positive integer
  `startNumber` thresholds and finite positive USD `productPrice` values.
  Hidden, invalid or missing tiers give no quote. Purchase-only, full-reel and
  internal cost fields are excluded. [C1002](https://jlcpcb.com/partdetail/C1002)
  is one example. Selection reads a fresh catalog page for the code, requires
  a unique match and checks the name and manufacturer against unexpired
  entries. Only availability and check time update in the catalog cache.
- An explicit `library.price` request for the LCSC distributor can use the
  JLCPCB code separately. The LCSC storefront must match the exact shared
  part code, full part number and available manufacturer metadata.
  Both price adapters recognize the storefront names TI and `TI(德州仪器)`
  for Texas Instruments and ST for [STMicroelectronics](https://www.st.com/en/power-transistors/tip3055.html).
- HQ Online supplies inventory in `spotNumber` and USD tiers in `price`.
  Each tier must identify the same numeric `goodsId` as the product and its
  canonical storefront link. Up to 32 distinct positive integer `purchases`
  thresholds and positive finite `unitPrice` values are supported. The chooser
  refreshes by HQ part number (`goodsNo`), checking the original SKU, complete
  manufacturer part number and maker again. A direct CAD ID without a retained
  product binding uses the full MPN and manufacturer from NextPCB. The host
  keeps only identity and availability from search pages. A refresh reads
  current tiers from the storefront and never requests a product HTML page.

Results contain up to four distinct SKUs with valid USD unit prices by order
quantity, the manufacturer's label and stock where available. No matching
priced offer yields an empty result. Provider failures and malformed responses
remain retryable. Provider requests use fixed HTTPS endpoints with bounded
responses. The availability index never supplies unit prices.

### Component datasheet preview

Opening **Datasheet** in the Symbol chooser loads page one. KiCad uses the
resolved bundled symbol's native `Datasheet` property on approved manufacturer
literature paths. NextPCB uses **HQ Online** and JLCPCB uses **JLCPCB**.
Catalog browsing, selection and CAD previews do not download PDFs.

HQ Online uses the NextPCB component detail record. JLCPCB reads a fresh
catalog page and keeps the signed PDF locator in the host. For their own catalog
entries the host uses the exact provider identity. For explicit Agent queries
of a supplier PDF for other entries it requires a unique full part-number and
available manufacturer match on the first provider page. KiCad uses the
Manufacturer Part Number or MPN property and the Manufacturer property when
present. The bundled `Regulator_Switching:LM2596S-5` and
`Regulator_Switching:LM2596T-5` symbols with the TI LM2596 datasheet use the
reviewed order numbers `LM2596S-5.0/NOPB` and `LM2596T-5.0/NOPB` when those
fields are empty. Other symbols without a part-number property use their full
symbol name when it contains a digit. The host retains up to 64 bundled
identities for these lookups. [TI orderable parts](https://www.ti.com/lit/ds/symlink/lm2596.pdf)
The
host checks the JLCPCB PDF locator against the resolved component code.

The host accepts direct PDF references on approved manufacturer literature
paths and the documented vendors' dedicated asset hosts. It resolves supported
NextPCB scheme-relative links and HTTP links to HTTPS, preserves JLCPCB's signed query, and rejects
redirects. A missing or unsupported reference disables the Datasheet tab for that
component while the chooser is open and returns to the drawing preview.
Download and parse failures allow retry.

Each PDF is limited to 32 MiB. A cancellable worker rasterizes only the
requested page, up to 2,400 pixels on the longest side and 8 MiB per PNG.
The service allows two concurrent previews with a 45-second deadline and
briefly retains up to two successfully parsed PDFs in memory for paging.
Leaving the Datasheet tab, changing the component or closing the chooser cancels
pending work. Pages scroll continuously from top to bottom in both the inline
preview and the expanded window. The reader loads nearby pages on demand, one
at a time, and retains up to eight raster pages.

Type a page number in the toolbar and press Enter to go to it. The toolbar
also shows the total page count and offers clockwise rotation. Both views
open with the collapsible sidebar.
Select a thumbnail or an internal outline entry to go to its page. Thumbnails can display already
rendered pages immediately and fetch reduced-size previews when the main reader
is idle. The thumbnail reader retains up to 20 reduced-size pages at a time.
External outline links carry no navigation authority.

The reader's [Find bar](../DESIGN.md#properties-and-library-choosers) submits searches of
embedded PDF text. The worker scans it in batches of
up to 24 pages and returns bounded snippets and highlight boxes. The viewer
retains up to 512 matches and reports when results exceed its limits.
Switching between the inline preview and expanded window retains the reading
position, zoom, rotation and search results while the component remains selected.

Download saves the original catalog PDF. Print prepares a selected page range
as raster pages and opens the browser's print dialog. If the range exceeds
32 million pixels or 64 MiB of encoded images, select a smaller range.
The preview stays outside design data and Agent context. [Reviewed example
datasheets](DATASHEETS.md) have a separate binding and verification contract.

### NextPCB online catalog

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

`components/LibrarySourceSelect.tsx` owns source/category presentation and cancels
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

`server/hq-catalog.mjs` reads fixed routes under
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

`server/nextpcb-library.mjs` resolves those products against
`https://library.nextpcb.com/api/chiplet/products/kicad/queryPage`.
On the first checked search for a part number, the host can send the same
keyword to the NextPCB metadata index while waiting for the HQ response.
This requires spare capacity, an uncached storefront page and a single
part-number token outside category, package, price and inventory filters.
The host cancels unused lookups. Only a validated storefront match can
start a drawing read or supply a result.
One CAD keyword lookup can serve multiple storefront rows. Unresolved order
numbers use individual CAD searches with up to four concurrent lookups per
request. Matches stream in storefront order while later lookups continue.
After resolving the first candidate, the host starts new lookups for up to
two more seconds, ending by second 15 of matching. It allows up to one more
second for pending lookups. A short page resumes at the first unresolved
storefront position, preserving skipped and out-of-order candidates in the
cursor calculation. Only fast windows at a storefront boundary span two pages.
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
native reads. A rejected footprint link or an unavailable package leaves an
independently valid symbol usable. Standalone footprint detail reads and
validates the package on its own, including when the symbol is absent or
invalid. Disconnect or close cancels work. Memory caches expire after
five minutes and retain one category tree, up to 16 storefront pages,
128 CAD metadata pages, 1,024 verified product matches, 32 component records,
16 validated symbol details, 16 validated footprint details and 1,024 small
verified symbol status records. Reusing a CAD match across queries requires
an identical SKU, HQ number, order number, maker and package. Stock and
pricing always come from their own storefront observations. Separate detail caches
can hold both drawings for a complete checked page. Status checks can reuse successful validations beyond native
detail eviction. A selected preview and background check share in-flight
symbol work. Identical concurrent catalog and native reads share the same
transfer and cancel it when the last caller leaves. Errors remain retryable.
Provider business rejection codes are reported separately from transport
failures; upstream messages and raw responses are not forwarded to the renderer.
Electron supplies its system-network `net.fetch` adapter, shared with existing
vendor resource reads, so the service follows system proxy settings without
exposing credentials or networking to the renderer.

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

### JLCPCB online catalog

JLCPCB is available in the symbol and footprint choosers and through the shared
library queries. On selection, the chooser loads an unfiltered catalog page
and the provider's root and child categories. Scrolling appends more catalog
results, including when All categories is selected and the query is blank.
Choose a root to include its descendants or a child to narrow the search.
Categories can be browsed without a keyword. A model, keyword or `C` part
number can search across all categories or within the selected category.
Package-only search sends the package text as a keyword and filters the
returned candidates by their declared package.
The host returns up to 100 catalog rows per page. Keyword searches put the
exact component code first, followed by exact order numbers, then the
remaining results in provider order. This ranking applies to the whole
downloaded page before scanning a window. Browsing and package searches
keep provider order.
A missing package label does not exclude candidates from ordinary searches
or prevent the host from checking EasyEDA drawings. Ordinary catalog queries
omit parts already known to lack a usable footprint. Status-checked symbol
pages keep eligible parts visible and mark confirmed absence. Detail requires
the requested part number in both the EasyEDA product
and the embedded symbol's LCSC `Supplier Part` field. The product and symbol
UUIDs identify their respective records. The linked footprint must match the
symbol's package UUID and its own document UUID.

`server/jlcpcb-library.mjs` reads the public JLCPCB assembly catalog at
`jlcpcb.com/api/overseas-pcb-order/v1/shoppingCart/smtGood/selectSmtComponentList/v2`.
The same endpoint supplies the two-level category tree. Category IDs are the
provider's canonical decimal `componentSortKeyId` values. The host validates
each selected ID against the current tree and sends its source name and parent
name when needed. Repeated identical leaf entries appear once.
Status-checked symbol pages and selected details use the EasyEDA international component endpoint
`easyeda.com/api/products/<code>/components`. The service serializes uncached
CAD reads and spaces their starts at least one second apart. When a preview
and background checks are waiting, the preview gets the next available slot.
Active transfers finish normally and cooldowns still apply. Symbol details
respect a checked absence of STEP files even if the native CAD lists a model.
Up to eight JLCPCB
operations can run at once. Five-minute caches retain 16 catalog pages, 16
converted details, 1,024 component footprint records and 1,024 STEP availability
results. The availability check requests the first 100 bytes of each STEP
file. Partial responses must cover that prefix exactly and report a total
within the 32 MiB model limit. If a server ignores the range but supplies
a bounded known length without content encoding, the check cancels the
body after the first 100 bytes. Other full responses are read within the
same limit. Concurrent checks share a read by model reference. STEP checks
honour valid HTTP 403 and 429 retry delays. HTTP 429 without a delay pauses
new checks for 60 seconds. This timer is independent of CAD access.
Preview and adoption still require the complete file. HTTP 404 and invalid STEP headers
confirm unavailability for that reference. A direct ID without a cached
catalog entry requires an exact catalog lookup first. Catalog and CAD responses
are capped at 2 MB. A background check can wait up to 20 seconds for the
previous background drawing to finish. Its CAD operation then has 20 seconds
and STEP checks for the row share another 20 seconds. The batch continues
across rows and cancels on disconnect. Desktop requests to
JLCPCB and EasyEDA use Electron's system-network transport. Errors identify the
catalog, EasyEDA CAD or EasyEDA STEP request that failed. For CAD HTTP 403 or
429, the service honours a valid upstream `Retry-After`. A first HTTP 403
without that header gets one automatic retry after two seconds. Continued
denials without a header pause uncached CAD reads for 60 seconds, with
successive pauses increasing to at most five minutes. An initial HTTP 429
without the header starts with a 60-second pause. The error reports the
remaining wait. Requests during a pause leave its deadline unchanged. The
first eligible request after a pause probes EasyEDA, and a verified CAD
response resets the backoff. For one minute after a denial's wait period,
background reads wait at least two seconds from the previous CAD start.
Selected previews retain the usual one-second spacing. A failed append keeps previously accepted
results and the selected preview. An in-flight preview retry keeps that
selection. Only validated metadata and converted geometry
reach the renderer or Agent.

`server/jlcpcb-cad.mjs` converts a bounded subset of EasyEDA Standard 5/6 library
records, including Standard 6 editor versions with a fourth numeric field.
Multi-unit containers accept up to 32 embedded subparts. Explicit reference
suffixes determine unit numbers. Each subpart must match the parent component
and package identities. The native units use their individual origins and
preserve their graphics and pins. They share one footprint. The subparts
must account for every physical pin drawn in a supplied parent overview.
Footprint detail validates the linked physical geometry independently of the
schematic drawing. Unsupported symbol artwork can leave a valid package
available in the footprint chooser. Assignment still checks the electrical
pad numbers against the actual schematic component.
It preserves physical pin names and numbers. The connection dot sets the pin
anchor, while the path and pin header can start at either endpoint. The
standard clock marker at the body endpoint maps to a native clock pin.
Repeated numbers with matching names and electrical types retain every anchor
for the same terminal. Individually
hidden names or numbers use zero-sized native labels. Static labels accept
numeric SVG sizes and point sizes. Unfilled circular symbol arcs use native arcs.
Solid, dashed and dotted strokes map to the corresponding native stroke styles.
Identical SVG arc endpoints contribute no symbol geometry. Filled major arcs
with a closing chord within the curve tolerance, axis-aligned symbol ellipses,
elliptical arcs and filled rounded rectangles use bounded native polylines
with at most 0.001 mm geometric error. EasyEDA's directionless Power
classification maps to KiCad unspecified. Standard `PT` symbol paths preserve
straight segments and approximate curves as native polylines within the same
tolerance. The `none` fill token is case-insensitive. Unfilled paths can have
separate subpaths. A filled path requires
one simple closed contour. Matching stroke and fill colours use KiCad's
outline fill.

Packages retain front and back SMD pads, round drills and straight slots with
round ends, explicit pad mask and paste margins, and pad rotations. A slot
requires two declared tool centreline endpoints, a consistent overall length
and tool diameter, and alignment with one of the pad's local axes. The length
and axis checks allow 0.001 mm of supplier coordinate rounding. The slot uses
the endpoint midpoint, with up to 0.002 mm of difference from the supplier's
redundant centre. Plated drills retain their location inside the pad copper,
including offset slots. Non-plated slots retain the supplied number and may
be offset within an oval mask opening. A number on a non-plated hole is a
mechanical identifier and may match an electrical pad number. Polygon pads
that match their declared rectangle or a rectangle with equal 45-degree
chamfers use those native pad shapes. Other surface-mount and centred plated
pads can use a single simple polygon within the [Layout custom pad
limits](LAYOUT.md#layout-and-assembly). The original origin and
rotation locate the native pad, and its outline determines the copper. The
polygon must fully enclose the rectangular anchor and any plated round drill
or slot. It retains its vertices through preview, placement and Save.
Supported silkscreen and assembly layers accept outline rectangles, solid
rectangles, filled regions and simple filled SVG path nodes alongside lines,
arcs and circles. Circular arc paths accept surrounding whitespace. Silkscreen
lines and arcs can carry EasyEDA `S$<digits>` identifiers as source metadata.
Static silkscreen and assembly labels use the saved glyph strokes. Each label
can use up to 64 glyph contours and 1,536 vertices within the footprint's
2,000-graphic limit. Filled regions on either solder mask or paste layer become
strokeless native footprint polygons. Gerber plots these apertures
independently of the pads. Board-outline tracks, circular arcs, circles and
outline rectangles retain their Edge.Cuts geometry. Explicit multi-layer
non-plated cutout regions become closed Edge.Cuts polygons and use the
board's ordinary outline validation and profile output.
Point lists and paths with absolute or relative SVG M/L/H/V/A/Q/T/C/S/Z commands
can contain concave or disjoint contours. Curves are tessellated to a
0.001 mm geometric tolerance in native coordinates. Each region is bounded to
32 contours and 512 vertices, with a total geometry work limit per footprint.
Nested, touching or self-intersecting contours, standalone copper graphics,
unsupported custom pad geometry and slots that fail the geometry
checks fail footprint detail. An independently valid symbol
retains its linked assignment and includes the package diagnostic. Document
and 3D preview layers are omitted, including document-layer solid regions
with EasyEDA `S$<digits>` identifiers.

Up to 32 verified EasyEDA STEP references per footprint use the fixed
`modules.easyeda.com` model host. Explicit origins, heights and XYZ angles map to
native model settings in the same frame as KiCad's EasyEDA Standard import.
Positive uniform scaling and translation on the SVG outline are outline
metadata. The STEP uses its explicit origin, height and angles. An unsupported
model record leaves the 2D package and other verified models usable. The host
limits each STEP read to 32 MiB and
validates geometry with the shared parser. Chooser previews apply the native
pose and load each selected model on demand. Placement prepares portable STEP
references, and Save publishes their bytes. A STEP HTTP 403 or 404 omits that
model during package preparation while retaining the verified 2D footprint and
remaining models. An explicitly requested 3D preview reports a 403 and remains
retryable.

Accepted footprints use the shared package transaction and persist in
`footprints/JLCPCB.pretty/` with their `fp-lib-table` mapping for offline reuse.
Browse and detail leave project files alone. The catalog does not bundle vendor
geometry. Each converted symbol and footprint preserves its supplied notice and
identifies the **JLCEDA/EasyEDA Official Library** in detail and native metadata.
Converted symbols store the supplied attribution, source links and terms in a
single native `license` field. The field appears in Properties and is hidden
on the schematic.
The final chooser card shows the source name and both official website links.
Its collapsed chevron opens the English terms from the supplied notice.
The links open in the system browser on desktop.
See the [JLCPCB Assembly Parts Library](https://jlcpcb.com/Parts), the
[EasyEDA Standard format](https://docs.easyeda.com/en/DocumentFormat/EasyEDA-Format-Standard/),
and the [JLCEDA](https://lceda.cn/) and [EasyEDA](https://easyeda.com/) homepages.

### Shared library capabilities

| Capability           | Contract                                                                      |
| -------------------- | ----------------------------------------------------------------------------- |
| `library.search`     | Bounded symbol/footprint catalog search                                       |
| `library.categories` | Read bundled namespaces or the HQ Online and JLCPCB category trees            |
| `library.detail`     | Validated KiCad, NextPCB or JLCPCB symbol/footprint                           |
| `schematic.place`    | Load/validate a symbol unit and place on an explicit sheet                    |
| `part.footprint`     | Verify/assign a catalog footprint or clear an explicit component's assignment |

Human/Agent placement shares reference allocation, 1.27 mm snapping, multi-unit
and participation rules. Assignment uses Core's property validation. Async
commands recheck cancellation/revision before commit and reject pending Source.
[Core](CORE.md) defines common review/close gates. Chooser gestures are
presentation, not additional typed capabilities; runtime discovery is
authoritative.

## STEP access and previews

Browser development exposes only read-only footprint detail and model mesh previews through the [authenticated preview transport](API.md#browser-development-preview-transport). It resolves fixed bundled example assets and prepared official library IDs/model indices through the existing library service. It performs no downloads, cache writes, model imports or reads of arbitrary project-local paths. Missing official models require explicit build-time preparation with `npm run libraries:download-models`. Browser CAD and component previews share a serial parse queue and bounded STEP worker pool; model scale, pose, material, visibility, picking and scene caches retain their existing renderer behavior.

Native model paths/transforms/visibility are design metadata, not filesystem
grants. Runtime resolves fixed example identities, official footprint/model indices, or validated component model references through the local STEP asset store. Explicit native STEP selection and Save portability follow [Layout](LAYOUT.md#model-resolution-and-alignment). Without instance links, alignment is permitted only when all numbered
embedded pads share one translation; unsafe alignment errors without rewriting
the board.

Official reads prefer bundled resources, then the private
library model directory used by [manual STEP setup](#add-the-official-step-library)
and on-demand caching. A miss may download only the STEP linked by
the bundled versioned footprint or a validated NextPCB or EasyEDA reference. STEP
reads use the owning provider's byte limit, fixed source, redirect rejection and STEP validation,
coalesced requests and atomic verified cache writes. A 404 retains usable 2D
geometry; network failures remain retryable. Custom unsupported pad previews
report limits rather than inventing geometry.

The reference examples bundle 46 hash-verified STEP files and the source-extracted WE-DD-7345straight
footprint under `resources/example-catalog/footprints/`. The subset contains 42 official KiCad 10 models and four pinned source models absent from that release. The custom footprint retains the LM25017 expert board's local pad geometry. EMC separately pins 32 files in
`resources/example-catalog/emc-flyback-assets.json`, including 26 upstream component
models, two OpenPE analytical bodies, one mounting assembly, one manufacturer supplement, and
two static enclosure source models outside the footprint catalog. See
[MODEL-SOURCES](../resources/example-catalog/footprints/emc-flyback/MODEL-SOURCES.md).
L2 and T1 are `L_8040_Shielded.step` and `T_EFD25_SMD.step`. Their bytes are
OpenPE analytical solids, so no third-party license applies to them. L1 has a marked reproducible rigid assembly-frame
alignment, retaining topology/colours. The 30 component models serve all 88 EMC
footprints, including the [five supports](EMC-FLYBACK.md#enclosure-cad). Preparation
verifies fixed hashes and notices. `npm run examples:prepare` first runs
`scripts/prepare-emc-analytical-models.ts`, which prepares the two analytical
models and verifies the [tracked mounting assembly](EXAMPLES.md#regeneration-and-resource-preparation), then
`scripts/download-manufacturer-models.mjs`, which fetches only the WE-CMB
manifest URL, follows redirects solely to that entry's `approvedHosts`, and
rejects every other host. The WE-CMB file stored for the project is the pinned
derivative, not the raw download. Example previews never download. Build preparation, native
Save and PCB export copy required model files beside the destination using
`${KIPRJMOD}/models/<model>.step`. LM25017 and EMC custom libraries/tables are
native Source files under `footprints/<stem>.pretty/` and `symbols/<stem>.kicad_sym`,
retained and renamed by Core on Save
as; asset preparation does not overwrite them or create duplicate libraries.
Project preparation supplies missing pinned package/table sidecars. Native STEP references retain their documented KiCad paths.
Project preparation creates no `NOTICE.txt`, `licenses/` or empty resource
directories. Original license texts and provenance remain in pinned shared
sources and packaged notices. Portable SPICE files follow the
[Simulation](SIMULATION.md) `models/<component>.lib` naming. `footprints/` holds `.kicad_mod`
packages, `symbols/` holds `.kicad_sym` libraries and `models/` holds STEP files.
Flat STEP basename collisions use an eight-character content hash
suffix. Stable registry IDs and model bytes are unchanged.
Asset preparation rejects links, never deletes files and fails on an existing
differing asset instead of overwriting it.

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

### Assembly lifetime and caches

The library worker validates all relative file names when it opens the
bundled index. It resolves paths on demand and shares each result across
entries for the same file. Each native read still checks the canonical
resource root and file size.

Home preparation builds lossless component display meshes with the bundled
OCCT converter. `scripts/prepare-step-meshes.mjs` resolves only the component
links in the two pinned catalogs. `server/step-preview-lock.json` binds the
converter, STEP source lengths and SHA-256 digests to the exact decoded mesh
bytes. The build reuses verified Brotli files in `resources/assembly-previews/`
and generates missing ones. Damaged files fail preparation without replacement.
Run `node scripts/prepare-step-meshes.mjs --verify` to compare every prepared
mesh, including signed coordinates, face ranges and colours, with fresh OCCT
output. Only regenerate the lock with `--refresh-lock` after reviewing changes
to the pinned models, parser or tessellation rules.

The library-model route resolves the actual STEP bytes first. Its existing
worker may reuse a display mesh only for a matching source length and SHA-256.
It limits decompression to the locked size and checks the decoded SHA-256
before parsing. For desktop HTTP delivery, the worker transfers a complete
JSON response buffer to the host. A verified array keeps its original encoded
coordinates and the worker serializes the resolved model descriptor. A miss
or damaged accelerator uses ordinary conversion without a runtime write.
Project component parsing and analytical CAD use the ordinary
converter directly. Meshes carry the attribution and terms of their source
models and stay outside editable designs, native Save and STEP export.

Lazy editors remain mounted. Each Assembly view retains scene/camera/display state
across navigation; hiding pauses rendering/new requests and defers board rebuilds
until return. Replacement/close cancels obsolete work and disposes GPU resources;
late models never reset the camera.

`lib/pcb-preview-cache.ts` reads responses with a declared length of at least
2 MiB into memory, independently of the profile's Blob storage. A one-shot
`lib/model-mesh.worker.ts` receives a copy of the encoded bytes, decodes UTF-8
and parses the mesh. It transfers double-precision positions and normals and
16- or 32-bit indices, preserving the original face ranges. Cancellation
terminates the worker. Smaller or unsized responses decode locally. If the
worker cannot start, the view decodes the retained bytes without a second request.

The shared CPU cache holds up to 256 footprints, 128 meshes and 12 million
numeric values. Board conversions serialize across projects, reserving
service capacity for the chooser. Queued work rechecks cancellation and
the cache. Failed jobs remain retryable.
Scene/GPU ownership remains independent, with separate instance/complexity bounds.

## Licenses and replaceable parser

Official libraries and the derived index use CC BY-SA 4.0 with the KiCad
libraries exception. Preserve notices; redistributed collections retain their
attribution/share-alike obligations. OpenPE is not endorsed by KiCad.
About OpenPE displays packaged `public/licenses/` notices. Three.js uses MIT;
`occt-import-js` uses LGPL-2.1, and Open Cascade has its LGPL-2.1 exception.
OpenPE permits modification and reverse engineering needed to debug changes.
Bundled ngspice, Gmsh, Elmer and OpenBLAS notices are `public/licenses/ngspice.txt`
and `public/licenses/thermal.txt`. Locks cover `win32-x64`, `darwin-arm64`
and `linux-x64`. [Solver bundle maintenance](DEVELOPMENT.md#solver-release-access)
owns archive access and rebuilds; [Simulation](SIMULATION.md#portable-models-and-bundled-solver)
and [Layout Thermal](THERMAL.md#runtime-and-lifecycle) own solver configuration
and corresponding sources.

Full datasheet pages use pinned `pdfjs-dist` 6.5.438 (Apache-2.0) and
`@napi-rs/canvas` 1.1.0 (MIT) in a host worker. About OpenPE includes
`public/licenses/pdf-reader.txt`, preserving their upstream license texts and
the bundled PDF.js font/CMap/codec notices. npm production dependencies deliver
the PDF.js worker, fonts, CMaps and WASM; the canvas native packages are unpacked
from ASAR. No system PDF renderer or runtime executable discovery is used.

Assembly and the library, footprint and standalone STEP previews use Three.js
scene objects and OpenPE's [WebGPU renderer](ARCHITECTURE.md). The rendering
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

| Check                                                                                                               | Scope                                                                                                                                                                                                                    |
| ------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `npm run libraries:verify`                                                                                          | Prepared catalogs, symbols, fields and starter models                                                                                                                                                                    |
| `node scripts/download-kicad-models.mjs --verify`                                                                   | Complete archive/inventory, offline                                                                                                                                                                                      |
| `npm run examples:check-models -- --render`                                                                         | Real parsing of 46 reference/31 EMC files and all ten Home Assembly views; 83 visible EMC model instances, five mounting-hole notices                                                                                       |
| `tests/libraries.test.ts`, `tests/core-integration.test.ts`, `tests/project-core.test.ts`                           | Catalog/access boundaries, placement/assignment and atomic synchronization                                                                                                                                               |
| `tests/library-prices.test.ts` | Mocked catalog pricing, exact distributor identity and rejection of KiCad pricing requests. |
| `tests/datasheet-pages.test.ts`, `tests/browser-previews.test.ts`, `node scripts/check-nextpcb-library-ui.mjs` | Exact datasheet identities, bounded fetching, PDF rasterization and chooser scrolling, retry and focus with mocked catalog responses |
| `tests/nextpcb-library.test.ts`, `node scripts/check-nextpcb-library-ui.mjs`                                        | Mocked online catalog boundaries, native validation, retry/cancellation and chooser/IME behavior                                                                                                                         |
| `node scripts/check-nextpcb-models.mjs --count 10000`                                                               | Opt-in live NextPCB sweep of unique catalog identities, native symbols, footprints and each supported STEP reference. Records per-asset outcomes in `test-results/nextpcb-models/` and resumes from recorded components. |
| `node scripts/check-nextpcb-prices.mjs --cad test-results/nextpcb-models/components.jsonl`                         | Opt-in live HQ Online quote audit for identities with validated NextPCB symbols and footprints. Repeat `--cad` for additional reports. |
| `tests/jlcpcb-library.test.ts`, `node scripts/check-library-details-ui.mjs`                                         | Catalog transport, EasyEDA conversion, GUI/Agent queries, portable adoption and the attribution disclosure/links in an isolated browser                                                                                  |
| `tests/library-footprint-geometry.test.ts`, `tests/nextpcb-project-assets.test.ts`, `tests/library-package.test.ts` | Exact vendor geometry, native package sidecars, portable STEP adoption, offline reuse and shared undo                                                                                                                    |
| `node scripts/check-model-sync-ui.mjs`                                                                              | Isolated Workbench Assembly synchronization status/retry, Source/close/IME gates and retained scene/camera; mocked host, no Electron                                                                                        |
| `node scripts/check-layout-package-ui.mjs`                                                                          | Isolated Layout package preparation/placement, sidecars, undo and cancelled/stale/Source/close/IME rejection; mocked host, no Electron                                                                                   |
| `tests/step-parser-pool.test.ts`, `node scripts/check-step-parser-reuse.mjs`                                        | Worker bounds/recovery and exact 31-file mesh parity                                                                                                                                                                     |
| `node scripts/check-library-scroll-ui.mjs`, `node scripts/check-object-retention-ui.mjs`                            | Mocked isolated chooser/state retention                                                                                                                                                                                  |
| `node scripts/check-assignment-preview-ui.mjs`                                                                      | Isolated browser check of shared chooser layout, STEP previews with an unsaved grant, model-index confirmation and retry, retained placement scene, IME and native undo                                                                         |
| `node scripts/e2e-libraries.mjs`                                                                                    | Opt-in desktop interaction                                                                                                                                                                                               |

`KICAD_CLI` is test-only for `libraries:verify` and must report KiCad 10.x.
Documentation changes need static checks, without downloads/previews; desktop
checks follow [AGENTS.md](../AGENTS.md).

References: [official libraries](https://www.kicad.org/libraries/download/),
[library exception](https://www.kicad.org/libraries/license/),
[parser source](https://github.com/kovacsv/occt-import-js/tree/0.0.23).

Local plugin execution uses `quickjs-emscripten` 0.32.0 and its QuickJS WebAssembly runtime. Their MIT notices are included in `public/licenses/quickjs.txt` and About OpenPE. [Plugin execution boundaries](PLUGINS.md#plugin-packages-and-sdk)

## Headless model and datasheet lookup

Trusted Node hosts can enumerate the NextPCB CAD index with `categories`,
`searchPage` and `searchNextPcb`. These calls use the CAD category tree and
page numbers independently of the HQ storefront. `quoteNextPcb` checks
product identity and retrieves a fresh HQ storefront quote through the same
reader as the desktop. `quoteEvidence` returns the separate, raw
`searchSupplyChain` response with its endpoint and timestamp for evidence
recorders. It rejects repeated MPNs within a request. A supplier can echo
a requested manufacturer ID and MPN for a different SKU. Raw rows alone
do not verify storefront identity.

Headless catalog discovery can suggest a transient binding before physical verification. The [catalog registry](../resources/catalog-models-lock.json) lists the exact manufacturer, order codes, approved packages, physical terminal names, model port order, source and SHA-256. A reviewed controller symbol requires its certified orderable variant and package. Other registered devices require matching supplier terminals. The headless importer can represent a multi-unit JLCPCB symbol as one physical package when every drawing belongs to the same part and all numbered terminals are disjoint. It places the complete drawings on a common grid and retains pin identities. Ambiguous or shared terminals fail this conversion. Missing model terminals, unrecognized extra pads and incompatible names block the binding. A specifically registered diode with an incompatible pin map cannot use the generic Schottky approximation. A valid native symbol without a model remains placeable in OpenPE.

For JLCPCB identities without an exact registration, an embedding host can supply the output of [the typed attribute reader](../scripts/catalog-parameters.mjs). It uses a single catalog record with units and category, and rejects malformed or duplicate attributes. An order name, free-text description or search term cannot select a parameter model. [Rule matching](../lib/catalog-rules.ts) requires one unambiguous mapping from terminal names to physical pad numbers, a compatible explicit package count where recognized, and no unexplained pads. Only explicit NC labels may remain unused. Exact registrations have precedence even when the listed package or symbol is incompatible. A discovery hint promises neither an available symbol nor a valid binding. These nominal transfer functions carry separate [measurement limitations](SIMULATION.md#portable-models-and-bundled-solver).

Package variants can share model bytes with different mappings. For example, the SOIC and TSSOP [INA240](https://www.ti.com/lit/ds/symlink/ina240.pdf#page=3) use different terminal orders. Some supplier symbols mark pin 3 of the SOT-23 [LM4040-N](https://www.ti.com/lit/ds/symlink/lm4040-n.pdf#page=4) as NC. It is outside the model. TI specifies leaving it open or connecting it to the anode. Matching the symbol does not check this wiring condition. Only the specific reviewed spellings in the registry are accepted. The registry also distinguishes cathode-first and anode-first supplier symbols. [Model preparation](SIMULATION.md#portable-models-and-bundled-solver) handles the separate check on library bytes.

The TI MC33063A transient binding checks all eight physical terminals, including the inverting feedback comparator on pin 5. The onsemi TIP122 and TIP127 manufacturer models use collector, base and emitter in that model order. Catalog package pins and downloaded bytes are verified independently. Uppercase MH and MOHM in fixed-inductor descriptions denote millihenries and milliohms. [TI MC33063A](https://www.ti.com/product/MC33063A) · [onsemi TIP122 model](https://www.onsemi.com/pub/Collateral/TIP122.LIB) · [onsemi TIP127 model](https://www.onsemi.com/pub/Collateral/TIP127.LIB)

Catalog bindings also cover individual gate drivers, differential and isolated amplifiers, analog switches, logic gates, supervisors, eFuses and signal clamps. The [TPD1E10B06](https://www.ti.com/lit/ds/symlink/tpd1e10b06.pdf#page=3) uses a bidirectional clamp. Its two reviewed packages have independent identities and a common model digest. A matching order code alone cannot validate a symbol with different pin labels. The [BZX55 models](https://www.vishay.com/en/product/85604/tab/designtools-ppg/) use anode first even when a supplier symbol has cathode on pin 1.

The trusted headless adapter can request one text page from the PDF associated with an exact NextPCB identity. Catalog winding-resistance fields such as `79.2MOHM` in uppercase inductor descriptions use milliohms. Other SI quantities retain their own prefix interpretation. Ceramic descriptors include CAP CER and X7S.

Discovery and resolution share a guard for generic two-pin passive templates. Explicit multi-terminal or Kelvin descriptions and four-terminal families such as [Vishay WSL3637](https://www.vishay.com/docs/30099/wsl3637.pdf), Ohmite 13FPR and [LVK](https://www.ohmite.com/lvk-series/) are excluded. A shunt or resistor below 1 Ω requires a reviewed manufacturer, order-code pattern and package in [the headless component resolver](../scripts/headless-components.mjs). An unknown construction gets a separate unverified status. Package names alone cannot establish a terminal count.

The table records construction evidence for selected subsets. Only the exact patterns and package mappings in the resolver apply. Check the physical case code even if it differs from the numeric series suffix.

| Manufacturer and series | Construction or numbering reference |
| --- | --- |
| Vishay WSL, WSLP and WSR5 | Documents 30100, [30122](https://www.vishay.com/docs/30122/wslp.pdf) and [31059](https://www.vishay.com/docs/31059/wsrhighpower.pdf), dimension and solder-pad drawings |
| RALEC LR and RTT | IE-SP-060 pp. 1, 4 and IE-SP-007 pp. 1, 5–6. LR explicitly encodes two terminals immediately after the hyphen. |
| Ever Ohms CR and MA | S-10-12-01-04 p. 10 and S-10-12-05-11 p. 8 |
| Uniroyal thick film and MS | Thick Film Chip Resistors v3 and MS series drawings, p. 4 |
| Yageo RL, PE and PA | [RL](https://yageogroup.com/content/Resource%20Library/Datasheet/PYU-RL_GROUP_521_ROHS_L.pdf) and [PE](https://yageogroup.com/content/Resource%20Library/Datasheet/PYU-PE_521_ROHS_L.pdf) p. 4, PA_E pp. 3–4 |
| TA-I RLP25 and RLM | [RLP25](https://www.tai.com.tw/files/uploads/Prod_spec/RLP25.pdf) pp. 1–2 and [RLM](https://www.tai.com.tw/files/uploads/Prod_spec/RLM.pdf) pp. 1–9 |
| Walsin WWxxW, Stackpole CSNL and PSA FMF | WW25W–WW06W approval sheet p. 2, CSNL p. 3 and FMF pp. 3, 5 |

Other supported constructions include Bourns CRA2512-FZ, the two-terminal variants of [Ohmite 10 Series](https://www.ohmite.com/10-series/) and selected Milliohm parts. Two pads with separate PCB sensing traces still constitute two physical terminals. This check establishes only the covered terminal topology. It does not establish the applicability of an ordering table, determine power limits or characterize parasitics, PCB layout or pulse capacity.

The [catalog power reader](../scripts/catalog-power.mjs) treats fractional watts as one quantity. For instance, `3/4 W` and `750 mW` agree. Conflicting values and invalid fractions give no usable rating. This is a catalog interpretation. Board temperature, pad area, pulse duration and other derating conditions still require separate evidence.

For signal conditioning the registry distinguishes OPA320-Q1 from OPA320, and the SOT-23 and SC-70 variants of [SN74LVC1G11](https://www.ti.com/lit/ds/symlink/sn74lvc1g11.pdf#page=3). The [LM4040-N](https://www.ti.com/lit/ds/symlink/lm4040-n.pdf#page=4) references use separate files for A 2.5 V, C 2.5 V and C 5 V. Each has a model-specific notice about the third pad. The LM358 notice describes channel interactions outside its dual-channel adapter.

The ordinary working-voltage limit for reviewed resistor families applies both the manufacturer package limit and the power at the actual resistance. The catalog returns the source for supported KOA RN73H sizes and Stackpole RSMF power classes. [KOA RN73H](https://www.koaspeer.com/pdfs/RN73H.pdf) · [Stackpole RSF/RSMF](https://www.seielect.com/catalog/sei-rsf_rsmf.pdf)
