# Availability, pricing and datasheet previews

[Documentation](../README.md) · [Components](README.md)

Online listings and their PDFs belong to the selected catalog. [Reviewed example datasheets](datasheets.md) use a separate reference catalog.

[Datasheets, availability and pricing](#datasheets-availability-and-pricing) · [Component pricing](#component-pricing) · [Component datasheet preview](#component-datasheet-preview)

## Datasheets, availability and pricing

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

## Component pricing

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
  An older search that finishes after a refresh uses the newer observation
  for the same code, name and manufacturer before applying the supply filters.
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
  Price and stock filters on an older page can include a restocked item
  when the verified SKU and HQ part number match the refresh.

Results contain up to four distinct SKUs with valid USD unit prices by order
quantity, the manufacturer's label and stock where available. No matching
priced offer yields an empty result. Provider failures and malformed responses
remain retryable. Provider requests use fixed HTTPS endpoints with bounded
responses. The availability index never supplies unit prices.

## Component datasheet preview

Opening **Datasheet** in the Symbol chooser loads page one. KiCad uses the
resolved bundled symbol's native `Datasheet` property on approved manufacturer
literature paths. NextPCB uses **HQ Online** and JLCPCB uses **JLCPCB**.
Catalog browsing, selection and CAD previews do not download PDFs.

HQ Online uses the NextPCB component detail record. The host can reuse the
validated PDF link once while that exact record remains cached. A retry or
an expired record requires a new lookup. JLCPCB can share a pending exact
lookup with a price request. The latest verified selection's quote can
supply one signed locator to the same component if its catalog record
advertises a datasheet. The host checks the component code, the unique OSS
date and lifetime, and requires at least one minute of validity remaining.
The locator expires locally within 30 seconds. A new search or quote replaces
it. Otherwise the host requests a fresh locator. Signed queries stay in the
host. For their own catalog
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

Each PDF is limited to 32 MiB. Concurrent requests for the same catalog kind,
ID and source share pending lookups and transfers. Each caller can leave
independently. The last cancellation stops the read. A cancellable worker
loads PDF.js during the download and rasterizes only the
requested page, up to 2,400 pixels on the longest side and 8 MiB per PNG.
The service allows two concurrent previews with a 45-second deadline and
briefly retains up to two successfully parsed PDFs in memory for paging.
Each preview keeps its slot and remains cancellable during PDF.js cleanup.
The host returns the result only after the worker exits successfully.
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

The reader's [Find bar](README.md#choose-or-edit-a-component) submits searches of
embedded PDF text. The worker scans it in batches of
up to 24 pages and returns bounded snippets and highlight boxes. The viewer
retains up to 512 matches and reports when results exceed its limits.
Switching between the inline preview and expanded window retains the reading
position, zoom, rotation and search results while the component remains selected.

Download saves the original catalog PDF. Print prepares a selected page range
as raster pages and opens the browser's print dialog. If the range exceeds
32 million pixels or 64 MiB of encoded images, select a smaller range.
The preview stays outside design data and Agent context. [Reviewed example
datasheets](datasheets.md) have a separate binding and verification contract.
