# Library chooser

[Documentation](../README.md) · [Components](README.md) · [Design](../../DESIGN.md)

Start with [component libraries](README.md) for the available catalogs, then use [Properties](properties.md) to edit a selection.

[Chooser navigation](#chooser-navigation) · [Online symbols and datasheets](#online-symbols-and-datasheets)

## Chooser navigation

### Panes and filters

Choosers use the [shared centered dialog dimensions](../design/controls.md#dialogs-and-native-actions): search/results left on a secondary surface, actual symbol/footprint/3D preview right. Keep both independently scrollable and stack them when the dialog content width falls below 620 px. Symbol choosers use a 44:56 results-to-detail split. Footprint and Model use a 40:60 split. In the stacked view, the results list has a bounded scroll area and the main dialog body scrolls through the preview and details.

Library source and category controls appear above the search row, with 12 px of space below the header. In the symbol chooser, join the input and Search button in one outline spanning the first two category-row columns. Align the resource icons and Pin filters trigger with the last column. A short divider separates the icons from Pin filters. Line up the Pin filters chevron with the [category chevron](../design/foundation.md#dropdowns-and-menu-sizing) above it. In compact mode, an active filter count takes the chevron's place.

Show the number of applied pin conditions on the trigger and their values on hover. Open a compact panel below the trigger, keeping it inside the viewport. The [catalog filters](search.md) apply to the whole search.

When the panes stack, put the filter group on its own row. Align the field, Search and filter group at the same height and center the 16 px icons.

The warehouse button requires price and stock together. Only footprint searches with a target symbol show Pin match. Keep the same icons when pressed and use a contrasting neutral fill. Give each button an accessible name and tooltip.

Omit the warehouse filter for KiCad. The model requirement stays pressed and locked when choosing a model. Toggle a pressed filter again to remove that condition.

Below 460 px, Footprint and Model move the filter group below Search. Project drawings omit the group. Result counts remain available to assistive technology without a visible counter.

The detail area groups actual fields under Basic information, Symbol details, Package, 3D models and Description. It omits unavailable sections and never fabricates data.

### Library sources and categories

List KiCad, HQ Online · NextPCB and JLCPCB · EasyEDA in the shared Library source field, followed by Category level 1 and Category level 2. Show the store as Source and the drawing provider as Library in online details. The three fields share one row. Below 600 px, Library source fills the first row and the category fields share the second.

KiCad namespaces occupy the first category level. The second field is disabled when there are no real descendants. Online sources use their actual provider tree.

Changing the root clears the descendant selection. All subcategories selects the root. The descendant field includes deeper categories with breadcrumb labels and their actual IDs. [Libraries](nextpcb.md) owns the hierarchy and selected-ID contract.

JLCPCB starts browsing eligible parts across its catalog with All categories and an empty query. The JLCPCB attribution card follows the component details and uses the same border, corners and padding as the Package and Description cards. It shows JLCEDA/EasyEDA Official Library and both official website links.

A trailing chevron opens the English terms in a keyboard-scrollable reader. The chevron starts collapsed and has an accessible name. Enter activates a focused link or disclosure outside IME composition.

### Search submission and loading

Switching sources retains each source's query, category and completed results/selection/preview for the mounted chooser. Following [LibrarySearch's search and selection flow](https://github.com/a1659746547/LibrarySearch), all sources retain accepted rows, selection, preview, count and appended pages while the keyword is edited or cleared. Search, non-composing input Enter or a resource filter change submits the keyword.

All categories remains selected initially. HQ Online blank All browsing loads storefront suggestions from category 1737. Keyword searches under All omit the category filter. Explicit choices survive component selection, query resubmission, clearing and source restoration.

Submitted requests start immediately. Initial loading uses the Signal E; loaded rows remain during paging, and awaiting text shows no loader. New searches clear the previous count.

With no rows, the browser spans both panes and centres one empty state without column headers. A finished search shows a single heading naming the type of item with no matches. Keep the loader visible through empty pages until matches arrive or the catalog ends.

An initial-page failure shows Unavailable. An append failure retains the accepted rows, count and preview for retry. Search, category and detail request failures appear at the left of the footer. The Categories label identifies a separate category failure even when a new search succeeds.

Confirmed unsupported footprints show the reason in the preview. The Symbol chooser also exposes reasons in its disabled preview tabs’ tooltips. Refresh immediately to the left of Place restarts the submitted search from the first page with the applied filters and preserves any unsubmitted text. If a search page, selected preview or category request fails, the same button retries that request. Other chooser actions keep Retry beside the footer error. A preview or category retry can start while the list is still loading.

### Result columns and sorting

Symbol results use single-line Name, Package, Footprint, Model and Datasheet columns and a 34 px minimum row height. Only NextPCB and JLCPCB add Price & stock. Sorting by Price & stock pauses while browsing KiCad.

Click a column heading or activate it with Enter or Space to sort the loaded rows, reverse the order, then return to catalog order. Name and Package sort naturally. Pin the opaque header to the top edge of the scroll area and keep keyboard selections fully below it.

Keep the active heading highlight inside its column and reserve the sort indicator space so titles do not shift. Center the read-only indicators in fixed 24 px columns. At the default split, KiCad shares the omitted Price & stock column and its gap equally between Name and Package.

Drag the divider between Name and Package or use Left and Right Arrow on it to redistribute the two text columns. Home or double-click restores the default. Escape cancels a drag. Retain the chosen split across searches and source changes within the open chooser, limited by the available width. Resizing keeps the sort, selected result and preview.

### Drawing availability, price and stock

Use icon headings for the visible statuses at every width, with full hover and accessible names. A checked box indicates available and an empty box indicates unavailable. Show a muted three-dot wave for pending checks in the current batch, with static dots under reduced motion. Reserve the dash for unknown results with no check pending.

Include the same status in hover and accessible text. Asset columns sort available first, then unavailable; unknown values stay last in either direction. A footprint link or model reference does not guarantee that its geometry can be displayed. Load checkbox states with each accepted symbol page using the bounded [catalog asset checks](search.md); never infer availability from a package name.

HQ Online and JLCPCB publish only rows that meet all active filters. Keep those rows visible if a later check fails and mark unfinished checks unknown until retry. Price and stock come from the storefront before the drawing checks begin. Keep confirmed cells visible as other checks finish.

The Checking details count tracks rows with no pending indicators. Appending a batch leaves completed rows unchanged. Preserve selection as statuses and ranking update, and allow Place only after the selected detail is valid. During an EasyEDA access pause, JLCPCB keeps verified storefront results scrollable and shows a dash for unchecked drawings.

Required drawing filters keep their current position for retry. Datasheet indicates a supported manufacturer or supplier PDF reference. The warehouse check requires both a verified USD price and positive stock. Its hover text distinguishes the two observations, names the source and includes the check time when known.

The selected preview uses the checked Footprint and Model states. Drawing details never replace those columns. Pending checks continue independently of selection.

### Paging and selection

Paging adds results to the active sort; sorting preserves selection, preview, search and paging state. Composition and repeated key activation cannot sort. Library namespace and manufacturer stay in the selected details.

All retain complete hover text. Manufacturer/package also appear in selected details when supplied. Checked NextPCB pages keep exact matches first and prioritize verified priced results within each group. Other online results retain provider order.

When results arrive without a selection, the first row is selected automatically. Load the selected row's details and initial CAD preview without a separate action; cancel obsolete detail requests.

### Symbol and footprint previews

Symbol previews across all sources share one preview area. While the selected component detail loads, show the preview loader.

The symbol heading keeps the name and library ID together, wrapping when space is tight. Multi-unit symbols have a borderless selector at the right of the heading. The muted caption and matching chevron keep a 30 px hit area and show the shared hover and focus fill. Switching units updates the symbol and placement choice. The Datasheet tab hides the selector and retains the chosen unit.

Present **Symbol**, **Footprint**, **Model** and **Datasheet** together when the detail request finishes. When catalog drawings fail, the Datasheet tab still follows its own availability. A linked footprint is read on demand by its catalog ID.

Grey out confirmed unavailable previews and keep the usable Symbol or Footprint selected. Unsupported linked packages retain the symbol assignment and valid placement. Opening Model starts the mesh request and loads the [3D viewer](../../components/assembly/model-preview-scene.ts) in parallel. Changing selections cancels the previous request and prevents late results from creating a canvas.

Standalone Footprint results show name and library on separate lines. The detail shows the full ID and 2D footprint preview.

### Model assignment

Model assignment uses the shared chooser frame, searches catalog entries with model references and shows the interactive 3D preview. The model selector appears when the entry offers multiple variants. Datasheet and Price are component details in the Symbol chooser.

Standalone previews open directly on the selected geometry. Submitting an exact model filename selects its matching variant. Confirmation becomes available once the selected model index has a verified preview.

A failed assignment keeps the current selection and preview available for retry. A confirmed unavailable model cannot be assigned and is disabled in the model selector. Keep the model selector usable when another variant can be previewed.

### Preview cameras

Symbol and footprint previews support drag to pan, pointer-centred wheel zoom, two-finger pan and pinch, and a top-right Fit action. A focused 2D preview accepts arrow keys to pan, Plus/Minus to zoom and 0 to fit; composition cannot operate these keys. Wheel events over the drawing zoom only that preview; the rest of the detail pane remains scrollable.

Each visited Symbol, Footprint and Model tab retains its own camera while hidden, including pan, zoom and 3D orientation. Hidden models stop rendering; revisiting the same tab does not reload the mesh. The three previews use the same top-right Fit button and 16 px icon; Fit resets only the current preview.

A different drawing, unit or model starts fitted. Cameras are presentation-only; inspector thumbnails remain static. Component 3D previews show the model geometry with orbit, zoom and retry after temporary loading errors.

### Search and confirmation

Selected rows use neutral fills; preview tabs use inset rounded controls. The search placeholder includes packages. Every library accepts recognized package codes such as `0603` directly. Bundled search ranks exact/prefix/name/keyword/description matches with stable ties; category menus cap 280 px.

Prefetch the next page automatically as the list approaches its end. When the catalog has fixed the page order, allow scrolling past pending optional checks. Keep the current selection and scroll position while appending. Late checks update existing cells only, and cancelled checks leave a dash.

Footprint rows remain at least 34 px. Close or Escape dismisses the chooser. The rightmost action is Place for symbol or footprint placement, Assign for footprint assignment, and Update for component models. Loading and composition block repeat retry actions.

The symbol chooser uses the shared loader for initial catalog loading and
component previews. The [middle waveform](../design/foundation.md#brand-signal-e)
tracks checked rows or measured STEP and PDF downloads. Show the verified
batch count as `completed / total` below the status when the catalog supplies
a total. During an append, the compact mark,
status and count share one row at the end of the results list.

Search/list arrows highlight. Input Enter submits search; result Enter or double-click confirms only loaded current valid detail. Composition/repeats/pending/stale entries cannot search or confirm. Place prepares the selected symbol’s linked online assets before arming placement. A left click commits the preview and the prepared native assets as one edit. Assign rechecks current unplaced target and rejects unavailable targets without stale previews. Keep unit/2D/3D tabs; licenses belong to About.

The PDF navigation sidebar defaults to 108 px inline and 128 px expanded.
Drag its right divider or use Left and Right Arrow on the divider to resize
it, up to half of the reader width. Home or double-click restores the default.
Escape cancels an active drag. Keep the chosen width when reopening the sidebar
or changing reader modes. Opening and closing ease over 180 ms and retain the
reading position and the sidebar's selected view. Reduced motion makes the
change immediate. Thumbnails show actual page previews, highlight the current
page and jump to their page on selection. The other sidebar view shows the
internal outline. Use the shared compact Dialog for the print range.
[Libraries](catalog-data.md#component-datasheet-preview) owns the reader
operations and limits.

## Online symbols and datasheets

Selected NextPCB and JLCPCB symbols show **Price** last in the detail
pane, after any CAD attribution. Keep the card out of the loading view
while the preview opens or retries. Price checks run in parallel. Show
the card with the loaded details or the catalog information if the
drawing fails. Omit pricing for KiCad. Show USD per
unit beside the heading and identify **HQ Online** or **JLCPCB assembly**
opposite it. Keep the compact refresh button focusable during loading,
block duplicate requests and add **Retry** after errors. Show each tier
once. [Libraries](catalog-data.md#component-pricing) defines the sources.
Show the Signal E scan beside the pending message in the Price status row.
Each offer shows the manufacturer when supplied
and a compact table of quantity thresholds and right-aligned unit prices.
Use tabular numbers and a muted header. Stock sits below its price tiers on
the right. Show check time on the left below the last offer or empty result.

The **Datasheet** tab opens the document alongside the other symbol preview tabs.
Disable it for a missing or unsupported reference and explain why on hover. The
reader uses the shared neutral surfaces and controls, with a white page on a
scrollable canvas. Both views read from the
[selected component's catalog source](catalog-data.md#component-datasheet-preview).
The toolbar centers the editable page number and total. Enter goes to the
entered page when it is within the document. Escape discards a pending edit.
Sidebar and Find controls sit on the left, and document actions sit on the
right. Fit width is the default.
Download status appears on a compact row in the reader, and print preparation
shows its page count and scan in the print dialog.
Ctrl/Command plus wheel zooms around the pointer. With the page focused,
Page Up/Down and Home/End navigate, plus/minus change zoom, and 0 fits the width.

Ctrl+F, Command+F and the reader toolbar's Find button open the compact
[Find bar](../design/panels.md#panel-find) over the upper-right of the reader. The sidebar
continues to show thumbnails or the document outline. Enter submits the
query and reveals the first match. The bar shows the current match and total,
with previous and next controls. Enter and F3 advance through submitted
matches, and Shift reverses direction. With Find focused, Escape closes the
bar and restores focus. Opening Find again selects its query.

The four-corner **Open in window** button expands the reader inside the same
chooser and keeps its header. The trailing **Exit full screen** button returns
to the inline reader. Both use the shared toolbar icon-button style. Page,
zoom and reading position carry between views.
The header's Close button dismisses the chooser. Escape does the same when
Find does not have focus and there is no pending page number edit. Switching
drawing tabs retains their cameras and the current document's reading state.
Missing PDFs and retryable load failures have distinct states. IME composition
blocks control activation.
