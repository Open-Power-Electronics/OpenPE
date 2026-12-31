# Visual foundation and brand

[Documentation](../README.md) · [Design](../../DESIGN.md)

Apply the same tokens to the [application shell](shell.md), [shared controls](controls.md) and [panels](panels.md).

[Colour tokens](#colour-tokens) · [Drawing and data colours](#drawing-and-data-colours) · [Typography, spacing and shapes](#typography-spacing-and-shapes) · [Copy, keyboard and focus](#copy-keyboard-and-focus) · [Brand: Signal E](#brand-signal-e)

## Colour tokens

Signal green **`#77CE51`** and outline green **`#47933C`** are the master
Signal E colours in the app, on the [website](https://open-power-electronics.github.io/)
and in standalone assets.

Use the role tokens in `app/globals.css` for UI paint. `lib/openpe-palette.ts`
mirrors these swatches for Settings, schematic palettes and Assembly paint.
The **Green** swatch in Settings → Appearance → Theme uses outline green,
the OpenPE preset's default Accent color in both modes. Choosing a custom
accent leaves the two Signal E greens unchanged.

The website uses outline green for Download, large green type, icons and focus
on light backgrounds. The plugin demo action uses signal green with a
`#101B13` foreground and an outline-green hover fill. The website uses
`#2E742A` for small green text on light surfaces. In the app, accent tints
derive from the active accent and surface in both themes.

| Role | Tokens | OpenPE light | OpenPE dark |
| --- | --- | --- | --- |
| App shell, surface, drawing | `--shell`, `--surface`, `--canvas` | `#FFFFFF` | `#181818`, `#202020`, `#202020` |
| Panel, neutral fill | `--panel`, `--tint` | `#FAFAFA`, `#EDEDED` | `#1B1B1B`, `#353535` |
| Body, heading | `--text`, `--text-strong` | `#494949`, `#202020` | `#D6D6D6`, `#F0F0F0` |
| Secondary, soft | `--muted`, `--soft` | `#5C5C5C`, `#848484` | `#B5B5B5`, `#A0A0A0` |
| Hairline, soft division, strong border | `--line`, `--line-soft`, `--border-strong` | `#DBDBDB`, `#EDEDED`, `#BDBDBD` | `#464646`, `#343434`, `#646464` |
| Neutral primary background, text | `--accent-strong`, `--on-accent` | `#202020`, `#FAFAFA` | `#E8E8E8`, `#202020` |
| Profile Accent color | `--profile-accent` | `#47933C` | `#47933C` |
| Accent tints | `--profile-accent-surface`, `--profile-accent-soft` | 8% or 12% accent on surface | 8% or 12% accent on surface |
| Text and icons on accent fills | `--profile-accent-foreground` | `#000000` | `#000000` |
| Error marker, text | `--error`, `--error-ink` | `#F04142`, `#B52A2A` | `#F04142`, `#FF9696` |

Use the active profile's exact Accent color for tabs, enabled switches and
selection checks, progress indicators outside the Signal E waveform,
completion icons, pins, the pressed Draw component toggle, the Review
shield, Home headline emphasis and the Send fill. Mode previews use the saved
palette for the mode they depict. Pair active and successful states with
their labels, icons or control states. Use surface tints for selected rows and
decorative accents. Text and icons on solid accent fills use black or white for
contrast. Send hover adds an inset outline. Routine fields, duplicate actions,
disabled controls and toolbar hover use neutral colours. Stop and SPICE Run use
the neutral primary style. For interface colours, target at least 4.5:1 for
small text and 3:1 for large text, meaningful control outlines and graphics.

## Drawing and data colours

| Role | Tokens or source | Light drawing | Dark drawing |
| --- | --- | --- | --- |
| Connections | `--wire` | `#47933C` | `#47933C` |
| Net labels | `--schematic-net-label`, `--schematic-global-label` | `#47933C` | `#47933C` |
| Physical and virtual parts | `--symbol-physical`, `--symbol-virtual` | `#202020`, `#B45309` | `#F0F0F0`, `#FBBF77` |
| Reference, value, notes | `--schematic-reference`, `--schematic-value`, `--schematic-note` | `#1D4ED8`, `#7E22CE`, `#576579` | `#93B4FF`, `#D0A3FF`, `#ADB9CC` |
| Marquee edge and fill | `--selection-edge`, `--selection-shadow`, `--selection-area` | `#66B3FF` with 80% edge and 12% fill variants | Same swatches |
| First waveform series | `--waveform-1` | `#47933C` | `#77CE51` |
| CAD sketch selection | Active profile Accent color | `#47933C` | `#47933C` |
| CAD ground plane Y axis | Assembly palette | `#2E742A` | `#77CE51` |

Wires, junctions and net labels use the active profile's exact Accent color in
both themes.
Home schematic thumbnails use the same paint as the schematic canvas. Scale
wire strokes with the drawing in Recent and Examples. Keep symbol strokes at
a fixed screen width for legibility.
Tint sheet frames from their outlines. Use the Accent color for generic
footprint preview pads and the selected CAD sketch outline and corners.
References, values, warnings, Git comparison states, axes, waveform series
and Source syntax each have dedicated colours. PCB layer colours, material
finishes, imported artwork and solver scales follow their editor or data
contract.

Dashed pointer guides use a 0.8 px stroke with 2 px dashes and 1.5 px gaps
at every canvas zoom. This includes marquees in both directions, schematic wire
drafts and field guides, Layout region and placement guides, and component
arc construction guides.

## Typography, spacing and shapes

Use local sans Segoe UI/Helvetica Neue/Arial/Microsoft YaHei and technical Cascadia Code/Consolas/monospace. No runtime web fonts. Shared tokens live in `app/globals.css`, layout in `app/workspace.css`. The spacing tokens map the scale below to 4 px steps. Use them for panel insets, row gaps and gutters so adjacent surfaces align. Feature-local geometry may retain its own dimensions.

| Element | Default |
| --- | --- |
| Controls/body/input | 14 / 15 / 15 px |
| Secondary/metadata | 13 px / at least 12 px |
| Conversation heading/body | 15 px / 14 px, 1.6 line height |
| Home wordmark/title | 24 px / 28–36 px |
| Onboarding | 22 px (20 short windows), weight 600 |
| Icons/rules | 16–18 px / 1 px |
| Shared UI radius | 10 px (`--radius`) |
| Standard control minimum | 30 px height |
| Spacing scale | 4, 8, 12, 16, 24, 32, 48 px |

Controls, cards, menus, dialogs, editor surfaces and composers share the 10 px `--radius` token from `app/globals.css`. Inset fills derive their corners from that radius and their border/padding. Connected tab/field edges remain square; circular controls, switches, annotation pins, miniature previews and thin indicators retain their semantic shapes.

Visible scrollbars use the shared styling in `app/globals.css`. Vertical bars are 5 px wide and horizontal bars are 5 px high. The transparent track shows the underlying surface. The thumb has a 4 px radius and uses the active theme's `--tint` at rest and `--border-strong` on hover. Drawing toolbars use this style and show the bar only when their controls overflow horizontally.

### Dropdowns and menu sizing

In standard fields, center leading icons, trailing chevrons and browse actions 15 px from their respective outer edges. Use the shared `--field-icon-width` inside the border. Reserve space only on occupied sides and center the value or placeholder in the remaining text area. A color field reserves both sides so the HEX value stays centered. Keep icon-only actions centered on the whole button and size text units [by their labels](#quantities-and-units).

Match a field dropdown to its originating field when that width fits the options without excessive blank space. Otherwise size the popup independently, wider or narrower, to fit the longest option label plus the normal insets and any needed indicators or scrollbar. Center the selected value and placeholder in the trigger’s text area, with separate space for any icons. Keep the trigger and popup anchor stable. Field-matched popups follow field resizing; very narrow menus use smaller horizontal insets and mark selection with the row fill. Within the menu and viewport bounds, show complete single-line labels. Truncate only when those bounds prevent a full fit, and expose the full label on hover. Descriptions may wrap.

Application action menus, icon-only action menus, submenus, project/session and canvas context menus use a 140 px minimum width and grow to fit complete labels. Specialized action menus retain their documented minimum or preferred widths. Content-sized menus fit their labels up to `22rem` or the available boundary. When the limit is reached, long labels use an ellipsis and retain full hover text. Descriptions may wrap within the menu. Menus remain within those bounds and scroll vertically when needed.

Context menus group related actions and show a 1 px horizontal separator
between nonempty groups. Arrow-key navigation skips separators. A tool menu
with one group and a PCB candidate list need no internal separator. Candidate
lists keep the picker order.

Colour fields use a single dropdown. The swatch and chevron open the same palette. Keep the six-digit HEX input directly editable between them. Accept an optional leading # and display uppercase digits. Show twelve named presets in two rows of six with a contrasting check on the current colour. Arrow keys move between swatches and Enter or Space selects one and closes the palette. Keep the saturation and brightness plane, hue slider and reset action in this same dropdown. The hue marker has a white ring around the selected hue and stays independent of the profile accent. Escape closes the palette and returns focus to its trigger. Do not open a second picker.

Shared Select menus support recursive submenus. Hover/click or Right opens the next level; Left/Escape returns one level before closing the root menu. Submenus continue in their opening direction when space permits and remain inside the viewport. Disabled rows and composing keys, including key code 229, cannot activate selections. The trigger may show the selected breadcrumb while menu rows retain concise category names.

### Buttons and editable fields

Icon-only buttons center their contents on both axes within the hover surface. Shared icon/tool/Send/zoom buttons clear browser default padding so compact and shrinking controls retain that alignment.

Keep readable text in compact windows; grow/wrap controls and footers instead of CSS zoom/transform scaling. Use sentence case, normal letter spacing, hairlines and shared theme-aware panel and floating shadows. Centered dialogs use a hairline border. Neutral hover fills stay subtler than selected fills.

Editable fields share `field-surface`/`field-border`, 10 px corners and a 30 px minimum height. Engineering quantities use the shared QuantityInput: a numeric input and a separate dimension-specific unit dropdown inside one outline. Separate the number and unit with a soft divider. Center numeric values and their placeholders within the input area, including inputs without units. Center the unit in a selector without a chevron.

### Quantities and units

Standard unit triggers have a 36 px minimum width at the standard text size and 8 px inline padding. Three-column Properties use a 28 px minimum and 4 px inline padding. Both grow with the type scale and selected label. Size the unit menu independently to fit the longest compatible label, row insets, selection indicator and scrollbar within the usual viewport bounds. Keep unit labels on one line.

Use QuantityInput for waveform axes, SPICE settings and parameters, Layout Thermal, schematic coordinates, PCB properties/routing/rules and Model CAD dimensions/poses. Unit selection is retained presentation only: convert the displayed number without changing the underlying physical value, native bytes, undo or run settings. Moving focus between the numeric input and unit button keeps the current draft. Leaving the combined control applies its normal blur validation once composition has ended.

Keep invalid/empty drafts retryable, preserve exact untouched numbers, and honour existing apply/blur/Source/revision/IME gates. Unit menus use shared Select keyboard navigation and typeahead, and list only compatible units; dimensionless counts/ratios and free text remain ordinary inputs.

Properties engineering quantities display exactly two decimal places, including trailing zeros. Editing retains the complete entered precision, and invalid drafts remain visible for correction. Formatting, focus/blur and unit changes preserve untouched canonical values and create no native edit or undo entry. Reference, Value and free-form fields keep literal text; integer counts retain integer display. Engineering values use local technical typography and tabular numbers; read-only metadata wraps within softly divided groups.

## Copy, keyboard and focus

Icon-only and symbolic controls have accessible names and short hover labels naming the action, without colons, separator glyphs, current values or diagnostics. Put details in accessible descriptions or the relevant visible UI. Visible-text controls do not repeat their text in tooltips. Drawing geometry, metadata, text and Markdown have none. [Rail actions and conversation rings](shell.md#project-rail-and-context-menus) share a right-side name popup with an 80 ms hover intent, eased fade/slide/scale entry and animated exit on hover or keyboard focus.

The [conversation list](../agent/conversations.md#conversation-list) includes the project name. Conversation ring popups show only the conversation name, even with multiple projects open. Keep the popup within the vertical viewport. Use the strong text color for the active conversation ring and retain the Accent color for pinned rings.

Adjacent entries share a smoothly resized/repositioned surface with a short leave grace period; deactivation or opening a menu removes it immediately, and reduced motion disables transitions; suppress their native titles. Other controls use native hover labels without floating name popups. Keep visible names, values, ambiguous actions and consequences. Never show shortcut hints in controls, tooltips, accessible names or notifications.

Omit persistent small print, repeated headings/welcomes and generic helper/status captions. Secondary diagnostics belong to the relevant accessible description; plugin catalog warnings belong to Refresh plugins. Preserve visible actionable errors, authentication uncertainty, unsaved/destructive consequences and actual loading/empty states.

Show a single dismissible operation error at the bottom right, above the drawing
status bar. Lead with the cause and immediate action. Aim for two lines and let
the message wrap naturally. Very long diagnostics scroll inside the focusable
alert. Start each new message at the top. Closing the alert keeps the draft,
selection and validation state intact.

Keyboard focus uses the hover fill on navigation, toolbar, picker and dialog controls. Focus adds no decorative outline/halo/border recolouring/shadow. Preserve keyboard navigation, carets, selection and modal focus containment/return. Inputs/buttons retain normal shortcuts; dialogs/menus block background edits/file actions. Dialog menus remain in its top layer and Escape closes options first.

List, Layout nets, Plugins, Source and the library chooser share a search field. Show a 30 px Clear target only when there is text. Clear returns focus to the field without scrolling and leaves net highlighting alone. List, nets and Plugins filter as the text changes. In the chooser, emphasize Search while the text differs from the submitted query. Clearing the draft preserves the current results and preview until the next search.

For KiCad symbol searches, show [common part numbers](../components/search.md) in a scrollable dropdown aligned to both edges of the field without moving results. Open below the field in the top layer so a resized chooser cannot clip the menu. Flip above only when the viewport lacks space below. Fit six complete options, or four in short windows. Hide decorative icons before truncating a model name. Keep input focus and the typed text while Up and Down highlight an option. Click or Enter submits that choice.

Without a highlight, Enter searches the typed text. Escape closes an open menu before the chooser. Hide suggestions during composition.

IME composition, including key code 229, cannot commit/discard input, save, place or cancel tools. Streaming follows only its conversation container and preserves editor focus/menus/gestures. Menus dismiss on outside interaction, viewport resize or trigger-ancestor scrolling, not neighbouring-panel scrolling.

## Brand: Signal E

`public/brand/openpe-mark.svg` is the sole transparent 64 × 64 geometry master.
The master has a charcoal `#292929` E, a `#77CE51` signal and a fine
`#47933C` outline. Preserve the mark's geometry,
transparent background and simple continuous signal. Scale uniformly with
clear space. Use 16 px as the minimum and about 30 px in headers.

The header, Home, Plugins, About and loading indicators share the Logo component.
The E uses `--text-strong` in light mode and the master charcoal (`#292929`) in
dark mode. The outline and middle waveform retain their respective master
greens in every theme, including during loading. The component uses the generated
`openpe-loading-body.svg`, `openpe-mark-mono.svg` and `openpe-signal.svg` as
CSS masks. Forced colours use the system text and highlight colours.
Website Team map dots use the shared signal green.

The desktop window uses the generated `public/brand/openpe-window.ico` in a
source checkout and the exported copy in a packaged build. Both use the same
mark as the window header and Home.

Generate assets through `node scripts/brand-assets.mjs`. The standalone marks, native icons and document assets keep the master colours. Mono is charcoal throughout. The README lockups follow the website hero's desktop proportions with a 59 px mark, a 10 px gap and a bold Inter wordmark sized to 72% of the mark. The light lockup uses the website ink (`#1f2622`). The dark lockup uses `#f0f0f0` for contrast on a dark background. The [wordmark outlines](../../assets/openpe-wordmark.svg) make the document assets independent of installed fonts. The README uses `<picture>` and `prefers-color-scheme` to select the lockup. Both variants use a 236 × 73 SVG and a 944 × 292 PNG. PNG/ICO retain alpha and native icons use the tighter crop. Inspect native-size light/dark previews. [AGENTS.md](../../AGENTS.md) owns asset and graphical-check requirements.

Workspace startup and editor-mode, comparison, dialog and model/PDF preview loading center the complete 80 × 80 px Signal E mark over the Home circuit texture on the shared theme surface. The current step starts 12 px below the mark and uses semibold `--font-heading` with `--text-strong`. Show available details such as the file, project name or live count 4 px below the step in `--font-small` with `--muted`. Long text ellipsizes within the available width and remains available on hover and to assistive technology.

Keep the desktop caption and left navigation visible. Center startup and recovery status inside the Home content area while the workspace is still initializing. For user-initiated opens, cover only the active file area and make only the covered content inert. Preserve the conversation width or collapsed state and the editor mode bar. Keep the header, navigation and application menus interactive. Browser views follow the same layout without the desktop caption.

A prepared editor opens directly. When a switch still needs Source validation or editor preparation, show the current step with the project name below and keep the mode controls and the rest of the shell visible. In a [split editor](shell.md#split-editor), reserve the target column before preparation and cover only its body. The outgoing editor stays mounted and protected until the switch resolves. The other pane remains interactive and keeps focus if used during loading. If Assembly is still preparing, keep one continuous loader until the visible board is ready or fails, even if the other pane has focus. Later board rebuilds and standalone previews show loading inside the drawing stage.

When a view stays usable during background work, show the 16–20 px Signal E beside its status in the existing footer, panel or list. Buttons and toolbar controls retain their action icons and busy states. Keep action, error and retry feedback in the affected view.

In the component PDF viewer, the circuit texture fills the pending preview
surface behind the shared loading indicator while a page is loading.

The E body and outline stay still. The middle waveform is the only progress
indicator. Fill it from left to right in signal green over a trace mixed
from 36% signal green and the theme surface. For a known total, the sharp edge
tracks actual completed bytes or items within the current stage, including
with reduced motion. Give the mark an accessible progressbar role, label and
counts. Keep useful item counts in the detail. Omit visible percentages and
separate bars.

When a stage has no reliable total, a narrow, bright scan head draws the
waveform in a 1.4-second loop, holds briefly and resets to the left. Reduced
motion shows the full static trace. Clear measurements between stages and
keep an accessible status for the pending operation. Preserve actionable
failures, retries and actual component-import and render progress after a
scene becomes usable. Loading adds no artificial wait or document change.
