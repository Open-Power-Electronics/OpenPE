# Component library API

[Documentation](../README.md) · [Components](README.md) · [API reference](../API.md)

Look up a catalog identity before assigning a component, footprint or model. The [drawing API](drawing-api.md) covers changes to embedded graphics.

[Library search filters](#library-search-filters) · [Library search results](#library-search-results) · [Catalog identities and pagination](#catalog-identities-and-pagination) · [Component placement and assignment](#component-placement-and-assignment) · [Component model selection](#component-model-selection) · [Library prices and datasheets](#library-prices-and-datasheets)

The host owns the library [queries and commands](../../lib/library-capabilities.ts). Queries have mutation `false`. Placement and assignment are object-level commands with mutation `document` and optional review.

| ID | Kind | Input | Result and behaviour |
| --- | --- | --- | --- |
| `library.categories` | query | `{kind:'symbols'/'footprints', source:'KiCad'/'NextPCB'/'JLCPCB'}` | `{categories:[{id,name,children:Category[]}]}`; KiCad namespaces or the HQ Online and JLCPCB storefront trees. |
| `library.search` | query | [Search input](#library-search-filters) | `{entries,total,libraries}` with `nextOffset` (number or null) for online, asset-status and filtered scans. See [search results](#library-search-results). |
| `library.detail` | query | `{kind:'symbols'/'footprints', id:string}` | Validated KiCad, NextPCB or JLCPCB detail. Symbols include `symbol`, `units` and optional package `warning` and `footprintPreview`. Bundled KiCad symbols return the resolved `footprint` assignment and `hasDatasheet` for supported manufacturer PDF references. JLCPCB detail preserves a checked `2d` result when STEP references are unavailable. ID length 1–500. |
| `schematic.place` | command | `{schematicId, libraryId, x, y, unit?:integer, rotation?:number, section?:'hardware'/'simulation'}` | `{id,reference,revision}`; unit defaults to 1, rotation to 0, requested section to `hardware` (Real). Unit 1–100, coordinates ±100,000 mm, rotation ±360°. A missing Footprint still places the component in Virtual. |
| `part.footprint` | command | `{schematicId, partId, libraryId:string}` | `RevisionResult`; empty `libraryId` clears assignment and the linked package while retaining copper. |

## Library search filters

Only `kind` is required. The [host registration](../../lib/library-capabilities.ts) defines the schema for `library.search`.

| Input | Type and bounds | Meaning |
| --- | --- | --- |
| `kind` | `'symbols'` or `'footprints'` | Catalog to search. |
| `query`, `library`, `category` | Strings up to 200, 200 and 10 characters respectively | Each defaults to an empty string. Follow the [provider rules](#catalog-identities-and-pagination). |
| `offset` | Integer from 0 to 999,999 | Start at 0. Continue with the returned cursor. |
| `includeAssetStatus` | Boolean | Request availability checks. Omitted for a plain search. |
| `sortBy`, `sortDirection` | `'footprint'`, `'model'`, `'datasheet'` or `'inStock'` and optional `'descending'` or `'ascending'` | Sort symbols on each page. |
| `terminalCount` | Nonnegative safe integer | Count distinct pins or numbered pads. |
| `matchFootprintPads`, `requireFootprint` | Booleans, symbols only | Match the linked pad count or require a verified package. |
| `requireModel`, `requireDatasheet` | Booleans | Both kinds accept the model filter. Symbols and online footprints accept the supported PDF filter. |
| `requirePrice`, `requireStock` | Booleans, online catalogs only | Require a matched USD offer or positive inventory. The chooser's warehouse button requests both. |

All enabled conditions must hold. [Catalog service and chooser](search.md) defines the evidence and page limits. Symbol requirements enable checked results. Streamed rows already satisfy all requested conditions. Searches with pin or pad counts return matches on completion.

For symbol searches, `sortBy` enables asset checks and orders the returned page
by the requested field. `inStock` orders inventory alone. The chooser's
warehouse column combines price and inventory. `descending` (default) puts available
entries first. `ascending` puts unavailable entries first. Unknown entries
stay last in both directions. Equal statuses retain the original page order.
The capability rejects a direction without a column, sorting footprints, and
sorting with `includeAssetStatus:false`. Sorting runs after the authenticated
HTTP response and preserves `total` and `nextOffset`. Repeat the sort parameters
on each page. Omitting both preserves the catalog order for that request.

## Library search results

Search entries include `id`, `name`, `library`, `description`, `keywords` and optional footprint information. Pass the original search result ID and kind to `library.detail`. Pass the original symbol ID as `libraryId` to `schematic.place`. An unknown bundled entry reports the requested kind and ID. Placement checks the target schematic before loading the symbol and reports the supported units if the requested unit is unavailable.

Checked symbols include `footprintPreview` when confirmed. Checked entries return `hasDatasheet` and `inStock` as booleans or null for unknown status. NextPCB and JLCPCB include `hasPrice` for verified HQ Online or JLCPCB assembly USD tiers respectively. KiCad has no pricing. When available, `supplyCheckedAt` records Unix time in milliseconds.

Online catalog entries may also include `manufacturer` and `package` strings of at most 200 characters from the provider's corresponding fields. Footprint detail includes a `footprint` S-expression, `pads:string[]` and `models:[{path,offset,scale,rotate}]`. Online symbol detail can report `footprintPreview` as `unavailable`, `2d` or `2d-and-3d`. These values describe verified package conversion and the presence of a supported model reference. Model geometry is verified on demand.

Temporary package-read failures can return a warning without a confirmed preview state. The authenticated routes accept catalog identities and cancel online requests on disconnect.

## Catalog identities and pagination

Library search and detail HTTP responses use `Cache-Control: no-store`. Recognized package codes such as `query: '0603'` and `query: 'SOT-23'` search package metadata directly. Prefix a query with `package:` to search for a different package label.

Online totals count raw provider rows before filtering. NextPCB offsets count HQ Online storefront rows, including products without a unique CAD match. Pass `nextOffset` as the next request’s `offset`, even after an empty batch. A null cursor ends the scan. KiCad totals and offsets count matches after native filters and before any supplier checks. KiCad symbol queries use the same common-family ranking as the chooser. [Libraries](search.md)

### KiCad library identities

KiCad filters use a namespace ID in `library`. KiCad footprint searches cover official and pinned example entries and accept native footprint IDs and pinned STEP filenames. Bundled searches reject nonempty `category`. Results retain original IDs for detail, placement and model indices. [Libraries](search.md)

### NextPCB search and detail

NextPCB uses `library:'NextPCB'` with optional `query` and `category` filters. Category IDs are canonical positive decimal strings from HQ Online. Empty filters use the storefront suggestion category. A keyword without a category searches across the storefront. The host can also submit a part number to the NextPCB metadata index during this search.

The host reads up to 50 raw products per page and returns matched NextPCB CAD identities. A slow CAD lookup can end a batch early. Resume at the returned raw storefront offset.

Searches with a pin count or linked pad count check up to four candidates per batch. If a temporary transfer failure prevents verification of a required footprint or model, retry the same offset.

The footprint chooser requires an allowlisted native footprint URL, and symbol candidates can lack that URL. Detail validates standalone footprints independently of symbols. Detail IDs use `NextPCB:<manufacturer_id>_<percent-encoded MPN>`. [NextPCB online catalog](nextpcb.md)

### JLCPCB search and detail

JLCPCB uses `library:'JLCPCB'` with optional `query` and `category` filters. Category IDs are canonical positive decimal IDs from its tree. Empty filters browse the entire catalog. The host returns up to 100 catalog rows per page. Keyword pages rank an exact component code and then exact order numbers first. A component-code search requiring CAD checks returns the first candidate separately.

Candidates with a missing package label remain eligible for CAD checks unless the query explicitly filters packages. Ordinary queries omit parts already known to lack a convertible footprint. With `includeAssetStatus`, the host confirms `footprintPreview` from the converted footprint and any readable linked STEP file.

During an EasyEDA CAD or STEP pause, connection interruption, timeout, individual STEP denial or exhausted transient HTTP retry, browsing and storefront-only filters can return rows with unknown drawing status and an advancing cursor. Drawing-dependent filters report a retryable error with the part ID. The [local limit on optional CAD checks](jlcpcb.md) also leaves unchecked rows unknown and does not apply to drawing-dependent filters.

Detail verifies the exact EasyEDA CAD identity and validates footprint geometry independently of symbol artwork. Detail IDs use `JLCPCB:C<digits>`. Supported CAD detail includes `attribution:{source:string,homepages:string[],notice:string}`. [JLCPCB online catalog](jlcpcb.md)

## Component placement and assignment

`schematic.place` prepares and adopts supported online packages with the symbol in one edit, using the existing project library when available. [Libraries](nextpcb.md) owns asset preparation and persistence.

A symbol's package `warning` preserves its independently validated schematic geometry and linked Footprint field. Placement and assignment reject pending Source and stale asynchronous results. Core requires valid resolved symbol IDs, units and footprints before committing.

`layout.place` is a host object command taking
`{boardId,partId,libraryId,position:Point,rotation?:number,side?:'front'/'back'}`
and returning `{id,revision}`. It resolves the validated catalog footprint and
shares the Layout chooser's `createPCBFootprint` preparation and assignment
transaction for an unplaced primary-sheet component. NextPCB and JLCPCB adoption
first prepare portable package resources through the same bounded host path as GUI placement.
Rotation defaults to zero;
optional back-side placement flips that prepared footprint. Coordinates are
millimetres within ±100,000; rotation is within ±360°. Existing placements,
unsupported library geometry, pending Source, stale asynchronous results and
closing projects reject without committing.

## Component model selection

Component resource selection is also host-backed and shares the GUI preparation helpers in `lib/library/model-selection.ts`:

| ID | Input | Result and shared behaviour |
| --- | --- | --- |
| `layout.model.import` | `{boardId,footprintId,index?}` | Native STEP picker; prepares a verified resource and appends/replaces one footprint model through `layout.footprint.properties`. Picker cancellation returns `{status:'cancelled'}`. |
| `layout.model.library` | `{boardId,footprintId,index?,libraryId,modelIndex}` | Same append/replace transaction using a fixed library identity and model index. |
| `layout.model.draw` | `{boardId,footprintId,index?,name?,bodies:ComponentStepBody[]}` | Generate a [component STEP](../assembly/API.md#component-step-models) on desktop and append or replace one link in the same transaction. |
| `part.spiceModel.choose` | `{schematicId,partId}` | Native library picker and the GUI library-selection transaction; returns declaration metadata and an opaque observation, or cancellation. |
| `part.spiceModel.inspect` | `{schematicId,partId}` | Query the accepted project-relative library through its grant, returning declaration metadata and compatible mappings without model contents. |
| `part.spiceModel.bind` | `{schematicId,partId,source:'basic',passiveModel?:'R'/'C'/'L'/null}`, `{schematicId,partId,source:'external'}` or `{schematicId,partId,source:'external',observationId,name,mapping?}` | Select an intrinsic model, clear a no-file passive override with null, select the retained external model, or bind an observed declaration. Ambiguous terminal roles require an explicit valid mapping. |
| `part.sourceType` | `{schematicId,partId,type:'DC'/'PULSE'/'SIN'}` | Shared intrinsic-source conversion preserving levels/timing and linked native fields. |

These commands declare host ownership, object level and document mutation. Inspection is a read-only host query. Successful STEP selection returns `{status:'applied',revision,boardId,footprintId,index,models}`.

SPICE observations contain `{status:'available',observationId,revision,path,models,issues,bindings}` with declaration names/kinds/device/pins only. The cache holds at most eight observations and invalidates on Core changes. Binding rechecks the exact component, revision, library and grant.

Native selection, inspection and asynchronous model preparation recheck Source, close, active-origin and cancellation gates. SPICE resource controls require the enabled SPICE plugin. Retained inactive fields survive intrinsic/external switching. No resource capability accepts file contents, executable paths or arbitrary library paths.

## Library prices and datasheets

`library.price` takes `{id,kind,source}` for an online catalog ID and returns
a [bounded USD quote](catalog-data.md#component-pricing). NextPCB accepts
`huaqiu`. JLCPCB accepts `jlcpcb` for assembly prices or `lcsc` for an explicit
LCSC distributor quote. KiCad pricing requests are rejected before lookup.

`library.datasheet.page` takes `{id,kind,source,page}` with
`source:'kicad'/'huaqiu'/'jlcpcb'` and a one-based page up to 10,000.
`kicad` reads manufacturer literature for bundled KiCad symbols only. It returns
`{page,pageCount,image:{mimeType:'image/png',data,width,height}}` or `null`
when the catalog has no supported PDF. Both are cancellable host queries using
the chooser readers. They accept a catalog identity of 1–500 characters and
`kind:'symbols'/'footprints'`. The Agent transport attaches the PDF raster as
image content and keeps base64 out of the text result. Catalog pages are external
reference material. [Component datasheets](catalog-data.md#component-datasheet-preview)
owns source and worker bounds.
The [HTTP preview stream](../api/http.md#library-preview-progress) carries
optional file progress to the chooser. Agent queries return the final result.
