# Catalog search, filters and caching

[Documentation](../README.md) · [Components](README.md)

See [chooser controls](chooser.md) for keyboard and mouse interaction. The online adapters have separate [NextPCB](nextpcb.md) and [JLCPCB](jlcpcb.md) limits.

[Local browsing and search](#local-browsing-and-search) · [Search and pin filters](#search-and-pin-filters) · [Catalog requests and caching](#catalog-requests-and-caching) · [Search submission](#search-submission) · [Shared library capabilities](#shared-library-capabilities)

Authenticated routes accept bounded IDs/model indices, never renderer paths or
URLs:

| Route | Purpose |
| --- | --- |
| `/api/libraries/symbols` | Ranked/paged search or detail by ID |
| `/api/libraries/footprints` | Ranked/paged search or detail by ID |
| `/api/library-model` | STEP conversion by footprint ID/model index |

`server/library/service.mjs` owns workers. `server/library/catalog-worker.mjs`
indexes and resolves catalogs within the real resource root and file bounds.
`lib/library/catalog.ts` defines the shared resolution, placement and ranking
rules. Run `npm run build:format` to generate `server/generated/library-format.mjs`
from the [library service entry](../../lib/library/service.ts).

Symbol and Footprint drawing reuse the KiCad, NextPCB and JLCPCB catalog search,
categories and detail. The Project source previews current project objects
without a catalog request. Catalog selections load the editable geometry
supported by [component drawing transactions](publishing.md#component-drawing-transactions).
KiCad footprint imports also retain native `point` records with their local
position, size and layer. The footprint drawing shows them with the layer
artwork and carries them into the saved package alongside its STEP references.

## Local browsing and search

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
Online package searches [follow the returned cursor](#catalog-requests-and-caching) even across sparse pages.

The Model chooser searches for footprints with model references and verifies
the selected variant's preview before confirmation. It loads the mesh on selection.

## Search and pin filters

The [library search API](API.md) combines all enabled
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
| Price & stock | A single control requires both an exact USD offer and positive inventory. NextPCB uses HQ Online. JLCPCB uses its own assembly inventory and [assembly quote](catalog-data.md#component-pricing). KiCad omits this filter. |
| Pin match | Footprint searches compare the candidate's numbered pad count with the current symbol's pin count. Assignment and Layout use the target component. Draft footprint selection uses the symbol drawing when available. |

Pin match counts distinct nonempty identifiers across all symbol units and
excludes non-plated holes from footprint pad counts. Count equality alone
cannot establish electrical compatibility. Assignment validates the pad
identifiers against the target symbol. The button appears only in footprint
searches with a positive target count. Symbol and model choosers omit it.
Only the count is sent to the catalog service.

## Catalog requests and caching

KiCad browsing stays local and has no price or inventory checks. The worker
filters the full ranked search for native requirements and keeps the resolved
metadata for reuse. Cold searches report progress. The host checks up to 16
candidates per filtered request and retains the catalog cursor even when no
rows qualify. KiCad totals count native matches. Online footprints use their
own part IDs. Both online sources use storefront availability before CAD reads.
Filtered pages contain availability only. The chooser requests actual tiers
on selection and downloads a PDF only when opened.

As soon as the built desktop window loads, Electron schedules one background
connection hint per host on the next event-loop turn. Each store has three fixed
HTTPS hosts for metadata, drawings and assets. This can contact both stores
even if the chooser stays closed. No query, cookies or HTTP asset requests
are sent by the hints. Test mode and the development renderer skip startup
hints. Closing the window cancels pending startup work.

Validated storefront searches with drawing checks recheck the selected
store even on cached pages. They also prepare a connection to its dedicated
PDF host, `file.elecfans.com` or `jlc-prod-smt.oss-eu-central-1.aliyuncs.com`.
The fixed origins receive no document paths or signed links. Electron skips
hints while offline and within 30 seconds of a previous hint for the same
store group or PDF host. The check uses elapsed time without
probing socket health. Actual reads proceed independently with their
usual validation and retry rules.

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
Online batches can cross a provider page boundary. JLCPCB can stream eligible
rows from the first page while the next page loads. The combined cursor waits
for both pages. Follow the returned cursor even after an empty page.

The KiCad worker uses the resolved symbol's footprint assignment for checked rows and details.
It checks each distinct linked footprint once per page, shares the small native
facts with pin and pad filters and keeps the geometry in the worker until requested.
An unresolved link or temporary read failure leaves the status unknown.

NextPCB starts native checks as soon as the order numbers match.
Overlapping pages share four active checks and up to four waiting checks,
leaving room for previews, searches, categories and prices. Each page starts
optional checks for ten seconds from its first check. Checks already in
progress can finish until second 20. Cancelling the page releases its reads.
Footprint, model, datasheet, pin count and pad count filters use windows of four
candidates so required reads can start within the native concurrency limit.
Each required symbol check retains its own operation deadline. A failed
package transfer or temporary network failure during a required drawing
check keeps the current cursor available for retry.

For either online catalog a connection failure cancels the page's remaining
optional drawing checks. Independently selected previews can keep using a
shared transfer. Offline interfaces, unreachable routes, failed proxy
connections and unresolved hosts do not trigger immediate retries.

JLCPCB overlaps one row's STEP check with the next
row's serialized EasyEDA CAD read. It checks each row's references in order
through the first available STEP or confirms
that each supported link is absent or unusable. Browsing and storefront-only
filters keep JLCPCB rows and cursors during an EasyEDA CAD or STEP check pause,
timeout, interrupted connection or [local limit on automatic checks](jlcpcb.md).
Unverified drawings stay unknown.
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
pending checks from [completed unknown results](README.md#choose-or-edit-a-component)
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

## Search submission

The shared read-only catalog transport retries a transient connection
failure or HTTP 408, 500, 502, 503 or 504 once after 200–400 ms within the
original deadline. For HQ Online and JLCPCB storefront reads, NextPCB index
lookups, explicit or required product reads and full catalog STEP and PDF
downloads, the first attempt has ten seconds to return headers. A NextPCB
product read started by an optional drawing check keeps its full deadline,
including when a preview joins it. Only full downloads also check
for an idle body. Six seconds without new STEP bytes or twelve seconds
without new PDF bytes cancels that attempt. Either stall consumes the same
single retry. Discard partial bytes and restart the file and its progress
from zero. The retry stays within the original operation deadline. Drawing
reads and STEP header probes have no separate stall timer.
EasyEDA CAD waits at least one second between attempts.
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
footprint assignment uses Core. [Design](../../DESIGN.md) owns presentation.

## Shared library capabilities

| Capability | Contract |
| --- | --- |
| `library.search` | Bounded symbol/footprint catalog search |
| `library.categories` | Read bundled namespaces or the HQ Online and JLCPCB category trees |
| `library.detail` | Validated KiCad, NextPCB or JLCPCB symbol/footprint |
| `schematic.place` | Load/validate a symbol unit and place on an explicit sheet |
| `part.footprint` | Verify/assign a catalog footprint or clear an explicit component's assignment |

Human/Agent placement shares reference allocation, 1.27 mm snapping, multi-unit
and participation rules. Assignment uses Core's property validation. Async
commands recheck cancellation/revision before commit and reject pending Source.
[Core](../CORE.md) defines common review/close gates. Chooser gestures are
presentation, not additional typed capabilities; runtime discovery is
authoritative.
