# JLCPCB online catalog

[Documentation](../README.md) · [Components](README.md)

See [search and caching](search.md) for shared filters and [listing details](catalog-data.md) for prices and PDF previews.

[JLCPCB service limits](#jlcpcb-service-limits) · [EasyEDA symbol and footprint conversion](#easyeda-symbol-and-footprint-conversion) · [Model delivery and package adoption](#model-delivery-and-package-adoption)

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

## JLCPCB service limits

`server/library/jlcpcb.mjs` reads the public JLCPCB assembly catalog at
`jlcpcb.com/api/overseas-pcb-order/v1/shoppingCart/smtGood/selectSmtComponentList/v2`.
The same endpoint supplies the two-level category tree. Category IDs are the
provider's canonical decimal `componentSortKeyId` values. The host validates
each selected ID against the current tree and sends its source name and parent
name when needed. Repeated identical leaf entries appear once.
Status-checked symbol pages and selected details use the EasyEDA international component endpoint
`easyeda.com/api/products/<code>/components`. The service serializes uncached
CAD reads and spaces their starts at least one second apart. When a preview
and background checks are waiting, the preview gets the next available slot.
Symbol previews, footprint previews and status checks for the same component
share the pending drawing transfer and conversion. Each caller can cancel
independently. The last cancellation stops the read. Cooldowns still apply.
Symbol details respect a checked absence of STEP files even if the native CAD
lists a model. Up to eight JLCPCB operations can run at once.
Before starting an optional drawing check, the host counts actual CAD
requests in the preceding minute, including retries and selected previews.
After four starts it skips new optional reads and can still use verified or
pending drawings. Queued checks recheck the limit after waiting for other
selections or request spacing. An active transfer keeps its retry policy.
Unchecked rows remain selectable. This local limit leaves previews and
required drawing filters subject to the usual spacing and provider cooldowns.

Five-minute caches retain 16 catalog pages, 16 converted details, 1,024
component footprint records, 1,024 recent supply updates and 1,024 STEP
availability results. The four most recently viewed component details
survive eviction by background scans until their original expiry.
The availability check requests the first 100 bytes
of each STEP file. Partial responses must cover that prefix exactly and
report a total within the 32 MiB model limit. If a server ignores the range but supplies
a bounded known length without content encoding, the check cancels the
body after the first 100 bytes. Other full responses are read within the
same limit. Concurrent checks share a read by model reference. For up to
300 ms after a symbol is selected, its optional STEP check yields to an
immediate Model request. Required filters and selected previews proceed
without that wait. During a full download, new optional header checks wait
within their existing deadline. A successful download also verifies the
header for that reference. STEP downloads and checks honour valid HTTP 403
and 429 retry delays. HTTP 429 without a delay pauses STEP reads for 60
seconds. For a 403 without a delay, the last 32 denied references skip
automatic probes for 60 seconds. Users can still retry these files directly.
These limits are independent of CAD access.
Preview and adoption still require the complete file. HTTP 404 and invalid STEP headers
confirm unavailability for that reference. A direct ID without a cached
catalog entry requires an exact catalog lookup first. Catalog and CAD responses
are capped at 2 MB. A background check can wait up to 20 seconds for the
previous background drawing to finish. Its CAD operation then has 20 seconds
and STEP checks for the row share another 20 seconds. The batch continues
across rows and cancels on disconnect. Desktop requests to
JLCPCB and EasyEDA use Electron's system-network transport. Errors identify the
catalog, EasyEDA CAD or EasyEDA STEP request that failed. For CAD HTTP 403 or
429, the service stops immediately and honours a valid upstream `Retry-After`.
Without a positive delay, the first refusal pauses uncached CAD reads for
60 seconds. Further refusals double the delay up to five minutes. The error
reports the remaining wait. Requests during a pause leave its deadline
unchanged. Once it expires, only a selected or required drawing may test
recovery. A verified CAD response resets the backoff and permits optional
checks again. For one minute after a denial's wait period,
background reads wait at least two seconds from the previous CAD start.
Selected previews retain the usual one-second spacing. A failed append keeps previously accepted
results and the selected preview. An in-flight preview retry keeps that
selection. Only validated metadata and converted geometry
reach the renderer or Agent.

## EasyEDA symbol and footprint conversion

`server/library/jlcpcb-cad.mjs` converts a bounded subset of EasyEDA Standard 5/6 library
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
limits](../layout/objects.md#pads-and-net-ties). The original origin and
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

## Model delivery and package adoption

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
